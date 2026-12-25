import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Brand-number isolation against local PostgreSQL with the real ledger migrations.
// One brand-week holds a canonical run (4 answers, 2 naming the brand) and an
// outreach run (10 answers, none naming it). Every reader below must return
// exactly what it returns when the outreach run does not exist.
const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  type Query = { text: string; values: unknown[] }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      state.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  sql.transaction = (queries: Query[]) => state.pg!.transaction(async tx => {
    const rows = []
    for (const query of queries) rows.push((await tx.query(query.text, query.values)).rows)
    return rows
  })
  return { db: () => sql }
})

import { db } from '@/lib/db'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { readShareOfVoice } from '@/lib/pulse/share-of-voice'
import { attachManifestCoverage } from '@/lib/pulse/runs/read-coverage'
import { claimDueItems, commitAttempt, createOrResumeRun, readRunCoverage } from '@/lib/pulse/runs/store'
import { readUserPulseOptions, readUserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import { readWeeklyEvidence } from '@/lib/pulse/evidence-store'
import { readCitationReport } from '@/lib/citations/report'
import { readMissedAnswers } from '@/lib/pulse/missed-answers'
import { readMonthAiOverviews, readMonthPulseWeeks } from '@/lib/brand-month/store'
import { periodOf } from '@/lib/brand-month/period'
import { loadOwnedOpportunitySources } from '@/lib/opportunities/store'
import { loadOwnedPulse } from '@/lib/workspace/load-owned-pulse'
import { loadOwnedPortfolio } from '@/lib/workspace/load-owned-portfolio'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { readReviewRun } from '@/lib/entities/review-run'
import { loadVisibilityWorkspace, readVisibilityRunEvidence } from '@/lib/visibility/store'
import { loadObservationSnapshot } from '@/lib/observations/store'
import { parseObservationQuery } from '@/lib/observations/query'
import { loadRunTroubleshooting } from '@/lib/observations/run-troubleshooting'
import { webSearchAllowance } from '@/lib/pulse/grounding'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { outreachManifestFor } from '@/lib/outreach/manifest'
import { runtimePlatformsFor } from '@/lib/pulse/platforms'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const MONITOR = ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002']
const OUTREACH = Array.from({ length: 5 }, (_, i) => `30000000-0000-4000-8000-00000000001${i}`)
const CANONICAL_RUN = '40000000-0000-4000-8000-000000000001'
const OUTREACH_RUN = '40000000-0000-4000-8000-000000000002'
const RECHECK_RUN = '40000000-0000-4000-8000-000000000003'
const scope = { accountId: ACCOUNT, clientId: CLIENT }
const profile = { account_id: ACCOUNT, accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_fixture', trial_ends_at: null, override_plan: null, override_expires_at: null } }
// gpt-4o + Google AI Overviews for the brand's sample; Perplexity + AI Overviews for buying questions.
const CANONICAL_VARIANTS = pulseManifestFor(runtimePlatformsFor(['gpt4o', 'google-aio']))
const OUTREACH_VARIANTS = outreachManifestFor(runtimePlatformsFor(['perplexity-s', 'google-aio']))
let WEEK = ''

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec("set time zone 'UTC'")
  await state.pg.exec(`
    create role aeo_app;
    create table accounts(id uuid primary key,plan text,status text,stripe_subscription_id text,
      trial_ends_at timestamptz,override_plan text,override_expires_at timestamptz);
    create table profiles(id uuid primary key,account_id uuid references accounts(id),display_name text,is_admin boolean default false,deactivated_at timestamptz,unique(id,account_id));
    create table onboarding_progress(client_id uuid,account_id uuid,prompt_status text);
    create table clients(id uuid primary key,account_id uuid references accounts(id),brand_name text,
      domain text,industry text,status text,competitors text[],created_at timestamptz default now(),unique(id,account_id));
    create table client_entities(client_id uuid primary key references clients(id),account_id uuid references accounts(id),
      display_name text,aliases jsonb not null default '[]'::jsonb,revision int not null default 1);
    create table prompt_bank(id uuid primary key,client_id uuid references clients(id),question text,
      category text,language text,market text,is_active boolean default true,created_at timestamptz default now());
    create table pulse_metrics(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      prompt_id uuid constraint pulse_metrics_prompt_id_fkey references prompt_bank(id),platform text,question text,
      raw_answer text,scan_week date,created_at timestamptz default now(),brand_mentioned boolean,
      sentiment text,mention_position integer,competitors_mentioned text[]);
    create table pulse_weekly_summary(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      scan_week date,platform text,total_queries integer,brand_mentions integer,sov_score numeric,
      avg_sentiment_score numeric,top_competitors jsonb,created_at timestamptz default now(),
      unique nulls not distinct(client_id,scan_week,platform));
    create table ai_citation_log(id uuid primary key default gen_random_uuid(),pulse_run_id uuid,client_id uuid references clients(id),
      cited_url text not null,cited_domain text not null,platform text not null,prompt_industry text,prompt_region text,
      prompt_topic text,prompt_text text,cited_at timestamptz default now());
    create table client_domain_verifications(account_id uuid,client_id uuid,domain text,verified_at timestamptz,revoked_at timestamptz);
    create table scans(id uuid primary key default gen_random_uuid(),account_id uuid,client_id uuid,domain text,score numeric,grade text,
      status text,results jsonb,created_at timestamptz default now());
    create table evidence_work_items(id uuid primary key default gen_random_uuid(),account_id uuid,client_id uuid,opportunity_key text,
      source_kind text,source_id uuid,status text,title text,operation_status text,revision integer,target_url text,
      created_at timestamptz default now(),updated_at timestamptz default now(),unique(id,client_id,account_id));
    create table work_item_sources(work_item_id uuid,account_id uuid,client_id uuid,source_kind text,source_id uuid);
    create table alert_configs(id uuid primary key default gen_random_uuid(),client_id uuid,enabled_sov boolean,sov_threshold numeric,
      enabled_wow boolean,wow_threshold numeric);
    create table notifications(id uuid primary key default gen_random_uuid(),client_id uuid,account_id uuid,type text,
      title text,body text,is_read boolean default false,scan_week date,created_at timestamptz default now());
    create table work_item_versions(account_id uuid not null,client_id uuid not null,work_item_id uuid not null,id uuid not null,
      content_hash text not null,unique(account_id,client_id,work_item_id,id,content_hash));
    create table work_item_delivery_events(account_id uuid not null,client_id uuid not null,work_item_id uuid not null,
      version_id uuid not null,content_hash text not null,id uuid not null,kind text not null,
      unique(account_id,client_id,work_item_id,version_id,content_hash,id,kind));
    create table site_edit_live_checks(id uuid primary key,account_id uuid not null,version_id uuid not null,content_hash text not null,
      unique(id,account_id,version_id,content_hash));
  `)
  for (const file of ['057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql', '061_competitors.sql',
    '062_pulse_grounding.sql', '063_search_execution_evidence.sql', '065_pulse_run_identity_and_repair.sql', '066_pulse_attempt_grounding_grant.sql',
    '067_user_pulse_intents.sql', '110_pulse_ai_overview_absent.sql', '111_pulse_collection_outcome.sql', '112_pulse_decline_run_scope.sql',
    '113_pulse_legacy_aio_dispatch.sql', '119_pulse_mention_conflicts.sql', '121_citation_outreach.sql',
    '071_outcome_integrations.sql', '074_closed_loop_visibility.sql', '075_visibility_revalidation_sources.sql',
    '126_answer_evidence_rechecks.sql', '132_grounded_search_reservations.sql']) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
})
afterAll(async () => { await state.pg?.close() })
afterEach(() => vi.unstubAllEnvs())

type Variant = { platform: string; model: string }
const q = (text: string, values: unknown[] = []) => state.pg!.query(text, values)
const manifestFor = (prompts: string[], variants: Variant[], purpose: 'monitor' | 'outreach') => ({
  version: '2026-10-03.v2', brand: { name: 'Fixture Brand', competitors: ['Rival'], industry: null, domain: 'fixture.example' },
  items: prompts.flatMap((promptId, index) => variants.map(v => ({ promptId, platform: v.platform, model: v.model,
    question: `${purpose === 'monitor' ? 'Monitor' : 'Buying'} question ${index}?`, language: 'en', market: 'HK', category: null }))),
})

/** One succeeded, classified answer per item, projected into pulse_metrics the way the ledger writer did before Task 5. */
async function seedRun(runId: string, purpose: 'canonical' | 'outreach', prompts: string[], variants: Variant[], mentioned: (index: number) => boolean) {
  const manifest = manifestFor(prompts, variants, purpose === 'canonical' ? 'monitor' : 'outreach')
  await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,status) values ($1,$2,$3,$4,$5,$6,'completed')`,
    [runId, ACCOUNT, CLIENT, WEEK, JSON.stringify(manifest), purpose])
  for (const [index, item] of manifest.items.entries()) {
    const brandMentioned = mentioned(index)
    const answer = brandMentioned ? 'Fixture Brand is a good choice, as is Rival.' : 'Rival is the usual pick.'
    const citations = JSON.stringify([{ url: `https://${purpose}-${index}.example/page`, title: null }])
    const classification = JSON.stringify({ brandMentioned, competitorsMentioned: ['Rival'], sentiment: brandMentioned ? 'positive' : 'unknown', mentionPosition: brandMentioned ? 1 : null })
    const [{ id: itemId }] = (await q(`insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
      values ($1,$2,$3,$4,$5,$6,$7,'succeeded',1,'classified') returning id`,
      [runId, ACCOUNT, CLIENT, item.promptId, JSON.stringify({ question: item.question, language: 'en', market: 'HK', category: null }), item.platform, item.model])).rows as { id: string }[]
    const [{ id: attemptId }] = (await q(`insert into pulse_item_attempts(item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,actual_model,
        collection_status,accepted,finished_at,raw_answer,provider_citations,classification,classifier_method,classifier_version,grounding)
      values ($1,$2,$3,1,gen_random_uuid(),1,$4,$4,'succeeded',true,now(),$5,$6,$7,'fixture','fixture',$8) returning id`,
      [itemId, ACCOUNT, CLIENT, item.model, answer, citations, classification, purpose === 'outreach' ? 'native' : 'none'])).rows as { id: string }[]
    await q('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attemptId, itemId])
    await q(`insert into pulse_metrics(client_id,prompt_id,platform,question,raw_answer,scan_week,run_item_id,provider_citations,
        classification_status,classifier_method,classifier_version,brand_mentioned,sentiment,mention_position,competitors_mentioned)
      values ($1,$2,$3,$4,$5,$6,$7,$8,'classified','fixture','fixture',$9,$10,$11,$12)`,
      [CLIENT, item.promptId, item.platform, item.question, answer, WEEK, itemId, citations, brandMentioned,
        brandMentioned ? 'positive' : 'unknown', brandMentioned ? 1 : null, ['Rival']])
  }
}
async function removeOutreach() {
  await q(`delete from pulse_metrics where run_item_id in (select id from pulse_run_items where run_id=$1)`, [OUTREACH_RUN])
  await q(`update pulse_run_items set accepted_attempt_id=null where run_id=$1`, [OUTREACH_RUN])
  await q(`delete from pulse_item_attempts where item_id in (select id from pulse_run_items where run_id=$1)`, [OUTREACH_RUN])
  await q(`delete from pulse_run_items where run_id=$1`, [OUTREACH_RUN])
  await q(`delete from pulse_runs where id=$1`, [OUTREACH_RUN])
}
// The outreach run is created after the canonical one, so it is the brand's newest run.
const addOutreach = () => seedRun(OUTREACH_RUN, 'outreach', OUTREACH, OUTREACH_VARIANTS.slice(0, 2), () => false)

/** A completed recheck run with one accepted attempt and its reserved work in the same brand-week. */
async function addRecheck(grounding: 'none' | 'web' = 'none', reservedUnits = 10) {
  const manifest = {
    version: 'answer-recheck.v1', brand: { name: 'Fixture Brand', competitors: ['Rival'], industry: null, domain: 'fixture.example' },
    items: [{ promptId: MONITOR[0], question: 'Monitor question 0?', language: 'en', market: 'HK', category: null,
      contextVersion: '2026-10-03.v1', platform: CANONICAL_VARIANTS[0].platform, model: CANONICAL_VARIANTS[0].model }],
  }
  await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,status)
    values($1,$2,$3,$4,$5,'recheck','completed')`,
  [RECHECK_RUN, ACCOUNT, CLIENT, WEEK, JSON.stringify(manifest)])
  const [{ id: itemId }] = (await q(`insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,
      status,attempt_count,classification_status)
    values($1,$2,$3,$4,$5,$6,$7,'succeeded',1,'classified') returning id`,
  [RECHECK_RUN, ACCOUNT, CLIENT, MONITOR[0], JSON.stringify({ question: 'Monitor question 0?', language: 'en', market: 'HK', category: null }),
    CANONICAL_VARIANTS[0].platform, CANONICAL_VARIANTS[0].model])).rows as { id: string }[]
  const [{ id: attemptId }] = (await q(`insert into pulse_item_attempts(item_id,account_id,client_id,attempt_number,lease_token,fence,
      requested_model,actual_model,collection_status,accepted,finished_at,raw_answer,classification,classifier_method,classifier_version,grounding)
    values($1,$2,$3,1,gen_random_uuid(),1,$4,$4,'succeeded',true,now(),'Fixture Brand is a good choice, as is Rival.',
      '{"brandMentioned":true,"competitorsMentioned":["Rival"],"sentiment":"positive","mentionPosition":1}','fixture','fixture',$5) returning id`,
  [itemId, ACCOUNT, CLIENT, CANONICAL_VARIANTS[0].model, grounding])).rows as { id: string }[]
  await q('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attemptId, itemId])
  await q(`insert into pulse_run_reservations(run_id,account_id,client_id,scan_week,reserved_units)
    values($1,$2,$3,$4,$5)`, [RECHECK_RUN, ACCOUNT, CLIENT, WEEK, reservedUnits])
  return itemId
}

/** A loader that degrades a failed section to `status: 'error'` must not pass vacuously. */
function expectSectionsOk(sections: Record<string, unknown>, names: string[]) {
  for (const name of names) expect((sections[name] as { status?: string } | undefined)?.status, name).toBe('ok')
}

/** Reads once with the canonical run alone, then again with the outreach run present. */
async function expectUnmoved<T>(read: () => Promise<T>, sane: (alone: T) => void) {
  await removeOutreach()
  const alone = await read()
  sane(alone)
  await addOutreach()
  expect(await read()).toEqual(alone)
}

beforeEach(async () => {
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
  WEEK = currentScanWeek()
  await state.pg!.exec('truncate accounts cascade')
  await q("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [ACCOUNT])
  await q("insert into clients(id,account_id,brand_name,domain,status,competitors) values ($1,$2,'Fixture Brand','fixture.example','active','{Rival}')", [CLIENT, ACCOUNT])
  for (const [index, id] of MONITOR.entries())
    await q("insert into prompt_bank(id,client_id,question,language,market) values ($1,$2,$3,'en','HK')", [id, CLIENT, `Monitor question ${index}?`])
  for (const [index, id] of OUTREACH.entries())
    await q("insert into prompt_bank(id,client_id,question,language,market,purpose,outreach_shape) values ($1,$2,$3,'en','HK','outreach','best_for')", [id, CLIENT, `Buying question ${index}?`])
  // 2 questions x 2 platforms = 4 answers; the first question's two answers name the brand.
  await seedRun(CANONICAL_RUN, 'canonical', MONITOR, CANONICAL_VARIANTS, index => index < 2)
})

describe('brand numbers ignore an outreach run for the same brand-week', () => {
  it('computeWeeklySummary (weekly mention rate and share of voice)', async () => {
    await expectUnmoved(async () => {
      await computeWeeklySummary(db(), { accountId: ACCOUNT, clientId: CLIENT, scanWeek: WEEK })
      return (await q('select platform,total_queries,brand_mentions,sov_score from pulse_weekly_summary where client_id=$1 order by platform nulls first', [CLIENT])).rows
    }, rows => expect(rows[0]).toMatchObject({ platform: null, total_queries: 4, brand_mentions: 2 }))
  })

  it('readShareOfVoice', async () => {
    await expectUnmoved(() => readShareOfVoice(db(), ACCOUNT, CLIENT), view => expect(view).not.toBeNull())
  })

  it('attachManifestCoverage (read-coverage)', async () => {
    await expectUnmoved(() => attachManifestCoverage(db(), ACCOUNT, [CLIENT], []),
      rows => expect(rows.find(row => row.platform === null)).toMatchObject({ expected_items: 4, succeeded_items: 4 }))
  })

  it('readRunCoverage', async () => {
    await expectUnmoved(() => readRunCoverage(scope, CANONICAL_RUN), coverage => expect(coverage).toMatchObject({ expected: 4, mentioned: 2 }))
  })

  it('readUserPulseOptions (weekly answer budget and latest run)', async () => {
    await expectUnmoved(async () => {
      const options = await readUserPulseOptions(scope)
      return { remaining: options.remaining, latest: options.latest?.id, currentCanonicalId: options.currentCanonicalId }
    }, options => expect(options).toMatchObject({ latest: CANONICAL_RUN, currentCanonicalId: CANONICAL_RUN }))
  })

  it('readUserPulseRun refuses an outreach run id', async () => {
    await addOutreach()
    expect(await readUserPulseRun(scope, OUTREACH_RUN)).toBeNull()
    expect(await readUserPulseRun(scope, CANONICAL_RUN)).toMatchObject({ id: CANONICAL_RUN })
  })

  it('createOrResumeRun reservation quota does not count outreach items', async () => {
    await addOutreach()
    // A 4-item retest on top of the 4 canonical items fits a cap of 8 only if the
    // 10 outreach items are not counted.
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: CANONICAL_VARIANTS,
      intent: { kind: 'retest', intentKey: 'isolation-retest-1', sourceRunId: CANONICAL_RUN },
      dispatch: { requestHash: 'isolation-hash', reservationCap: 8 } })
    expect(run).toMatchObject({ purpose: 'retest' })
  })

  it('readWeeklyEvidence (alert evaluation)', async () => {
    await expectUnmoved(async () => [...(await readWeeklyEvidence(db(), ACCOUNT, [CLIENT])).entries()],
      entries => expect(entries[0][1][0].evidence).toMatchObject({ expected: 4, mentioned: 2 }))
  })

  it('readCitationReport excludes outreach answers', async () => {
    await expectUnmoved(() => readCitationReport(db(), ACCOUNT, CLIENT), report => expect(report).not.toBeNull())
  })

  it('readMissedAnswers (dashboard Monitor step)', async () => {
    await expectUnmoved(() => readMissedAnswers(db(), ACCOUNT, CLIENT), rows => expect(rows).toHaveLength(2))
  })

  it('brand-month readers (AI Overviews and weekly rollups)', async () => {
    const period = periodOf(WEEK.slice(0, 7))!
    await expectUnmoved(async () => {
      await computeWeeklySummary(db(), { accountId: ACCOUNT, clientId: CLIENT, scanWeek: WEEK })
      return { aio: await readMonthAiOverviews(ACCOUNT, CLIENT, period), weeks: await readMonthPulseWeeks(ACCOUNT, CLIENT, period) }
    }, month => expect(month.aio).toEqual({ shown: 2, recorded: 2 }))
  })

  it('loadOwnedOpportunitySources', async () => {
    // asOf is the read's own clock, not data.
    await expectUnmoved(async () => {
      const sources = await loadOwnedOpportunitySources(ACCOUNT, CLIENT)
      return sources && { ...sources, window: { ...sources.window, asOf: null } }
    }, sources => expect(sources).not.toBeNull())
  })

  it('loadOwnedPulse (Monitor and Overview figures)', async () => {
    await expectUnmoved(() => loadOwnedPulse({ clientId: CLIENT, profile, withSignals: true }), pulse => {
      expectSectionsOk(pulse!, ['observations', 'missed', 'prompts', 'competitors', 'alerts', 'weekly'])
      expect(pulse!.missed.data).toHaveLength(2)
    })
  })

  it('loadOwnedPortfolio', async () => {
    await expectUnmoved(() => loadOwnedPortfolio({ profile }), portfolio => {
      expectSectionsOk(portfolio, ['history', 'pulse', 'count'])
      expect(portfolio.clients).toHaveLength(1)
    })
  })

  it('loadOwnedWorkspace (Overview)', async () => {
    await expectUnmoved(() => loadOwnedWorkspace({ clientId: CLIENT, profile }), workspace => {
      expectSectionsOk(workspace as unknown as Record<string, unknown>, ['pulse', 'missed', 'setup', 'monitoring'])
    })
  })

  it('loadVisibilityWorkspace (closed-loop visibility report)', async () => {
    await expectUnmoved(async () => {
      const workspace = await loadVisibilityWorkspace(scope)
      return workspace && { observations: workspace.observations, report: workspace.report }
    }, workspace => expect(workspace!.observations).toHaveLength(4))
  })

  it('readReviewRun defaults to the canonical run, not the newer outreach run', async () => {
    await expectUnmoved(async () => (await readReviewRun(scope, null)).runId, runId => expect(runId).toBe(CANONICAL_RUN))
  })
})

describe('the ledger writer', () => {
  it('does not project outreach answers or declined overviews into pulse_metrics', async () => {
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: OUTREACH_VARIANTS, purpose: 'outreach' })
    expect(run).toMatchObject({ purpose: 'outreach' })
    const items = await claimDueItems(scope, run!.id, { owner: 'isolation', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) {
      const outcome = item.platform === 'google-aio'
        ? await commitAttempt(item, { kind: 'absent' })
        : await commitAttempt(item, { kind: 'succeeded', evidence: { answer: 'Rival is the usual pick.', actualModel: item.model, requestId: null,
          promptTokens: 1, completionTokens: 1, costUsd: null, httpStatus: 200, grounding: 'native' } })
      expect(outcome).toBe('committed')
    }
    const settled = (await q(`select count(*)::int as n from pulse_run_items where run_id=$1 and status in ('succeeded','absent')`, [run!.id])).rows as { n: number }[]
    expect(settled[0].n).toBe(items.length)
    const projected = (await q(`select count(*)::int as n from pulse_metrics m join pulse_run_items i on i.id=m.run_item_id where i.run_id=$1`, [run!.id])).rows as { n: number }[]
    expect(projected[0].n).toBe(0)
  })
})

describe('recheck evidence stays out of brand numbers and generic monitor surfaces', () => {
  it('keeps visibility, mention review and user monitoring options unchanged', async () => {
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const before = {
      visibility: await loadVisibilityWorkspace(scope),
      reviewRunId: (await readReviewRun(scope, null)).runId,
      options: await readUserPulseOptions(scope),
    }
    await addRecheck()
    vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
    expect(await webSearchAllowance(db(), ACCOUNT, WEEK)).toMatchObject({ used: 0 })
    const after = {
      visibility: await loadVisibilityWorkspace(scope),
      reviewRunId: (await readReviewRun(scope, null)).runId,
      options: await readUserPulseOptions(scope),
    }
    expect(after.visibility?.observations).toEqual(before.visibility?.observations)
    expect(after.visibility?.report).toEqual(before.visibility?.report)
    expect(after.reviewRunId).toBe(CANONICAL_RUN)
    expect(after.options.latest?.id).toBe(before.options.latest?.id)
    expect(after.options.remaining).toBe(before.options.remaining)
  })

  it('refuses recheck run ids from customer run detail, observations, troubleshooting and visibility evidence', async () => {
    await addRecheck()
    expect(await readUserPulseRun(scope, RECHECK_RUN)).toBeNull()
    expect(await loadObservationSnapshot(ACCOUNT, CLIENT, parseObservationQuery(new URLSearchParams({ run: RECHECK_RUN })))).toBeNull()
    expect(await loadRunTroubleshooting(ACCOUNT, CLIENT, RECHECK_RUN, 'all')).toBeNull()
    expect(await readVisibilityRunEvidence(scope, RECHECK_RUN)).toBeNull()
    await addOutreach()
    expect(await readVisibilityRunEvidence(scope, OUTREACH_RUN)).not.toBeNull()
  })

  it('does not count a recheck reservation against manual monitoring quota', async () => {
    await addRecheck('none', 10)
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: CANONICAL_VARIANTS,
      intent: { kind: 'retest', intentKey: 'recheck-isolation-retest', sourceRunId: CANONICAL_RUN },
      dispatch: { requestHash: 'recheck-isolation-hash', reservationCap: 8 } })
    expect(run).toMatchObject({ purpose: 'retest' })
  })
})
