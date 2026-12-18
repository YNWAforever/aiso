import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => vi.fn() }))

import { TaskList } from '@/components/tasks/TaskList'
import type { TaskRow } from '@/lib/tasks/status'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const task = (id: string, status: TaskRow['status'], versionNumber: number | null = 1, verification?: TaskRow['verification']): TaskRow =>
  ({ id, title: `Task ${id}`, checkKey: null, status, versionNumber, updatedAt: '2026-10-01T00:00:00.000Z', ...(verification ? { verification } : {}) })

describe('TaskList', () => {
  it.each(['en', 'zh-HK'] as const)('shows one status chip per task and filters with counts in %s', lang => {
    const copy = (lang === 'en' ? en : zh).dashboard.tasks
    const html = renderWithIntl(<TaskList lang={lang} clientId="c1" limited={false} tasks={[task('a', 'draft', null), task('b', 'in_review'), task('c', 'delivered')]} />, lang)

    expect(html).toContain('aria-pressed="true"')
    for (const status of ['draft', 'in_review', 'delivered'] as const) expect(html).toContain(copy.status[status])
    // Filters only for statuses that have tasks.
    expect(html).not.toContain(copy.status.changes_requested)
    expect(html).toContain(copy.not_submitted)
  })

  it.each(['en', 'zh-HK'] as const)('SME keeps returned order and concrete destinations with truthful delivery copy in %s', lang => {
    const copy = (lang === 'en' ? en : zh).dashboard.tasks
    const rows = [task('approved-first', 'approved', 3), task('draft-second', 'draft', null), task('feedback-third', 'changes_requested', 2), task('review-fourth', 'in_review'), task('delivered-last', 'delivered')]
    const html = renderWithIntl(<TaskList lang={lang} clientId="c1" limited smeCopilot tasks={rows} />, lang)
    for (const row of rows) expect(html).toContain(copy.sme.next[row.status])
    expect(html.indexOf('Task approved-first')).toBeLessThan(html.indexOf('Task draft-second'))
    expect(html.indexOf('Task review-fourth')).toBeLessThan(html.indexOf('Task delivered-last'))
    expect(html).toContain(`href="/${lang}/dashboard/c1/opportunities?draft=draft-second"`)
    expect(html).toContain(`href="/${lang}/dashboard/c1/work-items/approved-first/versions"`)
    expect(html).toContain(copy.sme.delivered)
    expect(html).toContain('min-h-11')
    expect(html).toContain(copy.limit.replace('{count}', '5'))
    const legacy = renderWithIntl(<TaskList lang={lang} clientId="c1" limited={false} tasks={rows} />, lang)
    expect(legacy).not.toContain(copy.sme.delivered)
    expect(legacy).toContain(copy.status.delivered)
  })

  it('opens a draft in Opportunities and a submitted task on its review page', () => {
    const html = renderWithIntl(<TaskList lang="en" clientId="c1" limited={false} tasks={[task('a', 'draft', null), task('b', 'approved', 2)]} />)
    expect(html).toContain('href="/en/dashboard/c1/opportunities?draft=a"')
    expect(html).toContain('href="/en/dashboard/c1/work-items/b/versions"')
  })

  it.each(['en', 'zh-HK'] as const)('shows every live state only on delivered rows without changing filters or chips in %s', lang => {
    const source = lang === 'en' ? en : zh
    const copy = source.dashboard.tasks
    const live = source.deliveryVerification.taskStatus
    const states = ['confirmed', 'not_matched', 'unavailable', 'unchecked'] as const
    const delivered = states.map((state, index) => task(`delivered-${state}`, 'delivered', index + 1, {
      state,
      checkedAt: state === 'unchecked' ? null : '2026-12-17T01:02:03.000Z',
    }))
    const approved = task('approved-with-check', 'approved', 5, { state: 'confirmed', checkedAt: '2026-12-17T01:02:03.000Z' })
    const rows = [...delivered, approved]
    const plainRows = rows.map(row => {
      const plainRow = { ...row }
      delete plainRow.verification
      return plainRow
    })

    for (const smeCopilot of [false, true]) {
      const html = renderWithIntl(<TaskList lang={lang} clientId="c1" limited={false} smeCopilot={smeCopilot} tasks={rows} />, lang)
      const plain = renderWithIntl(<TaskList lang={lang} clientId="c1" limited={false} smeCopilot={smeCopilot} tasks={plainRows} />, lang)
      const filters = (markup: string) => {
        const start = markup.indexOf('<div role="group"')
        return markup.slice(start, markup.indexOf('</div>', start) + 6)
      }
      expect(filters(html)).toBe(filters(plain))
      for (const state of states) expect(html).toContain(live[state])
      expect(html).toContain(copy.all.replace('{count}', '5'))
      expect(html).toContain((smeCopilot ? copy.sme.deliveredFilter : copy.filter.delivered).replace('{count}', '4'))
      expect(html).toContain(copy.filter.approved.replace('{count}', '1'))
      const deliveredChip = smeCopilot ? copy.sme.delivered : copy.status.delivered
      expect(html.split(deliveredChip).length).toBe(plain.split(deliveredChip).length)

      const approvedOnly = renderWithIntl(<TaskList lang={lang} clientId="c1" limited={false} smeCopilot={smeCopilot} tasks={[approved]} />, lang)
      expect(approvedOnly).not.toContain(live.confirmed)
    }
  })

  it('says the list is unavailable rather than empty when it could not be read', () => {
    const html = renderWithIntl(<TaskList lang="en" clientId="c1" limited={false} tasks={null} />)
    expect(html).toContain(en.dashboard.tasks.unavailable)
    expect(html).not.toContain(en.dashboard.tasks.empty_title)
  })

  it('offers Opportunities when there are no tasks yet', () => {
    const html = renderWithIntl(<TaskList lang="en" clientId="c1" limited={false} tasks={[]} />)
    expect(html).toContain(en.dashboard.tasks.empty_title)
    expect(html).toContain('href="/en/dashboard/c1/opportunities"')
  })
})
