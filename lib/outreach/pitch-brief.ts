import type { db } from '@/lib/db'
import type { PulseScope } from '@/lib/pulse/runs/schema'

type Sql = ReturnType<typeof db>

// The per-brand pitch brief (migration 122). The DB checks every field's length
// except each point's, so parsePitchBrief is the only enforcement of "1-200 chars a point".

export type PitchBrief = {
  offer: string
  points: string[]
  signerName: string
  signerRole: string
  link: string | null
  version: number
  updatedAt: string
}

export type PitchBriefInput = Omit<PitchBrief, 'version' | 'updatedAt'>
export type PitchBriefField = 'offer' | 'points' | 'signerName' | 'signerRole' | 'link'
export type ParsedPitchBrief = { ok: true; value: PitchBriefInput } | { ok: false; field: PitchBriefField }

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null
}

export function parsePitchBrief(input: unknown): ParsedPitchBrief {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const offer = text(raw.offer, 500)
  if (offer === null) return { ok: false, field: 'offer' }

  if (!Array.isArray(raw.points)) return { ok: false, field: 'points' }
  const points: string[] = []
  for (const line of raw.points) {
    if (typeof line !== 'string') return { ok: false, field: 'points' }
    const trimmed = line.trim()
    if (trimmed) points.push(trimmed)
  }
  if (points.length < 1 || points.length > 3 || points.some(p => p.length > 200)) return { ok: false, field: 'points' }

  const signerName = text(raw.signerName, 100)
  if (signerName === null) return { ok: false, field: 'signerName' }
  const signerRole = text(raw.signerRole, 100)
  if (signerRole === null) return { ok: false, field: 'signerRole' }

  let link: string | null = null
  if (raw.link !== undefined && raw.link !== null) {
    if (typeof raw.link !== 'string') return { ok: false, field: 'link' }
    const trimmed = raw.link.trim()
    if (trimmed) {
      let url: URL | null = null
      try { url = new URL(trimmed) } catch { /* invalid */ }
      if (!url || url.protocol !== 'https:' || trimmed.length > 500) return { ok: false, field: 'link' }
      link = trimmed
    }
  }
  return { ok: true, value: { offer, points, signerName, signerRole, link } }
}

type BriefRow = {
  offer: string
  points: string[]
  signer_name: string
  signer_role: string
  link: string | null
  version: number
  updated_at: Date | string
}

const toBrief = (r: BriefRow): PitchBrief => ({
  offer: r.offer,
  points: r.points,
  signerName: r.signer_name,
  signerRole: r.signer_role,
  link: r.link,
  version: Number(r.version),
  updatedAt: new Date(r.updated_at).toISOString(),
})

export async function loadPitchBrief(sql: Sql, scope: PulseScope): Promise<PitchBrief | null> {
  const rows = (await sql`
    select offer, points, signer_name, signer_role, link, version, updated_at
    from outreach_pitch_briefs
    where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid
    limit 1`) as BriefRow[]
  return rows[0] ? toBrief(rows[0]) : null
}

export async function savePitchBrief(sql: Sql, scope: PulseScope, actorId: string, brief: PitchBriefInput): Promise<PitchBrief> {
  const rows = (await sql`
    insert into outreach_pitch_briefs (account_id, client_id, offer, points, signer_name, signer_role, link, version, updated_by, updated_at)
    values (${scope.accountId}, ${scope.clientId}::uuid, ${brief.offer}, ${brief.points}, ${brief.signerName}, ${brief.signerRole}, ${brief.link}, 1, ${actorId}::uuid, now())
    on conflict (account_id, client_id) do update set
      offer = excluded.offer,
      points = excluded.points,
      signer_name = excluded.signer_name,
      signer_role = excluded.signer_role,
      link = excluded.link,
      version = outreach_pitch_briefs.version + 1,
      updated_by = excluded.updated_by,
      updated_at = now()
    where outreach_pitch_briefs.account_id = ${scope.accountId}
    returning offer, points, signer_name, signer_role, link, version, updated_at`) as BriefRow[]
  if (!rows[0]) throw new Error('pitch brief save returned no row')
  return toBrief(rows[0])
}
