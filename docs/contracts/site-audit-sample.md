# Offline representative site sample — `representative-url-path.v1`

This is the planning portion of the [Phase 1 site-intelligence roadmap](../product/geo-aeo-seo-roadmap.md).
`planSiteSample` turns supplied discovery lists into a representative URL
sample. It does not collect those lists or fetch the selected pages. The
authenticated scan detail offers a private page review after its scan ID,
account and client lookup. Current saved scans do not retain discovery lists.
The manager supplies one URL or optionally pastes lists for this review only.
The controls and brief are hidden from print and absent from reports and
public results. There is no new route, database change or change to scoring.

## Private review boundary

Only a graded scan with matching saved, requested, evaluated and final origins
opens the planner. The displayed domain is never an authority. The existing
authenticated prompt-bank GET supplies active questions and their recorded
language and market. A failed read can be retried independently; denial is not
an empty bank. Temporary questions are local and are not added to the bank.

One full same-origin URL is a suggestion by the user, not evidence from
either list. The optional lists retain complete lines within 50,000 characters
per source; clipping is disclosed. Blank lines do not consume entries. Pass
up to one overflow entry through to the planner to signal truncation, without
examining that entry. No page is selected from a list until the user chooses.

The UI omits an origin-only seed from both the selected and eligible counts.
The omitted count therefore stays unchanged; there is no replacement pick.
When the homepage is explicitly supplied, its first reference matches the
seed internally but is **not** a duplicate of a supplied URL. For the example,
21 references = 13 distinct eligible + 5 rejected + 3 repeated references.
The planner's internal count of 4 includes the seed match.

Preview is explicit. Changes to the question, URL, list or selection discard
the brief. Clearing, switching clients, a fresh authorized server render or
reloading starts a new draft. No draft, selection or pasted link goes to an
endpoint, browser storage, query string or analytics. A review target is
neither an assessed page nor a declaration that the page answers the question.

## Inputs and output

- `origin`: an HTTP(S) origin, with an optional trailing `/`, no credentials,
  path, query or fragment. A valid origin seeds exactly one homepage candidate,
  which does not establish that the page exists.
- `sitemapUrls`: optional absolute sitemap URLs. `homepageLinks`: optional
  absolute or relative hrefs discovered on the declared homepage. Relative
  references resolve only against the origin root. Network-path references
  (`//host/...`) are rejected.
- `maxPages`: optional integer from 1 through 8 (default 8). An invalid
  origin or budget returns an invalid result without reading the lists.
- Up to the first 200 entries of **each** source are inspected. Omitted,
  non-array, empty and truncated lists are distinguishable in the inventory.
  Entries and serialized URLs are bounded to 2,048 characters. The planner
  discards raw ASCII control characters and malformed escapes in candidate
  paths rather than repairing them, and excludes credentialed, off-origin,
  query-bearing and obvious asset URLs. Scheme and port must match the
  origin. The result reports rejection counts and never echoes rejected entries.
- The planner strips fragments, uses the serialized URL as identity and
  merges repeated references into provenance (`origin`, `sitemap`,
  `homepage_link`). It does not assume case, trailing slashes, encoded paths,
  redirects, or different URLs resolve to the same document.
- There is at most one sample per type, in this order: homepage, product,
  service, category, article, company, support/policy, other. Paths are
  classified by known first-section slugs, skipping `en`, `en-hk`, `zh-hk`
  or `zh-hant` where present. Listing roots for products, services and
  articles count as categories. Unrecognized paths stay `other`. These are
  path heuristics, not detected templates or verified document types.
- Within a type, candidates seen in both lists rank first, then shallower
  paths, then the lexically first serialized URL. The retained input is
  order-independent, but reordering an oversized list can change its first
  200 entries. The result shows eligible counts per type and how many
  unique candidates were omitted, not coverage percentages for the site.

## Run the fabricated example

From an offline scratch worktree, with the existing Node 24 executable:

```powershell
@'
import { readFileSync } from 'node:fs'
import { planSiteSample } from './lib/site-audit-sample.ts'

const fixture = JSON.parse(readFileSync('__tests__/fixtures/site-audit-sample.json', 'utf8'))
const plan = planSiteSample(fixture)
if (plan.state !== 'planned') throw new Error(plan.reason)
console.log(JSON.stringify(plan, null, 2))
'@ | node --input-type=module -
if ($LASTEXITCODE) { throw 'Offline sample planning failed' }
```

The catalogue fixture covers eight buckets with eight selected URLs from
13 eligible unique candidates (five omitted). The bilingual preview displays
the supplied sources, source limits and exclusions without linking to the
selected pages. It is separate from the robots handoff.

## Limits and handoff

A sitemap-only candidate is not proof of an orphan: only the two supplied
lists were examined. No sitemap download, link extraction, redirect resolution,
canonical tag verification, robots permission, host safety check, or page
analysis happens in this planner. Output URLs are proposals for review,
not permission to fetch. A later collection slice would need reviewed
fetch-time guards and budgets, real page identity and canonical evidence,
and explicit approval before any live request. Release, persistent migrations
and live integrations remain **HOLD**.

The scan's C19 check samples up to eight unique same-origin HTTP(S) pages from
the sitemap and homepage links, with at most three per first path segment.
The SSRF-pinned fetches refuse redirects and have a four-second per-page timeout
and a twelve-second shared deadline. With at least three usable HTML pages,
C19 reports observed results. A cluster requires at least two sampled pages
that share a meaningful title or H1 term and are connected by sampled internal
links. Visible page text helps identify the topic and supplies word counts.
Three or more supported clusters pass, one or two warn, and zero fail.

When sampling cannot complete, C19 can report an inferred estimate from URL
patterns. That formula retains the historical depth adjustment. Scan and
report records keep their stored scores and evidence. Report views omit the
historical orphan field.

The saved scan pass indicators use the full configured denominator: 20 overall,
5 Core, 11 Extended, 4 GEO. Missing results stay in the denominator; these
fractions are not failure rates or the weighted score. A C19 pass needs an
observed topical result. Inferred, unavailable and legacy passes do not add
to either numerator. A complete-looking public evidence envelope cannot
upgrade such a pass. Inferred details ask a reviewer to check the pages and
links, not to rely on the estimate as an observed content finding.

The same observed rule applies to new client-report snapshots and to the GEO
pillar card's displayed pass count. A stored pillar snapshot is not rewritten:
its score, coverage and counts stay in the record, and only the displayed pass
count excludes a non-observed C19 pass that the stored aggregate included.
Already saved report versions are read verbatim under their original rule.

A scan that redirects to another origin keeps the strict-origin refusal and
does not open the planner. When the validated final origin differs, the notice
names it and asks the owner to run a new scan at that final address. Generic
invalid or ambiguous scans keep the generic notice. The pasted-list planner
and the single-page suggestion intentionally have different validation:
`planSiteSample` remains unchanged, while the single-page field rejects
additional encoded query, fragment, backslash and downloadable-document forms.
Until a later approved planner version, lists remain more permissive and never
fetch anything.

The list-shortening notice survives edits to non-empty retained text, including
Backspace, because the clipped suffix is still missing. Emptying that list
clears the notice. Clear all returns keyboard focus to the first form control;
retrying questions focuses the repeated retry control or denial alert on an
unsuccessful retry, and the first applicable form control when questions load.
The single suggested page is announced as a selected-page status rather than
a non-functional radio control, so it adds no Tab stop.
