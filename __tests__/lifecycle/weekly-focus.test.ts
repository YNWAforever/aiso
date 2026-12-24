import { describe, expect, it } from 'vitest'
import { parseWeeklyHistory, parseWeeklySettlement, parseWeeklyVisit } from '@/lib/lifecycle/weekly-focus'

const id = '50000000-0000-4000-8000-000000000001'
const brandId = '60000000-0000-4000-8000-000000000001'
const brandName = 'Example Brand'
const href = `/zh-HK/dashboard/${brandId}/monitor/answers?runStatus=failed#run-status`
const focus = { id, brandName, brandId, actionKind: 'review_run', href, periodKey: '2026-W52' }
const item = {
  id, brandName, actionKind: 'review_run', periodKey: '2026-W52',
  deliveredAt: '2026-12-23T12:00:00Z', state: 'delivered', actionable: true,
}

describe('weekly focus browser boundary', () => {
  it('accepts scoped bilingual actions and confirmed absence', () => {
    expect(parseWeeklyVisit({ focus }, 'zh-HK')).toEqual({ focus })
    expect(parseWeeklyVisit({ focus: null }, 'en')).toEqual({ focus: null })
    expect(parseWeeklySettlement({ href }, 'zh-HK', 'open')).toEqual({ href })
    expect(parseWeeklySettlement({ href: null }, 'zh-HK', 'dismiss')).toEqual({ href: null })
    expect(parseWeeklySettlement({ href }, 'zh-HK', 'dismiss')).toBeNull()
    expect(parseWeeklySettlement({ href: null }, 'zh-HK', 'open')).toBeNull()
    expect(parseWeeklyVisit({ focus: { ...focus, brandId: id } }, 'zh-HK')).toBeNull()
  })

  it.each(['//other.test', 'https://other.test', '/zh-HK/dashboard/settings', href.replace('zh-HK', 'en'),
    href.replace('runStatus', 'token'), href.replace('failed', '%2F'), `${href}#again`, `${href}..`])(
    'rejects invalid or out-of-scope navigation %s', unsafe => {
      expect(parseWeeklyVisit({ focus: { ...focus, href: unsafe } }, 'zh-HK')).toBeNull()
      expect(parseWeeklySettlement({ href: unsafe }, 'zh-HK', 'open')).toBeNull()
    })

  it('limits the history response and rejects action links, foreign fields and impossible states', () => {
    expect(parseWeeklyHistory({ history: [item] })).toEqual({ history: [item] })
    for (const invalid of [
      { ...item, href }, { ...item, accountId: id }, { ...item, state: 'reserved' }, { ...item, state: 'dismissed' },
      { ...item, actionKind: 'start_run' }, { ...item, brandName: 'https://example.test' }, { ...item, deliveredAt: '' },
    ]) expect(parseWeeklyHistory({ history: [invalid] })).toBeNull()
    expect(parseWeeklyHistory({ history: Array(9).fill(item) })).toBeNull()
    expect(parseWeeklyVisit({ focus: { ...focus, periodKey: '2026-W54' } }, 'zh-HK')).toBeNull()
  })
})
