# Citation outreach, piece 2: pitch drafts — design

Status: implemented on branch `feat/citation-outreach-pitch-drafts`, 2026-12-14; migration `122` recorded 2026-12-14 (`--verify`: `all present recorded`).
Builds on piece 1: `docs/superpowers/specs/2026-12-13-citation-outreach-targets-design.md`
(merged as PR #350, migration `121`).

## Intent

Piece 1 gives a brand a ranked list of pages that AI platforms cite for its buying
questions, with the pages that name a competitor but not the brand first. Piece 2
turns a target into a **draft pitch to the person who runs that page**, asking them to
consider the brand. The aim is to get the brand added to the listicles, reviews and
comparisons AI already cites, so each pitch must read as specific and credible —
written by someone who read the page — not as mass mail.

A member reviews and edits every draft. Piece 2 never sends anything. AISO sending
from the brand's domain is piece 3. Until piece 3 exists, a member can copy a pitch
into their own email and mark the target as pitched, so piece 2 is useful on its own.

The four pieces, in the owner's order: targets (done) → **pitch drafts (this)** →
sending and follow-ups → did it work.

## Goals

- A per-brand **pitch brief**, written once, that every draft draws on.
- **On-demand drafts**: "Draft pitch" on one target, and "Draft the top 5".
- Each draft: a contact address (when one is published), a subject, a body, in the
  page's language, using only claims the brand has stated or approved.
- Members can edit, redraft, dismiss, copy, and mark a target as pitched.
- Cost is bounded by a per-brand weekly draft cap claimed before any spend.

## Non-goals (this piece)

- Sending email, a sending domain, inbound replies, opt-outs, follow-ups (piece 3).
- "Brand added" marking or re-checking pages after a placement (piece 4).
- Finding people by name, LinkedIn, guessing addresses (`firstname@domain`), or any
  contact source other than the page itself and the site's contact page.
- Automatic drafting after the weekly run.
- Multiple drafts or A/B variants per target; draft history.

## Anti-goals (would make this a failure even if it works)

- A draft that states a number, customer, award or feature the brand never gave.
- A draft that reads like a template with the page name swapped in.
- Reading a page or contact page that robots.txt disallows.
- A double-click, two tabs or a retry spending past the weekly cap.
- Pitching the brand's own site or a competitor's site (piece 1 already drops these
  from targets; drafting must refuse them too).

## Constraints (from the project)

- Pro/Enterprise only, through the same entitlement as piece 1
  (`PlanFeatures.citation_outreach` via `resolveCommercialEntitlement`;
  `citationOutreachTab` in `lib/outreach/allowance.ts`). Basic sees the tab with an
  upgrade note (already true) and the brief form greyed out.
- Flag: rides `FEATURE_CITATION_OUTREACH=1` (no new flag).
- Every route gates itself: auth → entitlement → brand ownership, filtering by the
  session's `account_id`; ownership failure is 404, a failed ownership lookup 503.
- Page reads go through `fetchPublicUrl` with piece 1's per-hop robots.txt gate
  (`readCitedPage` in `lib/outreach/page-fetch.ts`, `beforeRequest` hook). No bare
  `fetch`.
- A 2xx means the write happened. Model calls via OpenRouter with a JSON schema.
- Migrations ship file-only and are applied and `--verify`'d before the code merges.
  Next number is `122`.
- Strings in `messages/en.json` and `messages/zh-HK.json`.
- Vercel function limit: 60 s; the draft route gets `maxDuration: 60` in `vercel.json`.

## Approaches considered

- **A. One request does everything** (one draft or all five in one request). Simplest,
  but one draft is ~15–25 s, so five overrun 60 s and the top-5 button would stop
  wherever time ran out.
- **B. Background jobs.** Clicking queues jobs; a worker drafts; the tab polls.
  Survives a closed tab, but needs a job table, a worker, leases, retries and
  polling — heavy for at most 20 drafts a week.
- **C. One request per draft; the browser runs the top 5.** Each draft is its own
  request, inside the limit. "Draft the top 5" makes the browser send five, two at a
  time, with "Drafting 3 of 5…" progress. Each request claims its weekly slot before
  any read or model call. A closed tab just leaves the rest undrafted.

**The owner chose C**: A's simplicity without its timeout; the closed-tab case B
solves costs almost nothing here.

## Decisions the owner made

1. A **pitch brief per brand**, written once (not approved facts alone, not a
   per-target angle).
2. Drafts are made **on demand**, plus a **"Draft the top 5"** button.
3. Piece 2 stands alone: **"Copy pitch"** and **"Mark as pitched"**.
4. Build approach **C**.

## The design

### 1. Pitch brief

One per brand, on the Outreach targets tab, edited by any member of the brand's
account. Fields:

| Field | Rule |
|---|---|
| What we can offer an editor | free text, 1–500 chars (e.g. expert quote, trial account, original data, images) |
| Our strongest points | 1–3 lines, each 1–200 chars |
| Who signs the emails | name 1–100 chars, role 1–100 chars |
| A link the editor can check | optional, `https` URL, ≤ 500 chars |

- Stored as one row per brand with a `version` integer that increments on every save.
  Each draft records the brief version it used; a draft whose version is older than
  the current brief shows "Written from an older brief" (no automatic redraft).
- Until a brief exists, targets show "Write your pitch brief to start drafting"
  instead of the draft buttons.
- The brief's points are the member's own claims; AISO does not verify them. The form
  says so in one line ("Only include what you'd stand behind in print").

### 2. What a draft may say about the brand

Claims about the brand come only from:

- the pitch brief, and
- the brand's **approved, agent-usable facts and FAQs** (`listAgentUsableSources` /
  `readAgentUsableSource` in `lib/sources/store.ts` — approved versions with
  `agent_use_allowed`), bounded to a size limit the builder picks.

The system prompt forbids any number, customer name, award, price or feature not in
those inputs, and forbids claiming the sender read something the page doesn't say.
The draft model returns, alongside subject and body, the list of brief points / facts
it used; the draft stores that list so a member can see what each claim rests on.
(Detecting invented claims automatically is not required in this piece.)

### 3. Drafting one target (`POST …/outreach-targets/draft`)

Body: the target URL (normalised the same way piece 1 normalises URLs). Steps, in
order, stopping at the first failure:

1. Gate: auth → entitlement → brand ownership.
2. Target check: the URL must be a current target for this brand — present in
   `outreach_page_checks` for the brand and not `owned`/`competitor`/`homepage` type
   or on a competitor's / the brand's domain. Otherwise 404.
3. Brief check: no brief → 409 `PITCH_BRIEF_REQUIRED`.
4. **Claim a weekly draft slot** atomically (one conditional upsert, same pattern as
   `claimPageCheckSlot` / `claimOutreachSearchSlot`): table keyed
   `(account_id, client_id, week_start)` with week = the UTC-Monday scan week used by
   piece 1 (`currentScanWeek`, so the cap resets at 08:00 Hong Kong time on Monday). Cap **20 per brand per week** (`OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK`,
   code constant, no env override). Cap reached → 429 with the reset time. A slot is
   **not refunded** if a later step fails (same rule as page checks: it bounds spend
   attempts, and refunding reopens the double-spend window).
5. **Read the page** with `readCitedPage` (robots gate on every hop). If the page is
   unreadable (disallowed, blocked, login, timeout, …) the draft proceeds from what
   piece 1 stored (title, type, competitors named, excerpt) and the draft records
   `page_read = false`; the UI says "Drafted without re-reading the page".
6. **Find a contact address** (see §4).
7. **Write the draft**: one OpenRouter call with a JSON schema returning
   `{ subject, body, language, used_claims[] }`. Language = the page's language
   (detected from the page text/`lang`; fall back to the brand's market default).
   Tone and shape depend on page type: listicle → ask to be considered for the list;
   review / comparison → offer a trial or demo for evaluation; guide → offer an
   expert quote or data; news → offer comment; directory / other → ask to be listed.
   Body length ceiling the builder picks (short — aim under ~180 words).
8. **Save** (upsert: one current draft per brand + URL) and return it. A database
   failure after the model call returns 5xx, never a 2xx.

Time budget: the route must finish inside 60 s. The builder sets per-step deadlines
(page read, contact page, model) the way piece 1's `PAGE_CHECK_SAVE_RESERVE_MS` /
`PAGE_CHECK_MIN_JUDGE_MS` do, so a slow site degrades to "no address found" or "not
re-read" rather than a timeout.

### 4. Contact discovery

Allowed sources only, in order:

1. The target page itself: `mailto:` links and plain email addresses in the page.
2. If none: the site's contact page — at most **one** extra fetch, chosen from a link
   on the target page whose text or path matches contact/about/write-for-us/advertise
   (en + zh variants), else `/contact`. Same robots gate, same deadline discipline.

Rules:

- Keep addresses on the page's registrable domain first; an off-domain address is
  allowed only if it appears on the page itself (e.g. a freelance author's address).
- Drop obvious non-contacts: `noreply`/`no-reply`, image-like strings
  (`name@2x.png`), privacy/abuse/dmca/legal addresses, and Cloudflare-obfuscated
  placeholders.
- Pick one address to show; prefer editorial (`editor`, `editorial`, `news`, `tips`,
  `press`, `contact`, `hello`, `info`) over generic. Store the chosen address and where
  it was found (page URL).
- None found → `contact_email = null`; the UI shows "No address found" with a field
  to type one. A typed address is stored with source `member`.

### 5. Draft lifecycle and the tab

Each target row on the Outreach targets tab gains a pitch area:

```
Best project tools for B2B teams — techblog.example   [names Asana, ClickUp]
  ┌ To: editor@techblog.example   (found on the page)
  │ Subject: Could AISO Dev Brand be considered for your list…
  │ Body … (editable)
  │ Based on: brief point 1, "Cantonese support" fact
  └ [Copy pitch] [Redraft] [Mark as pitched] [Dismiss]
```

- **States**: no draft → drafted → pitched; any state → dismissed (hidden behind a
  "Show dismissed" toggle; can be restored).
- **Edit**: subject, body and address editable inline; saving does not use a slot.
- **Redraft**: replaces the current draft, uses a slot, keeps the edited address if
  the member typed one.
- **Copy pitch**: copies "Subject: …" + blank line + body to the clipboard. Opening a
  `mailto:` link is an optional extra the builder may add.
- **Mark as pitched**: records `pitched_at` and the member; reversible ("Undo").
  Piece 3 must treat a pitched target as already contacted.
- **Draft the top 5**: the five highest-ranked targets (piece 1's `rankTargets`
  order, excluding dismissed, pitched and already-drafted ones). The browser sends
  the five requests two at a time, shows "Drafting 3 of 5…", stops early on a 429 and
  says why, and reports per-target failures without aborting the rest.
- The tab shows "N of 20 drafts left this week" near the buttons.
- A target that drops out of piece 1's 8-week window keeps its draft row in the
  database but is not shown (no deletion).

### 6. Data (migration `122`)

- `outreach_pitch_briefs` — one row per `(account_id, client_id)`: the fields above,
  `version`, `updated_by`, `updated_at`. Composite tenant FK to
  `clients(id, account_id)`.
- `outreach_pitch_drafts` — one row per `(client_id, url)`: `account_id`, `client_id`,
  `url`, `contact_email`, `contact_source` (`page` | `contact_page` | `member` | null),
  `contact_found_on` (URL), `subject`, `body`, `language`, `used_claims jsonb`,
  `brief_version`, `page_read boolean`, `status` (`drafted` | `pitched`), `pitched_at`, `pitched_by`, `edited_at`, `model`, `cost_usd`,
  `prompt_version`, `drafted_at`. Length CHECKs on subject/body; status CHECK;
  `pitched_at` present iff status = `pitched`. Composite tenant FK.
  Dismissal is not a column here: see `outreach_target_dismissals` below.
- `outreach_target_dismissals` — `(account_id, client_id, url, dismissed_at null,
  dismissed_by null, updated_at)`, primary key `(client_id, url)`. Any cited target can be
  dismissed whether or not it has a draft; restoring sets `dismissed_at` null.
- `outreach_pitch_draft_slots` — `(account_id, client_id, week_start)` → `used`,
  claimed by one conditional upsert.
- Grants like `121`: no RLS, `aeo_app` select/insert/update, no delete. Frozen-identity
  rule for `pitched_by` / `updated_by` (no profile FK), as `042`/`043` do.

### 7. Routes

All under `app/api/dashboard/clients/[clientId]/citations/outreach-targets/`, each
gating itself:

- `GET/PUT …/pitch-brief` — read / save the brief (validates the field rules).
- `POST …/draft` — §3.
- `PATCH …/draft` — edit subject/body/address, mark pitched/unpitched,
  dismiss/restore. No slot used.
- The existing `GET …/outreach-targets` response gains each target's draft (if any),
  the brief's presence and version, and drafts left this week.

## Settled after the builder check (designer's calls)

These answer questions a builder raised; each is a call, not an owner decision.

1. **Page reader.** `readCitedPage` returns only visible text (cut at 12,000 chars),
   so `mailto:` links, link targets and link text are lost. Extend it with an
   **opt-in** option that also returns, extracted from the full HTML before any
   truncation, the page's links (`href` + visible text, capped count) and the email
   addresses found in it. The default return is unchanged, so piece 1's judge path
   and tests are untouched. The draft re-read and the contact-page fetch both use
   this same reader, so the robots gate is shared.
2. **Fetch budget.** Draft fetches do **not** count against piece 1's
   `outreach_page_check_slots`. The 20-draft weekly slot is their only cap, so a
   brand can make at most 40 extra fetches a week, and drafting can never starve
   the weekly run.
3. **What can be drafted.** Every target the tab shows can be drafted, including
   unread ones (disallowed, blocked, login, timeout, error). Piece 1 lists those so
   a brand can still pitch them. A robots-disallowed page is never fetched. Its
   site's contact page is fetched only if robots allows that path. With no page
   text or page type, the model gets the URL, domain, title if any, the buying
   questions it was cited for and the competitors named (if any), and uses the
   generic "ask to be considered / listed" shape. "Draft the top 5" takes targets
   in rank order whatever their read state.
4. **Competitor and brand domains.** Reuse `loadPageCheckContext`
   (`lib/outreach/page-check-store.ts`) for the brand's current domain and
   competitors. The draft route re-validates against these at request time and does
   not trust the stored check alone. A URL on the brand's or a current competitor's
   registrable domain gets 404.
5. **Current target.** This means inside piece 1's 8-week window
   (`OUTREACH_TARGET_WEEKS`) and returned by `loadOutreachTargets`. Anything else
   gets 404.
6. **Language fallback.** If the page's language can't be detected, use the
   language of the highest-ranked buying question that cited the page
   (`prompt_bank` carries a language). If that is missing too, use `en`.
7. **Failures and concurrency.** A failed draft or redraft leaves any previous draft
   intact and still uses its slot. The counter copy says "N of 20 draft attempts
   left this week". While a request for a URL is in flight, the UI disables that
   target's draft button. The server does not lock per URL: two concurrent requests
   each spend a slot, and the cap still bounds the total.
8. **Edits and states.** Editing a pitched draft is allowed. A redraft keeps the
   address only when its source is `member`. Marking as pitched needs neither an
   address nor an edited body, because the member may have sent it some other way.
   Dismissal is a separate table, `outreach_target_dismissals` (pk `(client_id, url)`,
   nullable `dismissed_at`/`dismissed_by`), not a draft column or a status, so a target
   with no draft can be dismissed too. Restoring sets `dismissed_at` null, and any
   draft content and drafted/pitched state are kept.

## Review focus (inputs most likely to bite)

1. A target page in Traditional Chinese — the draft must come back in Chinese, and
   contact-page link matching must work on Chinese link text.
2. A page with many addresses (footer, privacy, advertising) — the chosen one must be
   editorial, never `privacy@` / `noreply@`.
3. Two tabs clicking "Draft the top 5" at once near the cap — total drafts never
   exceed 20 for the week.
4. A brief with one point and no approved facts — the draft must stay short and
   invent nothing to fill space.
5. A redirect on the contact page into a robots-disallowed path — no request to it.

## Left to the builder

- Module layout (e.g. `lib/outreach/pitch-*.ts`), constant names, model choice
  within a per-draft cost ceiling recorded on the row.
- The exact system prompt and JSON schema; the body length ceiling.
- Language detection method.
- How approved facts are trimmed to fit the prompt.
- Per-step deadlines inside the 60 s route.
- Whether `mailto:` is offered next to Copy.
- Whether dismiss is a status or a separate timestamp.

## Open for later pieces

- Piece 3 reads `outreach_pitch_drafts` (address, subject, body), sends from the
  brand's domain via Resend after a member approves, and must skip or flag targets
  already `pitched` outside AISO.
- Piece 4 can treat `pitched_at` as the "pitch date" for before/after checks.
