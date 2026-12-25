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
import { readWeeklyEvidence } from '@/lib/pulse/evidence-store'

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

type EmailRow = {
  account_id: string
  email: string | null
}

export type NeonAlertStore = Pick<
  AlertEvaluationPorts,
  'loadSnapshot' | 'upsertNotification' | 'claimEmailDelivery' | 'recordEmailSent' | 'releaseEmailDelivery'
>

export function createNeonAlertStore(sql: Sql): NeonAlertStore {
  return {
    loadSnapshot: () => loadSnapshot(sql),
    upsertNotification: notification => upsertNotification(sql, notification),
    claimEmailDelivery: key => claimEmailDelivery(sql, key),
    recordEmailSent: (key, leaseToken) => recordEmailSent(sql, key, leaseToken),
    releaseEmailDelivery: (key, leaseToken) => releaseEmailDelivery(sql, key, leaseToken),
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

  const clientsByAccount = new Map<string, Set<string>>()
  for (const { client_id, client } of configs) {
    const owned = clientsByAccount.get(client.account_id) ?? new Set<string>()
    owned.add(client_id)
    clientsByAccount.set(client.account_id, owned)
  }
  const [weeksByClient, emailRows] = await Promise.all([
    loadAlertWeeks(sql, clientsByAccount),
    loadEmailRows(sql, [...clientsByAccount.keys()]),
  ])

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

async function loadAlertWeeks(sql: Sql, clientsByAccount: Map<string, Set<string>>) {
  const weeksByClient: Record<string, AlertWeekSnapshot[]> = {}
  const accounts = [...clientsByAccount]
  // Bound the number of concurrent account reads for the cross-account cron.
  const batchSize = 8
  for (let offset = 0; offset < accounts.length; offset += batchSize) {
    await Promise.all(accounts.slice(offset, offset + batchSize).map(async ([accountId, clientIds]) => {
      const records = await readWeeklyEvidence(sql, accountId, [...clientIds])
      for (const [clientId, weeks] of records) {
        weeksByClient[clientId] = weeks.map(({ week, score, evidence, aioFirstWeek }) => ({
          client_id: clientId, scan_week: week, sov_score: score, evidence, aio_first_week: aioFirstWeek,
        }))
      }
    }))
  }
  return weeksByClient
}

/** Compare evidence dates to the same UTC week that the database uses to write rollups. */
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

async function claimEmailDelivery(sql: Sql, key: AlertEmailDeliveryKey): Promise<string | null> {
  const [row] = await sql`
    WITH target AS (
      SELECT id FROM public.clients WHERE id = ${key.client_id} AND account_id = ${key.account_id}
    ), claimed AS (
      INSERT INTO public.alert_email_deliveries AS delivery
        (client_id, type, scan_week, recipient, lease_token, lease_until)
      SELECT id, ${key.type}, ${key.scan_week}::date, ${key.recipient}, gen_random_uuid(), now() + interval '10 minutes'
      FROM target
      ON CONFLICT (client_id, type, scan_week) DO UPDATE
        SET recipient = EXCLUDED.recipient, lease_token = EXCLUDED.lease_token, lease_until = EXCLUDED.lease_until
        WHERE delivery.sent_at IS NULL
          AND delivery.lease_token IS NOT NULL
          AND (delivery.lease_until IS NULL OR delivery.lease_until <= now())
          AND delivery.created_at > now() - interval '23 hours'
      RETURNING delivery.lease_token
    )
    SELECT lease_token, false AS reconciliation_required FROM claimed
    UNION ALL
    SELECT NULL::uuid, true
    FROM public.alert_email_deliveries AS delivery
    JOIN target ON delivery.client_id = target.id
    WHERE delivery.type = ${key.type}
      AND delivery.scan_week = ${key.scan_week}
      AND delivery.sent_at IS NULL
      AND delivery.lease_token IS NOT NULL
      AND delivery.created_at <= now() - interval '23 hours'
      AND NOT EXISTS (SELECT 1 FROM claimed)
  `
  if (row?.reconciliation_required === true) throw new Error('ALERT_EMAIL_RECONCILIATION_REQUIRED')
  return row?.lease_token ?? null
}

async function recordEmailSent(sql: Sql, key: AlertEmailDeliveryKey, leaseToken: string): Promise<void> {
  const rows = await sql`
    UPDATE public.alert_email_deliveries AS delivery
    SET sent_at = now(), lease_until = NULL
    FROM public.clients AS client
    WHERE client.id = delivery.client_id AND client.account_id = ${key.account_id}
      AND delivery.client_id = ${key.client_id}
      AND delivery.type = ${key.type}
      AND delivery.scan_week = ${key.scan_week}
      AND delivery.lease_token = ${leaseToken}::uuid
      AND delivery.sent_at IS NULL
    RETURNING delivery.id
  `
  if (rows.length !== 1) throw new Error('ALERT_EMAIL_LEASE_LOST')
}

async function releaseEmailDelivery(sql: Sql, key: AlertEmailDeliveryKey, leaseToken: string): Promise<void> {
  await sql`
    UPDATE public.alert_email_deliveries AS delivery
    SET lease_until = NULL
    FROM public.clients AS client
    WHERE client.id = delivery.client_id AND client.account_id = ${key.account_id}
      AND delivery.client_id = ${key.client_id}
      AND delivery.type = ${key.type}
      AND delivery.scan_week = ${key.scan_week}
      AND delivery.lease_token = ${leaseToken}::uuid
      AND delivery.sent_at IS NULL
  `
}
