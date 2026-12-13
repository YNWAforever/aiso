import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { assertNoTransactionControl } from '@/scripts/migrate'
import { OUTREACH_SHAPES, PAGE_CHECK_OUTCOMES, PAGE_TYPES, PROMPT_PURPOSES } from '@/lib/outreach/vocabulary'

const file = '121_citation_outreach.sql'
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8')

/** The quoted list inside `<column> in ('a','b')` of the named constraint. */
function checkList(constraint: string): string[] {
  const m = new RegExp(`constraint ${constraint}[\\s\\S]*?in\\s*\\(([^)]*)\\)`, 'i').exec(sql)
  if (!m) throw new Error(`no CHECK list for ${constraint}`)
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])
}

describe('121 citation outreach', () => {
  it('has no transaction control', () => {
    expect(() => assertNoTransactionControl(file, sql)).not.toThrow()
  })

  it('adds the prompt purpose and shape with a both-or-neither CHECK', () => {
    expect(sql).toMatch(/add column if not exists purpose text not null default 'monitor'/i)
    expect(sql).toMatch(/add column if not exists outreach_shape text/i)
    expect(checkList('prompt_bank_purpose_check')).toEqual([...PROMPT_PURPOSES])
    expect(checkList('prompt_bank_outreach_shape_values_check')).toEqual([...OUTREACH_SHAPES])
    expect(sql).toMatch(/add constraint prompt_bank_outreach_shape_check\s+check \(\(purpose = 'outreach'\) = \(outreach_shape is not null\)\)/)
    expect(sql).not.toMatch(/shape_shape/)
  })

  it('widens the pulse run purpose and gives outreach one run per brand-week', () => {
    expect(sql).toMatch(/pg_get_constraintdef/)
    expect(sql).toMatch(/drop constraint %I/)
    expect(checkList('pulse_runs_purpose_check')).toEqual(['canonical', 'retest', 'outreach'])
    expect(sql).toMatch(/create unique index if not exists pulse_run_outreach_week\s+on public\.pulse_runs \(client_id, scan_week\) where purpose = 'outreach'/)
  })

  it('creates outreach_page_checks with tenancy, uniqueness and vocabularies', () => {
    const table = /create table if not exists public\.outreach_page_checks \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? ''
    for (const col of ['id uuid', 'account_id uuid not null', 'client_id uuid not null', 'url text not null',
      'outcome text not null', 'page_type text', 'brand_named boolean', 'excerpt text', 'checked_at timestamptz not null',
      // Spec §3 columns the page check writes and the targets tab reads.
      'domain text', "competitors_named text[] not null default '{}'", 'title text', 'model text', 'cost_usd numeric',
      'prompt_version text']) {
      expect(table).toContain(col)
    }
    expect(table).toMatch(/foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)/)
    expect(table).toMatch(/unique \(client_id, url\)/)
    expect(checkList('outreach_page_checks_outcome_check')).toEqual([...PAGE_CHECK_OUTCOMES])
    expect(checkList('outreach_page_checks_page_type_check')).toEqual([...PAGE_TYPES])
    expect(table).toMatch(/char_length\(excerpt\) <= 500/)
    expect(table).toMatch(/outcome = 'read' or \(page_type is null and brand_named is null\)/)
    expect(sql).toMatch(/on public\.outreach_page_checks \(client_id, checked_at\)/)
  })

  it('creates the per-brand weekly page-check slot counter', () => {
    const table = /create table if not exists public\.outreach_page_check_slots \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? ''
    for (const col of ['account_id uuid not null', 'client_id uuid not null', 'week_start date not null', 'claimed integer not null']) {
      expect(table).toContain(col)
    }
    expect(table).toMatch(/primary key \(account_id, client_id, week_start\)/)
    expect(table).toMatch(/foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)/)
    expect(table).toMatch(/claimed between 0 and 60/)
    expect(sql).toMatch(/grant select, insert, update on public\.outreach_page_check_slots to aeo_app/)
  })

  it('creates the per-brand weekly outreach web-search slot counter', () => {
    const table = /create table if not exists public\.outreach_search_slots \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? ''
    for (const col of ['account_id uuid not null', 'client_id uuid not null', 'week_start date not null', 'used integer not null default 0',
      'created_at timestamptz not null default now()', 'updated_at timestamptz not null default now()']) {
      expect(table).toContain(col)
    }
    expect(table).toMatch(/primary key \(account_id, client_id, week_start\)/)
    expect(table).toMatch(/foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)/)
    expect(table).toMatch(/used between 0 and 30/)
    expect(table).toMatch(/extract\(isodow from week_start\) = 1/)
    expect(sql).toMatch(/revoke all on public\.outreach_search_slots from public/)
    expect(sql).toMatch(/grant select, insert, update on public\.outreach_search_slots to aeo_app/)
  })

  it('grants the app select/insert/update only and creates no policy', () => {
    expect(sql).toMatch(/grant select, insert, update on public\.outreach_page_checks to aeo_app/)
    expect(sql).not.toMatch(/grant[^;]*\bdelete\b/i)
    expect(sql).not.toMatch(/create policy/i)
    expect(sql).not.toMatch(/enable row level security/i)
  })
})
