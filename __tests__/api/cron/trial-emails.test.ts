import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  db: vi.fn(),
  sendTrialEmail: vi.fn(),
  finishCronRun: vi.fn(async () => undefined),
}))

vi.mock('@/lib/db', () => ({ db: h.db }))
vi.mock('@/lib/resend', () => ({ sendTrialEmail: h.sendTrialEmail }))
// The route's own queries are what this file exercises. Ledger recording is
// tested separately in cron-ledger-wiring.test.ts; stub it here so its own
// db() calls don't interleave with (and shift the indices of) mockSql.mock.calls.
vi.mock('@/lib/cron/recordRun', () => ({
  startCronRun: vi.fn(async () => 'test-run-id'),
  finishCronRun: h.finishCronRun,
}))

async function importRoute() {
  vi.resetModules()
  return import('@/app/api/cron/trial-emails/route')
}

function request(bearer?: string) {
  return new Request('https://app.example/api/cron/trial-emails', {
    headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
  })
}

function accountRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'account-1',
    trial_started_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000 - 60_000),
    trial_ends_at: new Date(Date.now() - 3 * 86_400_000 - 60_000),
    pack_path: null,
    trial_emails_sent: 0,
    email: 'owner@example.com',
    ...overrides,
  }
}

describe('GET /api/cron/trial-emails', () => {
  const originalCronSecret = process.env.CRON_SECRET
  let mockSql: ReturnType<typeof vi.fn>
  let rows: unknown[]

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = 'test-cron-secret-0123'
    rows = [accountRow()]
    mockSql = vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => {
      const text = strings.join('?')
      if (text.includes('UPDATE accounts')) return Promise.resolve([])
      if (params[0] != null) return Promise.resolve(rows.filter(row => (row as { id: string }).id === params[0]))
      return Promise.resolve(rows)
    })
    h.db.mockReturnValue(mockSql)
    h.sendTrialEmail.mockResolvedValue(undefined)
  })

  afterEach(() => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = originalCronSecret
  })

  it('returns 500 when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    const { GET } = await importRoute()

    const res = await GET(request('anything'))

    expect(res.status).toBe(500)
    expect(h.db).not.toHaveBeenCalled()
  })

  it('returns 401 for a missing or wrong secret', async () => {
    const { GET } = await importRoute()

    expect((await GET(request())).status).toBe(401)
    expect((await GET(request('wrong'))).status).toBe(401)
  })

  it('accepts the Authorization: Bearer header and sends only the current notice after missed runs', async () => {
    const { GET } = await importRoute()

    const res = await GET(request('test-cron-secret-0123'))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sent: 1, failed: 0 })
    expect(h.sendTrialEmail).toHaveBeenCalledTimes(1)
    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'ok', { sent: 1, failed: 0 })
  })

  it('skips an account with no resolvable email', async () => {
    rows = [accountRow({ email: null })]
    const { GET } = await importRoute()

    await GET(request('test-cron-secret-0123'))

    expect(h.sendTrialEmail).not.toHaveBeenCalled()
  })

  it('does not resend an email whose bit is already set', async () => {
    rows = [accountRow({ trial_emails_sent: 1 | 2 | 4 | 8 })]
    const { GET } = await importRoute()

    const res = await GET(request('test-cron-secret-0123'))

    expect(await res.json()).toEqual({ sent: 0, failed: 0 })
    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'ok', { sent: 0, failed: 0 })
    expect(h.sendTrialEmail).not.toHaveBeenCalled()
  })

  it('does not touch the bitmask when nothing is due yet', async () => {
    rows = [accountRow({ trial_started_at: new Date(Date.now() - 60_000), trial_ends_at: new Date(Date.now() + 7 * 86_400_000) })] // day 0
    const { GET } = await importRoute()

    await GET(request('test-cron-secret-0123'))

    const updateCalls = mockSql.mock.calls.filter(([strings]) =>
      (strings as TemplateStringsArray).join('?').includes('UPDATE accounts'),
    )
    expect(updateCalls).toHaveLength(0)
  })

  it('updates the bitmask incrementally, one bit per successful send', async () => {
    rows = [accountRow({ trial_emails_sent: 0 })]
    const { GET } = await importRoute()

    await GET(request('test-cron-secret-0123'))

    const updateMasks = mockSql.mock.calls
      .filter(([strings]) => (strings as TemplateStringsArray).join('?').includes('UPDATE accounts'))
      .map(([, mask]) => mask)
    expect(updateMasks).toEqual([8])
  })

  it('uses one stable idempotency key for concurrent sends of the same notice', async () => {
    rows = [accountRow()]
    const { GET } = await importRoute()

    await Promise.all([GET(request('test-cron-secret-0123')), GET(request('test-cron-secret-0123'))])

    expect(h.sendTrialEmail).toHaveBeenCalledTimes(2)
    expect(h.sendTrialEmail.mock.calls.map(([input]) => input.idempotencyKey))
      .toEqual(['trial-email:account-1:8', 'trial-email:account-1:8'])
  })

  it('continues past one failed send, and still sends the rest ??exactly one short', async () => {
    rows = [accountRow({ id: 'account-1' }), accountRow({ id: 'account-2' })]
    h.sendTrialEmail
      .mockRejectedValueOnce(new Error('Resend down'))
      .mockResolvedValue(undefined)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { GET } = await importRoute()

    const res = await GET(request('test-cron-secret-0123'))

    expect(h.sendTrialEmail).toHaveBeenCalledTimes(2)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ sent: 1, failed: 1 })
    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'error', { sent: 1, failed: 1, errorCodes: ['error'] })
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('account-1'),
      expect.any(Error),
    )

    consoleError.mockRestore()
  })

  it('all attempts fail ??returns 502 with failed count', async () => {
    rows = [accountRow({ id: 'account-1' }), accountRow({ id: 'account-2' })]
    h.sendTrialEmail.mockRejectedValue(new Error('Resend permanently down'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { GET } = await importRoute()

    const res = await GET(request('test-cron-secret-0123'))

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ sent: 0, failed: 2 })
    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'error', { sent: 0, failed: 2, errorCodes: ['error'] })
    expect(h.sendTrialEmail).toHaveBeenCalledTimes(2)

    consoleError.mockRestore()
  })

  it('records a persistence failure after sending as an error without changing retry behavior', async () => {
    rows = [accountRow({ trial_emails_sent: 1 | 2 | 4 })]
    mockSql.mockImplementation((strings: TemplateStringsArray) => {
      if (strings.join('?').includes('UPDATE accounts')) return Promise.reject(new Error('Write failed'))
      return Promise.resolve(rows)
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { GET } = await importRoute()
      const res = await GET(request('test-cron-secret-0123'))
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ sent: 0, failed: 1 })
      expect(h.sendTrialEmail).toHaveBeenCalledTimes(1)
      expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'error', { sent: 0, failed: 1, errorCodes: ['error'] })
    } finally { consoleError.mockRestore() }
  })

  it('records a bounded provider error name, never a recipient, in the run ledger', async () => {
    rows = [accountRow()]
    h.sendTrialEmail.mockRejectedValue(
      Object.assign(new Error('Rejected: owner@example.com'), { cause: { name: 'validation_error' } }),
    )
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { GET } = await importRoute()

    await GET(request('test-cron-secret-0123'))

    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'error', {
      sent: 0, failed: 1, errorCodes: ['validation_error'],
    })
    expect(JSON.stringify((h.finishCronRun.mock.calls[0] as unknown[])[2])).not.toContain('owner@example.com')
    consoleError.mockRestore()
  })
  it('names a missing API key so the ledger says which configuration is absent', async () => {
    rows = [accountRow()]
    h.sendTrialEmail.mockRejectedValue(
      new Error('Missing API key. Pass it to the constructor `new Resend("re_123")`'),
    )
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { GET } = await importRoute()

    await GET(request('test-cron-secret-0123'))

    expect(h.finishCronRun).toHaveBeenCalledExactlyOnceWith('test-run-id', 'error', {
      sent: 0, failed: 1, errorCodes: ['missing_api_key'],
    })
    // The key placeholder must not leak into the ledger either.
    expect(JSON.stringify((h.finishCronRun.mock.calls[0] as unknown[])[2])).not.toContain('re_123')
    consoleError.mockRestore()
  })
  it('happy path (no failures) returns status 200', async () => {
    const { GET } = await importRoute()

    const res = await GET(request('test-cron-secret-0123'))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sent).toBeGreaterThan(0)
    expect(body.failed).toBe(0)
  })

  it('never selects both accounts.id and profiles.id unaliased', async () => {
    const { GET } = await importRoute()
    await GET(request('test-cron-secret-0123'))

    const [selectCall] = mockSql.mock.calls
    const text = (selectCall[0] as TemplateStringsArray).join('?')
    expect(text).toMatch(/select distinct on \(a\.id\)/i)

    // Only the SELECT list matters here ??p.id legitimately appears later, in
    // ORDER BY, to break ties deterministically. A regex over the whole query
    // would false-positive on that, so isolate the clause between SELECT and
    // FROM before checking it for a bare p.id.
    const selectClause = text.slice(text.search(/select/i), text.search(/from/i))
    expect(selectClause).not.toMatch(/\bp\.id\b/i)
  })

  it('never emails a removed member, and picks the oldest active one', async () => {
    // Migration 049 makes deactivated_at the only enforcement; a removed
    // member kept receiving the account's trial drip.
    const { GET } = await importRoute()
    await GET(request('test-cron-secret-0123'))

    const [selectCall] = mockSql.mock.calls
    const text = (selectCall[0] as TemplateStringsArray).join('?')
    expect(text).toMatch(/p\.deactivated_at IS NULL/i)
    expect(text).toMatch(/ORDER BY a\.id ASC,\s*p\.created_at ASC,\s*p\.id ASC/i)
  })

  it('only selects genuine trial recipients and expired grants from PostgreSQL', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const pg = new PGlite()
    try {
      await pg.exec(`create schema neon_auth;
        create table accounts(id int primary key, trial_started_at timestamptz default now()-interval '11 days', trial_ends_at timestamptz default now()-interval '4 days', trial_emails_sent int default 0, stripe_subscription_id text, override_plan text, override_expires_at timestamptz);
        create table clients(id int, account_id int);
        create table scans(id int, client_id int, account_id int, score numeric);
        create table fix_packs(id int, scan_id int, created_at timestamptz, llms_txt text, robots_patch text, faq_schema text);
        create table profiles(id int, account_id int, created_at timestamptz default now(), deactivated_at timestamptz);
        create table neon_auth."user"(id int, email text);
        insert into accounts(id,override_plan,override_expires_at,stripe_subscription_id) values
          (1,'pro',null,null),(2,'pro',now()+interval '1 day',null),(3,null,null,null),(4,'pro',now()-interval '1 day',null),(5,null,null,'sub');
        insert into profiles(id,account_id) select id,id from accounts;
        insert into neon_auth."user" select id,'owner-' || id || '@example.test' from accounts;`)
      h.db.mockReturnValue((parts: TemplateStringsArray, ...values: unknown[]) => pg.query(
        parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, ''), values,
      ).then(result => result.rows))
      const { GET } = await importRoute()
      const result = await GET(request(process.env.CRON_SECRET))
      expect(result.status).toBe(200)
      expect(h.sendTrialEmail.mock.calls.map(([email]) => email.to)).toEqual([
        'owner-3@example.test', 'owner-4@example.test',
      ])
      await pg.exec(`update accounts set trial_started_at=now()-interval '25 hours', trial_ends_at=now()+interval '6 days';
        insert into clients values(33,3),(44,4);
        insert into scans values(333,33,3,82),(444,44,4,76);
        insert into fix_packs values(1,333,now(),'llms','robots','faq'),(2,444,now(),'','robots','faq');`)
      h.sendTrialEmail.mockClear()
      expect((await GET(request(process.env.CRON_SECRET))).status).toBe(200)
      expect(h.sendTrialEmail.mock.calls.map(([email]) => email)).toEqual([
        expect.objectContaining({ to: 'owner-3@example.test', text: expect.stringContaining('/en/dashboard/33/result/333?pack=1') }),
        expect.objectContaining({ to: 'owner-4@example.test', text: expect.stringContaining('Run a site scan') }),
      ])
      await pg.exec(`update accounts set trial_emails_sent=0, trial_ends_at=now()+interval '21 hours'`)
      h.sendTrialEmail.mockClear().mockImplementationOnce(async () => {
        await pg.exec("update accounts set stripe_subscription_id='sub_converted' where id=4")
      })
      const converted = await GET(request(process.env.CRON_SECRET))
      expect(await converted.json()).toEqual({ sent: 1, failed: 0 })
      expect(h.sendTrialEmail.mock.calls.map(([email]) => email.to)).toEqual(['owner-3@example.test'])
      expect((await pg.query('select trial_emails_sent from accounts where id in (3,4) order by id')).rows)
        .toEqual([{ trial_emails_sent: 4 }, { trial_emails_sent: 0 }])
    } finally { await pg.close() }
  })

  it('filters out accounts with stripe_subscription_id (converted customers)', async () => {
    const { GET } = await importRoute()
    await GET(request('test-cron-secret-0123'))

    const [selectCall] = mockSql.mock.calls
    const text = (selectCall[0] as TemplateStringsArray).join('?')
    // Should have the filter in the WHERE clause
    expect(text).toMatch(/stripe_subscription_id/i)
    expect(text).toMatch(/WHERE.*stripe_subscription_id/is)
  })
})
