import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), sql: vi.fn(), evidence: vi.fn(), opportunities: vi.fn(), binding: vi.fn(), panel: vi.fn(), documents: vi.fn(), attachments: vi.fn() }))
vi.mock('@/lib/integrations/search-console/store', () => ({ loadBinding: mocks.binding, loadPanelData: mocks.panel }))
vi.mock('@/lib/conversation-studio/inspector', () => ({ loadStudioDocuments: mocks.documents, loadStudioAttachCandidates: mocks.attachments }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/conversation-studio/evidence', () => ({ loadStudioEvidence: mocks.evidence }))
vi.mock('@/lib/conversation-studio/opportunities', () => ({ loadStudioOpportunities: mocks.opportunities }))
vi.mock('@/lib/auth', () => ({ requireAuth: mocks.auth }))
vi.mock('@/lib/db', () => ({ db: () => mocks.sql }))
vi.mock('next/navigation', () => ({
  redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import { AssistantChatScreen as Page } from '@/components/conversation-studio/AssistantScreens'
import { ConversationStudio } from '@/components/dashboard/ConversationStudio'
import { emptyStudioEvidence } from '@/__tests__/helpers/studio-evidence'
import { emptyStudioOpportunities, savedStudioOpportunities } from '@/__tests__/helpers/studio-opportunities'

const clientId = '11111111-1111-4111-8111-111111111111'
const render = (id = clientId, search: { ask?: string; task?: string } = {}) => Page({ params: Promise.resolve({ lang: 'en', clientId: id }), searchParams: Promise.resolve(search) })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '0')
  vi.stubEnv('FEATURE_SEARCH_CONSOLE', '1')
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: { override_plan: 'pro' } })
  mocks.binding.mockResolvedValue(null)
  mocks.panel.mockResolvedValue({ latest: null, lastGoodDataThrough: null })
  mocks.documents.mockResolvedValue({ items: [], truncated: false })
  mocks.attachments.mockResolvedValue([])
  mocks.sql.mockResolvedValue([{ id: clientId, brand_name: 'Example Brand' }])
  mocks.evidence.mockResolvedValue(emptyStudioEvidence)
  mocks.opportunities.mockResolvedValue(emptyStudioOpportunities)
})
afterEach(() => vi.unstubAllEnvs())

it.each([undefined, '0', 'true'])('redirects to the existing home with flag %s before brand reads', async value => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', value)
  await expect(render()).rejects.toThrow(`REDIRECT:/en/dashboard/${clientId}`)
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.evidence).not.toHaveBeenCalled()
  expect(mocks.opportunities).not.toHaveBeenCalled()
  expect(mocks.binding).not.toHaveBeenCalled()
  expect(mocks.documents).not.toHaveBeenCalled()
  expect(mocks.attachments).not.toHaveBeenCalled()
  expect(mocks.panel).not.toHaveBeenCalled()
})
it('renders only the owned brand shell when enabled', async () => {
  const page = await render()
  expect(page.type).toBe(ConversationStudio)
  expect(page.key).toBe(clientId)
  expect(page.props.brandName).toBe('Example Brand')
  expect(page.props.evidence).toEqual(emptyStudioEvidence)
  expect(page.props.opportunities).toEqual(emptyStudioOpportunities)
  expect(page.props.live).toBeUndefined()
  expect(mocks.evidence).toHaveBeenCalledWith('account-a', clientId)
  expect(mocks.opportunities).toHaveBeenCalledWith(clientId, 'en')
  expect(mocks.auth).toHaveBeenCalledWith('en')
  const [strings, ...values] = mocks.sql.mock.calls[0]
  expect(strings.join('?')).toMatch(/where id = \? and account_id = \?/)
  expect(values).toEqual([clientId, 'account-a'])
  expect(mocks.sql).toHaveBeenCalledTimes(1)
  expect(mocks.binding).toHaveBeenCalledWith('account-a', clientId)
  expect(page.props.sourceStatus).toBe('unbound')
  expect(page.props.inspector).toEqual({ documents: { items: [], truncated: false }, searchConsole: { kind: 'unbound' } })
  expect(mocks.documents).toHaveBeenCalledWith(clientId)
  expect(mocks.attachments).toHaveBeenCalledWith({ accountId: 'account-a', clientId, actorId: undefined })
  expect(page.props.attachCandidates).toEqual([])
  expect(mocks.panel).not.toHaveBeenCalled()
})

it('keeps an active owner’s pending page edit available when chat evidence cannot load', async () => {
  const owned = [{ id: clientId, brand_name: 'Dogalicious', domain: 'example.com', status: 'active' }]
  const next = { action: 'draft', id: '22222222-2222-4222-8222-222222222222', question: 'How much is delivery?' }
  mocks.sql.mockResolvedValueOnce(owned).mockResolvedValueOnce([next])
  expect((await render()).props.improvementHome).toEqual({ next })
  mocks.sql.mockResolvedValueOnce(owned).mockResolvedValueOnce([next])
  mocks.evidence.mockRejectedValueOnce(new Error('unavailable'))
  expect(JSON.stringify(await render())).toContain(next.question)
  mocks.sql.mockResolvedValueOnce([{ ...owned[0], status: 'inactive' }])
  expect((await render()).props.improvementHome).toBeUndefined()
})

it('projects actual saved GSC binding status without metrics or provider reads', async () => {
  mocks.binding.mockResolvedValue({ connectionStatus: 'active', siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', boundDomain: 'example.com', currentDomain: 'example.com' })
  expect((await render()).props.sourceStatus).toBe('bound')
  mocks.binding.mockResolvedValue({ connectionStatus: 'active', siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', boundDomain: 'example.com', currentDomain: 'other.example' })
  expect((await render()).props.sourceStatus).toBe('rebind')
  mocks.binding.mockResolvedValue({ connectionStatus: 'needs_reconnect' })
  expect((await render()).props.sourceStatus).toBe('reconnect')
  mocks.binding.mockResolvedValue({ connectionStatus: 'revoked' })
  expect((await render()).props.sourceStatus).toBe('unbound')
})
it('does not turn GSC lookup errors or disabled access into an unbound claim', async () => {
  mocks.binding.mockRejectedValueOnce(new Error('private-binding-error'))
  const page = await render()
  expect(page.props.sourceStatus).toBe('unavailable')
  expect(JSON.stringify(page)).not.toContain('private-binding-error')
  vi.stubEnv('FEATURE_SEARCH_CONSOLE', '0')
  mocks.binding.mockClear()
  expect((await render()).props.sourceStatus).toBe('unavailable')
  expect(mocks.binding).not.toHaveBeenCalled()
  vi.stubEnv('FEATURE_SEARCH_CONSOLE', '1')
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: { plan: 'free' } })
  expect((await render()).props.sourceStatus).toBe('unavailable')
  expect(mocks.binding).not.toHaveBeenCalled()
  expect(mocks.panel).not.toHaveBeenCalled()
})

it('passes only plan-granted platforms and the fixed per-brand weekly cap when LIVE is on', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: { override_plan: 'basic' } })
  // The cap is a business rule in code (10 per brand per week), not an env knob.
  expect((await render()).props.live).toEqual({ platforms: ['gemini-flash'], cap: 10, streaming: false })
  // Streaming is advertised to the client only when its own flag is on; the
  // answer route re-checks it, so this is a delivery choice, not a new gate.
  vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
  expect((await render()).props.live).toEqual({ platforms: ['gemini-flash'], cap: 10, streaming: true })
})
it('projects the remaining brand-week LIVE allowance read-only for the composer', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
  const accountId = '22222222-2222-4222-8222-222222222222'
  mocks.auth.mockResolvedValue({ account_id: accountId, accounts: { override_plan: 'basic' } })
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    if (strings.join('?').includes('studio_live_weekly_usage')) return [{ answer_count: 4 }]
    return [{ id: clientId, brand_name: 'Example Brand' }]
  })
  const page = await render()
  expect(page.props.live).toEqual({ platforms: ['gemini-flash'], cap: 10, streaming: false, remaining: 6, week: expect.any(String) })
  expect(mocks.sql).toHaveBeenCalledTimes(2)
  const [usageStrings, ...usageValues] = mocks.sql.mock.calls[1]
  expect(usageStrings.join('?')).toMatch(/select answer_count from studio_live_weekly_usage/)
  expect(usageValues).toEqual([accountId, clientId, expect.any(String)])
})
it('stops at authentication before any brand read', async () => {
  mocks.auth.mockRejectedValueOnce(new Error('AUTH_REDIRECT'))
  await expect(render()).rejects.toThrow('AUTH_REDIRECT')
  expect(mocks.sql).not.toHaveBeenCalled()
})
it('returns 404 for a missing or foreign brand', async () => {
  mocks.sql.mockResolvedValueOnce([])
  await expect(render()).rejects.toThrow('NOT_FOUND')
  expect(mocks.evidence).not.toHaveBeenCalled()
  expect(mocks.opportunities).not.toHaveBeenCalled()
  expect(mocks.binding).not.toHaveBeenCalled()
  expect(mocks.documents).not.toHaveBeenCalled()
  expect(mocks.attachments).not.toHaveBeenCalled()
  expect(mocks.panel).not.toHaveBeenCalled()
})
it('shows unavailable when evidence fails, without exposing details or a false empty reply', async () => {
  mocks.evidence.mockRejectedValueOnce(new Error('private-evidence-error'))
  const page = await render()
  expect(JSON.stringify(page)).toContain('loadError')
  expect(JSON.stringify(page)).not.toContain('private-evidence-error')
})
it('fails closed when the opportunity service denies ownership', async () => {
  mocks.opportunities.mockResolvedValueOnce(null)
  await expect(render()).rejects.toThrow('NOT_FOUND')
})
it('passes owned saved opportunities into the Studio result path', async () => {
  mocks.opportunities.mockResolvedValueOnce(savedStudioOpportunities)
  expect((await render()).props.opportunities).toEqual(savedStudioOpportunities)
})
it('returns 404 for an invalid brand id without querying SQL', async () => {
  await expect(render('invalid')).rejects.toThrow('NOT_FOUND')
  expect(mocks.sql).not.toHaveBeenCalled()
})
it('shows a translated unavailable state without exposing SQL errors', async () => {
  mocks.sql.mockRejectedValueOnce(new Error('private-database-details'))
  const page = await render()
  expect(JSON.stringify(page)).toContain('loadError')
  expect(JSON.stringify(page)).not.toContain('private-database-details')
})

it('derives saved sync state and exposes no stored search metrics or secrets', async () => {
  mocks.binding.mockResolvedValue({ connectionStatus: 'active', siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', boundDomain: 'example.com', currentDomain: 'example.com', boundAt: '2026-10-27T00:00:00Z', connectionId: 'private-connection' })
  mocks.panel.mockResolvedValue({ latest: { outcome: 'ok', dataThrough: '2026-10-26', ranAt: '2026-10-28T00:00:00Z' }, lastGoodDataThrough: '2026-10-26', property: { clicks: 987654 } })
  const page = await render()
  expect(page.props.inspector.searchConsole).toEqual({ kind: 'synced', dataThrough: '2026-10-26' })
  expect(mocks.panel).toHaveBeenCalledWith('account-a', clientId)
  expect(JSON.stringify(page)).not.toMatch(/987654|private-connection|siteOwner/)
  mocks.panel.mockRejectedValueOnce(new Error('sync-read-failed'))
  const failed = await render()
  expect(failed.props.sourceStatus).toBe('bound')
  expect(failed.props.inspector.searchConsole).toBeNull()
})
it('keeps document failures pending without losing saved replies', async () => {
  mocks.documents.mockRejectedValueOnce(new Error('private-source-error'))
  const page = await render()
  expect(page.props.inspector.documents).toBeNull()
  expect(page.props.evidence).toEqual(emptyStudioEvidence)
  expect(JSON.stringify(page)).not.toContain('private-source-error')
})

it('keeps attach candidates metadata-only and unavailable reads explicit', async () => {
  mocks.attachments.mockResolvedValueOnce([{ id: '33333333-3333-4333-8333-333333333333', label: 'Brand facts', versionNumber: 2, contentHash: 'a'.repeat(64) }])
  const page = await render()
  expect(page.props.attachCandidates).toEqual([{ id: '33333333-3333-4333-8333-333333333333', label: 'Brand facts', versionNumber: 2, contentHash: 'a'.repeat(64) }])
  mocks.attachments.mockRejectedValueOnce(new Error('private-attach-error'))
  const failed = await render()
  expect(failed.props.attachCandidates).toBeNull()
  expect(JSON.stringify(failed)).not.toContain('private-attach-error')
})

it('R3: a platform admin with a live grant opens another account’s brand, with that account’s saved evidence and no paid or Google read', async () => {
  mocks.auth.mockResolvedValue({ id: 'admin', account_id: 'account-a', is_admin: true, accounts: { override_plan: 'pro' } })
  mocks.sql
    .mockResolvedValueOnce([]) // not this account's brand
    .mockResolvedValueOnce([]) // the gate's own-account check
    .mockResolvedValueOnce([{ id: clientId, brand_name: 'Client Brand', account_id: 'account-b' }]) // brand under a live grant
  const page = await render()
  expect(page.type).toBe(ConversationStudio)
  expect(page.props).toMatchObject({ brandName: 'Client Brand', staffView: true })
  expect(page.props.live).toBeUndefined()
  expect(page.props.attachCandidates).toBeUndefined()
  expect(mocks.evidence).toHaveBeenLastCalledWith('account-b', clientId)
  expect(mocks.binding).not.toHaveBeenCalled()
  expect(mocks.attachments).not.toHaveBeenCalled()
})

it('carries the action question and task into the chat without writing', async () => {
  const page = await render(clientId, { ask: '  Why was this missed?  ', task: 'pulse' })
  expect(page.type).toBe(ConversationStudio)
  expect(page.props.initialDraft).toBe('Why was this missed?')
  expect(page.props.initialTask).toBe('pulse')
})

it('drops an unknown task and a blank question before rendering the chat', async () => {
  const page = await render(clientId, { ask: '   ', task: 'not-a-task' })
  expect(page.props.initialDraft).toBeUndefined()
  expect(page.props.initialTask).toBeNull()
})

it('R3 A1: anyone else gets the same 404 for another account’s brand', async () => {
  mocks.auth.mockResolvedValue({ id: 'member', account_id: 'account-a', is_admin: false })
  mocks.sql.mockResolvedValueOnce([])
  await expect(render()).rejects.toThrow('NOT_FOUND')
  expect(mocks.sql).toHaveBeenCalledTimes(1)
})
