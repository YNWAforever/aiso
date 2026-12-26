import 'server-only'
import { conflict } from '@/lib/enterprise/store'
import { approvedInput, observe, readiness, receipt, type ReviewAdapter } from './adapter'
import { recommend } from './project'
import { inspect } from './policy'
import { transition, type Key } from './store'

async function bounded(operation: () => Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([operation(), new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 4000)
    })])
  } catch {
    return null
  } finally { clearTimeout(timer) }
}

/** One worker step. A manager can inspect an existing receipt but never resubmit it. */
export async function processJob(key: Key, adapter: ReviewAdapter | null, manualPolls?: number) {
  const current = () => inspect(key, { artifactId: key.artifactId, hash: key.hash })
  const { job, view } = await current()
  const manual = manualPolls !== undefined
  if (!job || view.revision !== key.revision || !view.simulate) {
    if (manual) return conflict()
    if (view.hold && ['searchGap','currency','incomplete','visibilityGap'].includes(view.hold)) {
      await transition(key, { kind: 'evidence_changed' })
      await transition(key, { kind: 'expire' })
    }
    return false
  }
  const submit = job.state === 'queued'
  if (manual) {
    if (view.recovery !== 'check' || job.polls !== manualPolls) return conflict()
  } else {
    if (job.requested_by !== key.actor || !view.canRequest) return false
    if (job.expired) {
      await transition(key, { kind: 'expire' })
      return false
    }
    if (!submit && (job.state !== 'waiting' || !job.due)) return false
  }
  const token = await transition(key, manual ? { kind: 'check', polls: manualPolls } : { kind: submit ? 'submit' : 'poll' })
  if (!token) return manual ? conflict() : false
  const fresh = await current()
  if (!fresh.job || fresh.job.expired || fresh.job.lease_token !== token || (manual && !fresh.job.manager) ||
    fresh.view.revision !== key.revision ||
    !fresh.view.canRequest || fresh.job.state !== (submit ? 'submitting' : 'reading')) return false

  const ready = readiness(adapter)
  if (ready !== 'ready' || !adapter) {
    await transition(key, { kind: 'finish', token, manual, state: ready === 'budget' ? 'budget' : 'held', reason: ready })
    return false
  }
  const { reference, polls } = fresh.job
  const raw = submit
    ? await bounded(() => adapter.submit(approvedInput(fresh.view.facts.visibility)))
    : reference ? await bounded(() => adapter.read(reference)) : null

  const checked = await current()
  if (!checked.job || checked.view.revision !== key.revision || !checked.view.canRequest ||
    (manual && !checked.job.manager)) return manual ? conflict() : false
  if (submit) {
    const ack = receipt(raw)
    const saved = await transition(key, ack
      ? { kind: 'finish', token, state: 'waiting', reference: ack, reason: 'accepted' }
      : { kind: 'finish', token, state: 'reconcile', reason: 'unknown_receipt' })
    return !!(saved && ack)
  }
  const decision = raw === null || !reference ? { state: 'reconcile', reason: 'timeout' } as const :
    observe(raw, reference, recommend(checked.view.facts.visibility), polls)
  const result = manual && decision.state === 'waiting'
    ? { state: 'reconcile', reason: 'still_pending' } as const : decision
  const saved = await transition(key, { kind: 'finish', token, manual, ...result })
  if (manual && !saved) return conflict()
  return !!saved && result.state === 'waiting'
}
