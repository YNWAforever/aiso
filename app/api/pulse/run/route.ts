import {promptCollectionMessages} from '@/lib/prompts/context'
import { after, NextRequest, NextResponse } from 'next/server'
import { MAX_CONTINUATION_BATCHES, wakeAcceptedPulse } from '@/lib/pulse/runs/continuation'
import { db } from '@/lib/db'
import { callMultiPlatform } from '@/lib/openrouter'
import { analyseAnswer } from '@/lib/pulse/analysis'
import { citationPlatformFor, pulsePlatformsFor } from '@/lib/pulse/platforms'
import { aioContextFor } from '@/lib/pulse/aio-keys'
import { claimLegacyAio, finishLegacyAio } from '@/lib/pulse/legacy-aio-dispatch'
import { AIO_MODEL, AIO_PLATFORM, aiOverviewCollectorConfig, collectAiOverview } from '@/lib/pulse/aio'
import type { PlatformAnswer } from '@/lib/openrouter'
import { MAX_PROMPTS, pulseAnswerMaxTokens } from '@/lib/pulse/limits'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import { isFeatureEnabled } from '@/lib/flags'
import { runPulseChunk } from '@/lib/pulse/runs/service'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { isoDate } from '@/lib/iso-date'
import { mergeCompetitorRefs, type CompetitorRef } from '@/lib/competitors/schema'
import { groundingFor, reserveWebSearches } from '@/lib/pulse/grounding'
import { matchesCronSecret } from '@/lib/security/cron-secret'
import { pilotAllowsClient, pulseExecutionGate } from '@/lib/pulse/pilot/gate'

export const dynamic = 'force-dynamic'

/**
 * How many prompts one invocation processes.
 *
 * A full bank is 50 prompts × up to 5 platforms, and every platform answer costs
 * a second LLM call to analyse. That is far more than any Vercel function limit
 * allows (Hobby 60s; Pro 300s), so the route is a chunk: the caller drives it
 * with a cursor until nextCursor comes back null, and the summary is computed on
 * that final chunk only.
 *
 * The budget this size is derived from — read it before raising the chunk:
 *
 *   per prompt = platform fan-out (concurrent, bounded by the slowest platform,
 *                30s timeout in callOpenRouter)
 *              + analysis  (concurrent across responses, 15s timeout each)
 *              + writes    (one insert per response, plus citations)
 *              ≈ 10s + 3s + 1s typical, ≈ 45s worst case
 *
 * The compatibility writer retains the old prompt cursor. With the ledger flag
 * enabled, work uses immutable items, leases and one concurrent model batch.
 * T07's consumer handles further batches within a measured request deadline.
 */
const DEFAULT_CHUNK = 3
const MAX_CHUNK = 12

function extractCitedUrls(text: string): string[] {
  const urlPattern = /https?:\/\/[^\s<>"',)]+/g
  return [...new Set(text.match(urlPattern) ?? [])]
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(max, Math.trunc(parsed))
}

/**
 * Runs one chunk of a client's weekly Pulse scan.
 *
 * Machine-invoked only: the cron secret *is* the authentication, so there is no
 * session and no caller account to own the client. The account is therefore
 * resolved *through* the client — the inverse of the auth → entitlement →
 * ownership order in lib/localTrust/guard.ts, which is the right shape for a
 * user-facing route and inapplicable to one with no user. The entitlement check
 * survives that inversion and doubles as cost control: a plan that grants no
 * platforms is refused before any LLM spend.
 *
 * The authenticated Pulse cron invokes this producer. Deployment and active
 * scheduling still require independent operational evidence.
 */
export async function POST(req: NextRequest) {
  const deadlineAt = Date.now()+45_000
  // Explicit, not incidental. The pre-fence check compared a possibly-undefined
  // env var against a header and failed closed only because a missing header
  // reads as null — one refactor away from an open cron endpoint.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || cronSecret.length < 16) {
    console.error('[pulse/run] CRON_SECRET is unset or shorter than 16 characters')
    return NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 })
  }
  if (!matchesCronSecret(req.headers.get('x-cron-secret'), cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const gate = pulseExecutionGate()
  if (gate.state === 'blocked') return NextResponse.json({ error: gate.code }, { status: 503 })
  const pilot = gate.state === 'pilot'

  let body: Record<string, unknown>
  try {
    const parsed = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad body')
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const clientId = body.clientId
  if (typeof clientId !== 'string' || !clientId) {
    return NextResponse.json({ error: 'Invalid clientId' }, { status: 400 })
  }
  if (pilot && !pilotAllowsClient(gate, clientId)) {
    return NextResponse.json({ error: 'PULSE_PILOT_SCOPE_DENIED' }, { status: 403 })
  }
  if ('mode' in body || 'batchNumber' in body || 'runId' in body || 'accountId' in body) {
    const batchNumber = body.batchNumber
    if (body.mode !== 'continue' || typeof batchNumber !== 'number' || !Number.isInteger(batchNumber) || batchNumber < 2 || batchNumber > MAX_CONTINUATION_BATCHES) {
      return NextResponse.json({ error: 'Invalid continuation' }, { status: 400 })
    }
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
    const { accountId, runId } = body
    if (!uuid.test(clientId) || typeof accountId !== 'string' || !uuid.test(accountId) || typeof runId !== 'string' || !uuid.test(runId)) {
      return NextResponse.json({ error: 'Invalid run scope' }, { status: 400 })
    }
    if (!isFeatureEnabled('pulse_attempts')) return NextResponse.json({ error: 'Collection paused' }, { status: 503 })
    after(() => wakeAcceptedPulse({ accountId, clientId, runId }, batchNumber))
    return NextResponse.json({ accepted: true }, { status: 202 })
  }
  const cursor = positiveInt(body.cursor, 0, MAX_PROMPTS)
  const chunk = positiveInt(body.limit, DEFAULT_CHUNK, MAX_CHUNK) || DEFAULT_CHUNK

  const sql = db()

  let client: { account_id: string; brand_name: string; brand_aliases: string[]; identityRevision: number; competitors: CompetitorRef[]; industry: string | null }
  let platforms: string[]
  try {
    const rows = await sql`
      select c.account_id, c.brand_name, c.industry, c.competitors,
             a.plan, a.status, a.stripe_subscription_id, a.trial_ends_at,
             a.override_plan, a.override_expires_at
      from clients c
      join accounts a on a.id = c.account_id
      where c.id = ${clientId} and c.status = 'active'
      limit 1
    `
    const row = rows[0] as Record<string, unknown> | undefined
    if (!row) return NextResponse.json({ error: 'Client not found' }, { status: 404 })

    // Table rows carry the owner's aliases; the array still holds names added
    // by onboarding since the last competitors edit, so both are read.
    const competitorRows = await sql`
      select name, aliases from competitors
      where client_id = ${clientId} and account_id = ${String(row.account_id)} and archived_at is null
      order by created_at, id
    `
    // The brand identity editor is the owner's explicit statement of the names
    // Pulse should recognize; clients.brand_name stays the display fallback.
    const entityRows = await sql`
      select display_name, aliases, revision from client_entities
      where client_id = ${clientId} and account_id = ${String(row.account_id)}
      limit 1
    `
    const entity = entityRows[0] as { display_name?: unknown; aliases?: unknown; revision?: number } | undefined
    client = {
      account_id: String(row.account_id),
      brand_name: typeof entity?.display_name === 'string' && entity.display_name.trim() ? entity.display_name : String(row.brand_name ?? ''),
      identityRevision: entity?.revision ?? 0,
      brand_aliases: Array.isArray(entity?.aliases) ? entity.aliases.filter((alias): alias is string => typeof alias === 'string') : [],
      industry: (row.industry as string | null) ?? null,
      competitors: mergeCompetitorRefs(row.competitors as unknown[] | null, competitorRows),
    }
    // Query only the platforms the plan grants — free gets none, basic one, pro
    // and enterprise all five. Translated out of the entitlement vocabulary,
    // which shares no key with the runtime one; see lib/pulse/platforms.ts.
    const entitlement = resolveCommercialEntitlement(row as CommercialAccount)
    // Q2: the approved platform budget, intersected with the plan's access.
    platforms = pulsePlatformsFor(entitlement.features.platform_access)
  } catch {
    // A failed lookup is a database incident, not "no such client" — never let
    // an outage read as a 404.
    console.error('[pulse/run] client lookup failed')
    return NextResponse.json({ error: 'Client lookup failed' }, { status: 503 })
  }

  if (platforms.length === 0) {
    return NextResponse.json({ error: 'PLAN_HAS_NO_PLATFORMS' }, { status: 403 })
  }

  if (isFeatureEnabled('pulse_attempts')) {
    try {
      return NextResponse.json(await runPulseChunk({accountId:client.account_id,clientId},{
        scanWeek:currentScanWeek(),platforms,limit:chunk,deadlineAt,
      }))
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'PULSE_PILOT_SCOPE_DENIED') return NextResponse.json({ error: code }, { status: 403 })
      if (code === 'PULSE_COLLECTION_PAUSED' || code.startsWith('PULSE_PILOT_')) {
        return NextResponse.json({ error: code }, { status: 503 })
      }
      return NextResponse.json({error:'Pulse ledger unavailable',cursor},{status:503})
    }
  }
  if (pilot) return NextResponse.json({ error: 'PULSE_PILOT_LEDGER_REQUIRED' }, { status: 503 })

  let prompts: Array<{id:string;question:string;category:string|null;language:string|null;market:string|null}>
  let scanWeek: string
  try {
    // Ordered by id so a cursor is stable across invocations.
    const rows = await sql`
      select id, question, category,language,market from prompt_bank
      where client_id = ${clientId} and is_active = true and purpose = 'monitor'
      order by id
      limit ${MAX_PROMPTS}
    `
    prompts = rows as unknown as typeof prompts

    // Taken from the database, not from JS: date_trunc runs in the session
    // timezone while toISOString() is always UTC, so computing it here and
    // reusing it below is what stops a run near midnight writing metrics into
    // one week and rolling up another.
    const [week] = await sql`select date_trunc('week', now() at time zone 'UTC')::date as scan_week`
    scanWeek = isoDate((week as { scan_week: string | Date }).scan_week,currentScanWeek())
  } catch {
    console.error('[pulse/run] prompt lookup failed')
    return NextResponse.json({ error: 'Prompt lookup failed' }, { status: 503 })
  }

  const slice = prompts.slice(cursor, cursor + chunk)
  const nextCursor = cursor + slice.length < prompts.length ? cursor + slice.length : null
  const pulseRunId = crypto.randomUUID()
  let citations = 0
  // Prompts in this chunk no platform answered.
  let failedPrompts = 0

  try {
    for (const prompt of slice) {
      let retained: Array<{ platform: string }>
      try {
        retained = await sql`
          select distinct m.platform from pulse_metrics m
          join clients c on c.id = m.client_id and c.account_id = ${client.account_id}
          where m.client_id = ${clientId} and m.prompt_id = ${prompt.id}
            and m.scan_week = ${scanWeek}::date
            -- 111: a declined overview is observed too, so the same question is not
            -- re-billed on the next chunk just because Google had no answer.
            and (m.raw_answer ~ '[^[:space:]]' or m.collection_outcome = 'declined')
            and (m.run_item_id is null or exists (
              select 1 from pulse_run_items i join pulse_runs r
                on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
              where i.id = m.run_item_id and i.account_id = ${client.account_id}
                and i.client_id = ${clientId} and r.purpose = 'canonical'
            ))
        ` as Array<{ platform: string }>
      } catch {
        console.error('[pulse/run] saved-answer lookup failed')
        return NextResponse.json({ error: 'Saved answer lookup failed', cursor }, { status: 503 })
      }
      const savedPlatforms = new Set(retained.map(row => row.platform))
      const missingPlatforms = platforms.filter(platform => !savedPlatforms.has(platform))
      // Raw answers remain authoritative even while their classification is unknown.
      if (missingPlatforms.length === 0) continue

      const searchable = missingPlatforms.filter(platform => groundingFor(platform, true) === 'web')
      const reserved = searchable.length
        ? await reserveWebSearches(sql, { accountId: client.account_id, scanWeek, count: searchable.length, source: 'legacy' })
        : { allowed: false, reservationIds: [] as string[] }
      const webSearch = reserved.allowed
      const reservationByPlatform = new Map(searchable.map((platform, index) => [platform, reserved.reservationIds[index]!]))

      // A platform outage must not abort the chunk — callMultiPlatform already
      // drops rejected platforms, and this catches a total failure.
      //
      // Google AI Overviews is not an OpenRouter model, so it is collected
      // separately and its three outcomes are not interchangeable: a shown
      // overview is written like any other answer. An absence is retained for
      // this week so subsequent chunks can skip this check. It is not a
      // provider failure, and a refused request is one.
      const aioRequested = missingPlatforms.includes(AIO_PLATFORM)
      const chatPlatforms = missingPlatforms.filter(platform => platform !== AIO_PLATFORM)
      const responses: PlatformAnswer[] = chatPlatforms.length
        ? [...await callMultiPlatform(
            promptCollectionMessages({...prompt,contextVersion:'2026-10-03.v1'}),
            pulseAnswerMaxTokens,
            chatPlatforms,
            undefined,
            { webSearch },
          ).catch(() => [])]
        : []
      let aioObservedAbsent = false
      // A granted platform that could not be collected at all: missing credentials
      // or a refused request. Counted so a misconfigured environment cannot look
      // healthy just because the chat platforms answered.
      let aioUnavailable = false
      const slot = {clientId,accountId:client.account_id,promptId:prompt.id,scanWeek}
      const aioContext = aioContextFor(prompt)
      const promptSnapshot = {question:prompt.question,category:prompt.category,language:prompt.language??null,market:prompt.market??null,contextVersion:'2026-10-03.v1'}
      let aioToken: string|null = null
      if (aioRequested) {
        const config = aiOverviewCollectorConfig()
        if (config && aioContext && Date.now()+5_000<deadlineAt) aioToken = await claimLegacyAio(slot)
        if (!config || !aioContext || !aioToken) aioUnavailable = true
        else {
          const remaining = deadlineAt-Date.now()-5_000
          const overview = remaining<=0 ? {kind:'unavailable' as const,reason:'provider_unavailable' as const,retryAt:undefined}
            : await collectAiOverview(prompt.question, {...config,...aioContext},fetch,AbortSignal.timeout(Math.min(30_000,remaining)))
          if (overview.kind === 'present') {
            responses.push({
              platform: AIO_PLATFORM,
              answer: overview.evidence.answer,
              providerCitations: overview.evidence.providerCitations ?? null,
              grounding: 'native',
              requestedModel: AIO_MODEL,
              providerEvidence: overview.evidence,
              searchEvidence: overview.evidence.searchEvidence ?? undefined,
            })
          } else if (overview.kind === 'absent') {
            aioObservedAbsent = true
            // Record that the question was asked and Google showed nothing. The row
            // carries no answer, so no score counts it as a silent mention, but
            // coverage can report it and this prompt is not re-billed this week.
            await sql.transaction([
              sql`select id from clients where id = ${clientId} and account_id = ${client.account_id} for update`,
              sql`insert into pulse_metrics(client_id,prompt_id,platform,question,scan_week,raw_answer,collection_outcome,collected_at,prompt_snapshot,requested_model,actual_model,provider_request_id,provider_usage,grounding,search_evidence)
                select ${clientId}, ${prompt.id}, ${AIO_PLATFORM}, ${prompt.question}, ${scanWeek}::date, null, 'declined', now(),
                   ${JSON.stringify({...promptSnapshot,aioContext})}::jsonb,${AIO_MODEL},${AIO_MODEL},${overview.receipt?.requestId??null},
                   ${JSON.stringify({costUsd:overview.receipt?.costUsd??null,promptTokens:null,completionTokens:null})}::jsonb,'native',${JSON.stringify(overview.receipt?.searchEvidence??null)}::jsonb
                where exists(select 1 from clients where id = ${clientId} and account_id = ${client.account_id})
                  and exists (select 1 from pulse_legacy_aio_dispatch d where d.account_id=${client.account_id} and d.client_id=${clientId}::uuid and d.prompt_id=${prompt.id}::uuid and d.scan_week=${scanWeek}::date and d.token=${aioToken}::uuid and d.state='started')
                  and not exists (
                    select 1 from pulse_metrics saved where saved.client_id = ${clientId} and saved.prompt_id = ${prompt.id}
                      and saved.scan_week = ${scanWeek}::date and saved.platform = ${AIO_PLATFORM}
                      and (saved.collection_outcome = 'declined' or saved.raw_answer ~ '[^[:space:]]')
                      and (saved.run_item_id is null or exists (
                        select 1 from pulse_run_items i join pulse_runs r
                          on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
                        where i.id = saved.run_item_id and i.account_id = ${client.account_id}
                          and i.client_id = ${clientId} and r.purpose = 'canonical'
                      ))
                  )
                on conflict (client_id,prompt_id,platform,scan_week)
                  where run_item_id is null and collection_outcome = 'declined' do nothing`,
              finishLegacyAio(slot,aioToken),
            ])
          }
          else {
            aioUnavailable = true
            await finishLegacyAio(slot,aioToken,overview.reason,overview.retryAt)
          }
        }
      }

      // No platform answered: nothing to write, and stored rows stay as they
      // are. Counted, so a chunk where every prompt failed (a provider outage)
      // is reported as a failure instead of a healthy 200. The one exception is a
      // prompt whose only requested platform was Google AI Overviews and which had
      // none — that is the platform answering "no overview", not our outage.
      if (responses.length === 0) {
        if (!(chatPlatforms.length === 0 && aioObservedAbsent)) failedPrompts += 1
        continue
      }
      if (aioUnavailable) failedPrompts += 1

      // Concurrent across responses, not sequential. Each analysis is its own
      // LLM round trip; awaiting them one after another made a single prompt
      // cost the sum of five latencies rather than the largest, which is what
      // put a chunk far outside any function limit. Five platforms is the
      // ceiling, so the added concurrency is bounded.
      const written = await Promise.all(responses.map(async response => {
        // Preserve raw evidence; fallback is explicitly unknown.
        const analysis = await analyseAnswer({
          answer: response.answer,
          brandName: client.brand_name,
          brandAliases: client.brand_aliases,
          competitors: client.competitors,
        })

        // Compatibility writer preserves successful legacy answers on retry.
        // pulse_metrics has no unique key and total_queries counts its rows,
        // so a second row for the same prompt × platform × week inflates
        // sov_score. A non-blank answer already stored blocks the insert below;
        // a blank one is deleted first, so it is replaced rather than joined.
        const [, , inserted] = await sql.transaction([
          sql`select id from clients where id = ${clientId} and account_id = ${client.account_id} for update`,
          sql`
          delete from pulse_metrics
          where client_id = ${clientId} and prompt_id = ${prompt.id}
            and scan_week = ${scanWeek}::date and platform = ${response.platform}
            and collection_outcome = 'answered' and (raw_answer is null or raw_answer !~ '[^[:space:]]') and run_item_id is null
            and exists (select 1 from clients c where c.id = pulse_metrics.client_id and c.account_id = ${client.account_id})
        `,
          sql`
          insert into pulse_metrics (
            client_id, prompt_id, platform, question, raw_answer,
            brand_mentioned, sentiment, mention_position, competitors_mentioned, scan_week,
            classification_status,classifier_method,classifier_version,matched_text,
            provider_citations,grounding,search_evidence,requested_model,actual_model,provider_request_id,collected_at,prompt_snapshot,brand_snapshot,provider_usage,provider_finish_reason,source_schema_version
          ) select
            ${clientId}, ${prompt.id}, ${response.platform}, ${prompt.question}, ${response.answer},
            ${analysis.brandMentioned}, ${analysis.sentiment}, ${analysis.mentionPosition},
            ${analysis.competitorsMentioned}::text[], ${scanWeek}::date,
            ${analysis.classificationStatus},${analysis.method},${analysis.version},${JSON.stringify(analysis.matchedText)}::jsonb,
            ${response.providerCitations == null ? null : JSON.stringify(response.providerCitations)}::jsonb,${response.grounding ?? null},${response.searchEvidence?JSON.stringify(response.searchEvidence):null}::jsonb,${response.requestedModel??null},${response.providerEvidence?.actualModel??null},${response.providerEvidence?.requestId??null},${new Date().toISOString()}::timestamptz,${JSON.stringify(response.platform===AIO_PLATFORM?{...promptSnapshot,aioContext}:promptSnapshot)}::jsonb,${JSON.stringify({name:client.brand_name,aliases:client.brand_aliases,revision:client.identityRevision,competitors:client.competitors})}::jsonb,${response.providerEvidence?JSON.stringify({promptTokens:response.providerEvidence.promptTokens,completionTokens:response.providerEvidence.completionTokens,costUsd:response.providerEvidence.costUsd}):null}::jsonb,${response.providerEvidence?.providerFinishReason??null},'2026-10-11.v1'
          where exists(select 1 from clients where id = ${clientId} and account_id = ${client.account_id})
            and (${response.platform!==AIO_PLATFORM} or exists (select 1 from pulse_legacy_aio_dispatch d where d.account_id=${client.account_id} and d.client_id=${clientId}::uuid and d.prompt_id=${prompt.id}::uuid and d.scan_week=${scanWeek}::date and d.token=${aioToken}::uuid and d.state='started'))
            and not exists (
              select 1 from pulse_metrics saved where saved.client_id = ${clientId} and saved.prompt_id = ${prompt.id}
                and saved.scan_week = ${scanWeek}::date and saved.platform = ${response.platform}
                and (saved.raw_answer ~ '[^[:space:]]' or saved.collection_outcome = 'declined')
                and (saved.run_item_id is null or exists (
                  select 1 from pulse_run_items i join pulse_runs r
                    on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
                  where i.id = saved.run_item_id and i.account_id = ${client.account_id}
                    and i.client_id = ${clientId} and r.purpose = 'canonical'
                ))
            )
          returning id
        `,
          sql`delete from grounded_search_reservations
            where id = ${webSearch ? reservationByPlatform.get(response.platform) ?? null : null}::uuid
              and account_id = ${client.account_id}::uuid and ${response.grounding === 'web'}::boolean
              and exists (select 1 from pulse_metrics where client_id = ${clientId} and prompt_id = ${prompt.id}
                and scan_week = ${scanWeek}::date and platform = ${response.platform} and run_item_id is null)
            returning id`,
          ...(response.platform===AIO_PLATFORM && aioToken ? [finishLegacyAio(slot,aioToken)] : []),
        ])
        if (!inserted.length) return 0

        const citationPlatform = citationPlatformFor(response.platform)
        if (!citationPlatform) return 0

        // The provider's own citations when it returned any; URLs found in the
        // answer text otherwise. `source` says which, so a reader can weigh them.
        const providerUrls = (response.providerCitations ?? []).map(citation => citation.url)
        const cited = providerUrls.length
          ? providerUrls.map(url => ({ url, source: 'provider' as const }))
          : extractCitedUrls(response.answer).map(url => ({ url, source: 'extracted' as const }))
        let logged = 0
        for (const { url, source } of cited) {
          let domain: string
          try { domain = new URL(url).hostname } catch { continue }
          await sql`
            insert into ai_citation_log (
              pulse_run_id, client_id, cited_url, cited_domain, platform,
              prompt_industry, prompt_topic, prompt_text, cited_at, source
            ) values (
              ${pulseRunId}, ${clientId}, ${url}, ${domain}, ${citationPlatform},
              ${client.industry}, ${prompt.category}, ${prompt.question}, now(), ${source}
            )
          `
          logged += 1
        }
        return logged
      }))

      // Summed from the returned counts rather than mutated inside the callbacks,
      // so the total cannot depend on the interleaving.
      citations += written.reduce((total, n) => total + n, 0)
    }
  } catch {
    // A 2xx must mean the writes happened — the pre-fence route destructured no
    // error and reported counts it had never persisted. Rows already committed
    // are fine: the caller retries this chunk from the same cursor, and the
    // upsert in migration 031 makes the eventual rollup idempotent.
    console.error('[pulse/run] metrics write failed')
    return NextResponse.json({ error: 'Pulse run failed', cursor }, { status: 500 })
  }

  if (slice.length > 0 && failedPrompts === slice.length) {
    // Nothing was observed: not a 2xx and not a rollup, which would describe a
    // week from whatever stale rows remain. The driver stops on a 5xx.
    console.error('[pulse/run] no provider answered any prompt in this chunk')
    return NextResponse.json({ error: 'NO_PROVIDER_RESPONSES', cursor, failedPrompts }, { status: 502 })
  }

  // Roll up only once the bank is exhausted, so the summary describes a whole
  // week rather than a partial one.
  let summary = null
  if (nextCursor === null) {
    try {
      summary = await computeWeeklySummary(sql, { accountId: client.account_id, clientId, scanWeek })
    } catch {
      console.error('[pulse/run] summary rollup failed')
      return NextResponse.json({ error: 'Summary rollup failed', cursor }, { status: 500 })
    }
  }

  return NextResponse.json({
    pulseRunId,
    scanWeek,
    processed: slice.length,
    failedPrompts,
    nextCursor,
    citations,
    platforms: platforms.length,
    summary,
  })
}
