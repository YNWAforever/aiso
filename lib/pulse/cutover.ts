import { isoDate } from '@/lib/iso-date'

/**
 * When a brand's platforms changed under it.
 *
 * Switching a plan from Perplexity Pro to Google AI Overviews re-baselines the
 * score: different questions get answered, so a week-over-week delta across that
 * boundary compares two different samples. The boundary is derived from the brand's
 * own rows rather than a deploy-time constant, so it cannot be forgotten at release
 * and cannot be wrong for a brand that started later.
 */

/** The runtime key of the platform, as stored in `pulse_metrics.platform`. */
export const AIO_PLATFORM_KEY = 'google-aio'

type WeekRow = { scan_week?: unknown; platform?: unknown }

/**
 * The first week this brand was measured on Google AI Overviews, or null when it
 * never was. Answered and declined rows both count: a week where Google showed no
 * overview at all is still a week the platform was in the sample.
 */
export function aioCutoverWeek(rows: readonly WeekRow[]): string | null {
  let first: string | null = null
  for (const row of rows) {
    if (row.platform !== AIO_PLATFORM_KEY) continue
    const week = isoDate(row.scan_week as string | Date | null, '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) continue
    if (first === null || week < first) first = week
  }
  return first
}

/**
 * True when comparing `previous` to `latest` spans the platform change.
 *
 * Only the pair that straddles the boundary is incomparable: the week the
 * platform arrived against the week before it. Comparing the boundary week
 * with the week after it is a comparison between two weeks that both include
 * the new platform, and skipping that pair suppressed a real movement for one
 * extra week. A comparison that is entirely after the boundary is comparable
 * even when the boundary week itself was never stored.
 */
export function crossesAioCutover(
  cutoverWeek: string | null,
  latest: string | null | undefined,
  previous: string | null | undefined,
): boolean {
  return cutoverWeek !== null
    && typeof latest === 'string' && typeof previous === 'string'
    && latest >= cutoverWeek && previous < cutoverWeek
}
