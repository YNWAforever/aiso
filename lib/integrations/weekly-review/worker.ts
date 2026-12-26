import 'server-only'
import { conflict } from '@/lib/enterprise/store'
import { approvedInput, observe, readiness, receipt, type ReviewAdapter } from './adapter'
import { recommend } from './project'
import { inspect } from './policy'
import { claim, transition, type Key } from './store'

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

async function current(key: Key) {
  const result = await inspect(key, { artifactId: key.artifactId, hash: key.hash })
  if (!result.key || result.key.revision !== key.revision) return conflict()
  return result
}

/** One durable step per authenticated POST. A GET is always side-effect free. */
export async function step(key: Key, operation: 'request' | 'advance', adapter: ReviewAdapter | null) {
  const { view, job } = await current(key)
  let token: string | null
  if (operation === 'request') {
    if (job) return
    if (!view.canRequest) return conflict()
    token = await claim(key, view.simulate ? null : recommend(view.facts.visibility))
    if (!token || !view.simulate) return
  } else {
    if (!job) return conflict()
    if (job.expired) {
      await transition(key, { kind: 'expire' })
      return
    }
    if (job.state !== 'waiting' || !job.due) return
    token = await transition(key, { kind: 'poll' })
    if (!token) return
  }

  const fresh = await current(key)
  if (!fresh.job || fresh.job.expired || !fresh.view.simulate ||
    (operation === 'request' && !fresh.view.canRequest) ||
    fresh.job.state !== (operation === 'request' ? 'submitting' : 'reading')) return conflict()
  const ready = readiness(adapter)
  if (ready !== 'ready' || !adapter) {
    await transition(key, { kind: 'finish', token, state: ready === 'budget' ? 'budget' : 'held', reason: ready })
    return
  }
  if (operation === 'request') {
    const reference = receipt(await bounded(() => adapter.submit(approvedInput(fresh.view.facts.visibility))))
    await current(key)
    await transition(key, reference
      ? { kind: 'finish', token, state: 'waiting', reference, reason: 'accepted' }
      : { kind: 'finish', token, state: 'reconcile', reason: 'unknown_receipt' })
  } else {
    const { reference, polls } = fresh.job
    if (!reference) return conflict()
    const raw = await bounded(() => adapter.read(reference))
    const checked = await current(key)
    const decision = raw === null ? { state: 'reconcile', reason: 'timeout' } as const :
      observe(raw, reference, recommend(checked.view.facts.visibility), polls)
    await transition(key, { kind: 'finish', token, ...decision })
  }
}
