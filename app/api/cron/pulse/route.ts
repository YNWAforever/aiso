import { NextResponse, after, type NextRequest } from 'next/server'

import { appOrigin } from '@/lib/app-origin'
import { matchesCronSecret } from '@/lib/security/cron-secret'
import { startCronRun, finishCronRun } from '@/lib/cron/recordRun'
import { db } from '@/lib/db'
import { countConfiguredClients, currentScanWeek, selectPendingClientPage, type CandidateCursor, type PendingClientPage } from '@/lib/pulse/schedule'
import {isFeatureEnabled} from '@/lib/flags'
import {runLedgerCron} from '@/lib/pulse/runs/cron'
import {pulseExecutionGate} from '@/lib/pulse/pilot/gate'

export const dynamic = 'force-dynamic'

/**
 * How far the chain may run before it stops on its own.
 *
 * A full week is roughly (clients x active prompts) steps now that a hop scans
 * one prompt: about 24 per client at the 24 prompts onboarding seeds. 200 covers
 * the current book of brands in one chain; beyond that the next daily firing
 * picks up where this left off, because progress lives in the data rather than
 * in the chain.
 *
 * It exists to bound cost if a bug ever makes "work remaining" permanently true.
 */
const MAX_CHAIN = 200

/**
 * How many prompts one producer call may scan.
 *
 * Three prompts (the producer default) finish in 45–58s in production, which is
 * most of this function's 60s ceiling. The chain then dies at the budget check
 * below: one chunk per daily firing covered at most one brand, so brands created
 * later were never reached and the weekly rollup stayed empty. One prompt takes
 * roughly a third of that, leaving the awaited `after()` hop room to finish.
 * Throughput therefore comes from the chain, not from a bigger chunk.
 */
const CRON_CHUNK = 1

/**
 * Only schedule the next hop while the current invocation still has this much
 * of its 60s ceiling left. `after()` awaits the next hop's response, so a slow
 * chunk must not start a successor that would outlive the caller and break the
 * chain. Typical one-prompt chunks use about 20s, well inside this.
 */
const CHAIN_HEADROOM_MS = 30_000

/** Deadline for the pending-client lookup; it must land before the response. */
const BUDGET_MS = 45_000

/**
 * Schedules the next hop once this response is sent. Every continuation goes
 * through here so the chain has one self-origin call site. A dropped link costs
 * throughput, not correctness: the next scheduled firing resumes from the same
 * derived progress.
 */
function chainTo(hop: number, cronSecret: string, candidateAfter?: CandidateCursor | null) {
  const next = new URL('/api/cron/pulse', appOrigin())
  next.searchParams.set('hop', String(hop))
  if (candidateAfter) next.searchParams.set('candidateAfter', JSON.stringify(candidateAfter))
  after(async () => {
    try { await fetch(next, { headers: { authorization: `Bearer ${cronSecret}` } }) }
    catch { console.error('[cron/pulse] chain hop failed') }
  })
}

/**
 * Drives the chunked Pulse producer.
 *
 * Vercel Cron and `/api/pulse/run` have incompatible shapes, which is the whole
 * reason this route exists:
 *
 *   Vercel Cron  ->  GET, `Authorization: Bearer $CRON_SECRET`, no body
 *   pulse/run    ->  POST, `x-cron-secret`, `{ clientId, cursor }`
 *
 * So the same secret is read from one header here and sent in a different one
 * below. That looks like a bug and is not: the inbound shape is Vercel's, the
 * outbound shape is the producer's, and neither is ours to choose.
 *
 * **Re-entrant, because it has to be.** A driver that looped a client's ~8
 * chunks to completion would need several minutes; the platform ceiling is 60s
 * (and vercel.json holds every function at or under it, so the config needs no
 * assumption about the plan). Each invocation therefore does what fits its
 * budget and then chains: `after()` fires the next hop once the response is
 * sent, so the work continues in a fresh invocation with a fresh budget rather
 * than racing this one's clock.
 *
 * A broken link is not a stall. Progress is derived from the data — see
 * selectPendingClients — so the next daily firing resumes exactly where the
 * chain stopped, with nothing to reconcile.
 */
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || cronSecret.length < 16) {
    console.error('[cron/pulse] CRON_SECRET is unset or shorter than 16 characters')
    return NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 })
  }
  // Vercel attaches this automatically when CRON_SECRET is set on the project.
  // Compared against a known-present secret, so an unset var can never make an
  // absent header match — the pre-fence trial-emails route compared against
  // `Bearer undefined` and would have accepted that literal string.
  if (!matchesCronSecret(req.headers.get('authorization'), `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const requestUrl=new URL(req.url)
  const mode=requestUrl.searchParams.get('mode')??'weekly'
  if(mode!=='weekly'&&mode!=='repair')return NextResponse.json({error:'Invalid Pulse mode'},{status:400})
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return NextResponse.json({skipped:gate.code,outcome:'blocked',done:false},{status:200})
  if(gate.state==='pilot'){
    if(!isFeatureEnabled('pulse_attempts'))return NextResponse.json({skipped:'PULSE_PILOT_LEDGER_REQUIRED',outcome:'blocked',done:false},{status:200})
    return runLedgerCron(requestUrl,cronSecret)
  }
  if(isFeatureEnabled('pulse_attempts'))return runLedgerCron(requestUrl,cronSecret)
  if(mode==='repair')return NextResponse.json({skipped:'flag_off',outcome:'blocked',done:false})
  const runId = await startCronRun('/api/cron/pulse')
  try {
    const url = new URL(req.url)
    const hop = Number(url.searchParams.get('hop') ?? '0')
    if (!Number.isFinite(hop) || hop < 0 || hop >= MAX_CHAIN) {
      const payload = { error: 'Chain limit reached', hop,outcome:'partial',done:false }
      await finishCronRun(runId, 'error', payload)
      return NextResponse.json(payload, { status: 200 })
    }

    const startedAt = Date.now()
    let candidateAfter: CandidateCursor | null = null
    const encodedAfter = url.searchParams.get('candidateAfter')
    if (encodedAfter) {
      try {
        const parsed = JSON.parse(encodedAfter)
        if (typeof parsed.createdAt !== 'string' || !Number.isFinite(Date.parse(parsed.createdAt))
          || typeof parsed.clientId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(parsed.clientId)) throw new Error()
        candidateAfter = { createdAt: parsed.createdAt, clientId: parsed.clientId }
      } catch {
        const payload = { error: 'Invalid candidate cursor' }
        await finishCronRun(runId, 'error', payload)
        return NextResponse.json(payload, { status: 400 })
      }
    }
    let page: PendingClientPage
    try {
      page = await selectPendingClientPage(db(), { limit: 1, after: candidateAfter,
        scanWeek: currentScanWeek(), deadlineMs: startedAt + BUDGET_MS - 5_000 })
    } catch {
      console.error('[cron/pulse] pending-client lookup failed')
      const payload = { error: 'Lookup failed' }
      await finishCronRun(runId, 'error', payload)
      return NextResponse.json(payload, { status: 503 })
    }

    const pending = page.items
    if (pending.length === 0 && !page.exhausted) {
      chainTo(hop + 1, cronSecret, page.nextCursor)
      const payload = { done: false, deferred: true, hop, processed: 0, scanned: page.scanned, candidateCursor: page.nextCursor }
      await finishCronRun(runId, 'ok', payload)
      return NextResponse.json(payload)
    }
    if (pending.length === 0) {
      // An empty pending list is ambiguous: selectPendingClients excludes clients
      // already rolled up this week, so it is also empty when every client is
      // done. configuredClients separates "nothing left to do" from "nothing was
      // ever set up" -- the latter is how this cron returned a healthy 200 every
      // Monday for six weeks while prompt_bank was empty.
      let configuredClients = 0
      try {
        configuredClients = await countConfiguredClients(db())
      } catch {
        const payload = { error: 'Configured-client lookup failed' }
        await finishCronRun(runId, 'error', payload)
        return NextResponse.json(payload, { status: 503 })
      }

      if (configuredClients === 0) {
        console.error('[cron/pulse] no client has an active prompt bank; nothing will ever be scanned')
      }

      const payload = { done: true, hop, processed: 0, configuredClients, scanned: page.scanned,
        outcome: configuredClients === 0 ? 'unconfigured' : page.scanned > 0 ? 'no-eligible-candidates' : 'all-complete' }
      await finishCronRun(runId, 'ok', payload)
      return NextResponse.json(payload)
    }

    const target = pending[0]
    let result: { processed?: number; nextCursor?: number | null } = {}
    try {
      const res = await fetch(`${appOrigin()}/api/pulse/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': cronSecret },
        body: JSON.stringify({ clientId: target.clientId, cursor: target.cursor, limit: CRON_CHUNK }),
      })
      if (!res.ok) {
        // Never retry a failing client in the same chain — that would spin the
        // budget on one error. When the failure is about this client (a 4xx:
        // plan grants no platforms, client gone), stopping the chain was worse:
        // the next firing starts from the top, so one broken brand starved every
        // brand behind it. Continue from the candidate after it instead. A 5xx
        // (failed write, lookup or provider outage) is not about the client and
        // the next one would pay for LLM calls and lose them the same way, so
        // the chain stops; the next firing retries from the derived cursor.
        if (res.status < 500 && page.nextCursor && Date.now() - startedAt < CHAIN_HEADROOM_MS) {
          chainTo(hop + 1, cronSecret, page.nextCursor)
        }
        console.error(`[cron/pulse] producer returned ${res.status} for ${target.clientId}`)
        const payload = { error: 'Producer failed', status: res.status, clientId: target.clientId }
        await finishCronRun(runId, 'error', payload)
        return NextResponse.json(payload, { status: 502 })
      }
      result = await res.json()
    } catch {
      console.error('[cron/pulse] producer call failed')
      const payload = { error: 'Producer unreachable' }
      await finishCronRun(runId, 'error', payload)
      return NextResponse.json(payload, { status: 502 })
    }

    // Chain while there is work left and this invocation still has room for the
    // next hop's response. `after()` runs once the response is sent, but the
    // awaited hop shares this invocation's 60s ceiling: a slow chunk must not
    // start a successor that would outlive it. One-prompt chunks leave room.
    const moreWork = result.nextCursor !== null || pending.length > 0
    const chained = moreWork && hop + 1 < MAX_CHAIN && Date.now() - startedAt < CHAIN_HEADROOM_MS
    if (chained) chainTo(hop + 1, cronSecret)

    const payload = {
      hop,
      clientId: target.clientId,
      cursor: target.cursor,
      processed: result.processed ?? 0,
      nextCursor: result.nextCursor ?? null,
      chained,
    }
    await finishCronRun(runId, 'ok', payload)
    return NextResponse.json(payload)
  } catch (err) {
    await finishCronRun(runId, 'error', undefined, err instanceof Error ? err.message : String(err))
    throw err
  }
}
