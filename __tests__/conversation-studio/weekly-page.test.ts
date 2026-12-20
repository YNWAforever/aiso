import { beforeEach, expect, it, vi } from 'vitest'
import { AssistantWeeklyScreen as StudioWeeklyPage } from '@/components/conversation-studio/AssistantScreens'

const mocks = vi.hoisted(() => ({ gate: vi.fn(), weeks: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/conversation-studio/secondary', () => ({ requireStudioBrand: mocks.gate }))
vi.mock('@/lib/conversation-studio/overview', () => ({ loadStudioWeeks: mocks.weeks }))
vi.mock('@/components/dashboard/StudioOverviewViews', () => ({ StudioWeeklyView: () => null }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))

const visit = (week?: string | string[]) => StudioWeeklyPage({
  params: Promise.resolve({ lang: 'zh-HK', clientId: 'brand' }), searchParams: Promise.resolve({ week }),
})
beforeEach(() => {
  vi.resetAllMocks()
  mocks.gate.mockResolvedValue({ accountId: 'account', staff: false, profile: {accounts: null} })
  mocks.weeks.mockResolvedValue({ status: 'empty' })
})

it.each([undefined, '2024-02-29'])('scopes the report read to the authorized brand and requested date %s', async week => {
  const result = await visit(week)
  expect(mocks.gate).toHaveBeenCalledWith('zh-HK', 'brand', { allowStaff: true })
  expect(mocks.weeks).toHaveBeenCalledWith('account', 'brand', week ?? null)
  expect(result.props.selectedWeek).toBe(week ?? null)
})

it.each(['2026-02-29', '0000-01-01', '', 'today', ['2026-10-12', '2026-10-19']].map(week => ({ week })))('rejects an invalid or duplicate date $week before querying reports', async ({ week }) => {
  await expect(visit(week)).rejects.toThrow('NOT_FOUND')
  expect(mocks.weeks).not.toHaveBeenCalled()
})

it('requires brand access for a dated report', async () => {
  mocks.gate.mockRejectedValue(new Error('NO_BRAND_ACCESS'))
  await expect(visit('2026-10-19')).rejects.toThrow('NO_BRAND_ACCESS')
  expect(mocks.weeks).not.toHaveBeenCalled()
})
