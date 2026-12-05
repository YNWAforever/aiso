import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { getProfile } from '@/lib/auth'
import { db } from '@/lib/db'
import { isConversationStudioEnabled } from '@/lib/flags'
import { readLimitedJson } from '@/lib/approvals/request'
import { STUDIO_HOME_TEMPLATES, type StudioHomeTemplate } from './home'
import { STUDIO_PROMPT_LIMIT, type StudioLiveReply } from './live-types'
import { composeStudioTurn } from './compose-server'
import { readWeeklyPulse, weeklyFollowupFocus, weeklyObservation, type WeeklyPulse } from './weekly-view'
import { focusWeeklyReply, selectedWeekFocus } from './selected-week'
import { projectManagedAnswer, ANSWER_CONFLICT } from './live-store'
import { parseStudioReceipts, type StudioReceipt } from './receipts'
import { parseStudioSkill, skillForThread } from './skills'
import type { StudioReply } from './types'
import type {
  StudioThreadBranchOf,
  StudioThreadCreateInput,
  StudioThreadRecord,
  StudioThreadUpdateInput,
  StudioTurnCreateInput,
  StudioTurnLanguage,
  StudioTurnLiveInput,
  StudioTurnRecord,
} from './threads-types'

import { encodeHistoryCursor, readHistoryRequest, STUDIO_THREAD_LIST_LIMIT } from './thread-list-request'
import { matchedPromptExcerpt } from './thread-list'

export { STUDIO_THREAD_LIST_LIMIT }
export const STUDIO_THREAD_CAP = 200
export const STUDIO_TURN_CAP = 50
export const STUDIO_THREAD_BODY_LIMIT = 4 * 1024
export const STUDIO_TURN_BODY_LIMIT = 96 * 1024
const MAX_REPLY_BYTES = 65_536
const MAX_ATTACHED_BYTES = 4_096
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const notFound = () => respond({ error: 'NOT_FOUND' }, 404)
const invalid = () => respond({ error: 'INVALID_STUDIO_THREAD' }, 400)
const unavailable = () => respond({ error: 'STUDIO_THREADS_UNAVAILABLE' }, 503)

export type StudioBrandAccess = {
  profileId: string
  accountId: string
  clientId: string
  /** Set for a staff principal (R3 A2b): the live 087 grant this request runs under. */
  staffGrantId: string | null
  sql: ReturnType<typeof db>
}

/**
 * The principal for every thread statement below is (account, brand, profile).
 * A member's is their own account. A platform admin opening ANOTHER account's
 * brand is a staff principal: the client's account, their own profile, and the
 * live grant that account gave them — re-checked on every request, so a revoke
 * or expiry takes effect on the next call. No grant reads exactly like a brand
 * that does not exist (404). Staff threads are written with their grant id, so
 * 088's composite FK binds each one to a grant naming this profile.
 */
export async function authorizeStudioBrand(clientId: string): Promise<StudioBrandAccess | Response> {
  if (!isConversationStudioEnabled(clientId)) return notFound()
  const profile = await getProfile()
  if (!profile) return respond({ error: 'UNAUTHENTICATED' }, 401)
  if (!UUID.test(clientId)) return notFound()
  const sql = db()
  const brands = await sql`select id from clients where id = ${clientId}::uuid and account_id = ${profile.account_id} and status = 'active'`
  if (brands[0]) return { profileId: profile.id, accountId: profile.account_id, clientId, staffGrantId: null, sql }
  if (profile.is_admin !== true) return notFound()
  const granted = await sql`
    select c.account_id, g.id as grant_id
    from clients c
    join studio_staff_grants g on g.account_id = c.account_id
    where c.id = ${clientId}::uuid and c.status = 'active'
      and g.grantee_profile_id = ${profile.id}::uuid
      and g.revoked_at is null and g.expires_at > now()
    limit 1`
  if (!granted[0]) return notFound()
  return { profileId: profile.id, accountId: String(granted[0].account_id), clientId, staffGrantId: String(granted[0].grant_id), sql }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value : null
}

function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null
  return typeof value === 'string' && value.length <= max ? value : undefined
}

function isTask(value: unknown): value is StudioHomeTemplate {
  return typeof value === 'string' && (STUDIO_HOME_TEMPLATES as readonly string[]).includes(value)
}

function isReply(value: unknown): value is StudioReply {
  if (!isObject(value)) return false
  if (value.status !== 'evidenced' && value.status !== 'insufficient') return false
  if (value.template !== null && typeof value.template !== 'string') return false
  if (!Array.isArray(value.observations) || !Array.isArray(value.researchSteps)) return false
  if (value.scan !== null && !isObject(value.scan)) return false
  if (!isObject(value.coverage)) return false
  return Buffer.byteLength(JSON.stringify(value)) <= MAX_REPLY_BYTES
}

function isAttached(value: unknown): value is { label: string; versionNumber: number } {
  return isObject(value)
    && Object.keys(value).length === 2
    && typeof value.label === 'string' && value.label.length > 0 && value.label.length <= 200
    && Number.isSafeInteger(value.versionNumber) && (value.versionNumber as number) >= 0
    && Buffer.byteLength(JSON.stringify(value)) <= MAX_ATTACHED_BYTES
}

function readLive(value: unknown): StudioTurnLiveInput | null {
  const managed = projectManagedAnswer(value)
  if (managed) return managed.live
  if (!isObject(value) || 'pending' in value) return null
  const keys = Object.keys(value)
  if (keys.length !== 1) return null
  if (keys[0] === 'error') return typeof value.error === 'string' && value.error.length <= 120 ? { error: value.error } : null
  if (keys[0] === 'reply') {
    if (!isObject(value.reply) || !Array.isArray(value.reply.answers) || !isObject(value.reply.quota)) return null
    if (Buffer.byteLength(JSON.stringify(value)) > MAX_REPLY_BYTES) return null
    return { reply: value.reply as unknown as StudioLiveReply }
  }
  return null
}

function parseCreateThread(raw: unknown): StudioThreadCreateInput | null {
  if (!isObject(raw)) return null
  const allowed = ['kind', 'title', 'goal', 'week', 'sourceTitle', 'branchOf', 'skill']
  if (Object.keys(raw).some(key => !allowed.includes(key))) return null
  const kind = raw.kind === 'research' || raw.kind === 'brief' ? raw.kind : null
  const title = text(raw.title, 200)
  const goal = text(raw.goal, STUDIO_PROMPT_LIMIT)
  const week = optionalText(raw.week, 40)
  const sourceTitle = optionalText(raw.sourceTitle, 200)
  if (!kind || !title || !goal || week === undefined || sourceTitle === undefined) return null
  // Closed vocabulary: an unknown skill is a client bug, not something to store.
  const skill = raw.skill === undefined || raw.skill === null ? null : parseStudioSkill(raw.skill)
  if (skill === null && raw.skill !== undefined && raw.skill !== null) return null
  let branchOf: StudioThreadBranchOf | undefined
  if (raw.branchOf !== undefined) {
    if (!isObject(raw.branchOf) || Object.keys(raw.branchOf).some(key => !['threadId', 'turnId'].includes(key))) return null
    if (!isUuid(raw.branchOf.threadId) || !isUuid(raw.branchOf.turnId)) return null
    branchOf = { threadId: raw.branchOf.threadId, turnId: raw.branchOf.turnId }
  }
  return { kind, title, goal, week, sourceTitle, skill, ...(branchOf ? { branchOf } : {}) }
}

function parseCreateTurn(raw: unknown): StudioTurnCreateInput | null {
  if (!isObject(raw)) return null
  const allowed = ['prompt', 'task', 'reply', 'attached', 'requestId', 'language', 'previousTurnId', 'sourceTurnId']
  if (Object.keys(raw).some(key => !allowed.includes(key))) return null
  const prompt = text(raw.prompt, STUDIO_PROMPT_LIMIT)
  const task = raw.task === null || raw.task === undefined ? null : isTask(raw.task) ? raw.task : undefined
  if (!prompt || task === undefined) return null
  let requestId: string | undefined
  if (raw.requestId !== undefined) {
    if (!isUuid(raw.requestId)) return null
    requestId = raw.requestId
  }
  let language: StudioTurnLanguage | undefined
  if (raw.language !== undefined) {
    if (raw.language !== 'en' && raw.language !== 'zh-HK') return null
    language = raw.language
  }
  // A server-composed append (requestId) is the B1 shape; the request id makes the
  // server compose the stored reply, so a supplied `reply` is ignored, not trusted.
  // A supplied reply without a request id is the legacy shape and must still be valid.
  if (requestId === undefined) {
    if (!isReply(raw.reply) || 'weeklyPulse' in raw.reply) return null
  }
  const previousTurnId = raw.previousTurnId
  if (previousTurnId !== undefined && (!requestId || (previousTurnId !== null && !isUuid(previousTurnId)))) return null
  const sourceTurnId = raw.sourceTurnId
  if (sourceTurnId !== undefined && (!isUuid(sourceTurnId) || !previousTurnId || task || raw.attached != null || !selectedWeekFocus(prompt))) return null
  if (raw.attached !== undefined && raw.attached !== null && !isAttached(raw.attached)) return null
  return {
    prompt, task,
    ...(sourceTurnId !== undefined && { sourceTurnId: sourceTurnId.toLowerCase() }),
    ...(previousTurnId !== undefined && { previousTurnId }),
    ...(requestId === undefined ? { reply: raw.reply as StudioReply } : { requestId }),
    ...(language ? { language } : {}),
    attached: (raw.attached ?? null) as StudioTurnCreateInput['attached'],
  }
}

function parseFinalizeLive(raw: unknown): { position: number; live: StudioTurnLiveInput } | null {
  if (!isObject(raw)) return null
  if (Object.keys(raw).some(key => !['position', 'live'].includes(key))) return null
  const position = raw.position
  if (!Number.isSafeInteger(position) || (position as number) < 0) return null
  // Stored envelopes are normalized on read, never admitted as browser input.
  if (!isObject(raw.live) || Object.keys(raw.live).length !== 1) return null
  const live = readLive(raw.live)
  return live ? { position: position as number, live } : null
}

function parseUpdateThread(raw: unknown): StudioThreadUpdateInput | null {
  if (!isObject(raw)) return null
  const allowed = ['title', 'pinned', 'archived', 'visibility']
  const keys = Object.keys(raw)
  if (keys.length === 0 || keys.some(key => !allowed.includes(key))) return null
  const input: StudioThreadUpdateInput = {}
  if (raw.title !== undefined) {
    const title = text(raw.title, 200)
    if (!title) return null
    input.title = title
  }
  if (raw.pinned !== undefined) {
    if (typeof raw.pinned !== 'boolean') return null
    input.pinned = raw.pinned
  }
  if (raw.archived !== undefined) {
    if (typeof raw.archived !== 'boolean') return null
    input.archived = raw.archived
  }
  if (raw.visibility !== undefined) {
    if (raw.visibility !== 'private' && raw.visibility !== 'shared') return null
    input.visibility = raw.visibility
  }
  return Object.keys(input).length > 0 ? input : null
}

function threadRecord(row: Record<string, unknown>, viewerProfileId: string): StudioThreadRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    goal: String(row.goal),
    week: row.week === null || row.week === undefined ? null : String(row.week),
    kind: row.kind === 'brief' ? 'brief' : 'research',
    sourceTitle: row.source_title === null || row.source_title === undefined ? null : String(row.source_title),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    turnCount: Number(row.turn_count ?? 0),
    skill: skillForThread({ skill: row.skill, firstTask: row.first_task }),
    visibility: row.visibility === 'shared' ? 'shared' : 'private',
    pinned: row.pinned_at !== null && row.pinned_at !== undefined,
    archived: row.archived_at !== null && row.archived_at !== undefined,
    mine: String(row.profile_id) === viewerProfileId,
    branchOf: row.branched_from_thread_id !== null && row.branched_from_thread_id !== undefined
      ? { threadId: String(row.branched_from_thread_id), turnId: String(row.branched_from_turn_id) }
      : null,
  }
}

function verifiedWeeklyPulse(value: unknown, receipts: StudioReceipt[] | null): WeeklyPulse | undefined {
  return receipts?.some(receipt => receipt.kind === 'compose') ? readWeeklyPulse(value) : undefined
}

function turnRecord(row: Record<string, unknown>, owner = true): StudioTurnRecord {
  const managed = projectManagedAnswer(row.live)
  const receipts = parseStudioReceipts(row.receipts)
  const { weeklyPulse, ...reply } = row.reply as StudioReply
  const snapshot = verifiedWeeklyPulse(weeklyPulse, receipts)
  return {
    ...(owner ? { requestId: typeof row.request_id === 'string' ? row.request_id : null } : {}),
    ...(managed ? { answerState: managed.answerState } : {}),
    id: String(row.id),
    position: Number(row.position),
    prompt: String(row.prompt),
    task: isTask(row.task) ? row.task : null,
    reply: snapshot ? { ...reply, weeklyPulse: snapshot } : reply,
    attached: (row.attached ?? null) as StudioTurnRecord['attached'],
    live: readLive(row.live ?? null),
    receipts,
    createdAt: String(row.created_at),
  }
}

export async function listStudioThreads(request: Request, clientId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    // ?archived=1 lists the viewer's own archived discussions (only a creator can restore);
    // the default list never includes archived ones.
    const params = new URL(request.url).searchParams
    const archived = params.get('archived') === '1'
    if (archived && ['q', 'cursor', 'limit'].some(key => params.has(key))) return invalid()
    const search = readHistoryRequest(params, access)
    if (!search) return invalid()
    const limit = archived ? STUDIO_THREAD_CAP : search.limit
    const after = search.cursor
    const rows = await access.sql`
      with accessible as (
        select t.*, (t.profile_id = ${access.profileId}::uuid and t.pinned_at is not null) as viewer_pinned,
          (select f.task from studio_thread_turns f
            where f.thread_id = t.id and f.account_id = t.account_id
              and f.client_id = t.client_id and f.profile_id = t.profile_id
            order by f.position limit 1) as first_task
        from studio_threads t
        where t.account_id = ${access.accountId}::uuid and t.client_id = ${access.clientId}::uuid
          and (t.profile_id = ${access.profileId}::uuid
            or (${access.staffGrantId}::uuid is null and t.visibility = 'shared'))
          and (case when ${archived}::boolean
            then t.archived_at is not null and t.profile_id = ${access.profileId}::uuid
            else t.archived_at is null end)
      ), page as (
        select t.*, m.id as matched_turn_id, m.prompt as matched_prompt from accessible t
        left join lateral (
          select u.id, u.prompt from studio_thread_turns u
          where ${search.query}::text <> '' and u.thread_id = t.id and u.profile_id = t.profile_id
            and u.account_id = t.account_id and u.client_id = t.client_id
            and strpos(lower(normalize(u.prompt, NFKC)), ${search.query}) > 0
          order by u.position desc limit 1
        ) m on true
        where (${search.query}::text = '' or m.id is not null
          or strpos(lower(normalize(t.title, NFKC)), ${search.query}) > 0
          or strpos(lower(normalize(t.goal, NFKC)), ${search.query}) > 0
          or t.skill = any(${search.skills}::text[])
          or (t.skill is null and t.first_task = any(${search.tasks}::text[])))
          and (${after?.id ?? null}::uuid is null or (t.viewer_pinned, t.updated_at, t.id) <
            (${after?.pinned ?? false}::boolean, ${after?.time ?? null}::timestamptz, ${after?.id ?? null}::uuid))
        order by t.viewer_pinned desc, t.updated_at desc, t.id desc
        limit ${limit + 1}
      )
      select t.id, t.title, t.goal, t.week, t.kind, t.source_title, t.created_at, t.updated_at,
        t.profile_id, t.visibility, t.pinned_at, t.archived_at, t.branched_from_thread_id, t.branched_from_turn_id,
        t.skill, t.first_task, t.viewer_pinned, t.matched_turn_id, t.matched_prompt, to_char(t.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_time,
        (select count(*)::int from studio_thread_turns u where u.thread_id = t.id and u.account_id = t.account_id
          and u.client_id = t.client_id and u.profile_id = t.profile_id) as turn_count
      from page t order by t.viewer_pinned desc, t.updated_at desc, t.id desc
    `
    const truncated = rows.length > limit
    const last = rows[limit - 1]
    const nextCursor = !archived && truncated && last
      ? encodeHistoryCursor(search.scope, { pinned: Boolean(last.viewer_pinned), time: String(last.cursor_time), id: String(last.id) }) : null
    const threads = rows.slice(0, limit).map(row => ({
      ...threadRecord(row, access.profileId),
      ...(typeof row.matched_turn_id === 'string' && typeof row.matched_prompt === 'string' && {
        matchedTurn: { id: row.matched_turn_id, excerpt: matchedPromptExcerpt(row.matched_prompt, search.query) },
      }),
    }))
    return respond({ threads, truncated, nextCursor })
  } catch (error) {
    console.error('[studio] list threads failed:', error)
    return unavailable()
  }
}

export async function createStudioThread(request: Request, clientId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    let raw: unknown
    try { raw = await readLimitedJson(request, STUDIO_THREAD_BODY_LIMIT) } catch { return invalid() }
    const input = parseCreateThread(raw)
    if (!input) return invalid()
    // Branch lineage: the origin must be visible to this principal (own thread, or
    // a teammate's shared thread in the same brand) and the turn must belong to it.
    // Zero rows is the same 404 as a thread that does not exist.
    const branchOf = input.branchOf ?? null
    if (branchOf) {
      const origins = await access.sql`
        select t.id, t.profile_id from studio_threads t
        where t.id = ${branchOf.threadId}::uuid
          and t.account_id = ${access.accountId}::uuid
          and t.client_id = ${access.clientId}::uuid
          and (t.profile_id = ${access.profileId}::uuid
            or (${access.staffGrantId}::uuid is null and t.visibility = 'shared'))
        limit 1
      `
      if (!origins[0]) return notFound()
      const originTurns = await access.sql`
        select id from studio_thread_turns
        where id = ${branchOf.turnId}::uuid
          and thread_id = ${branchOf.threadId}::uuid
          and account_id = ${access.accountId}::uuid
          and client_id = ${access.clientId}::uuid
          and profile_id = ${String((origins[0] as Record<string, unknown>).profile_id)}::uuid
        limit 1
      `
      if (!originTurns[0]) return notFound()
    }
    // One statement: the thread, and for a staff principal its 'thread' audit
    // row in the client account (087), so a staff save is never unrecorded.
    const rows = await access.sql`
      with inserted as (
        insert into studio_threads (account_id, client_id, profile_id, staff_grant_id, kind, title, goal, week, source_title,
          branched_from_thread_id, branched_from_turn_id, skill)
        select ${access.accountId}::uuid, ${access.clientId}::uuid, ${access.profileId}::uuid, ${access.staffGrantId}::uuid,
          ${input.kind}, ${input.title}, ${input.goal}, ${input.week}, ${input.sourceTitle ?? null},
          ${branchOf?.threadId ?? null}::uuid, ${branchOf?.turnId ?? null}::uuid, ${input.skill ?? null}
        where (select count(*) from studio_threads
          where account_id = ${access.accountId}::uuid
            and client_id = ${access.clientId}::uuid
            and profile_id = ${access.profileId}::uuid) < ${STUDIO_THREAD_CAP}
        returning id, title, goal, week, kind, source_title, created_at, updated_at, 0 as turn_count, null as first_task, skill,
          profile_id, visibility, pinned_at, archived_at, branched_from_thread_id, branched_from_turn_id
      ), audited as (
        insert into studio_staff_audit (account_id, client_id, actor_profile_id, action)
        select ${access.accountId}::uuid, ${access.clientId}::uuid, ${access.profileId}::uuid, 'thread'
        from inserted where ${access.staffGrantId}::uuid is not null
        returning id
      )
      select inserted.* from inserted
    `
    if (!rows[0]) return respond({ error: 'STUDIO_THREAD_FULL' }, 409)
    return respond({ thread: threadRecord(rows[0] as Record<string, unknown>, access.profileId) }, 201)
  } catch (error) {
    console.error('[studio] create thread failed:', error)
    return unavailable()
  }
}

export async function getStudioThread(request: Request, clientId: string, threadId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    if (!isUuid(threadId)) return notFound()
    const rows = await access.sql`
      select t.id, t.title, t.goal, t.week, t.kind, t.source_title, t.created_at, t.updated_at,
        t.profile_id, t.visibility, t.pinned_at, t.archived_at,
        t.branched_from_thread_id, t.branched_from_turn_id, t.skill,
        (select count(*)::int from studio_thread_turns u
          where u.thread_id = t.id and u.account_id = t.account_id
            and u.client_id = t.client_id and u.profile_id = t.profile_id) as turn_count,
        (select f.task from studio_thread_turns f
          where f.thread_id = t.id and f.account_id = t.account_id
            and f.client_id = t.client_id and f.profile_id = t.profile_id
          order by f.position limit 1) as first_task
      from studio_threads t
      where t.id = ${threadId}::uuid
        and t.account_id = ${access.accountId}::uuid
        and t.client_id = ${access.clientId}::uuid
        and (t.profile_id = ${access.profileId}::uuid
          or (${access.staffGrantId}::uuid is null and t.visibility = 'shared'))
      limit 1
    `
    if (!rows[0]) return notFound()
    // A shared thread's turns belong to its creator; read them by that principal,
    // never by the viewer's, so a viewer cannot even form a query for their own rows here.
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } })
    const ownerProfileId = String((rows[0] as Record<string, unknown>).profile_id)
    const turns = await access.sql`
      select id, position, prompt, task, reply, attached, live, receipts, request_id, created_at
      from studio_thread_turns
      where thread_id = ${threadId}::uuid
        and account_id = ${access.accountId}::uuid
        and client_id = ${access.clientId}::uuid
        and profile_id = ${ownerProfileId}::uuid
      order by position asc
      limit ${STUDIO_TURN_CAP}
    `
    return respond({
      thread: threadRecord(rows[0] as Record<string, unknown>, access.profileId),
      turns: turns.map(row => turnRecord(row as Record<string, unknown>, ownerProfileId === access.profileId)),
    })
  } catch (error) {
    console.error('[studio] read thread failed:', error)
    return unavailable()
  }
}

/** The prior reply as displayed, including its verified saved weekly comparison. */
export type StudioLiveHistoryTurn = {
  position: number
  prompt: string
  live: StudioTurnLiveInput | null
  weeklyPulse?: WeeklyPulse
}

/**
 * The most recent turns before `beforePosition` of a thread this principal owns.
 * LIVE answers are composed only for the viewer's OWN thread (a shared thread is
 * readable but never writable by its viewer), so ownership is the full
 * (account, brand, profile) triple. A miss means "no such thread for this
 * principal" and reads as null; the caller 404s and never guesses a thread.
 */
export async function readOwnStudioHistory(
  access: StudioBrandAccess,
  threadId: string,
  beforePosition: number,
  limit = 10,
): Promise<StudioLiveHistoryTurn[] | null> {
  if (!isUuid(threadId)) return null
  const threads = await access.sql`
    select t.id
    from studio_threads t
    where t.id = ${threadId}::uuid
      and t.account_id = ${access.accountId}::uuid
      and t.client_id = ${access.clientId}::uuid
      and t.profile_id = ${access.profileId}::uuid
    limit 1
  `
  if (!threads[0]) return null
  const rows = await access.sql`
    select position, prompt, live, reply->'weeklyPulse' as weekly_pulse, receipts
    from studio_thread_turns
    where thread_id = ${threadId}::uuid
      and account_id = ${access.accountId}::uuid
      and client_id = ${access.clientId}::uuid
      and profile_id = ${access.profileId}::uuid
      and position < ${beforePosition}
    order by position desc
    limit ${limit}
  `
  return (rows as Record<string, unknown>[]).reverse().map(row => ({
    position: Number(row.position),
    prompt: String(row.prompt),
    live: readLive(row.live ?? null),
    weeklyPulse: verifiedWeeklyPulse(row.weekly_pulse, parseStudioReceipts(row.receipts)),
  }))
}

/** The stored row of a thread this principal owns, through the list projection. */
async function readOwnThreadRow(access: StudioBrandAccess, threadId: string): Promise<Record<string, unknown> | null> {
  const rows = await access.sql`
    select t.id, t.title, t.goal, t.week, t.kind, t.source_title, t.created_at, t.updated_at,
      t.profile_id, t.visibility, t.pinned_at, t.archived_at,
      t.branched_from_thread_id, t.branched_from_turn_id, t.skill,
      (select count(*)::int from studio_thread_turns u
        where u.thread_id = t.id and u.account_id = t.account_id
          and u.client_id = t.client_id and u.profile_id = t.profile_id) as turn_count,
      (select f.task from studio_thread_turns f
        where f.thread_id = t.id and f.account_id = t.account_id
          and f.client_id = t.client_id and f.profile_id = t.profile_id
        order by f.position limit 1) as first_task
    from studio_threads t
    where t.id = ${threadId}::uuid
      and t.account_id = ${access.accountId}::uuid
      and t.client_id = ${access.clientId}::uuid
      and t.profile_id = ${access.profileId}::uuid
    limit 1`
  return (rows[0] as Record<string, unknown> | undefined) ?? null
}

/**
 * A thread's lifecycle, owner only: rename, pin/unpin, archive/restore, and
 * share/unshare with the rest of the brand (read-only for them). One statement
 * scoped by (account, client, profile) means zero rows is the same 404 for
 * "absent", "not yours" and "a teammate's shared thread".
 */
export async function updateStudioThread(request: Request, clientId: string, threadId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    if (!isUuid(threadId)) return notFound()
    let raw: unknown
    try { raw = await readLimitedJson(request, STUDIO_THREAD_BODY_LIMIT) } catch { return invalid() }
    const input = parseUpdateThread(raw)
    if (!input) return invalid()
    // A staff thread is audit-bound to its grant; sharing it would expose a client
    // thread outside that grant. Every other lifecycle change is still allowed.
    if (access.staffGrantId && input.visibility !== undefined) return invalid()
    const rows = await access.sql`
      update studio_threads set
        title = coalesce(${input.title ?? null}::text, title),
        visibility = coalesce(${input.visibility ?? null}::text, visibility),
        pinned_at = case
          when ${input.pinned === undefined ? null : input.pinned}::boolean is null then pinned_at
          when ${input.pinned === true}::boolean then clock_timestamp()
          else null end,
        archived_at = case
          when ${input.archived === undefined ? null : input.archived}::boolean is null then archived_at
          when ${input.archived === true}::boolean then clock_timestamp()
          else null end,
        updated_at = case when ${input.title !== undefined || input.archived !== undefined}::boolean
          then clock_timestamp() else updated_at end
      where id = ${threadId}::uuid
        and account_id = ${access.accountId}::uuid
        and client_id = ${access.clientId}::uuid
        and profile_id = ${access.profileId}::uuid
      returning id
    `
    if (!rows[0]) return notFound()
    const thread = await readOwnThreadRow(access, threadId)
    return thread ? respond({ thread: threadRecord(thread, access.profileId) }) : notFound()
  } catch (error) {
    console.error('[studio] update thread failed:', error)
    return unavailable()
  }
}

/**
 * The stored turn for one idempotency key, if this thread already has it. Every
 * query is scoped by (account, client, profile), so a key from another thread or
 * principal reads as absent rather than as someone else's turn.
 */
async function readTurnByRequest(access: StudioBrandAccess, threadId: string, requestId: string): Promise<Record<string, unknown> | null> {
  const rows = await access.sql`
    select id, position, prompt, task, reply, attached, live, receipts, request_id, created_at
    from studio_thread_turns
    where thread_id = ${threadId}::uuid
      and request_id = ${requestId}::uuid
      and account_id = ${access.accountId}::uuid
      and client_id = ${access.clientId}::uuid
      and profile_id = ${access.profileId}::uuid
    limit 1
  `
  return (rows[0] as Record<string, unknown> | undefined) ?? null
}

function replayTurn(row: Record<string, unknown>, input: StudioTurnCreateInput): Response {
  const turn = turnRecord(row)
  if (turn.reply.weeklyPulse?.sourceTurnId !== input.sourceTurnId) return respond({ error: 'STUDIO_THREAD_CHANGED' }, 409)
  return respond({ turn })
}

export async function appendStudioTurn(request: Request, clientId: string, threadId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    if (!isUuid(threadId)) return notFound()
    let raw: unknown
    try { raw = await readLimitedJson(request, STUDIO_TURN_BODY_LIMIT) } catch { return invalid() }
    const input = parseCreateTurn(raw)
    if (!input) return invalid()
    // A staff view cannot attach a source (that reads the viewer's own account).
    if (access.staffGrantId && input.attached) return invalid()
    const owned = await access.sql`
      select id from studio_threads
      where id = ${threadId}::uuid
        and account_id = ${access.accountId}::uuid
        and client_id = ${access.clientId}::uuid
        and profile_id = ${access.profileId}::uuid
      limit 1
    `
    if (!owned[0]) return notFound()
    // A retried append (same client request id) returns the stored turn, not a
    // duplicate position. This is checked before composing so a retry costs no read.
    if (input.requestId) {
      const existing = await readTurnByRequest(access, threadId, input.requestId)
      if (existing) return replayTurn(existing, input)
    }
    let expectedPosition: number | null = input.previousTurnId === null ? 0 : null
    let priorWeek: WeeklyPulse | undefined
    let followup: WeeklyPulse | undefined
    const focus = input.sourceTurnId ? selectedWeekFocus(input.prompt) : input.task === null ? weeklyFollowupFocus(input.prompt) : null
    if (input.previousTurnId) {
      const sourceId = input.sourceTurnId ?? input.previousTurnId
      const rows = await access.sql`
        select id, position, reply->'weeklyPulse' as weekly_pulse, receipts,
          case when ${focus === 'example'} then reply->'observations' end as observations
        from studio_thread_turns
        where id in (${input.previousTurnId}::uuid, ${sourceId}::uuid) and thread_id = ${threadId}::uuid
          and account_id = ${access.accountId}::uuid and client_id = ${access.clientId}::uuid
          and profile_id = ${access.profileId}::uuid`
      const prior = rows.find(row => row.id === input.previousTurnId!.toLowerCase())
      const source = rows.find(row => row.id === sourceId.toLowerCase())
      if (!prior) return respond({ error: 'STUDIO_THREAD_CHANGED' }, 409)
      expectedPosition = Number(prior.position) + 1
      if (focus && source) priorWeek = verifiedWeeklyPulse(source.weekly_pulse, parseStudioReceipts(source.receipts))
      // An implicit follow-up can still report that its preceding week was missing.
      followup = !input.sourceTurnId && priorWeek && priorWeek.status !== 'ready' ? { status: priorWeek.status, selectedWeek: priorWeek.selectedWeek } :
        focusWeeklyReply(priorWeek, focus, focus === 'example' ? weeklyObservation(priorWeek, source?.observations) : undefined)
      if (input.sourceTurnId && !followup) return respond({ error: 'STUDIO_SOURCE_UNAVAILABLE' }, 409)
    }
    let reply: StudioReply
    let receipts: StudioReceipt[] | null
    if (input.requestId) {
      // The two IDs may differ. The source supplies evidence while the preceding turn fences the append.
      let composed: Awaited<ReturnType<typeof composeStudioTurn>> = null
      try {
        composed = await composeStudioTurn({
          accountId: access.accountId, clientId: access.clientId,
          language: input.language ?? 'en', prompt: input.prompt, task: input.task,
          ...(followup && { followup: { ...followup, sourceTurnId: input.sourceTurnId } }),
        })
      } catch { /* Optional saved context must not discard a durable chat prompt. */ }
      if (!composed && (input.sourceTurnId || (priorWeek?.status === 'ready' && (focus === 'changes' || focus === 'action')))) return unavailable()
      reply = composed?.reply ?? {
        status: 'insufficient', template: null, observations: [], scan: null, researchSteps: [],
        coverage: { pulse: 'missing', citations: 'missing', scan: 'missing', live: 'unsupported' },
      }
      // No invented compose/read receipt: null is explicitly unknown, not an
      // empty successful evidence selection. The model may still answer chat.
      receipts = composed?.receipts ?? null
    } else {
      reply = input.reply as StudioReply
      receipts = null
    }
    const rows = await access.sql`
      with next as (
        select coalesce(max(position) + 1, 0) as position, count(*)::int as count
        from studio_thread_turns
        where thread_id = ${threadId}::uuid
          and account_id = ${access.accountId}::uuid
          and client_id = ${access.clientId}::uuid
          and profile_id = ${access.profileId}::uuid
      ), inserted as (
        insert into studio_thread_turns (thread_id, account_id, client_id, profile_id, position, prompt, task, reply, attached, receipts, request_id)
        select t.id, t.account_id, t.client_id, t.profile_id,
          next.position, ${input.prompt}, ${input.task}, ${JSON.stringify(reply)}::jsonb, ${input.attached ? JSON.stringify(input.attached) : null}::jsonb,
          ${receipts ? JSON.stringify(receipts) : null}::jsonb, ${input.requestId ?? null}::uuid
        from studio_threads t cross join next
        where t.id = ${threadId}::uuid and t.account_id = ${access.accountId}::uuid
          and t.client_id = ${access.clientId}::uuid and t.profile_id = ${access.profileId}::uuid
          and next.count < ${STUDIO_TURN_CAP} and next.position = coalesce(${expectedPosition}::int, next.position)
        -- The position constraint also catches an append committed after this statement's snapshot.
        on conflict do nothing
        returning id, position, prompt, task, reply, attached, live, receipts, request_id, created_at, thread_id, account_id, client_id, profile_id
      ), touched as (
        update studio_threads t set updated_at = clock_timestamp() from inserted i
        where t.id = i.thread_id and t.account_id = i.account_id and t.client_id = i.client_id and t.profile_id = i.profile_id
      )
      select inserted.*, next.count as prior_count from next left join inserted on true
    `
    if (!rows[0]?.id) {
      // A concurrent retry can win either unique constraint. Read it back before reporting any conflict.
      if (input.requestId) {
        const existing = await readTurnByRequest(access, threadId, input.requestId)
        if (existing) return replayTurn(existing, input)
      }
      const full = Number(rows[0]?.prior_count) >= STUDIO_TURN_CAP
      return respond({ error: full ? 'STUDIO_THREAD_FULL' : 'STUDIO_THREAD_CHANGED' }, 409)
    }
    return respond({ turn: turnRecord(rows[0] as Record<string, unknown>) }, 201)
  } catch (error) {
    console.error('[studio] append turn failed:', error)
    return unavailable()
  }
}

export async function finalizeStudioTurn(request: Request, clientId: string, threadId: string): Promise<Response> {
  try {
    const access = await authorizeStudioBrand(clientId)
    if (access instanceof Response) return access
    if (!isUuid(threadId)) return notFound()
    let raw: unknown
    try { raw = await readLimitedJson(request, STUDIO_TURN_BODY_LIMIT) } catch { return invalid() }
    const input = parseFinalizeLive(raw)
    if (!input) return invalid()
    // A staff view never runs a LIVE answer, so it has none to record.
    if (access.staffGrantId) return invalid()
    const current = await access.sql`
      select id, position, prompt, task, reply, attached, live, receipts, request_id, created_at
      from studio_thread_turns
      where thread_id = ${threadId}::uuid and position = ${input.position}
        and account_id = ${access.accountId}::uuid and client_id = ${access.clientId}::uuid and profile_id = ${access.profileId}::uuid
      limit 1`
    if (!current[0]) return notFound()
    if (current[0].live !== null && current[0].live !== undefined) {
      // Old browser clients may acknowledge the exact committed projection, but
      // cannot replace a server claim/completion with an invented provider reply.
      return isDeepStrictEqual(readLive(current[0].live), input.live)
        ? respond({ turn: turnRecord(current[0] as Record<string, unknown>) })
        : respond({ error: ANSWER_CONFLICT }, 409)
    }
    if ('reply' in input.live) return respond({ error: ANSWER_CONFLICT }, 409)
    // Legacy error-only finalization remains supported. It races safely with
    // the new server claim: at most one can replace NULL, neither overwrites it.
    const rows = await access.sql`
      update studio_thread_turns set live = ${JSON.stringify(input.live)}::jsonb
      where thread_id = ${threadId}::uuid and position = ${input.position} and live is null
        and account_id = ${access.accountId}::uuid and client_id = ${access.clientId}::uuid and profile_id = ${access.profileId}::uuid
      returning id, position, prompt, task, reply, attached, live, receipts, request_id, created_at`
    if (!rows[0]) return respond({ error: ANSWER_CONFLICT }, 409)
    await access.sql`
      update studio_threads set updated_at = clock_timestamp()
      where id = ${threadId}::uuid
        and account_id = ${access.accountId}::uuid
        and client_id = ${access.clientId}::uuid
        and profile_id = ${access.profileId}::uuid
    `
    return respond({ turn: turnRecord(rows[0] as Record<string, unknown>) })
  } catch (error) {
    console.error('[studio] finalize turn failed:', error)
    return unavailable()
  }
}
