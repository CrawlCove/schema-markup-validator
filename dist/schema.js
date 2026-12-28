/**
 * Schema.org / JSON-LD validator — the core, pure where it can be.
 *
 * Extracts every <script type="application/ld+json"> block from a page,
 * parses it (reporting the parser's own reason when it fails, because the
 * usual cause is a raw newline inside a string that nobody can see), flattens
 * @graph/arrays to nodes, and checks each node's type against the properties
 * Google's rich-result documentation requires and recommends. The same
 * required-property idea as the `schema-validity` check in the Crawl Cove
 * desktop crawler, extended with recommended properties and nested shapes
 * (FAQ questions, breadcrumb items, offers, ratings).
 *
 * Every type and property name is also checked against the schema.org
 * vocabulary (src/vocab.ts, built by scripts/build-vocab.mjs). A name it does
 * not define is a warning with the closest real name, never an error, so a
 * pipeline only fails on the provable mistakes: wrong casing of a known type,
 * a missing @context, a relative URL, a date that is not ISO 8601.
 */
import { withScheme } from './address.js';
import { domainsOf, isSchemaProperty, isSchemaType, properProperty, properType, propertiesOf, propertyNames, suggest, supersededBy, typeNames } from './vocabulary.js';
/**
 * Node's fetch sends `accept-language: *` when nothing is set, and some sites
 * cannot read it: rhs.org.uk answered 404 on every page, mozilla.org a redirect.
 * Search engines send no such header. fetch cannot leave it out, but it can be empty.
 */
const NO_LANGUAGE = '';
export const DEFAULT_OPTIONS = {
    timeoutMs: 10_000,
    userAgent: 'crawlcove-schema-validator/1.0 (+https://crawlcove.com/tools/schema-markup-generator)',
    fetch: globalThis.fetch
};
const MAX_BODY_BYTES = 3_000_000;
/**
 * Properties Google's rich-result docs list as required / recommended, per
 * type. "Required" here means Google will not show the rich result without
 * it; schema.org itself requires nothing. Subtypes inherit via PARENT below.
 * `a|b` means either property satisfies the requirement.
 *
 * aggregateRating and review are never RECOMMENDED: ratings can only come
 * from real customers, and a tool that nags for them pushes people towards
 * inventing some. They appear only where Google makes one REQUIRED, with a
 * message that says so.
 */
export const RULES = {
    // Google lists no required properties for Article or Organization.
    Article: { required: [], recommended: ['headline', 'image', 'author', 'datePublished', 'dateModified'] },
    Product: { required: ['name'], recommended: ['image', 'description', 'offers', 'brand', 'sku'] },
    // A group of variants needs only a name: each variant carries its own offers.
    ProductGroup: { required: ['name'], recommended: ['hasVariant', 'productGroupID', 'variesBy'] },
    Clip: { required: ['name', 'startOffset', 'url'], recommended: [] },
    Offer: { required: ['price', 'priceCurrency'], recommended: ['availability', 'url', 'priceValidUntil'] },
    AggregateOffer: { required: ['lowPrice', 'priceCurrency'], recommended: ['highPrice', 'offerCount'] },
    AggregateRating: { required: ['ratingValue', 'ratingCount|reviewCount'], recommended: ['bestRating'] },
    Review: { required: ['author', 'reviewRating'], recommended: ['itemReviewed', 'datePublished', 'reviewBody'] },
    Rating: { required: ['ratingValue'], recommended: ['bestRating', 'worstRating'] },
    BreadcrumbList: { required: ['itemListElement'], recommended: [] },
    ListItem: { required: ['position'], recommended: ['name', 'item'] },
    FAQPage: { required: ['mainEntity'], recommended: [] },
    Question: { required: ['name', 'acceptedAnswer'], recommended: [] },
    Answer: { required: ['text'], recommended: [] },
    HowTo: { required: ['name', 'step'], recommended: ['image', 'totalTime', 'estimatedCost', 'supply', 'tool'] },
    HowToStep: { required: ['text'], recommended: ['name', 'image', 'url'] },
    Organization: { required: [], recommended: ['name', 'url', 'logo', 'sameAs', 'contactPoint'] },
    LocalBusiness: { required: ['name', 'address'], recommended: ['telephone', 'openingHoursSpecification', 'geo', 'url', 'image', 'priceRange'] },
    // Google marks no PostalAddress sub-property required for LocalBusiness or
    // Event ("include as many properties as possible"); JobPosting is the one
    // type whose address must carry addressCountry. Both are shape checks in
    // validateNode, keyed on the top-level type that owns the address.
    PostalAddress: { required: [], recommended: ['streetAddress', 'addressLocality', 'postalCode', 'addressRegion', 'addressCountry'] },
    Person: { required: ['name'], recommended: ['url', 'sameAs', 'jobTitle'] },
    // No recommended properties: the only one Google ever asked for on WebSite
    // was potentialAction (SearchAction) for the sitelinks search box, and Google
    // retired that feature in November 2024 and removed its documentation. The
    // markup is harmless but earns nothing, so we no longer suggest adding it.
    WebSite: { required: ['name', 'url'], recommended: [] },
    WebPage: { required: [], recommended: ['name', 'url'] },
    Event: { required: ['name', 'startDate', 'location'], recommended: ['endDate', 'image', 'description', 'offers', 'performer', 'organizer', 'eventStatus', 'eventAttendanceMode'] },
    Recipe: { required: ['name', 'image'], recommended: ['author', 'datePublished', 'description', 'prepTime', 'cookTime', 'totalTime', 'recipeYield', 'recipeIngredient', 'recipeInstructions', 'nutrition'] },
    // jobLocation is required unless the job is fully remote (jobLocationType
    // TELECOMMUTE + applicantLocationRequirements): a shape check in validateNode.
    JobPosting: { required: ['title', 'description', 'datePosted', 'hiringOrganization'], recommended: ['validThrough', 'baseSalary', 'employmentType', 'identifier'] },
    VideoObject: { required: ['name', 'thumbnailUrl', 'uploadDate'], recommended: ['description', 'duration', 'contentUrl', 'embedUrl'] },
    SoftwareApplication: { required: ['name', 'offers', 'aggregateRating|review'], recommended: ['applicationCategory', 'operatingSystem', 'image'] },
    Course: { required: ['name', 'description', 'provider'], recommended: [] },
    Dataset: { required: ['name', 'description'], recommended: ['url', 'license', 'creator'] },
    // contentUrl is only required for the image-metadata rich result; a nested logo/image needs only url.
    ImageObject: { required: ['url|contentUrl'], recommended: ['license', 'creator', 'creditText'] },
    ItemList: { required: ['itemListElement'], recommended: [] },
    Book: { required: ['name', 'author'], recommended: ['isbn', 'image'] },
    Movie: { required: ['name', 'image'], recommended: ['dateCreated', 'director'] }
};
/** Subtype → the type whose rules apply. Only the common cases are listed; an unlisted subtype is not checked. */
export const PARENT = {
    BlogPosting: 'Article', NewsArticle: 'Article', TechArticle: 'Article', ScholarlyArticle: 'Article', Report: 'Article',
    Corporation: 'Organization', NGO: 'Organization', EducationalOrganization: 'Organization', GovernmentOrganization: 'Organization', SportsOrganization: 'Organization',
    Restaurant: 'LocalBusiness', Store: 'LocalBusiness', Dentist: 'LocalBusiness', Hotel: 'LocalBusiness', LodgingBusiness: 'LocalBusiness', MedicalBusiness: 'LocalBusiness', LegalService: 'LocalBusiness', ProfessionalService: 'LocalBusiness', Plumber: 'LocalBusiness', Electrician: 'LocalBusiness', HomeAndConstructionBusiness: 'LocalBusiness', AutoRepair: 'LocalBusiness', BeautySalon: 'LocalBusiness', HairSalon: 'LocalBusiness', RealEstateAgent: 'LocalBusiness', TravelAgency: 'LocalBusiness', FoodEstablishment: 'LocalBusiness', CafeOrCoffeeShop: 'LocalBusiness', Bakery: 'LocalBusiness', BarOrPub: 'LocalBusiness', Physician: 'LocalBusiness', HealthAndBeautyBusiness: 'LocalBusiness', FinancialService: 'LocalBusiness', AccountingService: 'LocalBusiness', InsuranceAgency: 'LocalBusiness', Attorney: 'LocalBusiness', Notary: 'LocalBusiness', SportsActivityLocation: 'LocalBusiness', ExerciseGym: 'LocalBusiness', ChildCare: 'LocalBusiness', DryCleaningOrLaundry: 'LocalBusiness', Florist: 'LocalBusiness', PetStore: 'LocalBusiness', Pharmacy: 'LocalBusiness', ShoppingCenter: 'LocalBusiness', TouristInformationCenter: 'LocalBusiness',
    MusicEvent: 'Event', SportsEvent: 'Event', BusinessEvent: 'Event', EducationEvent: 'Event', Festival: 'Event', TheaterEvent: 'Event', ExhibitionEvent: 'Event', SocialEvent: 'Event', ComedyEvent: 'Event', DanceEvent: 'Event', ScreeningEvent: 'Event', SaleEvent: 'Event', LiteraryEvent: 'Event', ChildrensEvent: 'Event', FoodEvent: 'Event', PublicationEvent: 'Event',
    MobileApplication: 'SoftwareApplication', WebApplication: 'SoftwareApplication', VideoGame: 'SoftwareApplication',
    AboutPage: 'WebPage', ContactPage: 'WebPage', CollectionPage: 'WebPage', ProfilePage: 'WebPage', SearchResultsPage: 'WebPage', ItemPage: 'WebPage', CheckoutPage: 'WebPage', QAPage: 'WebPage', MedicalWebPage: 'WebPage',
    IndividualProduct: 'Product', ProductModel: 'Product', Vehicle: 'Product', Car: 'Product',
    HowToSection: 'HowToStep', HowToDirection: 'HowToStep',
    Service: 'Organization'
};
/** Every type this tool knows by name — used only to catch wrong casing, never to reject the unknown. */
const KNOWN_TYPES = new Set([
    ...Object.keys(RULES), ...Object.keys(PARENT),
    'Thing', 'CreativeWork', 'Place', 'ContactPoint', 'GeoCoordinates', 'OpeningHoursSpecification', 'SearchAction', 'EntryPoint',
    'PropertyValue', 'Brand', 'MonetaryAmount', 'QuantitativeValue', 'NutritionInformation', 'Comment', 'Audience', 'Country', 'City',
    'DefinedTerm', 'MediaObject', 'AudioObject', 'PodcastEpisode', 'MusicRecording', 'MusicAlbum', 'MusicGroup', 'Photograph', 'Painting',
    'CollectionPage', 'SiteNavigationElement', 'WPHeader', 'WPFooter', 'WPSideBar', 'Table', 'Duration', 'Language', 'Occupation',
    'ReadAction', 'ViewAction', 'BuyAction', 'OrderAction', 'ReserveAction', 'VirtualLocation', 'EventStatusType', 'ItemAvailability',
    'Speakable', 'SpeakableSpecification', 'ClaimReview', 'Claim', 'MedicalCondition', 'Drug', 'Hospital', 'Airline', 'Flight'
]);
const KNOWN_LOWER = new Map([...KNOWN_TYPES].map((t) => [t.toLowerCase(), t]));
/** Properties whose string values must be ISO 8601 dates or date-times. */
const DATE_PROPS = new Set(['datePublished', 'dateModified', 'dateCreated', 'startDate', 'endDate', 'uploadDate', 'datePosted', 'validThrough', 'priceValidUntil', 'expires', 'foundingDate', 'birthDate']);
/** Properties whose string values should be absolute URLs. */
const URL_PROPS = new Set(['url', 'image', 'logo', 'contentUrl', 'thumbnailUrl', 'embedUrl', 'sameAs', 'item', '@id', 'mainEntityOfPage', 'target']);
/** Properties whose string values should be ISO 8601 durations. */
const DURATION_PROPS = new Set(['duration', 'prepTime', 'cookTime', 'totalTime', 'performTime']);
/** A year, or a year and a month, is ISO 8601 too: "foundingDate": "1986". */
const PARTIAL_DATE = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
const DAY_PROPS = new Set(['uploadDate', 'datePosted', 'validThrough', 'validFrom', 'priceValidUntil', 'expires', 'availabilityStarts', 'availabilityEnds', 'previousStartDate']);
/** Dates somebody acts on: an event in "2026" is no use, a company founded in 1986 is fine. */
function needsTheDay(key, types) {
    const rules = types.map((t) => ruleFor(t)?.via);
    return DAY_PROPS.has(key)
        || (['startDate', 'endDate'].includes(key) && rules.includes('Event'))
        || (['datePublished', 'dateModified'].includes(key) && rules.includes('Article'));
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const ISO_DURATION = /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/;
export function isNode(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function hasValue(node, key) {
    if (!(key in node))
        return false;
    const v = node[key];
    if (v === null || v === undefined)
        return false;
    if (typeof v === 'string')
        return v.trim() !== '';
    if (Array.isArray(v))
        return v.length > 0;
    return true;
}
export function typesOf(node) {
    const raw = node['@type'];
    if (typeof raw === 'string')
        return [raw];
    if (Array.isArray(raw))
        return raw.filter((t) => typeof t === 'string');
    return [];
}
/** The `<script type="application/ld+json">` bodies in document order. Pure. */
export function extractJsonLdBlocks(html) {
    const out = [];
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const attrs = m[1];
        // Not the type inside data-alt-type="application/ld+json", which a cookie banner puts on its script.
        const type = /(?:^|[\s"'/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
        // ASP.NET writes the plus sign as an entity: application/ld&#x2B;json.
        const t = (type?.[1] ?? type?.[2] ?? type?.[3] ?? '').replace(/&#x2b;|&#43;|&plus;/gi, '+').trim().toLowerCase();
        if (t !== 'application/ld+json')
            continue;
        out.push(m[2].trim());
    }
    return out;
}
/** Distinct microdata itemtype values, so "no JSON-LD" is not mistaken for "no structured data". Pure. */
export function extractMicrodataTypes(html) {
    const out = new Set();
    for (const tag of html.match(/<[a-z][^>]*\bitemscope\b[^>]*>/gi) ?? []) {
        const m = /[\s"'/]itemtype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
        const v = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
        if (v)
            for (const t of v.split(/\s+/))
                out.add(t.replace(/^https?:\/\/schema\.org\//i, ''));
    }
    return [...out];
}
function parseFailureReason(err) {
    const raw = err instanceof Error ? err.message : '';
    const one = raw.replace(/\s+/g, ' ').trim();
    if (one === '')
        return 'not valid JSON';
    return one.length > 160 ? `${one.slice(0, 160)}…` : one;
}
function contextOf(parsed) {
    const top = Array.isArray(parsed) ? parsed.find(isNode) : parsed;
    if (!isNode(top))
        return null;
    const c = top['@context'];
    if (typeof c === 'string')
        return c;
    if (Array.isArray(c)) {
        const s = c.find((x) => typeof x === 'string');
        return typeof s === 'string' ? s : c.length > 0 ? '(object)' : null;
    }
    if (isNode(c))
        return typeof c['@vocab'] === 'string' ? c['@vocab'] : '(object)';
    return null;
}
/**
 * Is this object a list that went out with numbers for keys, {"1": {}, "2": {}}?
 * PHP writes one when an array's keys have a gap.
 */
function isNumbered(value) {
    if (!isNode(value))
        return false;
    const keys = Object.keys(value);
    return keys.length > 0 && keys.every((k) => /^\d+$/.test(k));
}
const asItems = (value) => (Array.isArray(value) ? value : isNumbered(value) ? Object.values(value) : [value]);
/** Where the numbered lists sit, as paths. */
function numberedLists(value, path = '') {
    if (typeof value !== 'object' || value === null)
        return [];
    const numbered = isNumbered(value);
    const inList = numbered || Array.isArray(value);
    return [
        ...(numbered ? [path || '(top level)'] : []),
        ...Object.entries(value).flatMap(([k, v]) => numberedLists(v, inList ? `${path}[${k}]` : path ? `${path}.${k}` : k))
    ];
}
/** Properties that name a business without describing it, so its address is not owed there. */
const MENTIONS = new Set(['seller', 'offeredBy', 'publisher', 'provider', 'author', 'creator', 'copyrightHolder', 'brand', 'manufacturer', 'worksFor', 'memberOf', 'parentOrganization', 'sourceOrganization']);
/** Flatten a parsed block to its content nodes (through arrays and @graph). Pure. */
export function nodesOf(parsed) {
    const nodes = [];
    const collect = (value) => {
        if (Array.isArray(value) || isNumbered(value)) {
            for (const item of asItems(value))
                collect(item);
            return;
        }
        if (!isNode(value))
            return;
        const graph = value['@graph'];
        if (Array.isArray(graph) || isNumbered(graph)) {
            for (const item of asItems(graph))
                collect(item);
            return;
        }
        nodes.push(value);
    };
    collect(parsed);
    return nodes;
}
function ruleFor(type) {
    if (RULES[type])
        return { rule: RULES[type], via: type };
    const parent = PARENT[type];
    if (parent && RULES[parent])
        return { rule: RULES[parent], via: parent };
    return null;
}
const orList = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);
/**
 * Property names checked against the schema.org vocabulary: a typo or a
 * wrong case is a property nothing reads, and a real property on the wrong
 * type is outside what schema.org defines for it. Warnings, never errors.
 */
function vocabularyChecks(node, types, path, block, into, under = null) {
    const schemaTypes = types.map((t) => (isSchemaType(t) ? t : properType(t))).filter((t) => typeof t === 'string');
    if (schemaTypes.length === 0)
        return;
    const allowed = new Set();
    for (const t of schemaTypes)
        for (const p of propertiesOf(t))
            allowed.add(p);
    const typeList = schemaTypes.join(' or ');
    for (const key of Object.keys(node)) {
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key))
            continue; // @keywords, prefixed (og:title) or IRI keys
        const at = path ? `${path}.${key}` : key;
        const annotation = /^(.+)-(input|output)$/.exec(key);
        if (annotation && isSchemaProperty(annotation[1]))
            continue; // an action annotation such as query-input
        if (['id', 'type', 'context', 'graph'].includes(key)) {
            into.push({ code: 'unknown-property', severity: 'warning', block, type: schemaTypes[0], message: `${at}: "${key}" is not a schema.org property. JSON-LD keywords start with an @ sign: did you mean "@${key}"?` });
            continue;
        }
        if (key === under && schemaTypes.some((t) => t.endsWith('Role')))
            continue; // a Role repeats the property it sits under (schema.org/Role)
        if (allowed.has(key)) {
            const by = supersededBy(key);
            if (by)
                into.push({ code: 'superseded-term', severity: 'warning', block, type: schemaTypes[0], message: `${at}: schema.org has replaced "${key}" with "${by}"; use "${by}" in new markup.` });
            continue;
        }
        if (isSchemaProperty(key)) {
            const on = domainsOf(key).slice(0, 4);
            into.push({ code: 'property-not-on-type', severity: 'warning', block, type: schemaTypes[0], message: `${at}: "${key}" is a schema.org property, but not one of ${typeList}'s${on.length ? `: schema.org defines it on ${orList(on)}` : ''}. Move it to the object it belongs on, or check the @type.` });
            continue;
        }
        const proper = properProperty(key);
        if (proper) {
            into.push({ code: 'property-case', severity: 'warning', block, type: schemaTypes[0], message: `${at}: property names are case-sensitive; "${key}" is read as an unknown property, not "${proper}".` });
            continue;
        }
        const guess = suggest(key, allowed);
        const far = guess ? undefined : suggest(key, propertyNames());
        const hint = guess ? ` Did you mean "${guess}"?` : far ? ` Did you mean "${far}"? schema.org defines that on ${orList(domainsOf(far).slice(0, 4))}, not on ${typeList}.` : '';
        into.push({ code: 'unknown-property', severity: 'warning', block, type: schemaTypes[0], message: `${at}: "${key}" is not a schema.org property, so nothing that reads schema.org knows what it means.${hint}` });
    }
}
/** True when a block's @context maps its own terms (an object with more than @vocab, @language or @base). */
function definesTerms(parsed) {
    for (const o of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!isNode(o))
            continue;
        const ctx = o['@context'];
        for (const c of Array.isArray(ctx) ? ctx : [ctx]) {
            if (isNode(c) && Object.keys(c).some((k) => !['@vocab', '@language', '@base'].includes(k)))
                return true;
        }
    }
    return false;
}
/** Validate one node and, recursively, the nodes nested in its properties. Pure. */
function numberOf(value) {
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : null;
    return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : null;
}
/**
 * A rating Google cannot show: no reviews behind it (shop templates print
 * ratingValue 0 and reviewCount 0 on unreviewed products), or a value outside
 * its scale. Google assumes 1 to 5 where worstRating or bestRating is missing.
 */
function ratingChecks(node, types, label, block, into) {
    const type = types.includes('AggregateRating') ? 'AggregateRating' : 'Rating';
    if (type === 'AggregateRating') {
        const zero = ['ratingCount', 'reviewCount'].find((key) => numberOf(node[key]) === 0);
        if (zero) {
            into.push({ code: 'rating-no-reviews', severity: 'error', block, type, message: `${label}: ${zero} is 0, so there is no average rating for Google to show. Leave aggregateRating out until there is at least one genuine review.` });
            return;
        }
    }
    const value = numberOf(node.ratingValue);
    if (value === null)
        return;
    const worst = numberOf(node.worstRating) ?? 1;
    const best = numberOf(node.bestRating) ?? 5;
    if (value < worst || value > best)
        into.push({ code: 'rating-out-of-range', severity: 'error', block, type, message: `${label}: ratingValue ${value} is outside its ${worst} to ${best} scale (Google assumes 1 to 5 where worstRating or bestRating is missing).` });
}
function validateNode(node, block, path, into, depth = 0, ownerIn = null, under = null, vocab = true, described = new Map()) {
    if (depth > 8)
        return;
    const types = typesOf(node);
    const label = path || '(top level)';
    // Google's review-snippet rules ask only for itemReviewed.name: the thing
    // being reviewed is named, not described, so a LocalBusiness there needs no
    // address and a Book no author.
    const nameOnly = under === 'itemReviewed';
    // The rule type of the top-level node this one sits inside (JobPosting,
    // LocalBusiness, Event…): nested shapes such as PostalAddress are judged by
    // what Google asks of the entity they belong to, not in isolation.
    const owner = depth === 0 ? (types.map((t) => ruleFor(t)?.via).find((v) => typeof v === 'string') ?? types[0] ?? null) : ownerIn;
    // Google's own form for a product variant that has its own page: just its URL.
    const keys = Object.keys(node).filter((k) => !k.startsWith('@'));
    if (keys.includes('url') && keys.every((k) => k === 'url' || k === 'isVariantOf') && (under === 'hasVariant' || keys.includes('isVariantOf')))
        return;
    // A property from another vocabulary ("csvw:tableSchema") is not schema.org's to judge.
    if (under !== null && /^(?!schema:)[a-z][\w-]*:/i.test(under))
        return;
    // {"@id": "#ann", "name": "Ann"}, as Yoast and Rank Math write an author: JSON-LD joins it to
    // the node with that @id, so its type and required properties are judged there, not here.
    const elsewhere = typeof node['@id'] === 'string' ? described.get(node['@id']) : undefined;
    const pointer = depth > 0 && elsewhere !== undefined;
    // A bare reference {"@id": "..."} is a pointer, not a node — nothing to validate.
    if (types.length === 0 && !pointer) {
        // A breadcrumb's item given as an @id with a name, as in schema.org's own example, needs no type either.
        if (!('@id' in node && (Object.keys(node).length === 1 || under === 'item'))) {
            into.push({ code: 'missing-type', severity: depth === 0 ? 'error' : 'warning', block, message: `${label}: node has no @type, so search engines cannot tell what it describes.` });
        }
    }
    for (const t of types) {
        if (/^(?!schema:|https?:)[a-z][\w-]*:[A-Za-z]/i.test(t))
            continue; // "csvw:Table": a type from another vocabulary
        if (!/^[A-Za-z][A-Za-z0-9]*$/.test(t)) {
            into.push({ code: 'malformed-type', severity: 'error', block, type: t, message: `${label}: @type "${t}" is not a bare schema.org type name (no URL, spaces or punctuation).` });
            continue;
        }
        if (!KNOWN_TYPES.has(t) && !isSchemaType(t)) {
            const proper = KNOWN_LOWER.get(t.toLowerCase()) ?? properType(t);
            if (proper)
                into.push({ code: 'type-case', severity: 'error', block, type: t, message: `${label}: @type "${t}" is not a schema.org type; types are case-sensitive and you probably mean "${proper}".` });
            else if (/^[a-z]/.test(t))
                into.push({ code: 'type-case', severity: 'error', block, type: t, message: `${label}: @type "${t}" starts with a lower-case letter; schema.org types are CapitalCase.` });
            else if (vocab) {
                const guess = suggest(t, typeNames());
                into.push({ code: 'unknown-type', severity: 'warning', block, type: t, message: `${label}: @type "${t}" is not a schema.org type, so nothing that reads schema.org can tell what this node is.${guess ? ` Did you mean "${guess}"?` : ''}` });
            }
            continue;
        }
        const replacedBy = vocab ? supersededBy(t) : undefined;
        if (replacedBy)
            into.push({ code: 'superseded-term', severity: 'warning', block, type: t, message: `${label}: schema.org has replaced the type ${t} with ${replacedBy}; use ${replacedBy} in new markup.` });
        const r = ruleFor(t);
        if (r === null)
            continue;
        let required = nameOnly ? r.rule.required.filter((x) => x === 'name') : r.rule.required;
        // Places where Google's own examples leave out what the type needs elsewhere.
        if (owner === 'ItemList' && (under === 'item' || under === 'itemListElement') && ['Event', 'LocalBusiness', 'Product'].includes(r.via))
            required = ['name']; // a list page: the details live on the page it links to
        else if (owner === 'Quiz' && r.via === 'Question')
            required = ['acceptedAnswer']; // a flashcard, not an FAQ
        else if (r.via === 'Review' && (hasValue(node, 'positiveNotes') || hasValue(node, 'negativeNotes')))
            required = required.filter((x) => x !== 'reviewRating'); // pros and cons need no score
        else if ((r.via === 'Offer' || r.via === 'AggregateOffer') && under !== null && ['makesOffer', 'itemListElement', 'itemOffered'].includes(under))
            required = []; // services a business lists feed no rich result
        else if (r.via === 'ListItem' && (under === 'nextItem' || under === 'previousItem'))
            required = [];
        else if (r.via === 'WebSite' && under === 'isPartOf')
            required = []; // the site a page belongs to, only mentioned
        else if (r.via === 'LocalBusiness' && under !== null && MENTIONS.has(under))
            required = required.filter((x) => x === 'name');
        if (pointer)
            required = [];
        for (const p of required) {
            const alts = p.split('|');
            if (!alts.some((a) => hasValue(node, a) || elsewhere?.has(a))) {
                // Ratings and reviews can only come from real users: an invented
                // aggregateRating is a policy violation, not a fix, so say so rather
                // than let CI pressure someone into fabricating one.
                const tail = alts.includes('aggregateRating') ? ' Only add one built from genuine ratings or reviews you actually hold; until then this error simply means the page is not eligible for that rich result.' : '';
                into.push({ code: 'missing-required', severity: 'error', block, type: t, message: `${label}: ${t} is missing ${alts.map((a) => `"${a}"`).join(' or ')}, which Google requires${r.via !== t ? ` (rule for ${r.via})` : ''} before it shows a rich result.${tail}` });
            }
        }
        // Recommended properties are only judged on top-level nodes: an author's
        // Person or a breadcrumb's last ListItem is not the entity Google is
        // building a rich result for, and warning about its sameAs is noise.
        if (depth === 0)
            for (const p of r.rule.recommended) {
                if (!p.split('|').some((a) => hasValue(node, a) || elsewhere?.has(a)))
                    into.push({ code: 'missing-recommended', severity: 'warning', block, type: t, message: `${label}: ${t} has no "${p}" (recommended by Google; more properties, more rich-result features).` });
            }
    }
    for (const [key, value] of Object.entries(node)) {
        if (key.startsWith('@')) {
            if (key === '@id' && typeof value === 'string' && value !== '' && !/^(https?:\/\/|#|_:)/i.test(value) && !value.startsWith('/')) {
                into.push({ code: 'relative-url', severity: 'warning', block, message: `${label}: @id "${value}" is not an absolute IRI; use the page URL plus a fragment (https://…/#organization).` });
            }
            continue;
        }
        const childPath = path ? `${path}.${key}` : key;
        for (const v of asItems(value)) {
            if (isNode(v)) {
                validateNode(v, block, childPath, into, depth + 1, owner, key, vocab, described);
                continue;
            }
            if (typeof v !== 'string')
                continue;
            if (v.trim() === '')
                into.push({ code: 'empty-value', severity: 'warning', block, message: `${childPath}: is an empty string; drop the property or fill it in.` });
            else if (DATE_PROPS.has(key) && PARTIAL_DATE.test(v.trim())) {
                if (needsTheDay(key, types))
                    into.push({ code: 'partial-date', severity: 'warning', block, message: `${childPath}: "${v}" is a valid date with no day; write it in full (2026-09-29).` });
            }
            else if (DATE_PROPS.has(key) && !ISO_DATE.test(v.trim()))
                into.push({ code: 'invalid-date', severity: 'error', block, message: `${childPath}: "${v}" is not an ISO 8601 date (2026-09-29 or 2026-09-29T14:30:00+01:00).` });
            else if (DURATION_PROPS.has(key) && !ISO_DURATION.test(v.trim()))
                into.push({ code: 'invalid-duration', severity: 'error', block, message: `${childPath}: "${v}" is not an ISO 8601 duration (PT30M, PT1H15M).` });
            else if (URL_PROPS.has(key) && !/^https?:\/\//i.test(v.trim()) && !/^(mailto:|tel:)/i.test(v.trim())) {
                if (key === 'item' && isNode(node) && typesOf(node).includes('ListItem') && v.trim().startsWith('/') && !v.trim().startsWith('//'))
                    into.push({ code: 'relative-url', severity: 'error', block, message: `${childPath}: "${v}" is relative; breadcrumb items must be absolute URLs.` });
                else if (v.trim().startsWith('//'))
                    into.push({ code: 'protocol-relative-url', severity: 'warning', block, message: `${childPath}: "${v}" has no https: in front. It resolves on the page itself and nowhere else.${v.trim().startsWith('//images.squarespace-cdn.com/') ? ' Squarespace writes this line itself.' : ''}` });
                else if (/^\//.test(v.trim()) || /^(www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(v.trim()))
                    into.push({ code: 'relative-url', severity: 'error', block, message: `${childPath}: "${v}" is not an absolute URL; include the scheme and host.` });
            }
        }
    }
    if (vocab)
        vocabularyChecks(node, types, path, block, into, under);
    if (types.includes('AggregateRating') || types.includes('Rating'))
        ratingChecks(node, types, label, block, into);
    // Shape checks that need the parent: an FAQ with no Question children, a breadcrumb with no positions.
    if (types.includes('JobPosting')) {
        // Google: "The jobLocation property isn't required if applicantLocationRequirements
        // is present", and a fully remote job "must use jobLocationType" (TELECOMMUTE).
        const hasLocation = hasValue(node, 'jobLocation');
        const hasApplicantLocation = hasValue(node, 'applicantLocationRequirements');
        const locationType = typeof node.jobLocationType === 'string' ? node.jobLocationType.trim() : '';
        if (!hasLocation && !hasApplicantLocation)
            into.push({ code: 'missing-required', severity: 'error', block, type: 'JobPosting', message: `${label}: JobPosting is missing "jobLocation", which Google requires before it shows a rich result, unless the job is fully remote (then set "jobLocationType": "TELECOMMUTE" and "applicantLocationRequirements" instead).` });
        else if (!hasLocation && locationType !== 'TELECOMMUTE')
            into.push({ code: 'missing-required', severity: 'error', block, type: 'JobPosting', message: `${label}: JobPosting has "applicantLocationRequirements" but no "jobLocation", so it is a remote job and Google requires "jobLocationType": "TELECOMMUTE".` });
    }
    if (types.includes('PostalAddress') && depth > 0) {
        if (owner === 'JobPosting') {
            if (!hasValue(node, 'addressCountry'))
                into.push({ code: 'missing-required', severity: 'error', block, type: 'PostalAddress', message: `${label}: a JobPosting address must include "addressCountry" (Google requires it; street, locality, region and postcode are recommended).` });
        }
        else if (!hasValue(node, 'streetAddress') && !hasValue(node, 'addressLocality')) {
            into.push({ code: 'thin-address', severity: 'warning', block, type: 'PostalAddress', message: `${label}: address has neither "streetAddress" nor "addressLocality"; Google asks for as full an address as possible.` });
        }
    }
    if (types.includes('FAQPage')) {
        const qs = (Array.isArray(node.mainEntity) ? node.mainEntity : [node.mainEntity]).filter(isNode);
        if (hasValue(node, 'mainEntity') && qs.some((q) => !typesOf(q).includes('Question')))
            into.push({ code: 'wrong-nested-type', severity: 'error', block, type: 'FAQPage', message: `${label}: every mainEntity of an FAQPage must be a Question with an acceptedAnswer.` });
    }
    if (types.includes('BreadcrumbList')) {
        const items = (Array.isArray(node.itemListElement) ? node.itemListElement : [node.itemListElement]).filter(isNode);
        const positions = items.map((i) => Number(i.position)).filter((n) => Number.isFinite(n));
        if (items.length > 0 && positions.length === items.length) {
            const sorted = [...positions].sort((a, b) => a - b);
            if (sorted.some((p, i) => p !== i + 1))
                into.push({ code: 'breadcrumb-positions', severity: 'warning', block, type: 'BreadcrumbList', message: `${label}: ListItem positions should run 1, 2, 3 with no gaps (found ${positions.join(', ')}). Google counts position 1 as the start of the trail.` });
        }
        items.forEach((i, idx) => {
            const last = idx === items.length - 1;
            const named = hasValue(i, 'name') || (isNode(i.item) && hasValue(i.item, 'name'));
            if (!named)
                into.push({ code: 'missing-required', severity: 'error', block, type: 'ListItem', message: `${label}.itemListElement[${idx}]: breadcrumb item has no name (set "name", or "item" as an object with a "name").` });
            if (!last && !hasValue(i, 'item'))
                into.push({ code: 'missing-required', severity: 'error', block, type: 'ListItem', message: `${label}.itemListElement[${idx}]: every breadcrumb item except the last needs an "item" URL.` });
        });
    }
}
/** Adds the typed nodes a block writes out, with the properties that have a value. */
function describe(parsed, into) {
    for (const n of nodesOf(parsed)) {
        const id = n['@id'];
        if (typeof id !== 'string' || typesOf(n).length === 0)
            continue;
        const has = into.get(id) ?? new Set();
        for (const key of Object.keys(n))
            if (hasValue(n, key))
                has.add(key);
        into.set(id, has);
    }
}
/** Validate one JSON-LD block. `described` holds the @ids the page's other blocks describe. Pure. */
export function validateBlock(text, index, described = new Map()) {
    const findings = [];
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch (e) {
        const reason = parseFailureReason(e);
        findings.push({ code: 'invalid-json', severity: 'error', block: index, message: `Block ${index + 1} is not valid JSON: ${reason}.${/control character/i.test(reason) ? ' Usually a raw line break inside a string value.' : ''}` });
        return { report: { index, parsed: false, parseError: reason, context: null, types: [], nodes: 0 }, findings };
    }
    const context = contextOf(parsed);
    if (context === null)
        findings.push({ code: 'missing-context', severity: 'error', block: index, message: `Block ${index + 1} has no @context; add "@context": "https://schema.org".` });
    else if (context !== '(object)' && !/^https?:\/\/schema\.org\/?$/i.test(context))
        findings.push({ code: 'wrong-context', severity: 'warning', block: index, message: `Block ${index + 1} @context is "${context}", not https://schema.org.` });
    for (const where of numberedLists(parsed).slice(0, 10))
        findings.push({ code: 'numbered-list', severity: 'error', block: index, message: `${where}: is an object with numbered keys, {"1": {…}, "2": {…}}, where a list belongs. Write [{…}, {…}]; in PHP, put array_values() round the array.` });
    // Names are only judged against schema.org when the block means schema.org.
    const vocab = !(context !== null && !/schema\.org/i.test(context)) && !definesTerms(parsed);
    const nodes = nodesOf(parsed);
    const ids = new Map([...described].map(([id, has]) => [id, new Set(has)]));
    describe(parsed, ids);
    if (nodes.length === 0)
        findings.push({ code: 'empty-block', severity: 'warning', block: index, message: `Block ${index + 1} parses but contains no nodes.` });
    const types = [];
    nodes.forEach((n) => {
        types.push(...typesOf(n));
        validateNode(n, index, '', findings, 0, null, null, vocab, ids);
    });
    return { report: { index, parsed: true, context, types, nodes: nodes.length }, findings };
}
/** The names in a breadcrumb trail, in order. */
function trailOf(node) {
    const items = (Array.isArray(node.itemListElement) ? node.itemListElement : [node.itemListElement]).filter(isNode);
    const names = items.map((i) => i.name ?? (isNode(i.item) ? i.item.name : undefined)).map((n) => (typeof n === 'string' ? n.trim().toLowerCase() : ''));
    return names.some((n) => n !== '') ? names.join(' > ') : '';
}
/** Validate a whole HTML document's structured data. Pure. Pass its address if it has one: some rules hold on a home page only. */
export function validateHtml(html, url) {
    const raw = extractJsonLdBlocks(html);
    const microdataTypes = extractMicrodataTypes(html);
    const blocks = [];
    const findings = [];
    const described = new Map();
    const declared = [];
    const trails = new Map();
    for (const text of raw) {
        try {
            const parsed = JSON.parse(text);
            describe(parsed, described);
            for (const n of nodesOf(parsed)) {
                const types = typesOf(n);
                const trail = types.includes('BreadcrumbList') ? trailOf(n) : '';
                if (trail !== '')
                    trails.set(trail, (trails.get(trail) ?? 0) + 1);
                declared.push({ id: n['@id'], types });
            }
        }
        catch {
            // validateBlock reports the block that does not parse
        }
    }
    raw.forEach((text, i) => {
        const r = validateBlock(text, i, described);
        blocks.push(r.report);
        findings.push(...r.findings);
    });
    if (raw.length === 0) {
        if (microdataTypes.length > 0)
            findings.push({ code: 'microdata-only', severity: 'warning', message: `No JSON-LD; structured data is microdata only (${microdataTypes.slice(0, 5).join(', ')}). Google prefers JSON-LD and this tool validates only JSON-LD.` });
        else
            findings.push({ code: 'no-structured-data', severity: 'warning', message: 'No JSON-LD blocks and no microdata found on this page.' });
    }
    // Google: "you can specify multiple breadcrumb trails for a single page". Only the same trail twice is a mistake.
    const repeated = Math.max(0, ...trails.values());
    if (repeated > 1)
        findings.push({ code: 'duplicate-type', severity: 'warning', type: 'BreadcrumbList', message: `The same breadcrumb trail is declared ${repeated} times on one page; one is enough.` });
    for (const t of ['FAQPage', 'WebSite', 'Organization']) {
        // Two nodes with one @id are one entity written in two places.
        const of = declared.filter((d) => d.types.includes(t));
        const times = of.filter((d, i) => typeof d.id !== 'string' || of.findIndex((x) => x.id === d.id) === i).length;
        if (times > 1)
            findings.push({ code: 'duplicate-type', severity: 'warning', type: t, message: `${t} is declared ${times} times on one page; search engines may pick either.` });
    }
    // Google reads the site name from the home page only, so elsewhere a WebSite without one costs nothing.
    const inner = url !== undefined && new URL(url).pathname !== '/';
    return { blocks, microdataTypes, findings: inner ? findings.filter((f) => f.code !== 'missing-required' || f.type !== 'WebSite') : findings };
}
const MAX_REDIRECTS = 20;
/**
 * Follow redirects here, not inside fetch, so each hop's body can be let go of
 * first. An unread body makes undici throw outside any promise when the host
 * then hangs up, and fetch's own `redirect: 'follow'` leaves them unread.
 */
async function follow(url, opts) {
    const signal = AbortSignal.timeout(opts.timeoutMs);
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const res = await opts.fetch(current, {
            redirect: 'manual',
            headers: { 'user-agent': opts.userAgent, 'accept-language': NO_LANGUAGE, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
            signal
        });
        const location = res.headers.get('location');
        if (res.status < 300 || res.status >= 400 || location === null)
            return { res, finalUrl: current };
        await res.body?.cancel().catch(() => { });
        current = new URL(location, current).toString();
    }
    throw new Error('too many redirects');
}
/** Fetch a page (following redirects) and validate its structured data. */
export async function checkUrl(input, options = {}) {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    const url = withScheme(input);
    const base = { url, finalUrl: url, status: null, blocks: [], microdataTypes: [], findings: [] };
    let res;
    try {
        ;
        ({ res, finalUrl: base.finalUrl } = await follow(url, opts));
    }
    catch (e) {
        base.fetchError = e instanceof Error ? e.message : String(e);
        base.findings.push({ code: 'fetch-error', severity: 'error', message: `Could not read the page: ${base.fetchError}.` });
        return base;
    }
    base.status = res.status;
    if (res.status >= 400) {
        // Never leave a body unread: undici throws outside any promise when the host then hangs up.
        await res.body?.cancel().catch(() => { });
        base.fetchError = `HTTP ${res.status}`;
        base.findings.push({ code: 'fetch-error', severity: 'error', message: `Could not read the page: HTTP ${res.status}.` });
        return base;
    }
    const html = Buffer.from(await res.arrayBuffer()).subarray(0, MAX_BODY_BYTES).toString('utf8');
    return { ...base, ...validateHtml(html, base.finalUrl) };
}
/** Validate an HTML file or a bare JSON-LD document from disk/stdin. */
export function checkText(text, name) {
    const looksJson = /^\s*[[{]/.test(text);
    const html = looksJson ? `<script type="application/ld+json">${text}</script>` : text;
    return { url: name, finalUrl: name, status: null, ...validateHtml(html) };
}
