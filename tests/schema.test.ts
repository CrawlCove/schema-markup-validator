import { closingHost, settle } from './closingHost.js'
import { afterEach, describe, expect, it } from 'vitest'
import { checkText, checkUrl, DEFAULT_OPTIONS, extractJsonLdBlocks, extractMicrodataTypes, nodesOf, validateBlock, validateHtml } from '../src/schema.js'
import { FixtureServer } from './fixtureServer.js'

const codes = (r: { findings: Array<{ code: string }> }) => r.findings.map((x) => x.code).sort()
const ld = (obj: unknown) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`
const ctx = { '@context': 'https://schema.org' }

describe('extraction (pure)', () => {
  it('finds ld+json scripts regardless of attribute order, case and quoting, and ignores other scripts', () => {
    const html = `<script>var x=1</script><SCRIPT id="a" TYPE='application/ld+json'>{"a":1}</SCRIPT><script type="application/ld+json" data-x>{"b":2}</script ><script type="text/javascript">{}</script>`
    expect(extractJsonLdBlocks(html)).toEqual(['{"a":1}', '{"b":2}'])
  })

  it('reads the type ASP.NET writes with an encoded plus sign', () => {
    for (const plus of ['&#x2B;', '&#43;', '&plus;']) {
      expect(extractJsonLdBlocks(`<script type="application/ld${plus}json">{"a":1}</script>`)).toEqual(['{"a":1}'])
    }
    expect(extractJsonLdBlocks('<script type="application/json">{"a":1}</script>')).toEqual([])
  })
  it('reads microdata itemtypes', () => {
    expect(extractMicrodataTypes('<div itemscope itemtype="https://schema.org/Product"><span itemprop="name">x</span></div><p itemscope itemtype="http://schema.org/Offer">')).toEqual(['Product', 'Offer'])
  })
  it('flattens @graph and arrays', () => {
    expect(nodesOf({ ...ctx, '@graph': [{ '@type': 'A' }, [{ '@type': 'B' }]] }).map((n) => n['@type'])).toEqual(['A', 'B'])
    expect(nodesOf([{ '@type': 'A' }, 'junk', null]).length).toBe(1)
  })
})

describe('validateBlock (pure)', () => {
  it('passes a complete Article and reports its types', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@type': 'BlogPosting', headline: 'Hi', image: 'https://a.test/i.jpg', author: { '@type': 'Person', name: 'A', url: 'https://a.test/a' }, datePublished: '2026-09-29', dateModified: '2026-09-29T10:00:00+01:00' }), 0)
    expect(r.findings).toEqual([])
    expect(r.report).toMatchObject({ parsed: true, context: 'https://schema.org', types: ['BlogPosting'], nodes: 1 })
  })
  it('names the parser reason for invalid JSON and hints at raw newlines', () => {
    const r = validateBlock('{"@context":"https://schema.org","@type":"Article","headline":"line one\nline two"}', 2)
    expect(r.report.parsed).toBe(false)
    expect(r.findings[0]).toMatchObject({ code: 'invalid-json', block: 2 })
    expect(r.findings[0].message).toMatch(/raw line break/)
  })
  it('flags missing @context, wrong casing, missing @type, missing required and recommended, bad dates and relative URLs', () => {
    const r = validateBlock(JSON.stringify({ '@type': 'product', offers: { '@type': 'Offer', price: '10', priceCurrency: 'GBP', url: '/buy' }, review: { author: 'x' }, datePublished: '29/09/2026' }), 0)
    expect(codes(r)).toEqual(['invalid-date', 'missing-context', 'missing-type', 'property-not-on-type', 'relative-url', 'type-case'])
    expect(r.findings.find((f) => f.code === 'type-case')?.message).toContain('"Product"')
  })
  it('applies parent rules to subtypes and does not reject unknown types', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@type': 'Restaurant', name: 'X', address: { '@type': 'PostalAddress', streetAddress: '1 St', addressLocality: 'Bristol', postalCode: 'BS1', addressCountry: 'GB' }, telephone: '1', openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification' }], geo: { '@type': 'GeoCoordinates' }, url: 'https://a.test', image: 'https://a.test/i.jpg', priceRange: '££', servesCuisine: 'x', amenityFeature: { '@type': 'LocationFeatureSpecification', name: 'wifi' } }), 0)
    expect(r.findings).toEqual([])
    const missing = validateBlock(JSON.stringify({ ...ctx, '@type': 'MusicEvent', name: 'Gig' }), 0)
    expect(missing.findings.filter((f) => f.code === 'missing-required').map((f) => f.message)).toEqual([expect.stringContaining('"startDate"'), expect.stringContaining('"location"')])
  })
  it('checks names against the schema.org vocabulary and suggests the real one', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@type': 'Product', name: 'Mug', colour: 'red', auther: 'x', headLine: 'y', id: 'https://a.test/#p', shippingDetails: { '@type': 'OfferShippingDetails' }, offers: { '@type': 'Offer', price: '9', priceCurrency: 'GBP', availabilty: 'https://schema.org/InStock' } }), 0)
    const msg = (code: string) => r.findings.filter((f) => f.code === code).map((f) => f.message)
    expect(msg('unknown-property')).toEqual([
      expect.stringContaining('offers.availabilty: "availabilty" is not a schema.org property, so nothing that reads schema.org knows what it means. Did you mean "availability"?'),
      expect.stringContaining('Did you mean "color"?'),
      expect.stringContaining('Did you mean "author"? schema.org defines that on CreativeWork or Rating, not on Product.'),
      expect.stringContaining('did you mean "@id"?')
    ])
    expect(msg('property-case')).toEqual([expect.stringContaining('not "headline"')])
    expect(msg('property-not-on-type')).toEqual([expect.stringContaining('schema.org defines it on Offer')])
    expect(r.findings.every((f) => f.severity === 'warning' || f.code === 'missing-required' || f.code === 'missing-recommended')).toBe(true)
    const typo = validateBlock(JSON.stringify({ ...ctx, '@type': 'Prodcut', name: 'Mug' }), 0)
    expect(typo.findings).toEqual([expect.objectContaining({ code: 'unknown-type', severity: 'warning', message: expect.stringContaining('Did you mean "Product"?') })])
    const old = validateBlock(JSON.stringify({ ...ctx, '@type': 'LocalBusiness', name: 'X', branchOf: { '@type': 'Organization', name: 'Y' } }), 0)
    expect(old.findings.filter((f) => f.code === 'superseded-term').map((f) => f.message)).toEqual([expect.stringContaining('"parentOrganization"')])
  })
  it('never recommends ratings or reviews, which only real customers can supply', () => {
    for (const node of [{ '@type': 'Product', name: 'Mug', offers: { '@type': 'Offer', price: '9', priceCurrency: 'GBP' } }, { '@type': 'Movie', name: 'Film', image: 'https://a.test/f.jpg' }, { '@type': 'Recipe', name: 'Pie', image: 'https://a.test/p.jpg' }]) {
      const r = validateBlock(JSON.stringify({ ...ctx, ...node }), 0)
      expect(r.findings.filter((f) => /aggregateRating|"review"/.test(f.message))).toEqual([])
    }
  })
  it('leaves action annotations and other vocabularies alone', () => {
    const site = validateBlock(JSON.stringify({ ...ctx, '@type': 'WebSite', name: 'X', url: 'https://a.test/', potentialAction: { '@type': 'SearchAction', target: 'https://a.test/?s={q}', 'query-input': 'required name=q' } }), 0)
    expect(site.findings).toEqual([])
    const mapped = validateBlock(JSON.stringify({ '@context': ['https://schema.org', { ex: 'https://example.org/' }], '@type': 'Product', name: 'x', flavour: 'y', offers: { '@type': 'Offer', price: '1', priceCurrency: 'GBP' } }), 0)
    expect(codes(mapped).filter((c) => c === 'unknown-property')).toEqual([])
    const other = validateBlock(JSON.stringify({ '@context': 'https://example.org/vocab', '@type': 'Widget', flavour: 'y' }), 0)
    expect(codes(other).filter((c) => c.startsWith('unknown'))).toEqual([])
  })
  it('checks FAQ and breadcrumb shapes', () => {
    const faq = validateBlock(JSON.stringify({ ...ctx, '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Q?', acceptedAnswer: { '@type': 'Answer', text: 'A' } }, { '@type': 'Thing', name: 'nope' }] }), 0)
    expect(codes(faq)).toEqual(['wrong-nested-type'])
    const crumbs = validateBlock(JSON.stringify({ ...ctx, '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: 'https://a.test/' }, { '@type': 'ListItem', position: 3, name: 'Here' }] }), 0)
    expect(codes(crumbs)).toEqual(['breadcrumb-positions'])
    const noItem = validateBlock(JSON.stringify({ ...ctx, '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }, { '@type': 'ListItem', position: 2, item: { '@id': 'https://a.test/x' } }] }), 0)
    expect(codes(noItem)).toEqual(['missing-required', 'missing-required'])
  })
  it('does not nag nested nodes about recommended properties', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@type': 'Article', headline: 'H', image: 'https://a.test/i.jpg', datePublished: '2026-01-01', dateModified: '2026-01-02', author: { '@type': 'Person', name: 'A' } }), 0)
    expect(r.findings).toEqual([])
  })
  it('does not recommend potentialAction on WebSite (sitelinks search box retired by Google, Nov 2024)', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@type': 'WebSite', name: 'Crawl Cove', url: 'https://crawlcove.com/' }), 0)
    expect(r.findings).toEqual([])
    const sw = validateBlock(JSON.stringify({ ...ctx, '@type': 'SoftwareApplication', name: 'x', offers: { '@type': 'Offer', price: '1.00', priceCurrency: 'GBP' }, applicationCategory: 'BusinessApplication', operatingSystem: 'Windows', image: 'https://a.test/i.png' }), 0)
    expect(codes(sw)).toEqual(['missing-required'])
    expect(sw.findings[0].message).toContain('genuine ratings')
  })
  it('accepts either alternative of an a|b requirement', () => {
    const logo = validateBlock(JSON.stringify({ ...ctx, '@type': 'Organization', name: 'X', url: 'https://a.test', logo: { '@type': 'ImageObject', url: 'https://a.test/l.png' }, sameAs: ['https://x.test/a'], contactPoint: { '@type': 'ContactPoint', contactType: 'sales' } }), 0)
    expect(logo.findings).toEqual([])
    const app = validateBlock(JSON.stringify({ ...ctx, '@type': 'SoftwareApplication', name: 'X', offers: { '@type': 'Offer', price: '1', priceCurrency: 'GBP' }, review: { '@type': 'Review', author: { '@type': 'Person', name: 'A' }, reviewRating: { '@type': 'Rating', ratingValue: 5 } }, applicationCategory: 'x', operatingSystem: 'y', image: 'https://a.test/i.png' }), 0)
    expect(app.findings).toEqual([])
    const none = validateBlock(JSON.stringify({ ...ctx, '@type': 'SoftwareApplication', name: 'X', offers: { '@type': 'Offer', price: '1', priceCurrency: 'GBP' }, applicationCategory: 'x', operatingSystem: 'y', image: 'https://a.test/i.png' }), 0)
    expect(none.findings.map((f) => f.message)).toEqual([expect.stringContaining('"aggregateRating" or "review"')])
  })
  it('JobPosting: jobLocation is not required for a fully remote job, and a city-only office address needs only addressCountry', () => {
    // The shape /tools/schema-markup-generator emits for "Fully remote" (jobLocation pruned, TELECOMMUTE + applicant country).
    const job = { ...ctx, '@type': 'JobPosting', title: 'SEO lead', description: '<p>Run audits.</p>', datePosted: '2026-10-09', validThrough: '2026-11-09', employmentType: 'FULL_TIME', hiringOrganization: { '@type': 'Organization', name: 'Crawl Cove', sameAs: 'https://crawlcove.com', logo: 'https://crawlcove.com/l.png' }, identifier: { '@type': 'PropertyValue', name: 'Crawl Cove', value: '42' }, baseSalary: { '@type': 'MonetaryAmount', currency: 'GBP', value: { '@type': 'QuantitativeValue', value: 40000, unitText: 'YEAR' } }, directApply: true }
    const remote = validateBlock(JSON.stringify({ ...job, jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'United Kingdom' } }), 0)
    expect(remote.findings).toEqual([])
    const cityOnly = validateBlock(JSON.stringify({ ...job, jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: 'Bristol', addressCountry: 'GB' } } }), 0)
    expect(cityOnly.findings).toEqual([])
    const noCountry = validateBlock(JSON.stringify({ ...job, jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', streetAddress: '1 St', addressLocality: 'Bristol', postalCode: 'BS1 1AA' } } }), 0)
    expect(noCountry.findings.map((f) => [f.code, f.message])).toEqual([['missing-required', expect.stringContaining('"addressCountry"')]])
    const onsiteNoLocation = validateBlock(JSON.stringify(job), 0)
    expect(onsiteNoLocation.findings.map((f) => [f.code, f.message])).toEqual([['missing-required', expect.stringContaining('"jobLocation"')]])
    expect(onsiteNoLocation.findings[0].message).toContain('TELECOMMUTE')
    const remoteNoType = validateBlock(JSON.stringify({ ...job, applicantLocationRequirements: { '@type': 'Country', name: 'United Kingdom' } }), 0)
    expect(remoteNoType.findings.map((f) => [f.code, f.message])).toEqual([['missing-required', expect.stringContaining('"jobLocationType"')]])
  })
  it('PostalAddress outside a JobPosting: a street-and-locality-free address is a warning, not an error', () => {
    const thin = validateBlock(JSON.stringify({ ...ctx, '@type': 'Dentist', name: 'X', address: { '@type': 'PostalAddress', postalCode: 'BS1', addressCountry: 'GB' }, telephone: '1', openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification' }], geo: { '@type': 'GeoCoordinates' }, url: 'https://a.test', image: 'https://a.test/i.jpg', priceRange: '££' }), 0)
    expect(thin.findings.map((f) => [f.code, f.severity])).toEqual([['thin-address', 'warning']])
    const city = validateBlock(JSON.stringify({ ...ctx, '@type': 'Festival', name: 'Fest', startDate: '2026-07-01', location: { '@type': 'Place', name: 'The Downs', address: { '@type': 'PostalAddress', addressLocality: 'Bristol', addressCountry: 'GB' } }, endDate: '2026-07-02', image: 'https://a.test/i.jpg', description: 'd', offers: { '@type': 'Offer', price: '0', priceCurrency: 'GBP' }, performer: { '@type': 'Person', name: 'A' }, organizer: { '@type': 'Organization', name: 'O' }, eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode' }), 0)
    expect(city.findings).toEqual([])
  })
  it('AggregateRating: needs a count, and a count of 0 or a value off the scale is one error', () => {
    const rated = (rating: Record<string, unknown>) =>
      validateBlock(JSON.stringify({ ...ctx, '@type': 'Product', name: 'X', aggregateRating: { '@type': 'AggregateRating', ...rating } }), 0).findings.filter((f) => f.severity === 'error').map((f) => f.code)
    expect(rated({ ratingValue: 4.4, reviewCount: 89 })).toEqual([])
    expect(rated({ ratingValue: '4.4', ratingCount: '89' })).toEqual([])
    expect(rated({ ratingValue: 4.4 })).toEqual(['missing-required'])
    expect(rated({ ratingValue: '0.0', reviewCount: '0' })).toEqual(['rating-no-reviews'])
    expect(rated({ ratingValue: 88, ratingCount: 20 })).toEqual(['rating-out-of-range'])
    expect(rated({ ratingValue: 88, bestRating: 100, ratingCount: 20 })).toEqual([])
    expect(rated({ ratingValue: 0.5, ratingCount: 3 })).toEqual(['rating-out-of-range'])
  })
  it('Review: itemReviewed needs only a name, whatever its type', () => {
    const review = (item: Record<string, unknown>) => validateBlock(JSON.stringify({ ...ctx, '@type': 'Review', itemReviewed: item, author: { '@type': 'Person', name: 'A' }, reviewBody: 'Good', datePublished: '2026-10-01', reviewRating: { '@type': 'Rating', ratingValue: '5', bestRating: '5' } }), 0)
    expect(review({ '@type': 'LocalBusiness', name: 'Shop' }).findings).toEqual([])
    expect(review({ '@type': 'Book', name: 'B' }).findings).toEqual([])
    expect(review({ '@type': 'Product' }).findings.map((f) => [f.code, f.message])).toEqual([['missing-required', expect.stringContaining('"name"')]])
    // Outside itemReviewed the full rule still applies.
    const org = validateBlock(JSON.stringify({ ...ctx, '@type': 'Organization', name: 'O', url: 'https://a.test', logo: 'https://a.test/l.png', sameAs: ['https://x.test'], contactPoint: { '@type': 'ContactPoint' }, department: { '@type': 'LocalBusiness', name: 'Shop' } }), 0)
    expect(org.findings.map((f) => f.code)).toEqual(['missing-required'])
  })
  it('treats {"@id"} references as pointers and accepts durations', () => {
    const r = validateBlock(JSON.stringify({ ...ctx, '@graph': [{ '@type': 'Recipe', name: 'Pie', image: 'https://a.test/p.jpg', author: { '@id': 'https://a.test/#me' }, cookTime: 'PT45M', totalTime: '45 minutes', datePublished: '2026-01-01', description: 'd', prepTime: 'PT10M', recipeYield: '4', recipeIngredient: ['x'], recipeInstructions: 'y', nutrition: { '@type': 'NutritionInformation' }, aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.5', ratingCount: 3, reviewCount: 3, bestRating: 5 } }] }), 0)
    expect(codes(r)).toEqual(['invalid-duration'])
  })
})

describe('validateHtml (pure)', () => {
  it('reports no structured data, microdata-only, and duplicate page-level types', () => {
    expect(codes(validateHtml('<html><body>hi</body></html>'))).toEqual(['no-structured-data'])
    expect(codes(validateHtml('<div itemscope itemtype="https://schema.org/Organization"></div>'))).toEqual(['microdata-only'])
    const dup = validateHtml(ld({ ...ctx, '@type': 'WebSite', name: 'a', url: 'https://a.test', potentialAction: { '@type': 'SearchAction', target: 'https://a.test/?q={q}', 'query-input': 'required name=q' } }) + ld({ ...ctx, '@type': 'WebSite', name: 'b', url: 'https://b.test', potentialAction: { '@type': 'SearchAction', target: 'https://b.test/?q={q}', 'query-input': 'required name=q' } }))
    expect(codes(dup)).toEqual(['duplicate-type'])
  })
  it('allows two breadcrumb trails and reports the same one twice', () => {
    const trail = (names: string[]) => ld({ ...ctx, '@type': 'BreadcrumbList', itemListElement: names.map((name, i) => ({ '@type': 'ListItem', position: i + 1, name, item: `https://a.test/${i}` })) })
    const books = trail(['Books', 'Science Fiction', 'Award Winners'])
    expect(codes(validateHtml(books + trail(['Literature', 'Award Winners'])))).toEqual([])
    expect(codes(validateHtml(books + trail(['books', 'Science Fiction ', 'Award Winners'])))).toEqual(['duplicate-type'])
  })
  it('wants a name on a WebSite on the home page only', () => {
    const site = ld({ ...ctx, '@type': 'WebSite', url: 'https://a.test/' })
    for (const home of ['https://a.test/', 'https://a.test/?x=1', undefined]) expect(codes(validateHtml(site, home))).toEqual(['missing-required'])
    expect(codes(validateHtml(site, 'https://a.test/food/recipes'))).toEqual([])
  })
  it('checkText accepts a bare JSON-LD document', () => {
    const r = checkText(JSON.stringify({ ...ctx, '@type': 'Organization', name: 'Crawl Cove', url: 'https://crawlcove.com', logo: 'https://crawlcove.com/l.png', sameAs: [], contactPoint: { '@type': 'ContactPoint' } }), 'x.json')
    expect(r.blocks).toHaveLength(1)
    expect(codes(r)).toEqual(['missing-recommended'])
  })
})

describe('over HTTP', () => {
  let server: FixtureServer
  afterEach(async () => server.close())
  const opts = { ...DEFAULT_OPTIONS, timeoutMs: 3000 }
  it('fetches, follows redirects, and validates', async () => {
    server = new FixtureServer({})
    const base = await server.listen()
    server.set({
      '/old': { status: 301, headers: { location: `${base}/page` }, body: '' },
      '/page': { body: `<html><head>${ld({ ...ctx, '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Q', acceptedAnswer: { '@type': 'Answer', text: 'A' } }] })}</head></html>` }
    })
    const r = await checkUrl(`${base}/old`, opts)
    expect(r).toMatchObject({ status: 200, finalUrl: `${base}/page` })
    expect(r.findings).toEqual([])
    expect(r.blocks[0].types).toEqual(['FAQPage'])
  })
  it('reports fetch errors', async () => {
    server = new FixtureServer({})
    const base = await server.listen()
    expect(codes(await checkUrl(`${base}/missing`, opts))).toEqual(['fetch-error'])
    expect(codes(await checkUrl('http://127.0.0.1:9/', { ...opts, timeoutMs: 500 }))).toEqual(['fetch-error'])
  })
})

describe('markup Google publishes as correct', () => {
  const errors = (node: Record<string, unknown>) =>
    validateHtml(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...node })}</script>`).findings.filter((f) => f.severity === 'error').map((f) => f.message)
  const offers = { '@type': 'Offer', price: '40', priceCurrency: 'GBP' }

  it('raises no error', () => {
    expect(errors({ '@type': 'ProductGroup', name: 'Coat', hasVariant: [{ '@type': 'Product', name: 'Green coat', offers }, { url: 'https://a.test/blue' }] })).toEqual([])
    expect(errors({ '@type': 'Quiz', hasPart: { '@type': 'Question', text: 'Q', acceptedAnswer: { '@type': 'Answer', text: 'A' } } })).toEqual([])
    expect(errors({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', position: 1, item: { '@type': 'Restaurant', name: 'Trattoria', url: 'https://a.test/t' } }] })).toEqual([])
    expect(errors({ '@type': 'Product', name: 'Grater', offers, review: { '@type': 'Review', author: { '@type': 'Person', name: 'Ada' }, positiveNotes: { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Sharp' }] } } })).toEqual([])
    expect(errors({ '@type': 'Dataset', name: 'D', description: 'D', mainEntity: { '@type': 'csvw:Table', 'csvw:tableSchema': { 'csvw:columns': [] } } })).toEqual([])
  })

  it('still holds the same types to the full rules on their own', () => {
    expect(errors({ '@type': 'ProductGroup' })).toHaveLength(1)
    expect(errors({ '@type': 'Restaurant', name: 'Trattoria' })).toHaveLength(1)
    expect(errors({ '@type': 'Product', name: 'x', review: { '@type': 'Review', author: { '@type': 'Person', name: 'Ada' } } })).toHaveLength(1)
    expect(errors({ '@type': 'schema.org/Product', name: 'x' })).toHaveLength(1)
  })
})

describe('a host that closes the connection after a large response', () => {
  it('reports the 404, and follows the redirect', async () => {
    const host = await closingHost()
    try {
      for (let i = 0; i < 5; i++) {
        const gone = await checkUrl(host.base + '/gone')
        expect(gone.fetchError).toBe('HTTP 404')
        const moved = await checkUrl(host.base + '/r')
        expect(moved.finalUrl).toBe(host.base + '/page')
        expect(moved.status).toBe(200)
      }
      await settle()
    } finally {
      host.stop()
    }
  })
})

describe('markup schema.org publishes as correct (1.3.2)', () => {
  const codes = (node: Record<string, unknown>): string[] =>
    validateBlock(JSON.stringify({ '@context': 'https://schema.org', ...node }), 0).findings.map((f) => f.code)
  const org = { '@type': 'Organization', name: 'Acme', url: 'https://a.test/' }

  it('takes a year or a year and month as a date', () => {
    expect(codes({ ...org, foundingDate: '1986' })).not.toContain('invalid-date')
    expect(codes({ ...org, foundingDate: '1986-05' })).not.toContain('partial-date')
    expect(codes({ ...org, foundingDate: '1986-13' })).toContain('invalid-date')
  })

  it('asks for the day where somebody acts on it', () => {
    expect(codes({ '@type': 'Event', name: 'Gig', startDate: '2026-12' })).toContain('partial-date')
    expect(codes({ '@type': 'Offer', price: '10', priceCurrency: 'GBP', priceValidUntil: '2027' })).toContain('partial-date')
  })

  it('lets a Role repeat the property it sits under', () => {
    const member = (extra: Record<string, unknown>) => codes({ '@type': 'MusicGroup', name: 'The Band', member: { '@type': 'OrganizationRole', ...extra } })
    expect(member({ member: { '@type': 'Person', name: 'Ann' } })).not.toContain('property-not-on-type')
    expect(member({ actor: { '@type': 'Person', name: 'Ann' } })).toContain('property-not-on-type')
  })

  it('needs no type on a breadcrumb item with an @id', () => {
    const item = (i: Record<string, unknown>) => codes({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, item: i }] })
    expect(item({ '@id': 'https://a.test/books', name: 'Books' })).not.toContain('missing-type')
    expect(item({ name: 'Books' })).toContain('missing-type')
  })
})

describe('markup found on 731 UK business home pages (1.3.3)', () => {
  const findings = (node: Record<string, unknown>) => validateBlock(JSON.stringify({ '@context': 'https://schema.org', ...node }), 0).findings
  const errors = (node: Record<string, unknown>): string[] => findings(node).filter((f) => f.severity === 'error').map((f) => f.code)
  const shop = { '@type': 'Store', name: 'Acme', address: { '@type': 'PostalAddress', streetAddress: '1 High Street' } }

  it('names a list written with numbered keys and still reads it', () => {
    const graph = { '@graph': { 1: { '@type': 'Product' }, 3: { '@type': 'WebSite', name: 'Acme', url: 'https://a.test/' } } }
    expect(errors(graph).filter((c) => c === 'numbered-list')).toHaveLength(1)
    expect(errors(graph)).toContain('missing-required')
    expect(errors({ ...shop, sameAs: { 1: 'https://x.test/a' } })).toContain('numbered-list')
    expect(errors(shop)).toEqual([])
  })

  it('warns about an address with no https: and does not fail on it', () => {
    const f = findings({ '@type': 'WebSite', name: 'Acme', url: 'https://a.test/', image: '//images.squarespace-cdn.com/a.png' })
    expect(f.filter((x) => x.severity === 'error')).toEqual([])
    expect(f.find((x) => x.code === 'protocol-relative-url')?.message).toContain('Squarespace')
    expect(errors({ ...shop, image: '/a.png' })).toContain('relative-url')
  })

  it('wants no price on the services a business lists', () => {
    const offer = { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'Repairs' } }
    expect(errors({ ...shop, makesOffer: [offer] })).toEqual([])
    expect(errors({ ...shop, hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Services', itemListElement: [offer] } })).toEqual([])
    expect(errors({ '@type': 'Product', name: 'Kettle', offers: { '@type': 'Offer' } })).toContain('missing-required')
  })

  it('wants no details of a business or site that is only named', () => {
    expect(errors({ '@type': 'WebPage', name: 'About', isPartOf: { '@type': 'WebSite', name: 'Acme' } })).toEqual([])
    expect(errors({ '@type': 'Product', name: 'Kettle', offers: { '@type': 'Offer', price: '5', priceCurrency: 'GBP', seller: { '@type': 'Store', name: 'Acme' } } })).toEqual([])
    expect(errors({ '@type': 'Store', name: 'Acme' })).toContain('missing-required')
  })
})

describe('a node joined to another by @id', () => {
  const author = { name: 'Ann', '@id': 'https://a.test/#ann' }
  const post = { '@type': 'Article', headline: 'A post', author }
  const person = { '@type': 'Person', '@id': 'https://a.test/#ann', name: 'Ann' }

  it('needs no @type where the page describes that @id, in the same block or another', () => {
    expect(codes(validateHtml(ld({ ...ctx, '@graph': [post, person] })))).not.toContain('missing-type')
    expect(codes(validateHtml(ld({ ...ctx, ...post }) + ld({ ...ctx, ...person })))).not.toContain('missing-type')
  })
  it('still needs one where nothing on the page does', () => {
    expect(codes(validateHtml(ld({ ...ctx, ...post })))).toContain('missing-type')
    expect(codes(validateHtml(ld({ ...ctx, '@graph': [{ ...post, author: { name: 'Ann' } }, person] })))).toContain('missing-type')
  })
  it('leaves required properties to the node that is described', () => {
    const shop = { '@type': 'Store', '@id': 'https://a.test/#shop', name: 'Acme', address: '1 High St' }
    const page = { '@type': 'WebPage', name: 'About', mainEntity: { '@type': 'Store', '@id': 'https://a.test/#shop' } }
    const errors = (r: ReturnType<typeof validateHtml>) => r.findings.filter((x) => x.severity === 'error')
    expect(errors(validateHtml(ld({ ...ctx, '@graph': [page, shop] })))).toEqual([])
    expect(errors(validateHtml(ld({ ...ctx, '@graph': [page] })))).not.toEqual([])
  })
  it('reads what one @id says in two blocks as one thing', () => {
    const shop = { '@type': 'Store', '@id': 'https://a.test/#shop' }
    const both = ld({ ...ctx, ...shop, name: 'Acme' }) + ld({ ...ctx, ...shop, address: '1 High St' })
    const missing = (html: string) => validateHtml(html).findings.filter((x) => x.code === 'missing-required')
    expect(missing(both)).toEqual([])
    expect(missing(ld({ ...ctx, ...shop, name: 'Acme' }))).toHaveLength(1)
    expect(missing(both.replace('#shop', '#other'))).not.toEqual([])
  })
  it('counts one @id written twice as one Organization, and two of them as two', () => {
    const org = { ...ctx, '@type': 'Organization', '@id': 'https://a.test/#org', name: 'Acme' }
    expect(codes(validateHtml(ld(org) + ld(org)))).not.toContain('duplicate-type')
    expect(codes(validateHtml(ld(org) + ld({ ...org, '@id': 'https://a.test/#two' })))).toContain('duplicate-type')
  })
})

describe('attributes that only end in the name we read', () => {
  it('leaves a script alone whose type is held back by a cookie banner', () => {
    const held = '<script data-alt-type="application/ld+json" type="text/plain">not json</script>'
    expect(codes(validateHtml(held))).toEqual(['no-structured-data'])
    expect(validateHtml(held + ld({ ...ctx, '@type': 'Thing', name: 'x' })).blocks).toHaveLength(1)
  })
  it('takes itemtype, not data-itemtype', () => {
    expect(codes(validateHtml('<div data-itemtype="https://schema.org/Product">x</div>'))).toEqual(['no-structured-data'])
  })
})
