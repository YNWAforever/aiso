import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { isoDate } from '@/lib/iso-date'
import { aiOverviewCollectorConfig, AIO_PLATFORM } from '../aio'
import { hasDueItems, readPulseTarget, unblockConfiguredItems } from './queue'
import { runPulseChunk } from './service'
import { send } from '@vercel/queue'
import { CONTINUATION_TOPIC, MAX_CONTINUATION_BATCHES, signPulseBatch, type AcceptedPulse } from './continuation-message'
import { hasReservedRecheckRun } from './recheck-guard'
import type { PulseRunPurpose } from './schema'
import { pilotAllowsClient, pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import { PILOT_PLATFORM } from '@/lib/pulse/pilot/contract'

export { MAX_CONTINUATION_BATCHES }
export type { AcceptedPulse }

/** Only the original, reserved workload can be advanced by this callback. */
export async function advanceAcceptedPulse(work: AcceptedPulse, batchNumber: number) {
  const gate = pulseExecutionGate()
  if (gate.state === 'blocked') return
  const pilot = gate.state === 'pilot'
  if (pilot && !pilotAllowsClient(gate, work.clientId)) return
  if (!isFeatureEnabled('pulse_attempts')) return
  const deadlineAt = Date.now() + 40_000
  const [reservation] = await db()`select r.scan_week,r.purpose from pulse_runs r
    join pulse_run_reservations z on z.run_id=r.id and z.client_id=r.client_id and z.account_id=r.account_id
    where r.id=${work.runId}::uuid and r.client_id=${work.clientId}::uuid and r.account_id=${work.accountId}::uuid`
  if (!reservation) return
  if (pilot && reservation.purpose !== 'canonical') return
  // Rollback stops future recheck continuation without deleting its evidence.
  if (reservation.purpose === 'recheck' && !isFeatureEnabled('pulse_answer_recheck')) return
  if (reservation.purpose === 'recheck' && !(await hasReservedRecheckRun(work, work.runId))) return
  const target = await readPulseTarget(work.clientId)
  if (!target || target.accountId !== work.accountId || !target.allowedPlatforms.length) return
  if (pilot && !target.allowedPlatforms.includes(PILOT_PLATFORM)) return
  const run = { ...target, allowedPlatforms: pilot ? [PILOT_PLATFORM] : target.allowedPlatforms,
    id: work.runId, scanWeek: isoDate(reservation.scan_week, ''), purpose: reservation.purpose as PulseRunPurpose }
  if (batchNumber === 1) await unblockConfiguredItems(run)
  if (!await hasDueItems(run) || Date.now() + 10_000 >= deadlineAt) return
  const batch = await runPulseChunk(work, {
    runId: run.id, scanWeek: run.scanWeek, platforms: run.allowedPlatforms, limit: 5, deadlineAt,
  })
  const providerReady = pilot || !!process.env.OPENROUTER_API_KEY || (run.allowedPlatforms.includes(AIO_PLATFORM) && !!aiOverviewCollectorConfig())
  if (!providerReady || batchNumber >= MAX_CONTINUATION_BATCHES || batch.coverage.status === 'completed' || !await hasDueItems(run)) return
  await requestNextBatch(work, batchNumber + 1)
}

async function requestNextBatch(work: AcceptedPulse, batchNumber: number) {
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV === 'preview' || process.env.VERCEL_ENV === 'production') {
    if (!process.env.VERCEL_DEPLOYMENT_ID) throw new Error('Pulse deployment ID unavailable')
    await send(CONTINUATION_TOPIC, signPulseBatch({ ...work, batchNumber }), { retentionSeconds: 3600 })
    return
  }
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) throw new Error('Pulse continuation authentication unavailable')
  const headers = { 'content-type': 'application/json', 'x-cron-secret': secret }
  const local = new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'about:blank')
  if (!['localhost','127.0.0.1','[::1]'].includes(local.hostname) || !['http:','https:'].includes(local.protocol)) throw new Error('Local pulse origin unavailable')
  const response = await fetch(new URL('/api/pulse/run', local.origin), {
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
