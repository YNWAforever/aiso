import 'server-only'
import { createHash } from 'node:crypto'
import { createTranslator } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { STUDIO_SKILLS } from './skills'
import { normalizeThreadSearch, THREAD_SEARCH_LIMIT, threadSkillLabelKey } from './thread-list'

export const STUDIO_THREAD_LIST_LIMIT = 50

type HistoryCursor = { pinned: boolean; time: string; id: string }
const utcTimestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

export function encodeHistoryCursor(scope: string, { pinned, time, id }: HistoryCursor) {
  return Buffer.from(JSON.stringify([scope, pinned, time, id])).toString('base64url')
}

function readCursor(input: string, scope: string): HistoryCursor | null {
  if (!/^[A-Za-z\d_-]{1,256}$/.test(input)) return null
  try {
    const tuple: unknown = JSON.parse(Buffer.from(input, 'base64url').toString('utf8'))
    if (!Array.isArray(tuple) || tuple.length !== 4) return null
    const [key, pinned, time, id] = tuple
    if (key !== scope || typeof pinned !== 'boolean' || typeof time !== 'string' || !utcTimestamp.test(time) || typeof id !== 'string' || !uuid.test(id)) return null
    // The date has to round-trip, but the SQL cursor retains all six fractional digits.
    if (new Date(time).toISOString() !== time.slice(0, 23) + 'Z') return null
    return { pinned, time, id }
  } catch { return null }
}

export function readHistoryRequest(params: URLSearchParams, principal: { accountId: string; clientId: string; profileId: string; staffGrantId: string | null }) {
  const raw = params.get('q') ?? ''
  const locale = params.get('locale') ?? 'en'
  const rawLimit = params.get('limit') ?? String(STUDIO_THREAD_LIST_LIMIT)
  if (raw.length > THREAD_SEARCH_LIMIT || raw.includes('\0') || (locale !== 'en' && locale !== 'zh-HK')) return null
  if (!/^[1-9]\d?$/.test(rawLimit) || Number(rawLimit) > STUDIO_THREAD_LIST_LIMIT) return null
  const query = normalizeThreadSearch(raw)
  const scope = createHash('sha256').update(JSON.stringify([principal.accountId, principal.clientId, principal.profileId, principal.staffGrantId, locale, query])).digest('base64url')
  const token = params.get('cursor')
  const cursor = token === null ? null : readCursor(token, scope)
  if (token !== null && !cursor) return null
  const t = createTranslator({ locale, messages: (locale === 'en' ? en : zh).conversationStudio })
  const matchingSkills = query ? STUDIO_SKILLS.filter(skill => {
    const label = threadSkillLabelKey(skill.id)
    return label && normalizeThreadSearch(t(label)).includes(query)
  }) : []
  return { query, scope, cursor, limit: Number(rawLimit), skills: matchingSkills.map(skill => skill.id), tasks: matchingSkills.flatMap(skill => skill.task ?? []) }
}
