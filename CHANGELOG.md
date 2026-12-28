# Changelog

## 1.3.9 (2026-12-28)

- No language is asked for. Node adds `accept-language: *` to every request, and some sites cannot read it:
  rhs.org.uk answers that with 404 on every page.

## 1.3.8 (2026-12-28)

- Two different breadcrumb trails on one page are no longer reported. Google allows them;
  only the same trail twice is a `duplicate-type` warning.
- `breadcrumb-positions` is a warning, not an error. Google says position 1 is the start of
  the trail, not that it rejects a trail numbered otherwise.
- A `WebSite` without a `name` is an error on the home page only, the one page where Google
  reads the site name.

## 1.3.7 (2026-12-26)

- Two nodes with the same `@id` are read as one, also across blocks. A `Store` with its
  name in one block and its address in another was reported as missing its address, an error.
- `duplicate-type` no longer counts one `@id` written twice as two.
- `data-alt-type="application/ld+json"`, which a cookie banner puts on a script it holds back,
  is no longer read as a JSON-LD block.

## 1.3.6 (2026-12-25)

- `--file` reads UTF-16, which PowerShell's `>` writes. It reported no structured data.
- A file that cannot be read says so in one line and exits with code 2.

## 1.3.5 (2026-12-25)

- `localhost:3000` and private addresses without a scheme are tried over http.
  They were tried over https, which a development server rarely has.
- An address in quotes or <angle brackets>, or with a slip in `https://`, is read.

## 1.3.4 (2026-12-25)

- An author written as a name and an `@id`, with the full `Person` elsewhere on the
  page, is no longer reported as having no `@type`. Yoast and Rank Math print every
  post's author that way, and JSON-LD joins the two. On 124 inner pages of UK business
  sites the false warning was on 17. An `@id` the page never describes is still reported.

## 1.3.3 (2026-12-25)

Checked against the JSON-LD on 731 UK business home pages. On those pages the
missing-property errors fell from 826 to 111. No longer errors:

- An offer with no price under `makesOffer` or in an `OfferCatalog`. Google asks
  for a price on a product's offer, not on a list of services.
- A `nextItem` or `previousItem` with no position.
- A business named only as a `seller`, `publisher` or similar with no address, and
  a `WebSite` named only under `isPartOf`.
- An address that starts `//` is the new `protocol-relative-url` warning.

New:

- `numbered-list`: `{"1": {…}, "2": {…}}` where a list belongs. The items inside
  are now read and checked.

## 1.3.2 (2026-12-25)

Checked against the examples schema.org publishes. These are no longer reported:

- A year, or a year and month, as a date: `"foundingDate": "1986"`. Where somebody
  acts on the day (an event, an offer's end date, a job, an article) it is the new
  `partial-date` warning instead of an error.
- A `Role` that repeats the property it sits under, as schema.org/Role describes.
- A breadcrumb `item` written as an `@id` and a name, with no `@type`.

## 1.3.1 (2026-12-24)

- No longer stops with `ERR_ASSERTION` when a host answers with a large redirect,
  404 or 500 page and then closes the connection.

## 1.3.0 (2026-12-23)

Checked against the JSON-LD examples in Google's structured data documentation.
Markup that Google publishes as correct is no longer an error:

- `ProductGroup` needs only a name, and a variant may be just its URL.
- A `Question` in a `Quiz` needs an accepted answer, not a name.
- Places, events and products inside an `ItemList` need only a name.
- A review with `positiveNotes` or `negativeNotes` needs no score.
- A `Clip` is judged by the Clip rules (`name`, `startOffset`, `url`), not as a
  whole video.
- `headline` on an Article and `name` on an Organization are recommended, not
  required.
- Types and properties from another vocabulary (`csvw:Table`) are left alone.
- A nested object with no `@type` is a warning. At the top level it is still an
  error.

## 1.2.1 — 2026-12-23

- JSON-LD on ASP.NET pages is found. ASP.NET writes the script type as
  `application/ld&#x2B;json`, and such a page was reported as having no JSON-LD.

## 1.2.0 — 2026-12-23

- `AggregateRating` now needs `ratingCount` or `reviewCount`, as Google's
  review snippet documentation says. A missing count was only a warning.
- New error `rating-no-reviews`: a count of 0, which shop templates print on
  products nobody has reviewed.
- New error `rating-out-of-range`: a `ratingValue` outside `worstRating` to
  `bestRating`. Google assumes 1 to 5 where either is missing.
- These are errors, so a pipeline using the default `--fail-on error` can start
  failing on markup that Google would not show stars for.
  Same checks as crawlcove.com/tools/schema-markup-validator.

## 1.1.1 — 2026-12-05

- `aggregateRating` and `review` are no longer listed as recommended on
  Product, Recipe or Movie. Ratings can only come from real customers, and a
  warning that asks for one pushes people towards inventing it. They still
  appear where Google makes one of them required (SoftwareApplication), with
  the existing note to use genuine reviews only. Matches the web tool.

## 1.1.0 — 2026-12-05

- Every type and property name is now checked against the schema.org
  vocabulary (release 30.1, `src/vocab.ts`, rebuilt by
  `node scripts/build-vocab.mjs <version>`). New warnings: `unknown-type`,
  `unknown-property`, `property-case`, `property-not-on-type` and
  `superseded-term`, each with the closest real name ("auther" → "author").
  All are warnings, so `--fail-on error` pipelines do not start failing.
  Action annotations such as `query-input`, and blocks whose `@context` is not
  schema.org or maps its own terms, are left alone. Same checks as
  crawlcove.com/tools/schema-markup-validator.

## 1.0.3 — 2026-10-09

- `Review`: the nested `itemReviewed` node now needs only a `name`, as Google's
  review-snippet rules say. A review of a `LocalBusiness` no longer fails for a
  missing address, nor a `Book` for a missing author. Found by running every
  type crawlcove.com/tools/schema-markup-generator builds through the validator.

## 1.0.2 — 2026-10-09

- `JobPosting` no longer requires `jobLocation` when the job is fully remote.
  Google: "The jobLocation property isn't required if applicantLocationRequirements
  is present", so a posting with `jobLocationType: TELECOMMUTE` plus
  `applicantLocationRequirements` now passes. A posting with neither still errors,
  and one with `applicantLocationRequirements` but no `TELECOMMUTE` is told Google
  requires the type for a remote job.
- `PostalAddress` rules now depend on the type that owns the address. Inside a
  `JobPosting`, only `addressCountry` is required (Google's one stated must);
  a city-only office address passes. Elsewhere (LocalBusiness, Event) Google marks
  no sub-property required, so a street-and-locality-free address is a
  `thin-address` warning instead of a `missing-required` error.
- Both were false positives reported against the JSON-LD that
  crawlcove.com/tools/schema-markup-generator builds for its JobPosting type.

## 1.0.1 — 2026-10-06

- `WebSite` no longer gets a `missing-recommended` warning for `potentialAction`.
  The sitelinks search box it fed was retired by Google in November 2024, so the
  markup earns nothing; sites without a search page were being nudged to add
  a SearchAction they could not honour.
- The `missing-required` message for `aggregateRating|review` now says the rating
  must come from genuine reviews you hold, and that until then the error only
  means the page is not eligible for that rich result.

## 1.0.0 — 2026-09-29

Initial release.

- `schema-validator <url>` / `--file <path|->`: extracts every JSON-LD block,
  reports the parser's own reason when one does not parse, flattens `@graph`
  and arrays, and checks each node against Google's required (error) and
  recommended (warning, top-level nodes only) properties for 30+ types, with
  common subtypes mapped to their parent's rules.
- Shape checks: FAQ questions, breadcrumb positions and items, `a|b` either-of
  requirements (ImageObject `url|contentUrl`, SoftwareApplication
  `aggregateRating|review`).
- Value checks: ISO 8601 dates and durations, absolute URLs, empty strings,
  case-sensitive type names with a "did you mean" suggestion.
- Page-level: `no-structured-data`, `microdata-only`, `duplicate-type`.
- `--fail-on error|warning|none`, `--json`, `--timeout`, `--user-agent`.
