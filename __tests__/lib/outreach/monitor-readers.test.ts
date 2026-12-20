import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Buying questions (purpose = 'outreach') must never appear in, or inflate the
 * counts of, the screens that show the questions a brand MONITORS. Each reader
 * below owns one SQL statement over prompt_bank; the filter lives in the
 * statement itself (a mocked db() cannot evaluate SQL, so the statement text is
 * what a row has to pass through). Each pattern is anchored on the statement it
 * guards, so a filter added to some other query cannot satisfy it.
 */
const READERS: Array<{ name: string; file: string; pattern: RegExp }> = [
  { name: 'Observations workspace question list', file: 'lib/observations/store.ts',
    pattern: /from prompt_bank p join owned c on c\.id = p\.client_id\s+where p\.purpose = 'monitor'/ },
  { name: 'Pulse report / VisibilityView question list', file: 'lib/workspace/load-owned-pulse.ts',
    pattern: /from prompt_bank p join clients c on c\.id=p\.client_id\s+where [^`]*p\.purpose='monitor'/ },
  { name: 'Workspace home setup (active count, context confirmed)', file: 'lib/workspace/load-owned-workspace.ts',
    pattern: /left join prompt_bank p on p\.client_id = c\.id and p\.is_active and p\.purpose = 'monitor'/ },
  { name: 'Brand-month queue active_questions', file: 'lib/brand-month/queue.ts',
    pattern: /from prompt_bank p where p\.client_id = c\.id and p\.is_active and p\.purpose = 'monitor'/ },
  { name: 'Combined report question count', file: 'lib/reports/combined.ts',
    pattern: /from prompt_bank p[\s\S]{0,200}p\.is_active = true\s+and p\.purpose = 'monitor'/ },
  { name: 'Studio improvements question sample', file: 'components/conversation-studio/AssistantImprovementsScreen.tsx',
    pattern: /from prompt_bank p [^`]*p\.is_active and p\.purpose='monitor'/ },
  { name: 'Monitor panel workload (user-dispatch)', file: 'lib/pulse/runs/user-dispatch.ts',
    pattern: /from prompt_bank p join clients c[^`]*p\.is_active and p\.purpose='monitor'/ },
  { name: 'Bulk panel question list', file: 'lib/prompts/bulk-store.ts',
    pattern: /jsonb_agg\(to_jsonb\(p\) order by p\.id\) from prompt_bank p where p\.client_id=c\.id and p\.purpose='monitor'/ },
]

describe('monitor-question readers exclude buying questions', () => {
  for (const r of READERS) {
    it(r.name, () => {
      expect(readFileSync(join(process.cwd(), r.file), 'utf8')).toMatch(r.pattern)
    })
  }
})
