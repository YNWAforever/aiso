import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PulseScope } from './schema'

export type AcceptedPulse = PulseScope & { runId: string }
export type PulseBatch = AcceptedPulse & { batchNumber: number }
export const CONTINUATION_TOPIC = 'pulse-run-continuation'
// At most 250 answers, with room for separate collection and classification passes of five.
export const MAX_CONTINUATION_BATCHES = 100

function signature({ accountId, clientId, runId, batchNumber }: PulseBatch): Buffer {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) throw new Error('Pulse continuation authentication unavailable')
  return createHmac('sha256', secret)
    .update(JSON.stringify([CONTINUATION_TOPIC, process.env.VERCEL_DEPLOYMENT_ID, accountId, clientId, runId, batchNumber]))
    .digest()
}

export function signPulseBatch(batch: PulseBatch) {
  return { ...batch, signature: signature(batch).toString('hex') }
}

export function verifyPulseBatch(value: unknown): PulseBatch | null {
  if (!value || typeof value !== 'object') return null
  const { accountId, clientId, runId, batchNumber, signature: supplied } = value as Record<string, unknown>
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  if (typeof accountId !== 'string' || !uuid.test(accountId) || typeof clientId !== 'string' || !uuid.test(clientId)
    || typeof runId !== 'string' || !uuid.test(runId) || typeof batchNumber !== 'number' || !Number.isInteger(batchNumber)
    || batchNumber < 2 || batchNumber > MAX_CONTINUATION_BATCHES || typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied)) return null
  const batch = { accountId, clientId, runId, batchNumber }
  return timingSafeEqual(signature(batch), Buffer.from(supplied, 'hex')) ? batch : null
}
