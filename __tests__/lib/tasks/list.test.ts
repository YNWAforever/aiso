import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { sql } = vi.hoisted(() => ({ sql: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => sql }))

import { TASK_LIMIT, listTasks, taskStatus } from '@/lib/tasks/list'

describe('taskStatus', () => {
  it.each([
    [{ versionId: null, decision: null, delivered: false }, 'draft'],
    [{ versionId: 'v1', decision: null, delivered: false }, 'in_review'],
    [{ versionId: 'v1', decision: 'changes_requested', delivered: false }, 'changes_requested'],
    [{ versionId: 'v1', decision: 'approved', delivered: false }, 'approved'],
    [{ versionId: 'v1', decision: 'approved', delivered: true }, 'delivered'],
    // A delivery event can only follow an approval; never let one skip review.
    [{ versionId: 'v1', decision: null, delivered: true }, 'in_review'],
  ] as const)('%o is %s', (input, status) => {
    expect(taskStatus(input)).toBe(status)
  })
})

describe('listTasks', () => {
  beforeEach(() => { sql.mockReset() })
  afterEach(() => { vi.unstubAllEnvs() })

  const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    title: `Task ${id}`,
    check_key: null,
    updated_at: '2026-12-17T00:00:00.000Z',
    version_id: `version-${id}`,
    version_number: 1,
    decision: 'approved',
    delivered: true,
    ...overrides,
  })
  const task = (id: string, overrides: Partial<{ status: 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'delivered'; versionNumber: number | null }> = {}) => ({
    id,
    title: `Task ${id}`,
    checkKey: null,
    status: overrides.status ?? 'delivered',
    versionNumber: overrides.versionNumber === undefined ? 1 : overrides.versionNumber,
    updatedAt: '2026-12-17T00:00:00.000Z',
  })

  it('scopes the read to the account and brand, on every joined table', async () => {
    sql.mockResolvedValue([])
    await listTasks('acct-1', 'client-1')

    const [strings, ...values] = sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    const text = strings.join('?')
    expect(values).toEqual(['acct-1', 'client-1', TASK_LIMIT])
    expect(text).toContain('where w.account_id = ? and w.client_id = ?')
    for (const alias of ['lv', 'd', 'e', 'x', 'le']) expect(text).toMatch(new RegExp(`${alias}\\.account_id = \\w+\\.account_id and ${alias}\\.client_id = \\w+\\.client_id`))
    // Submissions, decisions and deliveries do not touch w.updated_at.
    expect(text).toContain('order by greatest(w.updated_at, v.submitted_at, d.decided_at, de.recorded_at) desc')
    // Never `returning *`/`select *` across joins: duplicate column names collapse.
    expect(text).not.toContain('*')
    expect(sql).toHaveBeenCalledTimes(1)
    expect(text).not.toContain('site_edit_live_checks')
    expect(text).not.toContain('editSpec')
  })

  it('maps rows to tasks with one status each', async () => {
    sql.mockResolvedValue([
      { id: 'w1', title: 'Add llms.txt', check_key: 'c2', updated_at: new Date('2026-10-01T00:00:00Z'), version_id: null, version_number: null, decision: null, delivered: false },
      { id: 'w2', title: 'Fix schema', check_key: null, updated_at: '2026-10-02T00:00:00.000Z', version_id: 'v2', version_number: 3, decision: 'approved', delivered: true },
    ])
    expect(await listTasks('acct-1', 'client-1')).toEqual([
      { id: 'w1', title: 'Add llms.txt', checkKey: 'c2', status: 'draft', versionNumber: null, updatedAt: '2026-10-01T00:00:00.000Z' },
      { id: 'w2', title: 'Fix schema', checkKey: null, status: 'delivered', versionNumber: 3, updatedAt: '2026-10-02T00:00:00.000Z' },
    ])
  })

  it('lets a database failure surface instead of reading as "no tasks"', async () => {
    sql.mockRejectedValue(new Error('connection terminated'))
    await expect(listTasks('acct-1', 'client-1')).rejects.toThrow('connection terminated')
  })

  it('keeps the flag-off query and rows unchanged when a delivered edit has a check', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '0')
    sql.mockResolvedValue([row('w1', {
      edit_kind: 'jsonld',
      verification_outcome: 'found',
      verification_checked_at: '2026-12-17T01:02:03.123456Z',
    })])

    const tasks = await listTasks('acct-1', 'client-1')

    const [strings, ...values] = sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    const text = strings.join('?')
    expect(values).toEqual(['acct-1', 'client-1', TASK_LIMIT])
    expect(text).not.toContain('site_edit_live_checks')
    expect(text).not.toContain('editSpec')
    expect(sql).toHaveBeenCalledTimes(1)
    expect(tasks).toEqual([task('w1')])
    expect(tasks[0]).not.toHaveProperty('verification')
  })

  it('adds a scoped latest-check lateral and selects the frozen edit kind when the flag is on', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    sql.mockResolvedValue([])

    await listTasks('acct-1', 'client-1')

    expect(sql).toHaveBeenCalledTimes(2)
    const [, ...baseValues] = sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    const [strings, ...values] = sql.mock.calls[1] as [TemplateStringsArray, ...unknown[]]
    const text = strings.join('?')
    expect(baseValues).toEqual(['acct-1', 'client-1', TASK_LIMIT])
    expect(text).toContain("v.content->'editSpec'->>'kind' as edit_kind")
    expect(text).toContain('left join work_item_versions v')
    expect(text).toContain('v.account_id = ? and v.client_id = ?')
    expect(text).toContain('v.work_item_id = base_tasks.id and v.id = base_tasks.version_id')
    expect(text).toContain('left join lateral (')
    expect(text).toContain('from site_edit_live_checks c')
    expect(text).toContain('c.account_id = ? and c.client_id = ?')
    expect(text).toContain('c.work_item_id = base_tasks.id and c.version_id = v.id')
    expect(text).toContain('c.content_hash = v.content_hash')
    expect(text).toContain('order by c.checked_at desc, c.recorded_at desc, c.id desc')
    expect(text).toContain('limit 1')
    expect(text).toContain('order by base_tasks.updated_at desc, base_tasks.id desc')
    expect(values).toContain('acct-1')
    expect(values).toContain('client-1')
  })

  it.each([
    ['jsonld', 'found', 'confirmed'],
    ['meta', 'found', 'confirmed'],
    ['llms_txt', 'found', 'confirmed'],
    ['jsonld_remove', 'missing', 'confirmed'],
    ['jsonld', 'missing', 'not_matched'],
    ['jsonld_remove', 'found', 'not_matched'],
    ['jsonld', 'fetch_failed', 'unavailable'],
    ['llms_txt', null, 'unchecked'],
  ] as const)('maps delivered %s with %s to %s', async (kind, outcome, state) => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    const checkedAt = '2026-12-17T01:02:03.123456Z'
    let call = 0
    sql.mockImplementation(async () => (call++ === 0
      ? [row('w1')]
      : [row('w1', {
          edit_kind: kind,
          verification_outcome: outcome,
          verification_checked_at: outcome === null ? null : checkedAt,
        })]))

    const [result] = await listTasks('acct-1', 'client-1')

    expect(result).toEqual({
      ...task('w1'),
      verification: { state, checkedAt: outcome === null ? null : checkedAt },
    })
  })

  it('preserves a driver Date as an ISO checked timestamp', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    let call = 0
    sql.mockImplementation(async () => (call++ === 0
      ? [row('w1')]
      : [row('w1', {
          edit_kind: 'jsonld',
          verification_outcome: 'found',
          verification_checked_at: new Date('2026-12-17T01:02:03.123Z'),
        })]))

    const [result] = await listTasks('acct-1', 'client-1')

    expect(result.verification).toEqual({ state: 'confirmed', checkedAt: '2026-12-17T01:02:03.123Z' })
  })

  it('returns verification only for approved supported edits and never turns malformed reads into unchecked', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    const checkedAt = '2026-12-17T01:02:03.123456Z'
    const baseRows = [
      row('approved', { delivered: false }),
      row('approved-unchecked', { delivered: false }),
      row('review', { decision: 'changes_requested' }),
      row('no-kind'),
      row('unknown-kind'),
      row('draft', { version_id: null, version_number: null, decision: null, delivered: false }),
      row('malformed'),
      row('missing-check-time'),
    ]
    const enrichedRows = [
      row('approved', { delivered: false, edit_kind: 'jsonld', verification_outcome: 'found', verification_checked_at: checkedAt }),
      row('approved-unchecked', { delivered: false, edit_kind: 'llms_txt', verification_outcome: null, verification_checked_at: null }),
      row('review', { decision: 'changes_requested', edit_kind: 'jsonld', verification_outcome: 'found', verification_checked_at: checkedAt }),
      row('no-kind', { edit_kind: null, verification_outcome: 'found', verification_checked_at: checkedAt }),
      row('unknown-kind', { edit_kind: 'unsupported', verification_outcome: 'found', verification_checked_at: checkedAt }),
      row('draft', { version_id: null, version_number: null, decision: null, delivered: false, edit_kind: null, verification_outcome: null, verification_checked_at: null }),
      row('malformed', { edit_kind: 'jsonld', verification_outcome: 'unexpected', verification_checked_at: checkedAt }),
      row('missing-check-time', { edit_kind: 'jsonld', verification_outcome: 'found', verification_checked_at: null }),
    ]
    let call = 0
    sql.mockImplementation(async () => (call++ === 0 ? baseRows : enrichedRows))

    const results = await listTasks('acct-1', 'client-1')

    expect(results[0]).toEqual({
      ...task('approved', { status: 'approved' }),
      verification: { state: 'confirmed', checkedAt },
    })
    expect(results[1]).toEqual({
      ...task('approved-unchecked', { status: 'approved' }),
      verification: { state: 'unchecked', checkedAt: null },
    })
    for (const result of results.slice(2)) expect(result).not.toHaveProperty('verification')
  })

  it('omits verification instead of reading unchecked when the verification query fails', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    let call = 0
    sql.mockImplementation(async () => {
      if (call++ === 0) return [row('w1')]
      throw new Error('live checks unavailable')
    })

    const tasks = await listTasks('acct-1', 'client-1')

    expect(tasks).toEqual([task('w1')])
    expect(tasks[0]).not.toHaveProperty('verification')
    expect(sql).toHaveBeenCalledTimes(2)
  })

  it('still surfaces a base task-list failure with the flag on', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    sql.mockRejectedValue(new Error('connection terminated'))
    await expect(listTasks('acct-1', 'client-1')).rejects.toThrow('connection terminated')
  })
})
