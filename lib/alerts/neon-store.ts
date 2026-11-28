import type { NeonQueryFunction } from '@neondatabase/serverless'
import {
  type AlertConfigWithClient,
  type AlertEmailDeliveryKey,
  type AlertEvaluationPorts,
  type AlertNotificationInput,
  type AlertSnapshot,
  type AlertWeekSnapshot,
} from '@/lib/alerts/evaluate'
import { appOrigin } from '@/lib/app-origin'
import { isoDate } from '@/lib/iso-date'
import {isFeatureEnabled} from '@/lib/flags'

const PAGE_SIZE = 1000
type Sql = NeonQueryFunction<false, false>

type AlertConfigRow = {
  id: string
  client_id: string
  enabled_sov: boolean
  sov_threshold: number | string
  enabled_wow: boolean
  wow_threshold: number | string
  notify_email: boolean
  notify_inapp: boolean
  created_at: string | null
  updated_at: string | null
  joined_client_id: string
  joined_brand_name: string
  joined_account_id: string
}

type WeeklyRow = {
  client_id: string
  scan_week: string | Date
  sov_score: number | string | null
  coverageComplete?:boolean
  /** First week this brand was measured on Google AI Overviews, if ever. */
  aio_first_week?: string | Date | null
}

type EmailRow = {
  account_id: string
  email: string | null
}

export type NeonAlertStore = Pick<
  AlertEvaluationPorts,
  'loadSnapshot' | 'upsertNotification' | 'claimEmailDelivery' | 'releaseEmailDelivery'
>

export function createNeonAlertStore(sql: Sql): NeonAlertStore {
  return {
    loadSnapshot: () => loadSnapshot(sql),
    upsertNotification: notification => upsertNotification(sql, notification),
    claimEmailDelivery: key => claimEmailDelivery(sql, key),
    releaseEmailDelivery: key => releaseEmailDelivery(sql, key),
  }
}

async function loadSnapshot(sql: Sql): Promise<AlertSnapshot> {
  const [configs, currentScanWeek] = await Promise.all([
    loadConfigs(sql),
    loadCurrentScanWeek(sql),
  ])
  if (!configs.length) {
    return {
      configs: [],
      weeksByClient: {},
      emailsByAccount: {},
      dashboardUrlByClient: {},
      currentScanWeek,
    }
  }

  const clientIds = [...new Set(configs.map(config => config.client_id))]
  const accountIds = [...new Set(configs.map(config => config.client.account_id))]
  const [weeklyRows, emailRows] = await Promise.all([
    loadWeeklyRows(sql, clientIds),
    loadEmailRows(sql, accountIds),
  ])

  if(isFeatureEnabled('pulse_attempts')){
    const completion=await sql`select r.client_id,r.scan_week,jsonb_array_length(r.manifest->'items') as expected,count(i.id)::int as actual,
      count(i.id) filter(where i.status='succeeded')::int as succeeded,
      count(i.id) filter(where i.status='succeeded' and i.classification_status='classified')::int as classified
      from pulse_runs r join clients c on c.id=r.client_id and c.account_id=r.account_id left join pulse_run_items i on i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id
      where c.id=any(${clientIds}::uuid[]) group by r.id,r.client_id,r.scan_week,r.manifest`
    const byWeek=new Map(completion.map(row=>[`${row.client_id}:${isoDate(row.scan_week as string|Date,'')}`,row]))
    for(const row of weeklyRows){
      const proof=byWeek.get(`${row.client_id}:${isoDate(row.scan_week,'')}`)
      row.coverageComplete=Boolean(proof&&Number(proof.expected)>0&&proof.expected===proof.actual&&proof.expected===proof.succeeded&&proof.classified===proof.succeeded)
    }
    for(const row of completion){
      if(!weeklyRows.some(week=>week.client_id===row.client_id&&isoDate(week.scan_week,'')===isoDate(row.scan_week as string|Date,'')))
        weeklyRows.push({client_id:String(row.client_id),scan_week:row.scan_week as string|Date,sov_score:null,coverageComplete:false})
    }
    weeklyRows.sort((a,b)=>isoDate(b.scan_week,'').localeCompare(isoDate(a.scan_week,'')))
  }else{
    // Compatibility/legacy summaries have no immutable manifest proof. They
    // cannot establish either classified coverage or a definite alert.
    for(const row of weeklyRows)row.coverageComplete=false
  }

  const weeksByClient: Record<string, AlertWeekSnapshot[]> = {}
  for (const row of weeklyRows) {
    const week = {
      client_id: row.client_id,
      // This value is the scan_week half of both dedup keys. The '' fallback
      // is unreachable in practice -- pulse_weekly_summary.scan_week is
      // `date not null` -- and deliberate: a missing value should degrade to
      // a counted failure downstream, not a wrong-but-plausible date string.
      scan_week: isoDate(row.scan_week, ''),
      sov_score: row.sov_score === null ? null : Number(row.sov_score),
      ...(row.aio_first_week == null ? {} : { aio_first_week: isoDate(row.aio_first_week, '') }),
      ...(row.coverageComplete===undefined?{}:{coverageComplete:row.coverageComplete}),
    }
    weeksByClient[row.client_id] = [...(weeksByClient[row.client_id] ?? []), week]
  }
  for(const id of Object.keys(weeksByClient))weeksByClient[id]=weeksByClient[id].slice(0,2)

  return {
    configs,
    weeksByClient,
    emailsByAccount: Object.fromEntries(
      emailRows.map(row => [row.account_id, row.email]),
    ),
    dashboardUrlByClient: Object.fromEntries(
      configs.map(config => [
        config.client_id,
        // appOrigin() validates the variable and falls back to the canonical
        // origin; the raw read produced `undefined/en/...` when it was unset.
        `${appOrigin()}/en/dashboard/${config.client_id}`,
      ]),
    ),
    currentScanWeek,
  }
}

async function loadConfigs(sql: Sql): Promise<AlertConfigWithClient[]> {
  const configs: AlertConfigWithClient[] = []
  let lastId: string | null = null

  for (;;) {
    const rows = (await sql`
      SELECT
        ac.id,
        ac.client_id,
        ac.enabled_sov,
        ac.sov_threshold,
        ac.enabled_wow,
        ac.wow_threshold,
        ac.notify_email,
        ac.notify_inapp,
        ac.created_at,
        ac.updated_at,
        c.id AS joined_client_id,
        c.brand_name AS joined_brand_name,
        c.account_id AS joined_account_id
      FROM public.alert_configs AS ac
      INNER JOIN public.clients AS c ON c.id = ac.client_id
      WHERE (ac.enabled_sov = TRUE OR ac.enabled_wow = TRUE)
        AND (${lastId === null} OR ac.id > ${lastId})
      ORDER BY ac.id ASC
      LIMIT ${PAGE_SIZE}
    `) as AlertConfigRow[]
    if (!rows.length) break

    for (const row of rows) {
      configs.push({
        id: row.id,
        client_id: row.client_id,
        enabled_sov: Boolean(row.enabled_sov),
        sov_threshold: Number(row.sov_threshold),
        enabled_wow: Boolean(row.enabled_wow),
        wow_threshold: Number(row.wow_threshold),
        notify_email: Boolean(row.notify_email),
        notify_inapp: Boolean(row.notify_inapp),
        created_at: row.created_at ?? undefined,
        updated_at: row.updated_at ?? undefined,
        client: {
          id: row.joined_client_id,
          brand_name: row.joined_brand_name,
          account_id: row.joined_account_id,
        },
      })
    }
    lastId = rows[rows.length - 1].id
  }

  return configs
}

async function loadWeeklyRows(sql: Sql, clientIds: string[]): Promise<WeeklyRow[]> {
  return (await sql`
    WITH latest_distinct_weeks AS (
      SELECT DISTINCT ON (summary.client_id, summary.scan_week)
        summary.client_id,
        summary.scan_week,
        summary.sov_score
      FROM public.pulse_weekly_summary AS summary
      WHERE summary.platform IS NULL
        AND summary.client_id = ANY(${clientIds}::uuid[])
      ORDER BY
        summary.client_id,
        summary.scan_week DESC,
        summary.created_at DESC NULLS LAST,
        summary.id DESC
    ), ranked AS (
      SELECT
        latest_distinct_weeks.client_id,
        latest_distinct_weeks.scan_week,
        latest_distinct_weeks.sov_score,
        row_number() OVER (
          PARTITION BY latest_distinct_weeks.client_id
          ORDER BY latest_distinct_weeks.scan_week DESC
        ) AS row_number
      FROM latest_distinct_weeks
    )
    SELECT client_id, scan_week, sov_score,
      -- 111: the week the platform set changed, derived from the brand's own rows.
      (SELECT min(m.scan_week) FROM public.pulse_metrics m
        WHERE m.client_id = ranked.client_id AND m.platform = 'google-aio') AS aio_first_week
    FROM ranked
    WHERE row_number <= 2
    ORDER BY client_id, row_number ASC
  `) as WeeklyRow[]
}

/**
 * The Monday that starts the current ISO week, as Postgres reckons it.
 *
 * Deliberately a database round-trip rather than a `new Date()` call: the rows
 * this is compared against were written by `computeWeeklySummary` using
 * `date_trunc('week', ...)` on the same server, and two clocks that disagree
 * would make a healthy client look stale (or worse, the reverse).
 *
 * Throws rather than falling back to `''` when the query returns no row --
 * deliberately the opposite choice from the `scan_week: isoDate(row.scan_week,
 * '')` fallback above, and the distinction is load-bearing. There, `''` flows
 * into an INSERT against `date`-typed columns, so it raises and is *counted*,
 * as a notification or email failure that surfaces as a 502. Here, `''` would
 * instead flow into the staleness guard's `latest.scan_week !==
 * snapshot.currentScanWeek` comparison: no client's latest week could ever
 * equal `''`, so every client would be silently skipped as stale --
 * `fired: 0`, with nothing in `emailFailures` or `notificationFailures` to
 * flag it. `evaluationStatus` would still catch it today, via `evaluated ===
 * 0` (a wholly stale run evaluates nobody), and return 502 rather than 200 --
 * but only because that guard exists. Throwing here surfaces the outage as a
 * loud 500 instead, one step earlier and without depending on that guard,
 * matching this store's existing contract test `'propagates weekly snapshot
 * read failures'`.
 *
 * `app/api/pulse/run/route.ts` (~line 146) runs the same
 * `date_trunc('week', now())::date` query, under a different alias, and
 * normalises the result with a bare `String()` rather than `isoDate()` -- the
 * locale-sentence bug fixed here in `d243eb5`. Left as a known duplication;
 * unifying the two call sites is a separate task.
 */
async function loadCurrentScanWeek(sql: Sql): Promise<string> {
  const rows = (await sql`
    SELECT date_trunc('week', now() at time zone 'UTC')::date AS current_scan_week
  `) as Array<{ current_scan_week: string | Date }>

  const week = isoDate(rows[0]?.current_scan_week, '')
  if (!week) throw new Error('[alerts] could not read the current scan week from Postgres')
  return week
}

async function loadEmailRows(sql: Sql, accountIds: string[]): Promise<EmailRow[]> {
  return (await sql`
    SELECT DISTINCT ON (p.account_id)
      p.account_id,
      u.email
    FROM public.profiles AS p
    LEFT JOIN neon_auth."user" AS u ON u.id = p.id
    WHERE p.account_id = ANY(${accountIds}::uuid[])
      -- A removed member is not a recipient: migration 049 makes this column
      -- the only enforcement, and getProfile() is not on this path.
      AND p.deactivated_at IS NULL
    -- Oldest active member first (the account's creator unless they left),
    -- rather than whichever profile happens to have the lowest uuid.
    ORDER BY p.account_id ASC, p.created_at ASC, p.id ASC
  `) as EmailRow[]
}

async function upsertNotification(sql: Sql, notification: AlertNotificationInput) {
  await sql`
    INSERT INTO public.notifications (
      account_id,
      client_id,
      type,
      title,
      message,
      read,
      scan_week
    ) VALUES (
      ${notification.account_id},
      ${notification.client_id},
      ${notification.type},
      ${notification.title},
      ${notification.message},
      ${notification.read},
      ${notification.scan_week}
    )
    ON CONFLICT (client_id, type, scan_week) DO NOTHING
  `
}

/**
 * Reserve this week's email for one client and alert type.
 *
 * RETURNING on a single-table insert is safe. The rule against `returning *`
 * applies to statements that join — the HTTP driver builds rows with
 * Object.fromEntries, so duplicate column names across joined tables silently
 * overwrite, last wins. There is no join here and the column is named.
 */
async function claimEmailDelivery(sql: Sql, key: AlertEmailDeliveryKey): Promise<boolean> {
  const rows = (await sql`
    INSERT INTO public.alert_email_deliveries (client_id, type, scan_week, recipient)
    VALUES (${key.client_id}, ${key.type}, ${key.scan_week}, ${key.recipient})
    ON CONFLICT (client_id, type, scan_week) DO NOTHING
    RETURNING id
  `) as Array<{ id: string }>

  return rows.length > 0
}

/**
 * Hand a claim back after a failed send so a later run retries this week.
 *
 * Deliberately does not filter on recipient: (client_id, type, scan_week) is
 * the whole natural key, and recipient is only insert payload. Adding
 * `AND recipient = ...` here would make the delete a no-op whenever the
 * account's email changed between the claim and this release, permanently
 * stranding the claimed row — no later run could re-claim it, so no email
 * would go out for that client/type for the rest of the week.
 */
async function releaseEmailDelivery(sql: Sql, key: AlertEmailDeliveryKey): Promise<void> {
  await sql`
    DELETE FROM public.alert_email_deliveries
    WHERE client_id = ${key.client_id}
      AND type = ${key.type}
      AND scan_week = ${key.scan_week}
  `
}
