import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { runAlertEvaluation, type AlertSnapshot } from '@/lib/alerts/evaluate'
import { createNeonAlertStore } from '@/lib/alerts/neon-store'

let pg: PGlite
const accountId = '20000000-0000-4000-8000-000000000002'
const clientId = '10000000-0000-4000-8000-000000000001'
const key = {
  account_id: accountId,
  client_id: clientId,
  type: 'sov_threshold' as const,
  scan_week: '2026-12-21',
  recipient: 'owner@example.com',
}

function alertStore() {
  const sql = (async (parts: TemplateStringsArray, ...params: unknown[]) => {
    const text = parts.reduce((query, part, index) => query + (index ? `$${index}` : '') + part, '')
    return (await pg.query(text, params)).rows
  }) as never
  return createNeonAlertStore(sql)
}

function emailPorts() {
  const snapshot: AlertSnapshot = {
    configs: [{
      id: 'alert-config', client_id: clientId, enabled_sov: true, sov_threshold: 50,
      enabled_wow: false, wow_threshold: 10, notify_email: true, notify_inapp: false,
      client: { id: clientId, brand_name: 'Fixture', account_id: accountId },
    }],
    weeksByClient: { [clientId]: [{
      client_id: clientId, scan_week: key.scan_week, sov_score: 40,
      evidence: {
        provenance: 'ledger', expected: 15, settled: 15, recorded: 15, answered: 15, noOverview: 0,
        classified: 15, mentioned: 6, state: 'complete', ledgerMismatch: false, sample: 'fixture', sampleSize: 15,
      },
    }] },
    emailsByAccount: { [accountId]: key.recipient },
    dashboardUrlByClient: { [clientId]: 'https://fixture.invalid/dashboard' },
    currentScanWeek: key.scan_week,
  }
  return { ...alertStore(), loadSnapshot: async () => snapshot, sendAlertEmail: vi.fn(async () => {}) }
}

beforeEach(async () => {
  pg = new PGlite()
  await pg.exec('create table public.clients(id uuid primary key, account_id uuid not null);')
  await pg.query('insert into public.clients values($1, $2)', [clientId, accountId])
  await pg.exec(readFileSync('supabase/migrations/035_alert_email_delivery_ledger.sql', 'utf8'))
  await pg.exec('create schema neon_auth; create table neon_auth."user"(id uuid primary key);')
  await pg.exec(readFileSync('supabase/migrations/037_least_privilege_app_role.sql', 'utf8'))
  await pg.exec(readFileSync('supabase/migrations/133_alert_email_send_tracking.sql', 'utf8'))
  await pg.exec('set role aeo_app')
})

afterEach(async () => {
  await pg.close()
})

describe('alert email claim lease', () => {
  it('does not call the email provider when a successful alert is replayed 25 hours later', async () => {
    const ports = emailPorts()
    expect(await runAlertEvaluation(ports)).toMatchObject({ emailed: 1, emailFailures: 0 })

    const receipt = await pg.query('select sent_at is not null as sent, lease_until is null as released from public.alert_email_deliveries')
    expect(receipt.rows).toEqual([{ sent: true, released: true }])
    await pg.query(`update public.alert_email_deliveries
      set created_at = now() - interval '25 hours', sent_at = sent_at - interval '25 hours'
      where client_id=$1`, [clientId])

    const replay = emailPorts()
    expect(await runAlertEvaluation(replay)).toMatchObject({ evaluated: 1, fired: 1, emailed: 0, emailFailures: 0 })
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(1)
    expect(replay.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('reclaims an expired crash claim but suppresses live duplicate claims', async () => {
    const store = alertStore()
    const claims = await Promise.all([
      store.claimEmailDelivery(key),
      store.claimEmailDelivery(key),
    ])
    const firstLease = claims.find(claim => claim !== null)
    expect(firstLease).toEqual(expect.any(String))
    expect(claims.filter(claim => claim === null)).toHaveLength(1)

    const original = await pg.query<{ created_at: Date }>('select created_at from public.alert_email_deliveries')
    await pg.query("update public.alert_email_deliveries set lease_until = now() - interval '1 minute' where client_id=$1", [clientId])
    const secondLease = await store.claimEmailDelivery({ ...key, recipient: 'updated@example.com' })
    expect(secondLease).toEqual(expect.any(String))
    expect(secondLease).not.toBe(firstLease)
    const reclaimed = await pg.query('select recipient, created_at from public.alert_email_deliveries where client_id=$1', [clientId])
    expect(reclaimed.rows).toEqual([{ ...original.rows[0], recipient: 'updated@example.com' }])

    await store.releaseEmailDelivery(key, firstLease!)
    await expect(store.recordEmailSent(key, firstLease!)).rejects.toThrow('ALERT_EMAIL_LEASE_LOST')
    await expect(store.claimEmailDelivery(key)).resolves.toBeNull()

    await store.releaseEmailDelivery(key, secondLease!)
    const retryLease = await store.claimEmailDelivery(key)
    expect(retryLease).toEqual(expect.any(String))
    expect(retryLease).not.toBe(secondLease)
    expect((await pg.query('select created_at from public.alert_email_deliveries')).rows).toEqual(original.rows)
  })

  it('does not retry ambiguous provider acceptance after the idempotency window', async () => {
    const ports = emailPorts()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const recordEmailSent = vi.fn(ports.recordEmailSent).mockRejectedValueOnce(new Error('write failed'))
      await expect(runAlertEvaluation({ ...ports, recordEmailSent })).resolves.toMatchObject({ emailed: 0, emailFailures: 1 })
      await pg.query(`update public.alert_email_deliveries
        set created_at = now() - interval '25 hours', lease_until = now() - interval '24 hours'
        where client_id=$1`, [clientId])

      await expect(runAlertEvaluation(ports)).resolves.toMatchObject({ emailed: 0, emailFailures: 1 })
      expect(ports.sendAlertEmail).toHaveBeenCalledTimes(1)
      expect(log).toHaveBeenCalledWith('[alerts] email claim failed:', expect.objectContaining({
        message: 'ALERT_EMAIL_RECONCILIATION_REQUIRED',
      }))
      expect((await pg.query('select sent_at from public.alert_email_deliveries')).rows).toEqual([{ sent_at: null }])
    } finally {
      log.mockRestore()
    }
  })

  it('leaves legacy delivery rows suppressed without claiming they were sent', async () => {
    await pg.query(`insert into public.alert_email_deliveries (client_id, type, scan_week, recipient, created_at)
      values ($1, $2, $3, $4, now() - interval '25 hours')`, [clientId, key.type, key.scan_week, key.recipient])

    const ports = emailPorts()
    expect(await runAlertEvaluation(ports)).toMatchObject({ emailed: 0, emailFailures: 0 })
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
    expect((await pg.query('select lease_token, sent_at from public.alert_email_deliveries')).rows)
      .toEqual([{ lease_token: null, sent_at: null }])
  })

  it('does not let another account claim, release or record a delivery', async () => {
    const store = alertStore()
    const foreignKey = { ...key, account_id: randomUUID() }
    await expect(store.claimEmailDelivery(foreignKey)).resolves.toBeNull()
    const lease = (await store.claimEmailDelivery(key))!
    expect(lease).toEqual(expect.any(String))

    await store.releaseEmailDelivery(foreignKey, lease)
    await expect(store.recordEmailSent(foreignKey, lease)).rejects.toThrow('ALERT_EMAIL_LEASE_LOST')
    await expect(store.claimEmailDelivery(key)).resolves.toBeNull()
    await store.recordEmailSent(key, lease)
    expect((await pg.query('select sent_at is not null as sent from public.alert_email_deliveries')).rows)
      .toEqual([{ sent: true }])
  })
})
