import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({auth:vi.fn(),branding:vi.fn(),members:vi.fn(),connections:vi.fn(),staffGrants:vi.fn(),staffAudit:vi.fn()}))
// `server-only` is a Next build-time alias with no package to resolve under
// Vitest; stubbing it is the convention the rest of the suite already uses.
vi.mock('server-only',()=>({}))
vi.mock('@/lib/auth',()=>({requireAuth:mocks.auth}))
vi.mock('@/lib/reports/store',()=>({loadReportBranding:mocks.branding}))
vi.mock('@/lib/members/store',()=>({loadAccountMembers:mocks.members}))
vi.mock('@/lib/integrations/search-console/store',()=>({listConnections:mocks.connections}))
vi.mock('@/lib/staff-grants/store',()=>({listStaffGrants:mocks.staffGrants,listStaffAudit:mocks.staffAudit}))
vi.mock('next-intl/server',()=>({getTranslations:async()=>(key:string)=>key}))
import Page from '@/app/[lang]/dashboard/settings/page'
import { GoogleConnectionsPanel } from '@/components/integrations/GoogleConnectionsPanel'
import { StaffAccessPanel } from '@/components/dashboard/StaffAccessPanel'
import { MembersPanel } from '@/components/dashboard/MembersPanel'
import { PageHeader } from '@/components/ui/page-header'
const render=()=>Page({params:Promise.resolve({lang:'zh-HK'}),searchParams:Promise.resolve({})})
const elements=(node:unknown,out:Array<{props:Record<string,unknown>;type?:unknown}> = []):Array<{props:Record<string,unknown>;type?:unknown}> => {
  for (const child of Array.isArray(node) ? node.flat(Infinity) : [node]) {
    if (!child || typeof child !== 'object' || !('props' in child)) continue
    out.push(child as {props:Record<string,unknown>;type?:unknown})
    elements((child as {props:Record<string,unknown>}).props.children, out)
  }
  return out
}
beforeEach(()=>{vi.clearAllMocks();mocks.auth.mockResolvedValue({id:'profile-a',account_id:'account-a',accounts:{plan:'free'}});mocks.branding.mockResolvedValue(null);mocks.members.mockResolvedValue({members:[],invitations:[]});mocks.staffGrants.mockResolvedValue([]);mocks.staffAudit.mockResolvedValue([])})
it('keeps independent authentication ahead of branding data',async()=>{
 mocks.auth.mockRejectedValue(new Error('AUTH_REDIRECT'))
 await expect(render()).rejects.toThrow('AUTH_REDIRECT');expect(mocks.branding).not.toHaveBeenCalled()
 // Same invariant for membership: no session, no read.
 expect(mocks.members).not.toHaveBeenCalled()
})
it('reads membership for the session account, never an id from the URL',async()=>{
 await render();expect(mocks.members).toHaveBeenCalledWith('account-a')
})
it('passes missing status as unknown rather than active',async()=>{
 const page=await render();expect(page.props.status).toBe('unknown');expect(page.props.lang).toBe('zh-HK');expect(mocks.branding).not.toHaveBeenCalled()
})
it.each([
 [{plan:'pro',status:'active',stripe_subscription_id:'sub'},'pro',true],
 [{plan:'enterprise',status:'past_due',stripe_subscription_id:'sub'},'free',false],
 [{plan:'pro',trial_ends_at:'2999-01-01'},'pro',true],
 [{plan:'pro',trial_ends_at:'2000-01-01'},'free',false],
 [{plan:'enterprise',status:'cancelled',override_plan:'basic'},'basic',false],
] as const)('uses the existing resolver and branding gate for %j',async(accounts,plan,branding)=>{
 mocks.auth.mockResolvedValue({account_id:'account-a',accounts})
 const page=await render();expect(page.props.plan).toBe(plan)
 if(branding)expect(mocks.branding).toHaveBeenCalledWith({accountId:'account-a'});else expect(mocks.branding).not.toHaveBeenCalled()
})

describe('Google connections on Settings',()=>{
  const pro={id:'profile-a',account_id:'account-a',accounts:{plan:'pro',status:'active',stripe_subscription_id:'sub'}}
  const panelOf=(page:{props:{children:unknown}})=>elements(page.props.children)
    .find((child):child is {props:Record<string,unknown>}=>Boolean(child)&&(child as {type?:unknown}).type===GoogleConnectionsPanel)
  beforeEach(()=>{process.env.FEATURE_SEARCH_CONSOLE='1';mocks.auth.mockResolvedValue(pro)})
  afterEach(()=>{delete process.env.FEATURE_SEARCH_CONSOLE;vi.restoreAllMocks()})

  it('passes the listed connections through when the read succeeds',async()=>{
    mocks.connections.mockResolvedValue([{id:'g',googleEmail:'o@example.com',status:'active',scopes:[],createdAt:'x'}])
    const panel=panelOf(await render())
    expect(mocks.connections).toHaveBeenCalledWith('account-a')
    expect(panel?.props.loadFailed).toBe(false)
    expect(panel?.props.connections).toHaveLength(1)
  })

  it('keeps the page up when the read fails, and says so in the panel',async()=>{
    const spy=vi.spyOn(console,'error').mockImplementation(()=>{})
    mocks.connections.mockRejectedValue(new Error('relation "google_connections" does not exist postgresql://u:hunter2@h/db'))
    const page=await render()
    const panel=panelOf(page)
    expect(panel?.props.loadFailed).toBe(true)
    expect(panel?.props.connections).toEqual([])
    // Only the error's name is logged: the Neon driver can echo the connection string.
    expect(spy).toHaveBeenCalledWith(expect.any(String),{name:'Error'})
    expect(JSON.stringify(spy.mock.calls)).not.toContain('hunter2')
    // The rest of the page still renders.
    expect(mocks.members).toHaveBeenCalledWith('account-a')
  })
})

describe('Fimmick staff access on Settings',()=>{
  const staffPanel=(page:{props:{children:unknown}})=>elements(page.props.children)
    .find((child):child is {props:Record<string,unknown>}=>Boolean(child)&&(child as {type?:unknown}).type===StaffAccessPanel)
  it('reads grants and audit for the session account',async()=>{
    const panel=staffPanel(await render())
    expect(mocks.staffGrants).toHaveBeenCalledWith('account-a');expect(mocks.staffAudit).toHaveBeenCalledWith('account-a')
    expect(panel?.props.loadFailed).toBe(false)
  })
  it('keeps the page up when the read fails (087 not applied), and says so in the panel',async()=>{
    const spy=vi.spyOn(console,'error').mockImplementation(()=>{})
    mocks.staffGrants.mockRejectedValue(new Error('relation "studio_staff_grants" does not exist'))
    const panel=staffPanel(await render())
    expect(panel?.props.loadFailed).toBe(true);expect(panel?.props.grants).toEqual([])
    expect(JSON.stringify(spy.mock.calls)).not.toContain('studio_staff_grants')
    spy.mockRestore()
  })
})

describe('guided Account views', () => {
  afterEach(() => vi.unstubAllEnvs())
  const view = (name: string) => Page({ params: Promise.resolve({ lang: 'en' }), searchParams: Promise.resolve({ view: name }) })

  it('reuses the membership and staff panels on Team, scoped to the session account', async () => {
    vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', '1')
    const page = await view('team')
    const rendered = elements(page.props.children)
    expect(rendered.find(element => element.type === PageHeader)?.props.title).toBe('team')
    expect(rendered.some(element => element.type === MembersPanel)).toBe(true)
    expect(rendered.some(element => element.type === StaffAccessPanel)).toBe(true)
    expect(mocks.members).toHaveBeenCalledWith('account-a')
    expect(mocks.staffGrants).toHaveBeenCalledWith('account-a')
    expect(mocks.connections).not.toHaveBeenCalled()
  })

  it('shows connection settings and skips membership reads on Integrations', async () => {
    vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', '1')
    vi.stubEnv('FEATURE_SEARCH_CONSOLE', '1')
    mocks.auth.mockResolvedValue({ id: 'profile-a', account_id: 'account-a', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub' } })
    mocks.connections.mockResolvedValue([])
    const page = await view('integrations')
    const rendered = elements(page.props.children)
    expect(rendered.find(element => element.type === PageHeader)?.props.title).toBe('integrations')
    expect(rendered.some(element => element.type === GoogleConnectionsPanel)).toBe(true)
    expect(mocks.connections).toHaveBeenCalledWith('account-a')
    expect(mocks.members).not.toHaveBeenCalled()
    expect(mocks.staffGrants).not.toHaveBeenCalled()
  })
})
