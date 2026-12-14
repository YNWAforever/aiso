import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { assertNoTransactionControl } from '@/scripts/migrate'
import { PITCH_CONTACT_SOURCES, PITCH_DRAFT_STATUSES } from '@/lib/outreach/vocabulary'
import {
  OUTREACH_PITCH_BODY_MAX,
  OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK,
  OUTREACH_PITCH_SUBJECT_MAX,
} from '@/lib/pulse/limits'

const file = '122_outreach_pitch_drafts.sql'
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8')

function tableBody(name: string): string {
  return new RegExp(`create table if not exists public\\.${name} \\(([\\s\\S]*?)\\n\\);`).exec(sql)?.[1] ?? ''
}

function checkList(constraint: string): string[] {
  const m = new RegExp(`constraint ${constraint}[\\s\\S]*?in\\s*\\(([^)]*)\\)`, 'i').exec(sql)
  if (!m) throw new Error(`no CHECK list for ${constraint}`)
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])
}

describe('122 outreach pitch drafts', () => {
  it('has no transaction control', () => {
    expect(() => assertNoTransactionControl(file, sql)).not.toThrow()
  })

  it('creates the brief table with tenancy and field rules', () => {
    const t = tableBody('outreach_pitch_briefs')
    for (const col of ['account_id uuid not null', 'client_id uuid not null', 'offer text not null',
      'points text[] not null', 'signer_name text not null', 'signer_role text not null', 'link text',
      'version integer not null default 1', 'updated_by uuid', 'updated_at timestamptz not null default now()']) {
      expect(t).toContain(col)
    }
    expect(t).toMatch(/primary key \(account_id, client_id\)/)
    expect(t).toMatch(/constraint outreach_pitch_briefs_client_tenant_fkey\s+foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)\s+on delete restrict/)
    expect(t).toMatch(/outreach_pitch_briefs_version_check check \(version >= 1\)/)
    expect(t).toMatch(/cardinality\(points\) between 1 and 3/)
    expect(t).toMatch(/link is null or \(link ~ '\^https:\/\/'/)
    expect(t).toMatch(/char_length\(offer\) between 1 and 500/)
    expect(t).toMatch(/char_length\(signer_name\) between 1 and 100/)
    expect(t).toMatch(/char_length\(signer_role\) between 1 and 100/)
    expect(t).toMatch(/char_length\(link\) <= 500/)
    expect(t).not.toMatch(/references public\.profiles/)
  })

  it('creates the draft table with tenancy, uniqueness and vocabularies', () => {
    const t = tableBody('outreach_pitch_drafts')
    for (const col of ['id uuid primary key default gen_random_uuid()', 'account_id uuid not null',
      'client_id uuid not null', 'url text not null', 'contact_email text', 'contact_source text',
      'contact_found_on text', 'subject text not null', 'body text not null', 'language text not null',
      "used_claims jsonb not null default '[]'", 'brief_version integer not null', 'page_read boolean not null',
      "status text not null default 'drafted'", 'pitched_at timestamptz', 'pitched_by uuid',
      'edited_at timestamptz', 'model text', 'cost_usd numeric',
      'prompt_version text', 'drafted_at timestamptz not null default now()']) {
      expect(t).toContain(col)
    }
    expect(t).toMatch(/constraint outreach_pitch_drafts_client_tenant_fkey\s+foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)\s+on delete restrict/)
    expect(t).toMatch(/constraint outreach_pitch_drafts_url_unique unique \(client_id, url\)/)
    expect(t).toMatch(new RegExp(`char_length\\(subject\\) between 1 and ${OUTREACH_PITCH_SUBJECT_MAX}`))
    expect(t).toMatch(new RegExp(`char_length\\(body\\) between 1 and ${OUTREACH_PITCH_BODY_MAX}`))
    expect(checkList('outreach_pitch_drafts_status_check')).toEqual([...PITCH_DRAFT_STATUSES])
    expect(checkList('outreach_pitch_drafts_contact_source_check')).toEqual([...PITCH_CONTACT_SOURCES])
    expect(t).toMatch(/\(contact_email is null\) = \(contact_source is null\)/)
    expect(t).toMatch(/\(status = 'pitched'\) = \(pitched_at is not null\)/)
    expect(t).toMatch(/contact_email is null or char_length\(contact_email\) <= 254/)
    expect(t).not.toMatch(/references public\.profiles/)
    // Dismissal belongs to the target (outreach_target_dismissals), not the draft.
    expect(t).not.toMatch(/dismissed/)
  })

  it('creates the per-target dismissal table, independent of drafts', () => {
    const t = tableBody('outreach_target_dismissals')
    for (const col of ['account_id uuid not null', 'client_id uuid not null', 'url text not null',
      'dismissed_at timestamptz,', 'dismissed_by uuid,', 'updated_at timestamptz not null default now()']) {
      expect(t).toContain(col)
    }
    expect(t).toMatch(/constraint outreach_target_dismissals_pkey primary key \(client_id, url\)/)
    expect(t).toMatch(/constraint outreach_target_dismissals_client_tenant_fkey\s+foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)\s+on delete restrict/)
    expect(t).not.toMatch(/references public\.profiles/)
    expect(t).not.toMatch(/outreach_pitch_drafts/)
  })

  it('creates the weekly attempt counter', () => {
    const t = tableBody('outreach_pitch_draft_slots')
    for (const col of ['account_id uuid not null', 'client_id uuid not null', 'week_start date not null',
      'claimed integer not null']) {
      expect(t).toContain(col)
    }
    expect(t).toMatch(/primary key \(account_id, client_id, week_start\)/)
    expect(t).toMatch(/constraint outreach_pitch_draft_slots_client_tenant_fkey\s+foreign key \(client_id, account_id\)\s+references public\.clients \(id, account_id\)\s+on delete restrict/)
    expect(t).toMatch(new RegExp(`claimed between 0 and ${OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK}`))
  })

  it('grants the app select/insert/update only and creates no policy or RLS', () => {
    for (const t of ['outreach_pitch_briefs', 'outreach_pitch_drafts', 'outreach_pitch_draft_slots', 'outreach_target_dismissals']) {
      expect(sql).toMatch(new RegExp(`revoke all on public\\.${t} from public`))
      expect(sql).toMatch(new RegExp(`grant select, insert, update on public\\.${t} to aeo_app`))
    }
    expect(sql).not.toMatch(/grant[^;]*\bdelete\b/i)
    expect(sql).not.toMatch(/create policy/i)
    expect(sql).not.toMatch(/enable row level security/i)
  })
})
