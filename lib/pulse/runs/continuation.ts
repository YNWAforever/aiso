import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { isoDate } from '@/lib/iso-date'
import { hasDueItems, readPulseTarget, unblockConfiguredItems } from './queue'
import { runPulseChunk } from './service'
import type { PulseScope } from './schema'

export type AcceptedPulse = PulseScope & { runId: string }
// A reservation contains at most 250 items. Allow one collection and one classification pass per five.
export const MAX_CONTINUATION_BATCHES = 100

/** Only the original, reserved workload can be advanced by this callback. */
async function advanceAcceptedPulse(work: AcceptedPulse, batchNumber: number) {
  if (!isFeatureEnabled('pulse_attempts')) return
  const deadlineAt = Date.now() + 40_000
  const [reservation] = await db()`select r.scan_week from pulse_runs r
    join pulse_run_reservations z on z.run_id=r.id and z.client_id=r.client_id and z.account_id=r.account_id
    where r.id=${work.runId}::uuid and r.client_id=${work.clientId}::uuid and r.account_id=${work.accountId}::uuid`
  if (!reservation) return
  const target = await readPulseTarget(work.clientId)
  if (!target || target.accountId !== work.accountId || !target.allowedPlatforms.length) return
  const run = { ...target, id: work.runId, scanWeek: isoDate(reservation.scan_week, '') }
  if (batchNumber === 1) await unblockConfiguredItems(run)
  if (!await hasDueItems(run) || Date.now() + 10_000 >= deadlineAt) return
  const batch = await runPulseChunk(work, {
    runId: run.id, scanWeek: run.scanWeek, platforms: run.allowedPlatforms, limit: 5, deadlineAt,
  })
  if (!process.env.OPENROUTER_API_KEY || batchNumber >= MAX_CONTINUATION_BATCHES || batch.coverage.status === 'completed' || !await hasDueItems(run)) return
  await requestNextBatch(work, batchNumber + 1)
}

async function requestNextBatch(work: AcceptedPulse, batchNumber: number) {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) throw new Error('Pulse continuation authentication unavailable')
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-cron-secret': secret }
  let origin: string
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) {
    const host = process.env.VERCEL_URL
    if (!host || !/^[a-z0-9-]+\.vercel\.app$/.test(host)) throw new Error('Pulse deployment origin unavailable')
    origin = `https://${host}`
    if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers['x-vercel-protection-bypass'] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  } else {
    if (!process.env.NEXT_PUBLIC_APP_URL) throw new Error('Local pulse origin unavailable')
    const local = new URL(process.env.NEXT_PUBLIC_APP_URL)
    if (!['localhost','127.0.0.1','[::1]'].includes(local.hostname) || !['http:','https:'].includes(local.protocol)) throw new Error('Local pulse origin unavailable')
    origin = local.origin
  }
  const response = await fetch(new URL('/api/pulse/run', origin), {
    method: 'POST', headers, body: JSON.stringify({ mode: 'continue', ...work, batchNumber }),
    redirect: 'error', signal: AbortSignal.timeout(5_000), cache: 'no-store',
  })
  if (response.status !== 202) throw new Error('Pulse continuation was not accepted')
}

/** Errors leave the ledger available to the scheduled repair worker. */
export async function wakeAcceptedPulse(work: AcceptedPulse, batchNumber = 1) {
  try { await advanceAcceptedPulse(work, batchNumber) }
  catch { console.error('[pulse/user] continuation interrupted; saved run remains available for repair') }
}
