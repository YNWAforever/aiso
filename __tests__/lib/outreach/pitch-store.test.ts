import { describe, expect, it, vi } from 'vitest'
import type { db } from '@/lib/db'
import {
  PitchDraftEditError, claimPitchDraftSlot, loadDismissedUrls, loadPitchDrafts, pitchDraftAttemptsUsed, savePitchDraft, setTargetDismissed, updatePitchDraft,
} from '@/lib/outreach/pitch-store'

type Sql = ReturnType<typeof db>
const SCOPE = { accountId: '10000000-0000-4000-8000-000000000001', clientId: '20000000-0000-4000-8000-000000000001' }
const URL_ = 'https://reviews.example/best-crm'

function mockSql(rows: unknown[] = []) {
  const calls: { text: string; values: unknown[] }[] = []
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.reduce((r, part, i) => r + (i ? `$${i}` : '') + part, ''), values })
    return Promise.resolve(rows)
  }) as unknown as Sql
  return { sql, calls }
}

const draftRow = {
  url: URL_, contact_email: null, contact_source: null, contact_found_on: null, subject: 'S', body: 'B', language: 'en',
  used_claims: ['a'], brief_version: 2, page_read: true, status: 'drafted', pitched_at: null,
  drafted_at: '2026-12-14T00:00:00Z', edited_at: null,
}
const input = {
  url: URL_, contactEmail: null, contactSource: null, contactFoundOn: null, subject: 'S', body: 'B', language: 'en' as const,
  usedClaims: ['a'], briefVersion: 2, pageRead: true, model: 'm', costUsd: 0.1,
}

describe('claimPitchDraftSlot', () => {
  it('is one conditional upsert capped at 20 and filtered by account', async () => {
    const { sql, calls } = mockSql([{ claimed: 1 }])
    expect(await claimPitchDraftSlot(sql, SCOPE, '2026-12-14')).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].text).toMatch(/claimed < \$\d+/)
    expect(calls[0].values).toContain(20)
    expect(calls[0].text).toMatch(/\.account_id = \$\d+/)
    expect(calls[0].values).toContain(SCOPE.accountId)
  })

  it('is false only when the week is spent; a database failure throws', async () => {
    expect(await claimPitchDraftSlot(mockSql([]).sql, SCOPE, '2026-12-14')).toBe(false)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = (() => Promise.reject(new Error('down'))) as unknown as Sql
    await expect(claimPitchDraftSlot(broken, SCOPE, '2026-12-14')).rejects.toThrow('down')
  })
})

describe('pitchDraftAttemptsUsed', () => {
  it('reads the count, or null when unreadable', async () => {
    expect(await pitchDraftAttemptsUsed(mockSql([{ n: 7 }]).sql, SCOPE, '2026-12-14')).toBe(7)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await pitchDraftAttemptsUsed((() => Promise.reject(new Error('x'))) as unknown as Sql, SCOPE, '2026-12-14')).toBeNull()
  })
})

describe('savePitchDraft', () => {
  it('keeps state and a member address on conflict, resets edited_at, and filters by account', async () => {
    const { sql, calls } = mockSql([draftRow])
    const saved = await savePitchDraft(sql, SCOPE, input)
    expect(saved).toMatchObject({ url: URL_, status: 'drafted', usedClaims: ['a'], briefVersion: 2 })
    const text = calls[0].text
    expect(text).toMatch(/on conflict \(client_id, url\)/)
    expect(text).toMatch(/contact_source = 'member'/)
    expect(text).toMatch(/edited_at = null/)
    const update = text.slice(text.indexOf('do update set'), text.indexOf('where outreach_pitch_drafts.account_id'))
    for (const kept of ['status', 'pitched_at', 'pitched_by']) expect(update).not.toMatch(new RegExp(`\\b${kept} =`))
    expect(text).toMatch(/outreach_pitch_drafts\.account_id = \$\d+/)
    expect(calls[0].values).toContain(SCOPE.accountId)
  })

  it('throws when no row comes back', async () => {
    await expect(savePitchDraft(mockSql([]).sql, SCOPE, input)).rejects.toThrow()
  })
})

describe('loadPitchDrafts', () => {
  it('keys drafts by url and skips SQL for no urls', async () => {
    const { sql, calls } = mockSql([draftRow])
    expect((await loadPitchDrafts(sql, SCOPE, [URL_])).get(URL_)?.subject).toBe('S')
    expect(calls[0].text).toMatch(/account_id = \$\d+/)
    const none = mockSql([])
    expect((await loadPitchDrafts(none.sql, SCOPE, [])).size).toBe(0)
    expect(none.calls).toHaveLength(0)
  })
})

describe('updatePitchDraft', () => {
  it.each([
    [{ subject: '' }, 'subject'],
    [{ subject: 'x'.repeat(201) }, 'subject'],
    [{ body: '   ' }, 'body'],
    [{ body: 'x'.repeat(4001) }, 'body'],
    [{ contactEmail: 'not an email' }, 'contactEmail'],
    [{ contactEmail: 'a@b' }, 'contactEmail'],
    [{ contactEmail: `${'a'.repeat(250)}@b.co` }, 'contactEmail'],
  ])('rejects %j before any SQL', async (change, field) => {
    const { sql, calls } = mockSql([draftRow])
    const error = await updatePitchDraft(sql, SCOPE, 'actor', URL_, change).catch(e => e)
    expect(error).toBeInstanceOf(PitchDraftEditError)
    expect(error.field).toBe(field)
    expect(calls).toHaveLength(0)
  })

  it('a text edit sets edited_at and a typed address becomes a member address', async () => {
    const { sql, calls } = mockSql([draftRow])
    expect(await updatePitchDraft(sql, SCOPE, 'actor', URL_, { contactEmail: 'ed@site.example' })).not.toBeNull()
    expect(calls[0].text).toMatch(/edited_at = now\(\)/)
    expect(calls[0].text).toMatch(/'member'/)
    expect(calls[0].text).toMatch(/account_id = \$\d+/)
    expect(calls[0].values).toContain('ed@site.example')
  })

  it('actions write the pitched columns, scoped to the account, and never touch dismissal', async () => {
    for (const [action, fragment] of [
      ['pitch', /status = 'pitched', pitched_at = now\(\), pitched_by = \$\d+::uuid/],
      ['unpitch', /status = 'drafted', pitched_at = null, pitched_by = null/],
    ] as const) {
      const { sql, calls } = mockSql([draftRow])
      await updatePitchDraft(sql, SCOPE, 'actor-1', URL_, { action })
      expect(calls[0].text).toMatch(fragment)
      expect(calls[0].text).toMatch(/account_id = \$\d+/)
      expect(calls[0].values).toContain(SCOPE.accountId)
      expect(calls[0].text).not.toMatch(/dismiss/)
    }
  })

  it('returns null when no row matches', async () => {
    expect(await updatePitchDraft(mockSql([]).sql, SCOPE, 'a', URL_, { action: 'pitch' })).toBeNull()
    expect(await updatePitchDraft(mockSql([]).sql, SCOPE, 'a', URL_, { subject: 'ok' })).toBeNull()
  })
})

describe('target dismissal', () => {
  it('setTargetDismissed is one upsert with the account inside the conflict WHERE', async () => {
    for (const dismissed of [true, false]) {
      const { sql, calls } = mockSql([])
      await setTargetDismissed(sql, SCOPE, 'actor-1', URL_, dismissed)
      expect(calls).toHaveLength(1)
      expect(calls[0].text).toMatch(/insert into outreach_target_dismissals/)
      expect(calls[0].text).toMatch(/on conflict \(client_id, url\) do update set/)
      expect(calls[0].text).toMatch(/where outreach_target_dismissals\.account_id = \$\d+/)
      expect(calls[0].text).not.toMatch(/outreach_pitch_drafts/)
      expect(calls[0].values).toEqual(expect.arrayContaining([SCOPE.accountId, SCOPE.clientId, URL_, dismissed, 'actor-1']))
    }
  })

  it('setTargetDismissed lets a database failure throw', async () => {
    const sql = (() => Promise.reject(new Error('down'))) as unknown as Sql
    await expect(setTargetDismissed(sql, SCOPE, 'a', URL_, true)).rejects.toThrow('down')
  })

  it('loadDismissedUrls reads dismissed rows for this account and brand only', async () => {
    const { sql, calls } = mockSql([{ url: URL_ }])
    expect(await loadDismissedUrls(sql, SCOPE, [URL_, 'https://other.example/'])).toEqual(new Set([URL_]))
    expect(calls[0].text).toMatch(/account_id = \$\d+ and client_id = \$\d+::uuid/)
    expect(calls[0].text).toMatch(/dismissed_at is not null/)
    expect(calls[0].values).toContain(SCOPE.accountId)
  })

  it('loadDismissedUrls makes no query for no urls', async () => {
    const { sql, calls } = mockSql([])
    expect(await loadDismissedUrls(sql, SCOPE, [])).toEqual(new Set())
    expect(calls).toHaveLength(0)
  })
})
