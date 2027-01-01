import type { WeeklySnapshot } from './types'

/** Totals are descriptive. A limited sample or unknown denominator cannot support a rate delta. */
export function compareWeeks(before: WeeklySnapshot, after: WeeklySnapshot) {
  const comparable = [before, after].every(({ visibility: v }) =>
    v.present !== null && v.classified > 0 && v.available === v.included)
  const rate = ({ visibility: v }: WeeklySnapshot) => (v.present ?? 0) / v.classified
  return {
    percentagePoints: comparable ? Math.round((rate(after) - rate(before)) * 1000) / 10 : null,
    unknowns: after.visibility.unknown - before.visibility.unknown,
    clicks: after.clicks - before.clicks,
    impressions: after.impressions - before.impressions,
    sessions: after.sessions - before.sessions,
    conversions: after.conversions - before.conversions,
  }
}
