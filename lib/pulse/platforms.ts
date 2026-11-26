/**
 * Three platform vocabularies exist in this codebase, and they do not agree.
 *
 *   1. **Entitlement keys** — `PlanFeatures.platform_access` in lib/plans/catalog.ts:
 *      `gemini`, `gpt4o`, `claude`, `perplexity-s`, `perplexity-p`
 *   2. **Runtime keys** — what `callMultiPlatform` emits and what lands in
 *      `pulse_metrics.platform` (and which `components/pulse/PlatformBar.tsx`
 *      rewrites for display): `gemini-flash`, `gpt-4o`, `claude-haiku`,
 *      `perplexity-sonar`, `perplexity-sonar-pro`
 *   3. **Citation keys** — the CHECK on `ai_citation_log.platform`
 *      (012_aiso_v3.sql:57-58): `gemini`, `chatgpt`, `claude`, `perplexity_sonar`,
 *      `perplexity_sonar_pro`, `google_aio`
 *
 * Vocabularies 1 and 2 have **zero** overlap, so passing `platform_access`
 * straight into `callMultiPlatform`'s `only` filter selects no platforms at all
 * and a run silently does nothing. Vocabularies 2 and 3 also have zero overlap,
 * which is why every `ai_citation_log` insert the pre-fence producer attempted
 * violated its CHECK — and it destructured no error, so it reported a citation
 * count while writing none.
 *
 * The trap is that 1 and 3 *partially* overlap: `gemini` and `claude` are
 * spelled identically in both but mean different things (an entitlement vs a
 * storage key), so a single "canonical" map looks like it works and mistranslates
 * exactly the two platforms it appears to handle. Hence two named, directional
 * maps and the boundary tests in __tests__/lib/pulse-platforms.test.ts, which
 * fail if any vocabulary gains a member without a translation.
 */

/** Entitlement key (vocabulary 1) → runtime key (vocabulary 2). */
export const ENTITLEMENT_TO_RUNTIME: Readonly<Record<string, string>> = {
  'gemini': 'gemini-flash',
  'gpt4o': 'gpt-4o',
  'claude': 'claude-haiku',
  'perplexity-s': 'perplexity-sonar',
  'perplexity-p': 'perplexity-sonar-pro',
  // No OpenRouter model serves Google AI Overviews. The runtime key exists so the
  // entitlement, the run ledger and the citation log can all name it; the answer
  // comes from the DataForSEO SERP collector in lib/pulse/aio.ts, not from
  // callMultiPlatform — `modelVariantsFor(['google-aio'])` is deliberately empty.
  'google-aio': 'google-aio',
}

/** Runtime key (vocabulary 2) → citation-log key (vocabulary 3). */
export const RUNTIME_TO_CITATION: Readonly<Record<string, string>> = {
  'perplexity-sonar': 'perplexity_sonar',
  'perplexity-sonar-pro': 'perplexity_sonar_pro',
  'gpt-4o': 'chatgpt',
  'claude-haiku': 'claude',
  'gemini-flash': 'gemini',
  'google-aio': 'google_aio',
}

/**
 * The full allowed set from the `ai_citation_log.platform` CHECK. `google_aio` is
 * emitted by the DataForSEO collector rather than an OpenRouter model, so it
 * reaches the log through `lib/pulse/aio.ts`.
 */
export const CITATION_PLATFORMS: readonly string[] = [
  'perplexity_sonar', 'perplexity_sonar_pro', 'chatgpt', 'claude', 'gemini', 'google_aio',
]

/**
 * Translates a plan's `platform_access` into the runtime keys `callMultiPlatform`
 * understands, dropping anything unrecognised rather than querying it.
 *
 * Returning `[]` for a plan that grants nothing is meaningful, not a failure: the
 * caller must refuse the run instead of falling through to "query everything",
 * which is what an untranslated empty filter would have done.
 */
export function runtimePlatformsFor(platformAccess: readonly string[]): string[] {
  return platformAccess
    .map(key => ENTITLEMENT_TO_RUNTIME[key])
    .filter((key): key is string => typeof key==='string')
}

/** Runtime key → citation key, or `null` when the platform cannot be logged. */
export function citationPlatformFor(runtimeKey: string): string | null {
  return RUNTIME_TO_CITATION[runtimeKey] ?? null
}

/**
 * Q2, decided 2026-11-08: the platforms a *weekly Pulse run* may spend on.
 *
 * This is the spend decision, not a plan feature. Plans grant platform access
 * (catalog `platform_access`) and keep granting it — this budget only caps what
 * a Pulse run actually queries, so cutting cost later is one edit here rather
 * than a plan change every customer sees.
 *
 * Measured on production before the approval: one Pulse week for one brand at
 * 8 questions across the five platforms cost **$0.574** in collection calls
 * plus ~$0.006 in answer classification, ≈ $3.10/month per brand at Q2's
 * 10-question budget. A platform added to this list without a cost check is a
 * recurring spend increase, so `__tests__/lib/pulse-platforms.test.ts` pins the
 * approved set.
 */
export const PULSE_PLATFORM_BUDGET: readonly string[] = [
  'gemini', 'gpt4o', 'claude', 'perplexity-s', 'google-aio',
]

/**
 * What a Pulse run may query for this plan. Intersects the plan's entitlement
 * with the approved budget, so a plan entitlement added later cannot raise
 * weekly spend silently.
 */
export function pulsePlatformsFor(platformAccess: readonly string[], env: Record<string, string | undefined> = process.env): string[] {
  const platforms = runtimePlatformsFor(platformAccess.filter(key => PULSE_PLATFORM_BUDGET.includes(key)))
  // Owner decision 2026-11-19: Pro/Enterprise check Google AI Overviews instead
  // of Perplexity Pro. Behind PULSE_GOOGLE_AIO=1 until `npm run aio:probe`
  // shows Hong Kong searches actually return overviews (docs/ux/2026-11-19-ai-overview-plan.md).
  // Only the weekly run swaps: Studio chat keeps Perplexity Pro, because an AI
  // Overview answers a search, not a conversation.
  return googleAioEnabled(env)
    ? platforms.map(platform => platform === 'perplexity-sonar-pro' ? GOOGLE_AIO_RUNTIME : platform)
    : platforms
}

/** Runtime key for Google AI Overviews, collected through DataForSEO, never OpenRouter. */
export const GOOGLE_AIO_RUNTIME = 'google-aio'

export function googleAioEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PULSE_GOOGLE_AIO === '1'
}
