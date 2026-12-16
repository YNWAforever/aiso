import type { PulseView } from '../../lib/view-models/pulse'
import { alertVerdict, type AlertWeek } from '../../lib/pulse/weekly-visibility'

export function monitorWeek(week: string, mentioned = 6): AlertWeek {
  return {
    week, score: 100 * mentioned / 12, aioFirstWeek: null,
    evidence: { provenance: 'ledger', expected: 15, settled: 15, recorded: 15, answered: 12,
      noOverview: 3, classified: 12, mentioned, state: 'complete', ledgerMismatch: false,
      sample: 'fixture-questions', sampleSize: 15 },
  }
}

/** Synthetic Monitor data for component acceptance; never loaded by routes. */
export function monitorView(latestWeek: string | null): PulseView {
  const weeks = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28']
  const latest = latestWeek ? monitorWeek(latestWeek) : null
  const previous = latestWeek ? monitorWeek(new Date(Date.parse(latestWeek) - 7 * 86_400_000).toISOString().slice(0, 10), 3) : null
  return {
    client: { id: 'client-a', brand_name: 'Example Brand' },
    observations: {
      state: latestWeek ? 'complete' : 'empty', latestKpi: null, latestWeek,
      series: latestWeek ? [
        { platform: null, points: weeks.map(week => ({ week, sov: 20 })) },
        { platform: 'gpt-4o', points: weeks.map((week, i) => ({ week, sov: i % 2 ? 25 : 0 })) },
        { platform: 'perplexity-sonar', points: weeks.map(week => ({ week, sov: null })) },
      ] : [],
    },
    missed: { state: 'empty', data: [] },
    prompts: { state: 'empty', data: [] },
    competitors: { state: 'ready', data: { rows: latestWeek ? [
      { key: null, name: null, kind: 'brand', mentions: 3, answers: 12 },
      { key: 'competitor:Rival Co', name: 'Rival Co', kind: 'competitor', mentions: 6, answers: 12 },
    ] : [], weeks: [], ambiguous: false } },
    alerts: { state: 'ready', data: { enabled: true, lastAt: '2026-09-29T07:47:00.000Z', enabledSov: true, sovThreshold: 60, enabledWow: true, wowThreshold: 10 } },
    weekly: { latest, previous, cutoverWeek: null, verdict: alertVerdict({ latest, previous }) },
  }
}
