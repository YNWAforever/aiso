import type { db } from '@/lib/db'
import {
  OUTREACH_PITCH_BODY_MAX,
  OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK,
  OUTREACH_PITCH_PROMPT_VERSION,
  OUTREACH_PITCH_SUBJECT_MAX,
} from '@/lib/pulse/limits'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import type { PitchContactSource, PitchDraftStatus } from '@/lib/outreach/vocabulary'

type Sql = ReturnType<typeof db>

// SQL for pitch drafts and their weekly attempt counter (migration 122). Every statement
// is filtered by the scope's account; writes carry the account inside the statement.

export type PitchDraft = {
  url: string
  contactEmail: string | null
  contactSource: PitchContactSource | null
  contactFoundOn: string | null
  subject: string
  body: string
  language: 'en' | 'zh-HK'
  usedClaims: string[]
  briefVersion: number
  pageRead: boolean
  status: PitchDraftStatus
  pitchedAt: string | null
  draftedAt: string
  editedAt: string | null
}

export type PitchDraftInput = {
  url: string
  contactEmail: string | null
  contactSource: PitchContactSource | null
  contactFoundOn: string | null
  subject: string
  body: string
  language: 'en' | 'zh-HK'
  usedClaims: string[]
  briefVersion: number
  pageRead: boolean
  model: string | null
  costUsd: number | null
}

export type PitchDraftChange =
  | { subject?: string; body?: string; contactEmail?: string | null }
  | { action: 'pitch' | 'unpitch' }

/** A member's text edit failed validation; the route maps this to 400. Thrown before any SQL. */
export class PitchDraftEditError extends Error {
  constructor(readonly field: 'subject' | 'body' | 'contactEmail') {
    super(`invalid pitch draft ${field}`)
    this.name = 'PitchDraftEditError'
  }
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_MAX = 254

type DraftRow = {
  url: string
  contact_email: string | null
  contact_source: PitchContactSource | null
  contact_found_on: string | null
  subject: string
  body: string
  language: string
  used_claims: unknown
  brief_version: number
  page_read: boolean
  status: PitchDraftStatus
  pitched_at: Date | string | null
  drafted_at: Date | string
  edited_at: Date | string | null
}

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString())

const toDraft = (r: DraftRow): PitchDraft => ({
  url: r.url,
  contactEmail: r.contact_email,
  contactSource: r.contact_source,
  contactFoundOn: r.contact_found_on,
  subject: r.subject,
  body: r.body,
  language: r.language === 'zh-HK' ? 'zh-HK' : 'en',
  usedClaims: Array.isArray(r.used_claims) ? r.used_claims.filter((c): c is string => typeof c === 'string') : [],
  briefVersion: Number(r.brief_version),
  pageRead: r.page_read,
  status: r.status,
  pitchedAt: iso(r.pitched_at),
  draftedAt: new Date(r.drafted_at).toISOString(),
  editedAt: iso(r.edited_at),
})

/**
 * Claims one of the brand's weekly draft-attempt slots before any fetch or model call.
 * One conditional upsert, so concurrent requests can never claim more than the cap
 * between them. False only when the week is spent; a database failure throws (the
 * route answers 503). A claimed slot is never refunded.
 */
export async function claimPitchDraftSlot(sql: Sql, scope: PulseScope, weekStart: string): Promise<boolean> {
  try {
    const rows = await sql`
      insert into outreach_pitch_draft_slots (account_id, client_id, week_start, claimed)
      values (${scope.accountId}, ${scope.clientId}::uuid, ${weekStart}::date, 1)
      on conflict (account_id, client_id, week_start)
      do update set claimed = outreach_pitch_draft_slots.claimed + 1
      where outreach_pitch_draft_slots.claimed < ${OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK}
        and outreach_pitch_draft_slots.account_id = ${scope.accountId}
      returning claimed
    `
    return rows.length === 1
  } catch (err) {
    // A database failure is not "limit reached": let the route answer 503.
    console.error('[outreach] pitch draft slot could not be claimed; no draft is made')
    throw err
  }
}

/** Draft attempts this brand has claimed in the week starting `weekStart`. Null when unreadable. */
export async function pitchDraftAttemptsUsed(sql: Sql, scope: PulseScope, weekStart: string): Promise<number | null> {
  try {
    const [row] = await sql`
      select coalesce((select claimed from outreach_pitch_draft_slots
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and week_start = ${weekStart}::date), 0)::int as n
    `
    const n = Number((row as { n?: unknown } | undefined)?.n)
    return Number.isSafeInteger(n) && n >= 0 ? n : null
  } catch {
    console.error('[outreach] weekly pitch draft count could not be read')
    return null
  }
}

/**
 * Inserts the draft, or replaces the brand's earlier draft of the same URL. A redraft keeps
 * status, pitched_at and pitched_by, and keeps a member-typed address (with its
 * source). The text is new, so edited_at resets.
 */
export async function savePitchDraft(sql: Sql, scope: PulseScope, draft: PitchDraftInput): Promise<PitchDraft> {
  const rows = (await sql`
    insert into outreach_pitch_drafts (account_id, client_id, url, contact_email, contact_source, contact_found_on, subject, body,
      language, used_claims, brief_version, page_read, model, cost_usd, prompt_version, drafted_at)
    values (${scope.accountId}, ${scope.clientId}::uuid, ${draft.url}, ${draft.contactEmail}, ${draft.contactSource}, ${draft.contactFoundOn},
      ${draft.subject}, ${draft.body}, ${draft.language}, ${JSON.stringify(draft.usedClaims)}::jsonb, ${draft.briefVersion}, ${draft.pageRead},
      ${draft.model}, ${draft.costUsd}, ${OUTREACH_PITCH_PROMPT_VERSION}, now())
    on conflict (client_id, url) do update set
      contact_email = case when outreach_pitch_drafts.contact_source = 'member' then outreach_pitch_drafts.contact_email else excluded.contact_email end,
      contact_source = case when outreach_pitch_drafts.contact_source = 'member' then outreach_pitch_drafts.contact_source else excluded.contact_source end,
      contact_found_on = case when outreach_pitch_drafts.contact_source = 'member' then outreach_pitch_drafts.contact_found_on else excluded.contact_found_on end,
      subject = excluded.subject, body = excluded.body, language = excluded.language, used_claims = excluded.used_claims,
      brief_version = excluded.brief_version, page_read = excluded.page_read, model = excluded.model, cost_usd = excluded.cost_usd,
      prompt_version = excluded.prompt_version, drafted_at = excluded.drafted_at, edited_at = null
      -- status, pitched_at and pitched_by are deliberately not touched
    where outreach_pitch_drafts.account_id = ${scope.accountId}
    returning url, contact_email, contact_source, contact_found_on, subject, body, language, used_claims,
      brief_version, page_read, status, pitched_at, drafted_at, edited_at
  `) as DraftRow[]
  if (!rows[0]) throw new Error('pitch draft save returned no row')
  return toDraft(rows[0])
}

export async function loadPitchDrafts(sql: Sql, scope: PulseScope, urls: string[]): Promise<Map<string, PitchDraft>> {
  if (!urls.length) return new Map()
  const rows = (await sql`
    select url, contact_email, contact_source, contact_found_on, subject, body, language, used_claims,
      brief_version, page_read, status, pitched_at, drafted_at, edited_at
    from outreach_pitch_drafts
    where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and url = any(${urls}::text[])
  `) as DraftRow[]
  return new Map(rows.map(r => [r.url, toDraft(r)]))
}

/**
 * A member's change to one draft: a text edit, or pitch / unpitch. Dismissal is the target's (setTargetDismissed).
 * Text is validated before any SQL (PitchDraftEditError). Null when no row matches
 * this account and brand.
 */
export async function updatePitchDraft(
  sql: Sql, scope: PulseScope, actorId: string, url: string, change: PitchDraftChange,
): Promise<PitchDraft | null> {
  let rows: DraftRow[]
  if ('action' in change) {
    if (change.action === 'pitch') {
      rows = (await sql`
        update outreach_pitch_drafts set status = 'pitched', pitched_at = now(), pitched_by = ${actorId}::uuid
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and url = ${url}
        returning url, contact_email, contact_source, contact_found_on, subject, body, language, used_claims,
          brief_version, page_read, status, pitched_at, drafted_at, edited_at
      `) as DraftRow[]
    } else {
      rows = (await sql`
        update outreach_pitch_drafts set status = 'drafted', pitched_at = null, pitched_by = null
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and url = ${url}
        returning url, contact_email, contact_source, contact_found_on, subject, body, language, used_claims,
          brief_version, page_read, status, pitched_at, drafted_at, edited_at
      `) as DraftRow[]
    }
    return rows[0] ? toDraft(rows[0]) : null
  }

  const subject = change.subject === undefined ? null : change.subject
  const body = change.body === undefined ? null : change.body
  if (subject !== null && (typeof subject !== 'string' || subject.trim().length < 1 || subject.length > OUTREACH_PITCH_SUBJECT_MAX)) {
    throw new PitchDraftEditError('subject')
  }
  if (body !== null && (typeof body !== 'string' || body.trim().length < 1 || body.length > OUTREACH_PITCH_BODY_MAX)) {
    throw new PitchDraftEditError('body')
  }
  const emailTouched = change.contactEmail !== undefined
  let email: string | null = null
  if (typeof change.contactEmail === 'string') {
    email = change.contactEmail.trim()
    if (email.length > EMAIL_MAX || !EMAIL_SHAPE.test(email)) throw new PitchDraftEditError('contactEmail')
  } else if (change.contactEmail !== undefined && change.contactEmail !== null) {
    throw new PitchDraftEditError('contactEmail')
  }

  rows = (await sql`
    update outreach_pitch_drafts set
      subject = coalesce(${subject}::text, subject),
      body = coalesce(${body}::text, body),
      contact_email = case when ${emailTouched}::boolean then ${email}::text else contact_email end,
      contact_source = case when ${emailTouched}::boolean then (case when ${email}::text is null then null else 'member' end) else contact_source end,
      contact_found_on = case when ${emailTouched}::boolean then null else contact_found_on end,
      edited_at = now()
    where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and url = ${url}
    returning url, contact_email, contact_source, contact_found_on, subject, body, language, used_claims,
      brief_version, page_read, status, pitched_at, drafted_at, edited_at
  `) as DraftRow[]
  return rows[0] ? toDraft(rows[0]) : null
}

/**
 * Dismisses or restores one target for this brand, drafted or not. One upsert; the
 * account filter sits in the conflict's WHERE, so a row of another account is never
 * touched (and the composite FK refuses a brand that is not this account's).
 */
export async function setTargetDismissed(sql: Sql, scope: PulseScope, actorId: string, url: string, dismissed: boolean): Promise<void> {
  await sql`
    insert into outreach_target_dismissals (account_id, client_id, url, dismissed_at, dismissed_by, updated_at)
    values (${scope.accountId}, ${scope.clientId}::uuid, ${url},
      case when ${dismissed}::boolean then now() else null end,
      case when ${dismissed}::boolean then ${actorId}::uuid else null end, now())
    on conflict (client_id, url) do update set
      dismissed_at = excluded.dismissed_at, dismissed_by = excluded.dismissed_by, updated_at = now()
    where outreach_target_dismissals.account_id = ${scope.accountId}
  `
}

/** The URLs among `urls` this brand has dismissed. */
export async function loadDismissedUrls(sql: Sql, scope: PulseScope, urls: string[]): Promise<Set<string>> {
  if (!urls.length) return new Set()
  const rows = (await sql`
    select url from outreach_target_dismissals
    where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid
      and url = any(${urls}::text[]) and dismissed_at is not null
  `) as Array<{ url: string }>
  return new Set(rows.map(r => r.url))
}
