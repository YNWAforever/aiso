# Fimmick AISO — Project Instructions

For a compact system and risk map, start with [ARCHITECTURE.md](ARCHITECTURE.md).
Runnable setup, test-layer boundaries and release steps are in
[docs/development.md](docs/development.md).

> **CRITICAL**: This project uses **Next.js 16** (App Router). APIs, file conventions, and caching behaviour may differ from your training data. Before writing any Next.js code, read the relevant guide in `node_modules/next/dist/docs/`. Heed deprecation notices.
>
> Next.js 16 renames `middleware.ts` → **`proxy.ts`** (exporting `proxy`, not `middleware`). This repo uses `proxy.ts` at the root. Do not create a `middleware.ts`.

## ✅ Migration complete: Supabase → Neon

The Supabase → Neon migration is done. `db()` from `@/lib/db` (a lazy
`@neondatabase/serverless` singleton) is the only database client in the codebase — the
`lib/supabase.ts` / `lib/supabase-server.ts` shims are deleted and `@supabase/supabase-js` /
`@supabase/ssr` are uninstalled.

- Neon's driver is **tagged-template only**: `` sql`select … where id = ${id}` ``.
  Calling `sql(someString)` throws. Interpolations are parameterised, not string-concatenated.
- An ESLint `no-restricted-imports` rule in `eslint.config.mjs` blocks any new import of
  `@supabase/*`, `@/lib/supabase`, or `@/lib/supabase-server` — reintroducing one is a lint
  error, not just a convention.
- Local Trust is **restored and live** (`lib/localTrust/`): profile, actions and export all
  run on `db()` and gate through `lib/localTrust/guard.ts`. Its store was the only feature
  store ever ported to Neon — the other fenced features have no `db()` data layer at all, so
  restoring one means writing its queries, not just deleting the fence.

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Language | TypeScript | 5.9 |
| Framework | Next.js (App Router) | 16.3.8 |
| i18n | next-intl | 4.x |
| Database | **Neon** (PostgreSQL) | `@neondatabase/serverless` 1.x |
| Auth | **Neon Auth** | `@neondatabase/auth` 0.5.0-beta (pinned exact) |
| Payments | Stripe | v22 |
| Email | Resend | v6 |
| AI / LLM | OpenRouter | `lib/openrouter.ts` |
| Styling | Tailwind CSS | v4 |
| UI primitives | Radix UI + shadcn/ui | `components/ui/` |
| Charts | Recharts | v3 |
| Unit tests | Vitest | v4 |
| E2E tests | Playwright | v1.60 |
| Node | **24.x** (`engines`) | required |
| Deploy | Vercel | `vercel.json` |

No `@supabase/*` packages remain — see the migration note above.

The Auth-only `overrides` in `package.json` preserve Neon's published Better Auth
1.6.23 dependency pins; the SDK's UI dependency otherwise resolves incompatible
1.7.x peers. `@hookform/resolvers` stays at the previously installed 5.4.0 within
the SDK's declared range. Review these pins together when upgrading Neon Auth;
see `docs/adr/ADR-009-neon-auth-and-identity.md`. The proxy accepts both the canonical
`session_challenge` and legacy `session_challange` cookies during Neon's migration.

## Build & Run

```bash
npm run dev        # start dev server (localhost:3000)
npm run build      # production build
npm run start      # serve production build
npm run lint       # ESLint — clean: 0 errors, 0 warnings. Keep it there.
npm run test       # unit + integration (integration skips loudly without neonctl)
npm run test:unit  # unit only
npm run test:integration  # integration only — always requires neonctl
npm run test:watch # Vitest watch mode
npm run e2e        # Playwright E2E (needs a dev server, or START_DEV_SERVER=1)
```

CI is `.github/workflows/pr-gate.yml` — a deterministic merge gate on every PR, running
six job classes (`static`, `unit-contract`, `integration`, `e2e-accessibility`, `build`,
`cloudflare-worker`) that a final `pr-gate`
job aggregates from their uploaded summaries via `scripts/ci/aggregate-gate.mjs`. Still run
`build`, `lint`, and `test` locally first; the gate is the backstop, not the first signal.

## Project Structure

```
app/
  [lang]/          # i18n-prefixed public pages (en / zh-HK)
    auth/          # login + /auth/complete (client-side session exchange)
    dashboard/[clientId]/  # authenticated client dashboard
    pricing/       # Stripe-gated pricing page
    pulse/[clientId]/      # AI visibility pulse report
    result/[id]/   # public scan result page (+ opengraph-image)
  api/             # Next.js route handlers (REST)
    scan/          # POST /api/scan — main AEO scan engine
    auth/[...path]/  # Neon Auth catch-all handler
    webhooks/neon/ # Neon Auth user.created → provision profile + account
    fix/           # AI fix-pack generation
    stripe/        # checkout, portal, webhook
    pulse/         # Pulse weekly AI monitoring
    clients/       # Client CRUD + agent sub-routes
    dashboard/     # Dashboard data API (incl. local-trust)
    authority/     # Domain authority scoring
    cron/          # Cron job triggers
  admin/           # Internal admin pages (app/admin/layout.tsx -> requireAdmin).
                   # Reachable: proxy.ts's matcher now excludes /admin, so it no
                   # longer 307s to a non-existent /en/admin. A separate localised
                   # app/[lang]/admin/authority/ page DOES go through intl routing.
components/        # React UI components. 11 are orphaned — nothing renders them,
                   # mostly the UI of fenced features. The inventory and the
                   # reason for each is __tests__/components/orphaned-components.test.ts,
                   # which fails both when a new one appears and when a listed
                   # one becomes reachable. Reachability there is transitive from
                   # app/: three Pulse components are imported only by other
                   # orphans, so "is it imported" would call them live.
  ui/              # shadcn/ui base components
  dashboard/       # Dashboard-specific components (+ local-trust/)
  pulse/           # Pulse report components
  result/          # Public result page components
  auth/            # Auth forms
lib/
  checks/          # 20 AEO check modules, named by domain (robots.ts, llmsTxt.ts, ...)
                   # NOT c1.ts-c20.ts - see Checks Architecture below
  authority/       # Domain authority engine: 4 layer modules. computeAuthority()'s
                   # 5th "dynamicBoost" slot is an optional arg no caller passes.
  localTrust/      # Local trust scoring + ROI engine
  prompts/         # Question-bank vocabulary + gate. categories.ts is the single
                   # source of truth for the four category keys — the column has
                   # no CHECK and its writers are LLMs, so validate on the way in
                   # and stay permissive on the way out.
  pulse/           # Pulse producer: summary rollup, answer analysis, platform
                   # vocabularies, and limits.ts. MAX_PROMPTS is shared — pulse/run
                   # scans `limit MAX_PROMPTS`, so the writer must cap at the same
                   # number or the excess is silently never scanned.
                   # PULSE_ACTIVE_QUESTIONS_PER_BRAND (10, Retainer OS Q2) caps
                   # ACTIVE questions on every activating write (add, toggle, bulk,
                   # onboarding seed); pausing always passes, and pulse/run itself
                   # is not truncated. prompts/demand drafts from Search Console.
  db.ts            # db() — Neon serverless SQL singleton  ← use this
  auth.ts          # getProfile() — reads Neon Auth session server-side
  neon-auth.ts     # auth() — server-side Neon Auth singleton
  auth-client.ts   # authClient + buildAuthCompleteUrl() (browser)
  scoring.ts       # CORE_PTS / EXT_PTS / GEO_PTS, calculateScore, assignGrade
  tier.ts          # resolveCommercialEntitlement() — the real gate; getPlanFeatures() ignores status
  types.ts         # Hub for shared types. NOT exhaustive - ImpactReport lives in
                   # lib/impact.ts, CheckExplanation in lib/checkExplanations.ts
  openrouter.ts    # LLM calls via OpenRouter
proxy.ts           # Next 16 proxy (was middleware) — intl routing + auth verifier
i18n/              # next-intl routing + request config
messages/          # en.json / zh-HK.json translation strings
supabase/
  migrations/      # SQL migrations from 001_ (no 005/006) - dir name is legacy
__tests__/         # Vitest tests mirroring lib/app structure
tests/e2e/         # Playwright specs + page objects
scripts/           # migrate.ts (npm run migrate), run-tests.mjs (npm test), seed-packs.ts
n8n/               # n8n workflow exports (JSON) + deploy/credential shell scripts
```

## Code Style

- Route segments: lowercase kebab-case (`local-trust`), but dynamic segments are camelCase
  inside brackets (`[clientId]`). React components PascalCase - EXCEPT `components/ui/`
  primitives, which are lowercase (`button.tsx`); match that dir or you break `shadcn add`.
  `lib/` has no single rule (camelCase `checkExplanations.ts` next to kebab `auth-client.ts`)
  - match neighbouring files rather than introducing a third style.
- Imports: use `@/` alias for project root (configured in `tsconfig.json` and `vitest.config.ts`)
- DB access: `const sql = db()` from `@/lib/db`, then tagged-template queries
- Auth pattern: call `getProfile()` from `lib/auth.ts` — returns `null` for unauthenticated
  requests (don't throw). Use `requireAuth(lang)` / `requireAdmin(lang)` in layouts to redirect.
- Tier/feature gates: use **`resolveCommercialEntitlement(profile.accounts)`** from
  `lib/tier.ts`, never `getPlanFeatures(plan)`. The latter takes a plan string and so ignores
  subscription status, trial expiry and admin overrides — it will happily report Pro features
  for a `cancelled` account. `resolveCommercialEntitlement` resolves override → past_due →
  cancelled → trial → paid and fails closed to `free`.
- Error handling: `try/catch` with graceful fallbacks — checks degrade rather than throw, each
  with its own domain-specific message (see Checks Architecture; don't emit `check_error`).
- **Never return a success over a failed write.** This bit hard: `supabase-js` resolved to
  `{ data: null, error }` instead of throwing, and routes that discarded that `error`
  returned HTTP 200 over a dead database. The Stripe webhook returned `{ok:true}` while
  dropping every write, so Stripe marked each event delivered and never retried — paid
  upgrades were lost silently for months. `db()` throws, which is why every handler wraps
  its queries in `try/catch` and returns 5xx. Keep it that way: a 2xx must mean the write
  happened.
- Deployment config lives outside the code and is easy to miss: `vercel.json` sets
  `maxDuration` (60s scan, 30s fix, 60s each for `pulse/run`, `cron/pulse`,
  `cron/evaluate-alerts`, `cron/trial-emails` and `cron/search-console`) and `"regions": ["sin1"]` (2026-10-14:
  functions had defaulted to `iad1` while Neon is `ap-southeast-1`, putting a Pacific round trip on every
  query — even `get-session` took ~1.5 s), but **no longer schedules anything itself**
  (2026-08-22) — its `crons` array was removed. Scheduling now belongs to a Cloudflare
  Worker whose source is `cloudflare/cron-worker/src/index.ts` (own `package.json`/toolchain,
  excluded from this repo's root `tsconfig.json`/`vitest.config.ts`/lint). **The deployable
  config is `cloudflare/aiso-worker/wrangler.jsonc`**; the legacy `cloudflare/cron-worker/wrangler.jsonc`
  is never deployed (its origin is NXDOMAIN) and is only kept in step. Until 2026-10-09 the
  deployable config had `"crons": []` while the test pinned the legacy one, so nothing was
  scheduled. Deployed schedules are now all three configured ticks (verified 2026-11-09 and
  `npm run worker:schedules` re-read on 2026-11-10 with **no drift** — configured and deployed
  match, all modified `2026-11-09T03:47:13Z`; the brand-months tick also fired on its own at `2026-11-09T16:17Z`
  — 00:17 HKT on 10 Nov — recording `{recorded: 0}` because the 9 backfilled rows were already
  there, evidence in `docs/project-status.md`): `17 4 * * *` Pulse (+ saved-raw repair), `47 7 * * 1` alerts, and
  `17 16 * * *` brand-months (00:17 HKT; it was configured by #180 but only deployed on
  2026-11-09, which is why `brand_month_snapshots` stayed empty until then). The `0 9 * * *`
  trigger (trial emails — real customer email — plus Search Console) was **deployed on
  2026-11-11** after Willy upgraded the Cloudflare Workers plan (the free tier allows only three
  triggers): version `5cd7efcb-c0e3-46cd-9a94-935de065e2c6`, wrangler printed all four schedules,
  and `npm run worker:schedules` re-read them with **no drift** (the `0 9` entry modified
  `2026-11-11T02:03:54Z`; next firing `2026-11-11T09:00Z` — 17:00 HKT). All four configured
  triggers are now live; rollback is `wrangler rollback --version f25fd6fc-3de6-4e1e-8ea2-4967980dec7f`
  (the 2026-11-09 three-schedule version). Each route is called with the exact
  `Authorization: Bearer $CRON_SECRET` header Vercel Cron
  used to send. Follow `docs/runbooks/deploy-cron-worker.md` for the deploy, readback and
  rollback gates. `vercel.json`'s `functions` keys are **literal paths, not prefixes**, so `fix/`'s

  subroutes inherit nothing despite also calling OpenRouter.
  `__tests__/config/function-durations.test.ts` pins `aiso-worker/wrangler.jsonc`'s
  `triggers.crons` (not `vercel.json.crons`), requires every scheduled path to export `GET`
  and every cron string to have a `ROUTES` entry, so adding a cron is still a deliberate,
  tested change. Committing a schedule activates nothing — deploying the Worker does.
  `next.config.ts` declares two permanent redirects that fire *before* `proxy.ts`.
- `npm run lint` ≠ `npx eslint .` — the ignores are CLI flags in `package.json`, not in
  `eslint.config.mjs`. Local checkouts can hold full copies of the repo, all gitignored:
  `.worktrees/`, `.claude/worktrees/`, `.playwright-ci-server/*` (recreated by the e2e launcher)
  and `.codex/`. None of the tools walk them: Vitest collects only `__tests__/`
  (`__tests__/config/vitest-discovery.test.ts`), `npm run lint` ignores all four
  (`__tests__/config/lint-ignores.test.ts`), `tsc` skips dot-directories, and
  `playwright.config.ts` excludes `**/.worktrees/**`. A new copy location needs adding to both
  tests' lists and to the lint script.
- Lazy singletons: `db()` and `auth()` defer client construction. The Auth catch-all
  in `app/api/auth/[...path]/route.ts` also constructs its handlers on first request,
  not at module scope. A build does not verify runtime configuration.
- **Runtime auth requirement:** `NEON_AUTH_BASE_URL` and a ≥32-character
  `NEON_AUTH_COOKIE_SECRET` must be configured for auth requests. The old build-time
  secret requirement was removed when the catch-all became lazy; do not reintroduce
  module-scope `auth().handler()` initialization.
- Never call `db()` or `auth()` at module scope in a route file. `export const dynamic =
  'force-dynamic'` does **not** exempt a route from build-time module evaluation.

## Auth Architecture

**A new page or API route is unprotected unless it gates itself.** There is no global gate.

`proxy.ts` runs intl routing only, and its matcher `['/((?!api|admin|_next|.*\\..*).*)']`
**skips `/api` entirely** (and `/admin`, so that unlocalised subtree is reachable rather than
307ing to a non-existent `/en/admin`). Sole exception: a sign-in return carrying *both* the
verifier param and the challenge cookie is delegated to the SDK middleware. Layouts never run
for `app/api/**`.

Enforcement lives in three places, all via `lib/auth.ts`:
1. **Route-group layouts** — `app/[lang]/dashboard/layout.tsx` → `requireAuth(lang)`;
   `app/admin/layout.tsx` → `requireAdmin()`. A layout covers only its own subtree.
2. **Per-page** outside those subtrees — e.g. `app/[lang]/admin/authority/page.tsx`, which is
   localised and so does go through intl routing. Dashboard pages also re-call `requireAuth`
   on top of the layout; keep doing that.
3. **Per-route-handler** — every handler must gate itself with `requireAuth()`,
   `requireAdmin()`, `requireApiAdmin()` (`lib/admin-guard.ts`, the API-shaped variant that
   returns a response instead of redirecting), `getProfile()` + null-check, or
   webhook-payload verification — **and filter by `profile.account_id`, never a
   caller-supplied id.**

> **Account membership exists now (migrations `047`/`048`).** `provisionAccountForUser`
> used to mint a fresh account for every `user.created`, so a second member of an
> existing account could not be created at all — the reason AC-14's approve and
> request-changes verbs were unreachable. A live `account_invitations` row for the
> signing-in address now diverts the new profile into the *inviting* account.
> **A profile's `account_id` is still never moved**: every tenancy constraint in
> `041`–`046` is a composite FK on `(…, account_id)`, so moving one would strand
> the history it authored. There is no invitation token — the webhook already
> proves the payload's id and email against `neon_auth.user`, so only somebody who
> really signs in as that address can consume one. Invitation uniqueness is
> **per-account, not platform-wide**, because "already invited" leaking across
> accounts is exactly the inference AC-12 forbids; two live invitations for one
> address are allowed and the oldest wins deterministically. `/api/account/*`
> takes **no account parameter** — the account comes from the session, which is
> why its guard has two steps rather than localTrust's three.
>
> **`profiles.is_admin` now has exactly one writer: `npm run grant-admin`**
> (`scripts/grant-platform-admin.ts`). Before `048` it had none anywhere in the
> repo, so administrators were made by ad-hoc UPDATEs that left no record. It runs
> through `MIGRATE_DATABASE_URL` — holding the owner credential *is* the
> authorisation — writes the flag and its reason to `platform_admin_grants` in one
> statement, and is a dry run without `--yes`. It is deliberately **not a route**:
> an endpoint that mints administrators would need an administrator to gate it.
> `042`'s CHECK pinning the approver-granting actor as `platform_admin` was **not**
> relaxed; appointing approvers stays the platform's call, not a tenant's.
>
> **Removal is deactivation, never deletion (migration `049`).** A profile row can
> never be deleted or moved — the composite-FK tenancy chain binds everything it
> authored — so `profiles.deactivated_at` stops it being a way in instead.
> `getProfile()` carries the predicate, and that is the whole enforcement: there is
> no global gate, but there is no gate that does not call `getProfile()`, so a
> removed member cannot reach a route, a layout, or `can_decide`. Do not add the
> check to `can_decide`'s SQL as well without a reason — it would be unreachable.
> You cannot remove yourself, and that one rule is what guarantees an account is
> never emptied; there is deliberately no "last member" guard, because nothing can
> reach it. Restore exists because a removed person keeps their `neon_auth.user`
> row and so answers `already_registered` to a fresh invitation.
>
> Full procedure: `docs/runbooks/add-a-second-account-member.md`.
>
> **Three routes are intentionally public**, and no others: `auth/[...path]` (the Neon Auth
> catch-all), `funnel-events` (redacted telemetry only, 2 KiB body cap, rate-limited), and
> `scans/[id]/claim-intent` (rate-limited, issues a signed cookie). `webhooks/neon` is public
> in the sense that anyone can POST it, but it authenticates every payload against
> `neon_auth.user` — `@neondatabase/auth` ships no webhook signing, so that lookup is the
> only authentication it has. Do not remove it.
> `site-edit/receipts` (S3) is public the same way: the executor's completion receipt is
> authenticated only by an HMAC over the raw body (`verifyReceiptSignature`, ±5 min timestamp,
> `SITE_EDIT_RECEIPT_SECRET` + `_PREVIOUS`), checked before any database access; its job lookup is
> declared in `ACCOUNT_BLIND_BY_DESIGN`. A receipt is the executor's claim, never verification.
> Only S4's member-triggered live check (`…/handoff/live-check`, migration `091`) writes a C9e
> attestation with `provenance = 'verified_live'`; the manual C9e path stays `self_reported`. A revert (S5,
> `jsonld_remove`, migration `092`) verifies by the block's absence from a page that loaded.
> S6: a newly recorded `completed` receipt schedules one such check via `after`, as the member who sent the job.
> S7 (`094`): each loaded check also stores c4's structured-data verdict on the same bytes — recorded, never a gate.
> S8: sending a hand-off needs `PlanFeatures.site_edit` (Pro/Enterprise) via `resolveCommercialEntitlement`; else 403.
> At most 10 sends per brand per Hong Kong calendar month (`SITE_EDIT_MONTHLY_SENDS_PER_BRAND`), enforced in the claim; else 429.
> S9 (`095`): a second edit kind, `meta` (page `<title>` and/or meta description), verified live like an add.
> S10 (`096`): a third, `llms_txt` (the domain's root `/llms.txt`), checked as `text/plain`/`text/markdown` only.
> S11: only the member who approved a version may send it (`403 HANDOFF_NOT_APPROVER`), enforced again in the claim.
>
> **Grep is not a reliable gate check here.** `app/api/client-reports/**` and
> `report-branding` look ungated in their own files: they delegate to `lib/reports/service.ts`,
> which calls `getProfile()` and filters by `account_id`. Read the callee before concluding a
> route is open.
>
> **No route is currently fenced.** `agents/*` (`competitors`, `progress`, `recommendations`)
> was the last one, restored 2026-08-23; `__tests__/api/fenced-routes.test.ts`'s `FENCED`
> array is empty, and asserts it stays that way unless a route is deliberately re-fenced. The
> mechanism (`lib/unavailable.ts`'s `featureUnavailable()`, and the canonical-list test) stays
> in place for the next time a feature needs it. **Local Trust, the alerts *config* route,
> `notifications/*`, the Pulse producer (`pulse/run`), the whole prompt bank,
> `pulse/suggest-questions`, `content-tools` (`fix/cluster-map`, `fix/content-brief`, restored
> 2026-08-23) and `agents/*` were all restored** the same way: a real gate, not just deleting
> `featureUnavailable`. `cron/evaluate-alerts` is now Neon-backed
> with route-level authentication, and `cloudflare/cron-worker/` schedules it weekly at
> `47 7 * * 1`, after the Pulse driver (see `docs/runbooks/deploy-cron-worker.md`); follow
> `docs/alert-evaluation-release.md` as the pre-deploy migration gate before it carries
> production traffic.
> `__tests__/api/fenced-routes.test.ts` is the canonical list and asserts each still 503s, so
> restoring a route means deleting its entry there too.
>
> Three fences **were deleted rather than restored** (2026-08-22): `pulse/[clientId]/summary`
> and `/missed` were redundant — `clients/[clientId]/overview` is unfenced and already serves
> both datasets with larger limits — and `pulse/onboard` was superseded by
> `onboarding/complete`. All three route files, and their entries in
> `__tests__/api/fenced-routes.test.ts`, are gone.
>
> `notifications/*` **was restored, not deleted** (2026-08-21): it used to be a fourth fence,
> on the grounds that no producer had ever written that table, but that rationale expired once
> alert evaluation started writing it (`upsertNotification` in `lib/alerts/neon-store.ts`,
> deduped by `033`'s unique index on `(client_id, type, scan_week)`). `NotificationBell` is
> mounted in `app/[lang]/dashboard/layout.tsx`'s header row, giving it an importer.
>
> A fence is not a gate — **restoring one means adding a real gate, not just deleting the
> `featureUnavailable` call.** The shape to copy is `lib/localTrust/guard.ts`: auth →
> entitlement → ownership, in that order, in one place so a route cannot do two of the three.
> Ownership failure is `404` (the id came from the caller); a failed ownership *lookup* is
> `503`, so a database incident cannot read as "not yours". `pulse/run` inverts that order
> deliberately and is the one documented exception: it is cron-authenticated with no session,
> so the account is resolved *through* the client. The entitlement check survives the
> inversion and doubles as cost control — a plan granting no platforms is refused `403`
> before any LLM spend.

Sign-in completes **client-side**: `LoginForm` / `TrialCta` set `callbackURL` to
`/{lang}/auth/complete`, and `components/auth/AuthComplete.tsx` exchanges the session
verifier via `getSession()`. `proxy.ts` delegates to the SDK middleware *only* when both the
verifier query param and the challenge cookie are present — the magic-link flow sets no
challenge cookie, and delegating without it bounces users back to login. Read the comment
block at the top of `proxy.ts` before changing any of this.

## Checks Architecture (core domain logic)

The AEO scan engine runs 20 checks split into three buckets:

| Bucket | Checks | Max pts |
|--------|--------|---------|
| Core | c1–c5 | 45 |
| Extended | c6–c16 | 30 |
| GEO | c17–c20 | 25 |

`c1`–`c20` are **result keys**, not filenames — modules are named by domain (`robots.ts`,
`llmsTxt.ts`, …). The keys are declared in `lib/types.ts`; weights in `lib/scoring.ts`;
`app/api/scan/route.ts` maps each module's output onto its key.

Checks run in **two sequential** `Promise.allSettled` batches, not one: batch 1 (c1–c16)
after a blocking page fetch supplies the shared `html`; batch 2 (c17–c20) after a
`/sitemap.xml` fetch feeding c19 (skipped if the caller passes `sitemapUrls`). Within a batch
checks are concurrent. A new GEO check inherits two blocking fetches on its critical path.

Each check returns `CheckResult`. The four GEO checks return `CheckResult & { geoDetails? }`;
the route stores that as `<key>_data` in the `scans.results` JSONB — omit it and the payload
is silently lost. **Argument shapes are not uniform** — read the signature before calling:
c1–c6 and c8 are `(baseUrl, fetcher)`; c7 is `(baseUrl, html, fetcher)`; c9–c16 are sync
`(html, baseUrl)` with no fetcher; c17 is `(html, baseUrl, ctx)`; c18/c20 are `(html, ctx)`;
c19 is `(sitemapUrls, clientId, industry)`.

**Every network check takes a required `PublicUrlFetch` last — there is no default.** The scan
route injects `fetchPublicUrl` (`lib/security/public-url.ts`), which pins DNS and revalidates
every redirect hop. A bare `fetch()` inside a check is blind SSRF: `checkMcpCard` did exactly
that, and a public host answering `302 → 169.254.169.254` reached link-local space. Two guards
now exist — an ESLint `no-restricted-globals` rule over `lib/checks/**`, and a wiring assertion
in `__tests__/api/scan-security.test.ts` that every check received the injected fetcher, which
is the level the bug actually lived at.

`checkMcpCard`'s reversed order still typechecks fine and still fails silently — `baseUrl` and
`html` are both bare `string`, and swapping them makes all four probes throw inside their own
`catch`, so the check returns a plausible `mcp_card_missing` with no error anywhere. The
fetcher parameter does not mitigate this; it is third.

c19 defends itself: it normalises its first argument through `lib/security/sitemap-urls.ts`
rather than trusting the caller, because that value originates in the request body.

Checks degrade rather than throw, using **domain-specific** messages
(`headings_missing`, …). `{ status: 'fail', message: 'check_error' }` is the route's own
fallback for a rejected promise — don't emit that literal from a check or you collide with it.

Weights and `scorePts` / `assignGrade` / `calculateScore` / `calculateGeoScore` live in
`lib/scoring.ts` (re-exported by the scan route for older tests). **Composition is not fully
centralized:** the scan route computes `Math.min(100, score + geoScore)` inline, and
`lib/impact.ts` duplicates the same cap — change one, check the other.

## Database (Neon Postgres)

### Native Improve and saved-answer recovery

- Dashboard scans select one Improve producer: a configured client webhook, or
  `lib/agents/generate.ts`. `POST /api/clients/[clientId]/agents/generate` explicitly
  recovers the selected retained scan; page reads never start paid generation.
- Native generation claims the owned scan through a CAS receipt in
  `scans.results._agent_generation`, then makes at most one bounded OpenRouter
  request. Output and completion are committed under the same tenant/token fence.
  A started provider call with an unknown outcome must not be automatically replaced.
- Recommendation drafts reference validated actionable scan checks. Monitoring
  progress comes from saved classified canonical answers. Empty or unavailable
  sections stay explicit; do not create competitor rates, domains, or platform
  measurements to satisfy a completion check. Existing callback routes remain valid.
- Exhausted Pulse classifications use the existing repair journal with frozen run
  context and one assessment per corrected classifier version. Original collection
  receipts and the three ordinary attempts remain intact. Explicit run-backed
  classification and summary finalization work while collection is paused; they
  cannot collect new answers. Canonical summary finalization is replayable without
  another model call.

- **`pulse_metrics` has no unique key**, and `total_queries` in the weekly rollup is a count
  over its rows — so writing a prompt twice inflates `sov_score`, the number the whole feature
  reports. `pulse/run` therefore deletes a prompt's rows for the week before writing them,
  in application code rather than via a constraint, so it stays correct whether or not the
  pending migrations ever land. Any new writer of that table needs the same discipline.
- **The Pulse weekly rollup has never written a row in production, and the cause sits
  upstream of the rollup — verified 2026-08-15: `prompt_bank` is empty, so
  `selectPendingClients` (`lib/pulse/schedule.ts`) returns no client and the producer
  never runs.** The driver answered a bare `200 {done: true, processed: 0}` every Monday,
  which is why six weeks of dead runs looked healthy; it now also returns
  `configuredClients`, and `configuredClients: 0` is the "nothing was ever set up"
  signal. `031` (the `on conflict (client_id, scan_week, platform)` arbiter the rollup
  needs) was also unapplied until 2026-08-15 and would have broken the write had it been
  reached — a second fault, not the cause. Nothing about this changes until a client has
  an active prompt bank.
- **Never `returning *` on a statement that joins another table.** The Neon HTTP driver builds
  each row with `Object.fromEntries(...)`, so duplicate column names **silently overwrite —
  last wins** — and the joined relation's columns come *after* the target's. `update prompt_bank
  p … from clients c … returning *` returns 11 columns that collapse to 9 keys, with `row.id`
  holding the **client's** id, because both tables have `id` and `created_at`. It typechecks,
  it reads correctly in review, and the caller then addresses an id that never existed. Name
  the columns explicitly (`returning p.id, p.question, …`). Verified against PostgreSQL 16.
- Putting tenancy *inside* a write (`update … from clients c where … and c.account_id = ${id}`)
  rather than checking first is the preferred shape — one statement, no TOCTOU window, and zero
  rows means 404 without distinguishing "absent" from "not yours". See
  `app/api/dashboard/clients/[clientId]/prompts/[promptId]/route.ts`.
- Migrations in `supabase/migrations/`, numbered from `001_` (no 005/006; directory name is legacy;
  the target is now Neon). Re-run `--verify` before trusting any applied-state line in this file;
  each is only as fresh as its date.
- **Verified state (`--verify`, hosted Neon branch `br-square-mountain`, 2026-11-03): `001`–`086`
  are all recorded**, every migration that creates objects reports `all present`, and nothing is
  pending. `071`–`085` were applied that day in one `npm run migrate` run under a named approval.
  `086`'s objects had been hand-applied earlier without a ledger row, so the runner failed on
  `constraint "evidence_work_items_edit_spec_check" … already exists`; after checking that the
  column and both constraints existed, only the `schema_migrations` row was inserted. The usual
  false alarms still apply (`014`'s `MISSING plan_features`, `n/a` for column-only migrations).
- **`087` recorded on the hosted branch (`--verify`, 2026-11-04)**, applied after #152 had already
  merged. That did **not** put code ahead of its schema: the schema gate (#146) failed #152's
  production build (`dpl_2vFJDX4u8WnQLnJ6BcL1i9bfZWJD`, `ERROR`) with `the database has not
  recorded 1 migration(s) this code ships: 087_studio_staff_grants.sql`, so production kept
  serving #151's build until 087 was recorded. First observed block in production; later builds
  log `schema gate: all 86 shipped migrations are recorded.`
- **`088` recorded on the hosted branch (`--verify`, 2026-11-04) before #153 merged.**
- **`089` recorded on the hosted branch (`--verify`, 2026-11-04) before #157 merged.**
- **`090` recorded on the hosted branch (`--verify`, 2026-11-04) before #158 merged.**
- **`091` recorded on the hosted branch (`--verify`, 2026-11-04) before #159 merged.**
- **`092` recorded on the hosted branch (`--verify`, 2026-11-04) before #160 merged** (column-constraint only, so `n/a`).
- **`093` recorded on the hosted branch (`--verify`, 2026-11-04) before #160 merged** (constraint-only, so `n/a`).
- **`094` recorded on the hosted branch (`--verify`, 2026-11-04) before #162 merged** (columns + constraint, so `n/a`).
- **`095` recorded on the hosted branch (`--verify`, 2026-11-05) before #166 merged** (constraint-only, so `n/a`).
- **`096` was NOT recorded on the database production builds check until 2026-11-06.** The schema gate failed every
  production build from #167 to #171 (`the database has not recorded 1 migration(s) this code ships:
  096_site_edit_llms_txt_spec_kind.sql`), so production kept serving #166's build (`dpl_BbX93uBpEvLeTv9v6tNxABd55c3T`)
  for #167–#171. The 2026-11-05 `recorded` reading did not hold for that database. Willy's `npm run migrate` on
  2026-11-06 recorded `096` with `097`; #172's build logged `schema gate: all 95 shipped migrations are recorded.`
  Lesson: after a migration merges, confirm the **production build log** says the gate passed, not only `--verify`.
- **`097` (Retainer OS Slice B, `brand_month_snapshots`) recorded 2026-11-06** (schema gate on #172's production build).
  Insert-only per-brand Hong Kong month snapshots, figures as of the boundary (`lib/brand-month/`).
- **`098` (Retainer OS Slice C1, monthly client reports) recorded** (verified `--verify`, 2026-11-09). Adds
  `client_reports.kind`/`report_month` and schema-2 versions; every scan-report read filters `kind = 'scan'`.
- **`100` (prompt provenance, `prompt_bank.source`) recorded 2026-11-09** under a named approval; backfilled
  `profile` only where `onboarding_seed_key` already recorded it.
- **`101` (Phase 3 client reviews, `client_report_reviews`) recorded 2026-11-09** under a named approval.
  Advisory sign-off only: one insert-only decision per report version, composite tenant FKs, RLS with app
  SELECT/INSERT. It does not gate publishing; a per-brand gate may read it later.
- **`102` (Studio LIVE weekly counter per brand) recorded 2026-11-09** under a named approval. Re-keys
  `studio_live_weekly_usage` to `(account_id, client_id, week_start)`; the cap is the code constant
  `STUDIO_LIVE_ANSWERS_PER_BRAND_PER_WEEK = 10` (no env override), and no job scans a site on a schedule.
- **`103` (Studio thread lifecycle) recorded 2026-11-10** under a named approval. Adds `visibility`
  (`private`|`shared`), `pinned_at` and `archived_at` to `studio_threads`; existing threads stay private,
  unshared and unarchived. Shared threads are read-only to other brand members and owner-only to change;
  staff threads can never be shared.
- **`104` (Studio branch lineage) recorded 2026-11-10** under a named approval. Adds
  `branched_from_thread_id`/`branched_from_turn_id` to `studio_threads` with brand-scoped identity keys and
  FKs (paired `ON DELETE SET NULL`, so the both-or-neither CHECK survives the origin-turn cascade), a
  no-self-branch CHECK, and a partial index. The 19 existing threads stay branchless.
- **`105` (Studio turn receipts + idempotency) recorded 2026-11-10** under a named approval. Adds
  `receipts jsonb` (bounded array of typed composition receipts) and `request_id uuid` with a unique
  `(thread_id, request_id)` index to `studio_thread_turns`. A B1 append sends a request id: the server
  composes the stored reply from the brand's own records, records what it read, and a retry returns the
  stored turn instead of duplicating it. Pre-B1 turns keep a null `receipts` value and no request id.
- **`106` (Studio MCP call audit) recorded 2026-11-10** under a named approval. Adds insert-only
  `studio_mcp_calls` (account/brand composite FK, frozen profile uuid, closed `allowed|denied|failed`
  vocabulary, bounded detail/rpc id) for the internal-only read-only MCP transport
  (`POST /api/mcp/studio`, Phase M2). A member mints a one-hour signed bearer token from their own
  session; the transport re-reads membership, brand access and plan on every call and writes the call
  to the audit table before returning data. Gated by `FEATURE_CONVERSATION_STUDIO_MCP=1` **and** the
  Studio rollout allowlist; `STUDIO_MCP_TOKEN_SECRET` (≥32 chars) must be set or the mint route 503s.
  Runbook: `docs/runbooks/studio-mcp-internal.md`.
- **`107` (Phase 4 per-fix billing schema) recorded 2026-11-11** under a named approval, before
  #225 merged. Adds `account_billing` (admin billing-control row per account: Stripe customer,
  metered subscription item, `included|metered` mode), `fix_billing_events` (insert-only ledger,
  one row per billable generated fix pack, `unique(fix_pack_id)` as the double-billing guard and a
  `fixbilling:<uuid>` Stripe meter-event identifier minted at insert), and `billing_invoices`
  (mirror of admin-issued one-off invoices). Composite tenant FK to `clients(id, account_id)`;
  RLS enabled with app SELECT/INSERT/UPDATE and no policies; no DELETE grants. Design:
  `docs/superpowers/specs/2026-11-11-per-fix-billing-design.md`. Nothing reads the tables yet —
  the metering, admin and client slices follow.
- **`121` (citation outreach targets) recorded 2026-12-14** (`--verify`: `all present recorded`) under a named approval, before #350 merged. Adds `prompt_bank.purpose`/`outreach_shape`, widens `pulse_runs.purpose` to include `outreach` (one per brand-week), and creates `outreach_page_checks`, `outreach_page_check_slots` (the per-brand weekly page-read counter) and `outreach_search_slots` (the per-brand weekly counter of requested outreach web searches, claimed atomically before each provider call); all three no RLS, aeo_app select/insert/update. Flag `FEATURE_CITATION_OUTREACH=1`, which also needs `FEATURE_PULSE_ATTEMPTS=1` (outreach runs live in the run ledger). Outreach on `google-aio` draws on the same SerpAPI balance as monitoring.
- **`122` (citation outreach pitch drafts) recorded 2026-12-14** (`--verify`: `all present recorded`) under a named approval, before #351 merged. Adds four tables: `outreach_pitch_briefs` (one pitch brief per brand), `outreach_pitch_drafts` (one current draft per brand + URL), `outreach_pitch_draft_slots` (per-brand weekly draft-attempt counter, cap 20, never refunded) and `outreach_target_dismissals` (per-brand dismissal of a cited URL, drafted or not; restore clears `dismissed_at`); no RLS, aeo_app select/insert/update, no profile FK on `updated_by`/`pitched_by`/`dismissed_by`. Pitch drafts (Pro/Enterprise, same `citation_outreach` gate as the targets): a member writes one brief per brand, then drafts one email pitch per target through `POST …/citations/outreach-targets/draft` (`maxDuration` 60 in `vercel.json`; one OpenRouter call per draft, page re-read through `readCitedPage`). At most 20 draft attempts per brand per UTC-Monday week (resets 08:00 Hong Kong time on Monday; `OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK`), claimed atomically and never refunded; "Draft the top 5" is the browser calling the route five times, two at a time. Drafts never send anything: the member copies the text and marks it pitched.
- **Merged is not applied.** Migrations ship file-only and are applied by hand, so a merge can put
  code on production that reads schema the database does not have. On 2026-11-03 that happened
  three times: #143 (and then #145) read `evidence_work_items.edit_spec` before `086` existed,
  503ing every work-item and Studio request (#144 reverted #143), and `071`–`085` had shipped
  without their tables. Apply and `--verify` the migration **before** merging code that needs it,
  and never accept "applied" without the `--verify` line showing `recorded`.
- **Search Console connector (migration `054`, Phase 2).** `054` is applied and recorded on the
  hosted branch (`--verify`, 2026-11-03). Google refresh tokens are sealed with AES-256-GCM in
  `lib/integrations/google/vault.ts` using `GOOGLE_TOKEN_ENCRYPTION_KEY`, with the
  `accountId` as AAD so a ciphertext copied to another account's row will not open; the key
  never reaches SQL and there is no plaintext fallback. Upsert keys on the metric tables lead
  with `account_id`, and `search_console_daily` uses `unique nulls not distinct`, so a
  re-synced day overwrites — unlike `pulse_metrics`. `search_console_page_queries` is the one
  metric table `aeo_app` may DELETE from: each sync replaces the re-fetched window, because a
  query that drops out of a day's top 25 would otherwise keep stale numbers forever.
  Owner-visible state is derived from `search_console_sync_runs` (closed outcome vocabulary,
  a DB CHECK mirrored by `SYNC_OUTCOMES`, which includes `deferred`), never stored twice; the
  ledger is **insert-only** for `aeo_app`. A ledger row recorded before the binding's
  `bound_at`, or a `revoked` / `not_entitled` / `domain_mismatch` / `deferred` row whose cause
  the live checks now contradict, is ignored, and the panel only reads metric rows with
  `synced_at >= bound_at` — so a rebind or an upgrade never shows the old state or the old
  property's numbers. A connection is flagged for reconnect only on `400 invalid_grant` from
  the token endpoint or a `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT` from the API — a 401 or
  `invalid_client` is `misconfigured`, because treating it as revoked would mass-flip every
  connection on one bad secret. The daily cron starts no brand after 40 s and gives each sync
  a deadline of run start + 45 s, checked before every Google call (including each `startRow`
  page); a sync that hits it records `deferred`, keeps its backfill pending, and goes behind
  never-attempted brands next run. `loadDueBindings` is the one deliberately account-blind
  read, declared in `ACCOUNT_BLIND_BY_DESIGN` in `__tests__/security/tenancy-inventory.test.ts`.
  Nothing re-seals tokens after a key rotation, so `GOOGLE_TOKEN_ENCRYPTION_KEY_PREVIOUS` must
  stay set until every connection has reconnected or been revoked. A property binds only if it
  covers the brand's domain (`lib/integrations/search-console/binding.ts`). Gated on
  `FEATURE_SEARCH_CONSOLE=1` plus the `search_console` plan feature (Pro/Enterprise).
  `webmasters.readonly` is a Google *sensitive* scope: until Google verifies the OAuth app,
  consent shows an "unverified app" warning and the app is capped at 100 users. The OAuth
  redirect URI comes from `NEXT_PUBLIC_APP_URL`, so connecting only works from that host.
- **`047`, `048` and `049` were applied to the AISO development database on 2026-09-11** and
  `--verify` reports all three `all present recorded`. As of 2026-11-03 they are also recorded on
  the hosted branch (`br-square-mountain`), along with everything through `086`.
- **`046` states an intent two clauses used to produce by accident.** 044 declared
  `revoked_by` and `approved_by` as profile FKs with `on delete set null` while a CHECK on
  each table required the actor and its timestamp to be null together — so the referential
  action performed exactly the write the CHECK forbade, and deleting the referenced profile
  failed on a constraint naming no profile. It was present twice, and the
  `client_source_versions` half was masked because PostgreSQL fires referential triggers in
  constraint-creation order. `046` drops those two FKs and relaxes **neither** CHECK: a
  decision stays indivisible on write, and the recorded uuid becomes a frozen identity — the
  rule `042` and `043` already state in their headers ("No profile FK: frozen identities
  intentionally survive profile removal"). `created_by`/`imported_by` keep their FK and their
  working `set null`, because provenance is erasable and a decision is not.
- **A migration runner now exists:** `scripts/migrate.ts`, run via `npm run migrate`. It
  applies every file absent from the `schema_migrations` ledger, in filename order, each in
  its own transaction. `--dry-run` previews; `--baseline --except <file>` records existing
  migrations as applied without running them.
  **It refuses to run against a populated database with an empty ledger** — that guard is
  what stops it re-applying the migrations that were applied by hand before it existed.
- **Run `npm run migrate -- --verify` first, and trust it over this file.** It reports, per
  migration, whether the tables that migration creates actually exist. `--baseline` now refuses
  to record any migration whose tables are missing, because recording one is unrecoverable: it
  removes the only path by which its objects would ever be created. Baseline excepting **every**
  migration that has not run — anything you forget is recorded as applied without ever running.
- ✅ **`021` is settled — it ran.** `npm run migrate -- --verify` against production on
  **2026-08-15** reports `021_local_trust_roi.sql  all present  recorded`: the
  `local_trust_profiles` / `_snapshots` / `_actions` tables exist and the ledger has it. So
  `021`'s own header comment (which claimed *"This migration has never been applied"* until
  it was corrected on 2026-08-31) was the line that was wrong, and `027:10`'s "Production has
  021 applied" was right. **Local Trust is not broken in
  production.** Do not re-open this from the file comments alone.
- **Historical (superseded by the 2026-11-03 line above): `--verify` against production on
  2026-08-15 reported `001`–`035` all applied and recorded.** `030`–`035` were applied that day in one run; `033`/`034`
  landed with #44 and `035` with the alert-scheduling branch. Two entries look alarming in
  `--verify` output and are not: `014` reports `MISSING plan_features` because `028` drops
  that table on purpose, and `004`/`007`/`009` and other column-only migrations report `n/a`
  because they create no objects to check. Re-run `--verify` rather than trusting this line —
  it has been wrong before, and it is only as fresh as the date on it. Slice 6 (client
  reports) applies `027`. It was edited to
  apply cleanly — it previously duplicated `021`'s `clients_id_account_id_unique`
  constraint, used `gen_random_bytes()` without enabling `pgcrypto`, and granted to the
  Supabase roles `anon` / `authenticated` / `service_role`, which do not exist under Neon.
- The four tables that once had no migration file (`stripe_webhook_events`,
  `public_scan_rate_limits`, `authenticated_scan_monthly_usage`,
  `stripe_subscription_processing_leases`) were backfilled into `023`–`025`.
- Key tables: `scans`, `clients`, `accounts`, `profiles`, `pulse_weekly_summary` (**singular**),
  `pulse_metrics`, `notifications`, `prompt_bank`
- Neon Auth owns the `neon_auth` schema (`neon_auth.user`, `.session`, …). `profiles.id` FKs
  to `neon_auth.user` (migration `022`).
- **The app connects as `aeo_app`, not `neondb_owner`** (migration `037`). It has blanket DML on
  `public`, `USAGE`/`SELECT` on sequences, and `SELECT` on `neon_auth."user"` — nothing else. It
  cannot run DDL, cannot create roles, and cannot write Neon Auth's tables.
  `__tests__/integration/least-privilege-role.test.ts` asserts each denial by its specific error
  message, because a bare "it threw" would also pass on a wrong password.
- **`aeo_app` keeps `BYPASSRLS`, deliberately.** The seven RLS-enabled, zero-policy tables would
  otherwise return **zero rows silently** to every app query. A freshly created role defaults to
  `rolbypassrls = false`, so `037` states the keyword and then fails closed if it did not take.
  Least privilege here is about *grants*, not RLS.
- **Migrations run through `MIGRATE_DATABASE_URL`, not `DATABASE_URL`** — `aeo_app` cannot perform
  DDL. `scripts/migrate.ts` does **not** fall back; unset, it fails immediately and names the
  variable. `__tests__/scripts/migrate-connection-source.test.ts` pins the absence of that fallback.
- **There is no database-level tenancy backstop. Every query must filter by `account_id`
  explicitly.** Migration `036` dropped all 30 Supabase-era policies and disabled RLS on the
  21 tables that carried them. `__tests__/migrations/rls-policy-freeze.test.mjs` fails if a
  migration after `035` creates a policy, so this cannot grow back by accident; it also
  asserts `036` disables RLS on exactly the tables whose policies it drops.
- **Seven tables keep RLS enabled with no policies, on purpose.** Each was given that
  default-deny posture by the migration that *created* it — this is a convergent convention
  across four migrations, **not one decision in `027`**: `public_scan_rate_limits` (`023`),
  `stripe_subscription_processing_leases` and `stripe_webhook_events` (`024`),
  `authenticated_scan_monthly_usage` (`025`), and `account_report_branding`,
  `client_reports`, `client_report_versions` (`027`). Look in the creating migration, not in
  `027`, when changing any of the first four.
  `__tests__/db/client-report-migration.test.ts` pins the posture for `027`'s three only;
  `__tests__/integration/migrate.test.ts` pins the exact set of all seven against a real
  database, so an eighth is a deliberate, reviewed change. Note the posture buys little on
  its own: each creating migration also revokes table privileges, and a role without grants
  gets a loud permission error before RLS is ever consulted.
- **`auth.uid()` exists — it does not error, it returns NULL.** An earlier version of this
  file claimed the function was absent under Neon. It is present:
  `select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid`, and nothing sets
  that GUC. That is why the dead policies were a *silent* hazard rather than a loud one — a
  non-bypass role would have returned zero rows, not raised — and why they were removed
  rather than left inert. Among them `scans.auth_update_own_scan` was an `UPDATE` policy
  granted to `public` whose qualifier was literally `true`.
- **The dead `auth` schema is deliberately retained.** It holds an empty `auth.users` and
  `auth.uid()`. Integration branches replay every migration from `001`, and `003` needs both
  to exist — see `__tests__/integration/setup.ts`. Retiring it means shimming that harness
  first, and is its own change.
- Verified against production on 2026-08-16: 34 public tables, `neondb_owner` has
  `rolbypassrls = true`, and no table sets FORCE ROW LEVEL SECURITY. `neon_auth` is the one
  login role that does **not** bypass RLS.

## Testing

- Framework: **Vitest** with `globals: true`, `environment: node`
- Test files: `__tests__/**/*.test.ts`, plus 7 `.tsx` and 5 `.mjs`. Mirroring is inconsistent:
  `__tests__/checks/` -> `lib/checks/`, `__tests__/api/` -> `app/api/`, while
  `__tests__/config/`, `__tests__/migrations/` and `__tests__/scripts/` assert on config,
  SQL files and the test runner rather than mirroring a source module.
- **Tests ARE typechecked** (since item 0.10, 2026-08-31). `npm run typecheck` is
  `next typegen && tsc --noEmit`, and `tsconfig.json`'s `exclude` is now only
  `node_modules` + `cloudflare` — `__tests__` and `tests` are covered. Removing that
  exclusion surfaced 74 pre-existing type errors across 21 files, all fixed in one pass.
  The `next typegen` prefix is required: Next 16's `RouteContext<'…'>` is codegen'd into
  `.next/types/`, so a fresh checkout cannot typecheck route tests without it.
- Run: `npm test`; the unit project must pass in full
- **`npm test` runs two projects**, unit then integration, via `scripts/run-tests.mjs`. The
  integration project provisions a real Neon branch and needs `neonctl` on PATH and
  authenticated. Without it that project is **skipped**, with a banner printed after the run
  so it cannot scroll out of view — a skip is not a pass. Naming an integration test
  explicitly, or setting `REQUIRE_INTEGRATION_TESTS=1`, fails instead of skipping.
  **`REQUIRE_INTEGRATION_TESTS=1 npm test` is the command that proves the full suite ran.**
- Unit tests mock the DB client and `fetch` — do not hit the real DB in the unit project
- **Caveat:** a suite that mocks the thing it is testing proves little. Two live examples of
  the failure mode: the funnel-events route test passed via the rate limiter's fail-open path
  until the limiter was mocked explicitly, and the scan-security suite reused module-level
  check mocks across tests, so per-test argument assertions read an earlier test's call.
- `vitest.config.ts` stubs `next/headers` and inlines `@neondatabase/auth` so its compiled
  server module loads under Node — see `__tests__/stubs/next-headers.ts`
- E2E: Playwright in `tests/e2e/` with page objects; `npm run e2e`
- **The `mobile` (Pixel 5) project discovered ZERO tests from the day it was added until
  2026-09-03**, so there has never been mobile E2E coverage before that date — do not read the
  older config as evidence otherwise. Its `testIgnore` entry for the repository-root `e2e/`
  directory also matched the tail of `tests/e2e/scan-flow.spec.ts`, because Playwright matches
  those globs against the **absolute** path. It now uses an allow-list `testMatch`.
  `__tests__/config/playwright-projects.test.ts` asks Playwright how many tests each configured
  project resolves to and fails if any resolves to none — a configured-but-empty project is
  otherwise invisible, because the suite goes green having run nothing.
- Coverage: `@vitest/coverage-v8` available

## Design system (UX Phase 1)

Plan and rationale: `docs/ux/` (audit, target IA, visual system). Live gallery at
`/{lang}/dev/design-system` — every token and component in both themes and languages; it
404s only when `VERCEL_ENV=production`, so previews, local and the CI e2e server show it.

- **Tokens** (`app/globals.css`, additive): `neutral-1…12`, `tone-{success,warning,danger,info}`
  with `-soft` surfaces and `-fg` text, `shadow-e1/e2/e3`, `text-display`, `ease-standard`.
  New UI uses these; `--dash-*`/`--sidebar-*` remain for older surfaces until they are rebuilt.
  `__tests__/config/design-tokens.test.ts` asserts every tone/neutral exists in both themes and
  every fg-on-surface pairing clears 4.5:1 — add a pairing there before using a new one.
- **`dark:` follows the `.dark` class** (`@custom-variant dark`), like the tokens. Before Phase 1
  it followed the OS preference, so the two disagreed whenever the toggle differed from the OS.
- Dark `--primary` is blue-400 (`#60a5fa`) with dark foreground, not the old cyan.
- **Fonts**: `next/font/google` Inter (Latin, `display: 'optional'`) in `app/layout.tsx`, so
  `next build` needs network access to Google Fonts. **Do not add a CJK webfont**: Noto Sans TC
  was tried and cost 1.1 MB / 18 files on the zh-HK home page, taking mobile LCP from 2.6 s to
  9.9 s. Chinese uses the platform's TC face via `--font-sans`.
- zh-HK: `:lang(zh-HK)` sets line-height and line-break rules in `@layer base`, and neutralises
  `uppercase` / wide `tracking-*` outside a layer (so it beats the utilities).
- **Motion**: durations, the one curve and variants live in `lib/motion.ts` (pure, server-safe).
  Animated visuals render inside `MotionRoot` (`components/visuals/MotionRoot.tsx`: `LazyMotion`
  + `domAnimation`, `strict` — use `m.*`, never `motion.*`). Transform/opacity only; ring and
  gauge strokes animate `stroke-dashoffset`.
- **Reduced motion must be hydration-safe.** Use `useReducedMotion` from `MotionRoot`, which is
  false during hydration. Reading the preference on the first client render mismatches the
  server HTML; React then re-renders the whole document and the theme script's `dark` class on
  `<html>` is lost. The design-system e2e caught exactly that.
- **`sr-only` text inside a horizontal scroller needs a `relative` scroller.** `sr-only` is
  `position: absolute`; with a non-positioned scroller it escapes the clip and widens the page
  (it did, by 29 px at 375 px in zh-HK). Scrollers also need `tabIndex={0}` + a region label
  (axe `scrollable-region-focusable`).
- `components/ui/*` are lowercase shadcn-style primitives; `components/visuals/*` are PascalCase
  data-driven visuals. Both take every string from `messages/` (`ui.*`, `visuals.*`).
- Import components by file path (`@/components/visuals/ScoreRing`), not a barrel: the
  orphaned-components test resolves reachability from literal `@/components/...` imports.

## i18n

- Locales: `en` (default), `zh-HK`
- All user-facing pages live under `app/[lang]/`
- Translation strings in `messages/en.json` and `messages/zh-HK.json`
- Use `next-intl` hooks (`useTranslations`, `getTranslations`) — never hardcode UI strings

## Environment Variables

- `DATABASE_URL` — Neon connection string, for the least-privilege `aeo_app` role the app runs as.
  `MIGRATE_DATABASE_URL` is the separate owner connection string, used only by `npm run migrate`;
  see `.env.example` for the full split.
- `NEON_AUTH_BASE_URL` / `NEON_AUTH_COOKIE_SECRET` (the latter is **build-time** — see above)
- `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_BASIC` / `STRIPE_PRICE_PRO` / `STRIPE_PRICE_ENTERPRISE` — read by
  `lib/stripe.ts` and `app/api/stripe/webhook/route.ts`. **Not in `.env.local`** — locally,
  checkout sends an undefined price id and webhook tier resolution falls through to `basic`.
- `RESEND_API_KEY` · `OPENROUTER_API_KEY` · `NEXT_PUBLIC_APP_URL` · `N8N_SCAN_WEBHOOK_URL`
- **`aeo.fimmick.com` is dead (NXDOMAIN) — and it was both the old production
  `NEXT_PUBLIC_APP_URL` and `DEFAULT_APP_ORIGIN` in `lib/app-origin.ts`**, whose comment
  called it "the only real domain". Until 2026-10-10 production pointed there, so the Pulse
  driver's self-call (`appOrigin()` + `/api/pulse/run`) failed every hop with `502 producer call
  failed` — Pulse had most likely never produced a row in production before that date. It is
  now `https://aiso-kappa.vercel.app`, stored as **type `config`, not secret**: the Vercel CLI
  refuses to update a secret-typed `NEXT_PUBLIC_*` variable, so it had to be removed and
  re-added. Readiness (`lib/readiness/config.ts`) only checks the value is `https`, never that
  the host resolves, so a dead origin passes it. `DEFAULT_APP_ORIGIN` (the fallback when the
  variable is unset or empty), OpenRouter's `HTTP-Referer` and the legacy
  `cloudflare/cron-worker/wrangler.jsonc` now all use the live host too; the retired n8n
  export still names the dead one. Everything built from `appOrigin()` follows
  this one variable: SEO canonicals, Stripe return URLs, report share links, links in every
  email (`lib/resend.ts`, alert and trial emails), and the Search Console OAuth redirect.
- `PUBLIC_SCAN_RATE_LIMIT_SECRET` / `REPORT_SHARE_SECRET` — both ≥32 chars. The first has no
  production fallback, so unset it takes **every anonymous scan to 503**; the second signs
  report share links *and* the scan-claim cookie.
- `STUDIO_MCP_TOKEN_SECRET` — ≥32 chars, signs the one-hour bearer token a member mints for the
  internal-only Studio MCP (`POST /api/dashboard/clients/[clientId]/studio/mcp-token`). Unset or
  short, the mint route returns 503 `STUDIO_MCP_UNCONFIGURED`; rotating it invalidates every token
  already issued. The flag `FEATURE_CONVERSATION_STUDIO_MCP=1` plus the Studio rollout allowlist
  gates `/api/mcp/studio` (read-only, audited in `studio_mcp_calls`, migration `106`); runbook
  `docs/runbooks/studio-mcp-internal.md`. Nothing here is customer-facing.
- **`.env.example` is the authoritative list** — it documents every variable and what breaks
  without it.
- Optional, with fallbacks: `RESEND_FROM_EMAIL`, `WIKIPEDIA_USER_AGENT`
- E2E only: `BASE_URL`, `START_DEV_SERVER`, `CI`, `PLAYWRIGHT_STORAGE_STATE`.
  **`PLAYWRIGHT_TEST_EMAIL` and `PLAYWRIGHT_TEST_PASSWORD` are dead, and always
  were.** This product has no password sign-in — only magic link and Google OAuth —
  so they could never drive a login, and listing them here is what made an
  authenticated journey look one variable away. The old `tests/fixtures/auth.ts`
  filled an `input[type="password"]` that has never existed and, when the password
  was empty (always), silently handed back an anonymous page named
  `authenticatedPage`. The authenticated journey now replays a session captured
  once by a human: `npm run e2e:auth:capture`, then `npm run e2e:authenticated`.
  The capture opens a browser and waits — it types no credential for anyone. The
  session lands in gitignored `.auth/`, and the `authenticated-mobile` Playwright
  project exists only while that file does, so CI is unaffected.
- **Dead:** `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` — read by zero source files; checkout is
  server-side only. `@stripe/stripe-js` is installed but never imported.
- `CRON_SECRET` — ≥16 chars, read by **five** cron-path routes in two header shapes (and also
  checked by the three `agents/*` routes). `cron/search-console` (Phase 2) takes the Vercel
  Cron shape and rides the `0 9 * * *` trigger with `cron/trial-emails`. `cron/pulse` and
  `cron/trial-emails` (restored 2026-08-22) both take Vercel Cron's own shape directly: `GET`
  with `Authorization: Bearer $CRON_SECRET`. `pulse/run` isn't cron-invoked at all — the
  pulse driver calls it internally with `x-cron-secret` instead, which is why that second
  shape exists. Neither shape is ours to choose — the first is Vercel's, the second is the
  producer's. All five return 500 rather than running if the secret is unset or short.
  `cloudflare/cron-worker/` schedules `cron/pulse` and `cron/trial-emails` (2026-08-22,
  see above and `docs/runbooks/deploy-cron-worker.md`) — `vercel.json` no longer schedules
  anything. The fourth route,
  `cron/evaluate-alerts`, is **scheduled weekly** on its own and is not part of that
  chain — it accepts **both** shapes directly on its own handlers: `GET` with
  `Authorization: Bearer` for Vercel Cron, `POST` with `x-cron-secret` for the smoke
  checks in `docs/alert-evaluation-release.md`. It needs **no** driver hop, because
  unlike `pulse/run` it is one bounded pass rather than a chunked producer.
- **Used by alert evaluation:** `RESEND_API_KEY` is consumed by `sendAlertEmail`. Legacy Supabase
  (`NEXT_PUBLIC_SUPABASE_URL`, `..._ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) is also fully
  dead: no application code reads them. The ESLint rule that bans `@supabase/*` now covers
  `.mjs`/`.js`/`.cjs` as well as TS — it previously did not, which is how an orphaned
  `scripts/run-pulse.mjs` kept a live import past it.

## Secrets Hygiene

- **Aiso currently connects to no n8n server.** This repository is public: never commit an n8n
  address. The `n8n/` scripts read it from the private `N8N_BASE_URL` (no default), and an n8n
  MCP server is added at local scope only (`docs/runbooks/secure-n8n-scan-webhook.md`).
- **`.mcp.json` is git-tracked. It contains no literal token** — it interpolates
  `${DATABASE_URL}` — but the old n8n bearer JWT is still reachable in
  history at `bcbe9dc`, and it carries no `exp` claim, so it never self-expires. **Rotating it
  in n8n is still owed**; removing it from HEAD achieved nothing on its own.
- **`neondb_owner`'s password was rotated on 2026-08-16.** The new password lives in
  `MIGRATE_DATABASE_URL` in `.env.local`, verified via `npm run migrate -- --verify` (all 37
  migrations `recorded`); the old password was confirmed dead before the rotation was
  considered complete.
- **Move to `aeo_app` (migration `037`, PR #47, merged 2026-08-18): Vercel production and
  local dev are both done and verified — this line used to say otherwise and was wrong.**
  Vercel: cut over, redeployed, and confirmed via a real scan against
  `fimmick-aeo-oitb.vercel.app` writing through the new role (200 response); local dev:
  confirmed directly on 2026-08-22, `.env.local`'s `DATABASE_URL` connected as `aeo_app`
  against real production data. **That local-dev claim has gone stale and no longer
  describes `.env.local`** — it was repointed at the AISO project when that was
  bootstrapped (2026-09-02), and on 2026-09-05 it was found there connecting as
  **`neondb_owner`** with a password that had since been rotated, so it was failing
  outright rather than merely over-privileged. Now fixed: `DATABASE_URL` is `aeo_app`
  on AISO's **pooled** endpoint, `MIGRATE_DATABASE_URL` is `neondb_owner` on the
  **direct** one (that variable was *empty*, not stale — `npm run migrate` failed
  immediately and named it). Verify with
  `node --env-file=.env.local scripts/verify-db-connection.mjs` and read the **`server`**
  line, which is the database answering `current_user`; the `role` line is only parsed
  out of the URL and proves nothing. **Vercel still points at the production project and
  was deliberately left alone** — repointing it at AISO is a cutover decision, not part
  of repairing local dev. **Still genuinely unconfirmed: n8n's stored Postgres
  credential and the MCP Postgres server's shell-exported `DATABASE_URL`** — follow
  `docs/runbooks/roll-out-least-privilege-role.md` for both. Don't assume either is done
  without checking `role:` in `scripts/verify-db-connection.mjs`'s output first (that script
  doesn't apply directly to the MCP server itself — the runbook has the equivalent check for
  that one).
- `n8n/configure-credentials.sh` and `n8n/deploy-workflows.sh` both now read from env and exit
  if unset. `configure-credentials.sh` goes further and is the pattern to copy: it builds the
  Postgres credential payload through a `python3` heredoc so the password never lands in a
  shell argument, posts it with `--data-binary @tempfile`, and cleans up with `trap … EXIT`.
- Never paste a connection string into a shell command — the `@neondatabase/serverless`
  driver echoes the **full URL including the password** in its error messages. Pipe through
  `2>&1 | grep -v "postgresql://"` when scripting against it.

## Git Conventions

- Branch naming: `feat/`, `fix/`, `refactor/`, `codex/`, `claude/` are the live prefixes —
  `claude/` branches do get merged (PRs #35–#37).
- Commits: lowercase imperative with scope (`feat(auth): …`, `fix(scan): …`, `refactor(scoring): …`)
- Recent work lands as PR merge commits (no squash). But older history was committed
  straight to `main`, so `git log --first-parent` is NOT a list of PRs.
- Main branch: `main` — remote `github.com/YNWAforever/aiso` (the `fimmick-aeo` name
  survives only as the npm package name in `package.json`)
