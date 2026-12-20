import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement } from 'react'

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  owned: vi.fn(),
  list: vi.fn(),
  opportunities: vi.fn(),
  scans: vi.fn(),
  workspace: vi.fn(),
  ServiceError: class extends Error { constructor(readonly code: string) { super(code) } },
}))
vi.mock('@/lib/auth', () => ({ requireAuth: h.auth }))
vi.mock('@/lib/tier', () => ({ resolveCommercialEntitlement: () => ({ features: { closed_loop_visibility: false, outcome_integrations: false } }) }))
vi.mock('@/lib/flags', () => ({ isFeatureEnabled: () => false, isGuidedOperatingLoopEnabled: () => false }))
vi.mock('@/lib/work-items/store', () => ({ loadOwnedDraftClient: h.owned }))
vi.mock('@/lib/tasks/list', () => ({ listTasks: h.list }))
vi.mock('@/lib/opportunities/service', () => ({ loadAuthenticatedOpportunities: h.opportunities, OpportunityServiceError: h.ServiceError }))
vi.mock('@/lib/workspace/scan-choices', () => ({ loadOwnedScanChoices: h.scans }))
vi.mock('@/lib/workspace/load-owned-workspace', () => ({ loadOwnedWorkspace: h.workspace }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND') },
  redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import ActionsPage from '@/app/[lang]/dashboard/[clientId]/actions/page'
import { GuidedActions } from '@/components/operating/GuidedActions'

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children)]
}
const render = (search: Record<string, string> = {}, lang = 'en') =>
  ActionsPage({ params: Promise.resolve({ lang, clientId: 'c1' }), searchParams: Promise.resolve(search) })

beforeEach(() => {
  vi.clearAllMocks()
  h.auth.mockResolvedValue({ id: 'p1', account_id: 'session-account', accounts: {} })
  h.owned.mockResolvedValue({ id: 'c1' })
  h.list.mockResolvedValue([{ id: 'task-1', title: 'Fix robots', status: 'draft' }])
  h.opportunities.mockResolvedValue({ suggestions: [{ key: 'pulse:1' }] })
  h.scans.mockResolvedValue([{ id: 'scan-1', domain: 'example.com', score: 62, created_at: '2026-10-01' }])
  h.workspace.mockResolvedValue({ client: { id: 'c1' } })
})

describe('canonical Actions page', () => {
  it('authenticates before reading owned tasks and passes the owned queue to GuidedActions', async () => {
    const page = await render()
    expect(h.auth).toHaveBeenCalledWith('en')
    expect(h.owned).toHaveBeenCalledWith('session-account', 'c1')
    expect(h.list).toHaveBeenCalledWith('session-account', 'c1')
    const actions = elements(page).find(element => element.type === GuidedActions)
    expect(actions?.props).toMatchObject({
      tasks: [{ id: 'task-1' }], tasksUnavailable: false,
      suggestions: [{ key: 'pulse:1' }], suggestionsUnavailable: false, view: 'queue',
    })
  })

  it('keeps foreign ownership 404 and never lists foreign tasks', async () => {
    h.owned.mockResolvedValue(null)
    await expect(render()).rejects.toThrow('NOT_FOUND')
    expect(h.list).not.toHaveBeenCalled()
  })

  it('does not disguise a failed task read as an empty queue', async () => {
    h.list.mockRejectedValue(new Error('private-db-error'))
    const page = await render()
    const actions = elements(page).find(element => element.type === GuidedActions)
    expect(actions?.props.tasks).toBeNull()
    expect(actions?.props.tasksUnavailable).toBe(true)
  })

  it.each([
    ['queue', 'queue'],
    ['opportunities', 'opportunities'],
  ] as const)('maps view=%s to the GuidedActions view %s', async (query, expected) => {
    const page = await render({ view: query, scanId: 'scan-9' })
    expect(elements(page).find(element => element.type === GuidedActions)?.props.view).toBe(expected)
  })

  it('requires an owned brand for results layers and reports layers unavailable when both flags are off', async () => {
    h.workspace.mockResolvedValueOnce(null)
    await expect(render({ view: 'results' })).rejects.toThrow('NOT_FOUND')
    const page = await render({ view: 'results' })
    expect(JSON.stringify(page)).toContain('actions.resultsUnavailable')
  })
})
