import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import {DIRECTORY_VIEWS, type DirectoryQuery} from '../../lib/admin/directory-schema'
import { decodeActivationPage, type ActivationHealthRow, type ActivationPage } from '../../lib/admin/activation-health-model'
import { decodeActivationCohorts, type ActivationCohort, type ActivationCohortsResponse } from '../../lib/admin/activation-cohorts-model'
import { test, expect, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
async function fixture(page: Page, lang: string, theme: 'light' | 'dark' = 'light') {
  const dir = process.env.AISO_ADMIN_HTML_DIR
  if (!dir) throw new Error('AISO_ADMIN_HTML_DIR is required')
  const js = readFileSync(`${dir}/fixture.js`, 'utf8'), css = readFileSync(`${dir}/build.css`, 'utf8')
  await page.route('**/*', route => route.abort())
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }))
  for (const locale of ['en', 'zh-HK'] as const) {
    const dark = theme === 'dark' ? ' class="dark"' : ''
    await page.route(`https://admin.fixture/${locale}`, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="${locale}"${dark}><head><meta charset="utf-8"><title>Admin component fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><main><div id="root"></div></main><script>${js}</script></body></html>`,
    }))
  }
}
for (const lang of ['en', 'zh-HK']) {
  test(`admin sees a bounded page and account drilldowns (${lang})`, async ({ page }, testInfo) => {
    await fixture(page, lang)
    await page.route('**/api/admin/directory?*', route => route.fulfill({ json: { view: 'users', page: 1, hasMore: true, rows: [{ id: 'synthetic-user', account_id: '11111111-1111-4111-8111-111111111111', name: 'Synthetic Owner', email: 'owner@example.test', role: 'member', status: 'active', created_at: '2026-10-11T00:00:00Z' }] } }))
    await page.goto(`https://admin.fixture/${lang}`)
    await expect(page.getByText('owner@example.test')).toBeVisible()
    await expect(page.getByRole('heading', { name: lang === 'en' ? 'Data structure check' : '資料結構檢查' })).toBeVisible()
    await page.getByText(lang === 'en' ? 'Affected features and technical details' : '受影響功能及技術詳情', { exact: true }).click()
    await expect(page.getByText('pulse_runs.purpose', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: lang === 'en' ? 'Next' : '下一頁', exact: true })).toHaveAttribute('href', /page=2/)
    await expect(page.getByRole('link', { name: /11111111/ })).toHaveAttribute('href', /accountId=11111111/)
    expect((await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa']).analyze()).violations).toEqual([])
    expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('admin-schema-health.png'), fullPage: true })
  })
  test(`admin data outage retries without showing an empty success (${lang})`, async ({ page }) => {
    await fixture(page, lang)
    let requests = 0
    await page.route('**/api/admin/directory?*', route => { requests++; return route.fulfill(requests === 1 ? { status: 503, json: { error: 'DIRECTORY_UNAVAILABLE' } } : { json: { view: 'users', page: 1, hasMore: false, rows: [] } }) })
    await page.goto(`https://admin.fixture/${lang}`)
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByRole('button', { name: lang === 'en' ? 'Retry' : '重試', exact: true }).click()
    await expect(page.getByText(lang === 'en' ? 'No records match this selection.' : '沒有符合此篩選的記錄。')).toBeVisible()
    expect(requests).toBe(2)
  })
}

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222'
async function switchQuery(page:Page,query:{view:string;page:number;q:string;accountId:string|null}){
 await page.evaluate(query=>(window as unknown as{aisoAdminQuery:(query:unknown)=>void}).aisoAdminQuery(query),query)
}
for(const lang of ['en','zh-HK'])test('T27 changing account hides previous rows while new result is loading '+lang,async({page})=>{
 await fixture(page,lang);let release:()=>void=()=>{};const delayed=new Promise<void>(resolve=>{release=resolve})
 await page.route('**/api/admin/directory?*',async route=>{
  const id=new URL(route.request().url()).searchParams.get('accountId')
  if(id===b)await delayed
  await route.fulfill({json:{view:'users',page:1,hasMore:false,rows:[{id:id??a,account_id:id??a,name:id===b?'B private user':'A private user'}]}})
 })
 await page.goto('https://admin.fixture/'+lang);await expect(page.getByText('A private user')).toBeVisible()
 await switchQuery(page,{view:'users',page:1,q:'',accountId:b})
 await expect(page.getByText('A private user')).toHaveCount(0)
 await expect(page.getByRole('status').filter({hasText:(lang==='en'?en:zh).adminDirectory.loading})).toBeVisible()
 release();await expect(page.getByText('B private user')).toBeVisible()
})

for(const lang of ['en','zh-HK'])for(const view of DIRECTORY_VIEWS)test('T27 '+view+' 26 records search scope and pagination '+lang,async({page})=>{
 await fixture(page,lang)
 const rows=Array.from({length:26},(_,i)=>{
  const account=i===0?a:i===1?b:'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
  return{id:view==='accounts'?account:view+'-'+i,account_id:view==='accounts'?account:i%2?b:a,name:'Needle'+i,brand:'Needle'+i,domain:'Needle'+i+'.test',email:'synthetic-'+i+'@example.test',role:'member',status:'active',category:'brand_query',language:'en',market:'HK',active:true,mentioned:null,score:null,week:'2026-10-05',excerpt:'Saved fixture answer',kind:'facts',version:1,created_at:'2026-10-13',updated_at:'2026-10-13',token:'never-render-secret'}
 })
 await page.route('**/api/admin/directory?*',route=>{
  const query=new URL(route.request().url()).searchParams,scope=query.get('accountId'),q=query.get('q')??'',pageNumber=Number(query.get('page'))
  const selection=rows.filter(r=>(!scope||r.account_id===scope)&&r.name.toLowerCase().includes(q.toLowerCase()))
  return route.fulfill({json:{view:query.get('view'),page:pageNumber,rows:selection.slice((pageNumber-1)*25,pageNumber*25),hasMore:pageNumber*25<selection.length}})
 })
 await page.goto('https://admin.fixture/'+lang);await switchQuery(page,{view,page:1,q:'',accountId:null})
 const body=page.locator('tbody');await expect(body.locator('tr')).toHaveCount(25)
 const first=await body.locator('tr td:first-child').allTextContents()
 await expect(page.getByRole('link',{name:(lang==='en'?en:zh).adminDirectory.next,exact:true})).toHaveAttribute('href',/page=2/)
 await switchQuery(page,{view,page:2,q:'',accountId:null});await expect(body.locator('tr')).toHaveCount(1)
 const second=await body.locator('tr td:first-child').allTextContents();expect(new Set([...first,...second]).size).toBe(26)
 await expect(page.getByRole('navigation',{name:(lang==='en'?en:zh).adminDirectory.datasets}).locator('a').first()).toHaveAttribute('href',/page=1/)
 await switchQuery(page,{view,page:1,q:'',accountId:a});await expect(body.locator('tr')).toHaveCount(view==='accounts'?1:13)
 await switchQuery(page,{view,page:1,q:'',accountId:b});await expect(body.locator('tr')).toHaveCount(view==='accounts'?1:13)
 await switchQuery(page,{view,page:1,q:'Needle25',accountId:null});await expect(body.locator('tr')).toHaveCount(1)
 await expect(page.locator('#admin-search')).toHaveValue('Needle25');await expect(body).toContainText('Needle25')
 await switchQuery(page,{view,page:1,q:'',accountId:null});await expect(body.locator('tr')).toHaveCount(25);await expect(page.locator('#admin-search')).toHaveValue('')
 await expect(page.locator('body')).not.toContainText('never-render-secret')
})
for(const lang of ['en','zh-HK']){
 test('T27 uncancellable stale response cannot overwrite new tenant '+lang,async({page})=>{
  await fixture(page,lang);let release:()=>void=()=>{};const gate=new Promise<void>(r=>{release=r});let startedA=false
  await page.route('**/api/admin/directory?*',async route=>{
   const scope=new URL(route.request().url()).searchParams.get('accountId');if(scope===a){startedA=true;await gate}
   return route.fulfill({json:{view:'users',page:1,hasMore:false,rows:[{id:scope??'initial',account_id:scope,name:scope===a?'Late A':scope===b?'Current B':'Initial'}]}})
  })
  await page.goto('https://admin.fixture/'+lang);await expect(page.getByText('Initial',{exact:true})).toBeVisible()
  await page.evaluate(()=>{const original=window.fetch;window.fetch=(input,init)=>original(input,{...init,signal:undefined})}) // synthetic transport cannot cancel; product controller still fences responses
  await switchQuery(page,{view:'users',page:1,q:'',accountId:a});await expect.poll(()=>startedA).toBe(true);await switchQuery(page,{view:'users',page:1,q:'',accountId:b})
  await expect(page.getByText('Current B',{exact:true})).toBeVisible();const late=page.waitForResponse(response=>new URL(response.url()).searchParams.get('accountId')===a);release();await (await late).finished()
  await expect(page.getByText('Late A',{exact:true})).toHaveCount(0)
  await expect(page.getByText('Current B',{exact:true})).toBeVisible()
 })
 test('T27 schema three states remain limited diagnostics '+lang,async({page})=>{
  await fixture(page,lang);await page.route('**/api/admin/directory?*',r=>r.fulfill({json:{view:'users',page:1,hasMore:false,rows:[]}}))
  await page.goto('https://admin.fixture/'+lang);const copy=(lang==='en'?en:zh).adminDirectory.schemaHealth
  const section=page.getByRole('region',{name:copy.title})
  for(const status of ['columns_present','attention','unavailable'] as const){
   await page.evaluate(status=>(window as unknown as{aisoAdminHealth:(h:unknown)=>void}).aisoAdminHealth({status,checkedAt:'2026-10-13T00:00:00Z',checks:status==='attention'?[{key:'monitoring',missing:['pulse_runs.purpose']}]:[]}),status)
   await expect(section).toContainText(copy[status]);await expect(section).toContainText(copy.scope)
   if((await section.locator('details').getAttribute('open'))===null)await section.locator('summary').click()
   await expect(section.locator('time')).toBeVisible();await expect(section.locator('time')).toHaveText('2026-10-13T00:00:00Z');await expect(section.locator('button')).toHaveCount(0)
  }
 })
 test('T27 denied differs from empty data and safely rereads on retry '+lang,async({page})=>{
  await fixture(page,lang);let reads=0;await page.route('**/api/admin/directory?*',r=>{reads++;return r.fulfill({status:403,json:{error:'Forbidden'}})})
  await page.goto('https://admin.fixture/'+lang);const copy=(lang==='en'?en:zh).adminDirectory
  await expect(page.getByRole('alert')).toContainText(copy.denied);await expect(page.getByText(copy.empty,{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:copy.retry,exact:true}).click();await expect.poll(()=>reads).toBe(2);await expect(page.getByRole('alert')).toContainText(copy.denied)
 })
}

type ActivationMode = 'ok' | 'malformed' | 'denied' | 'unknown' | 'unavailable' | 'empty'
type CohortMode = 'ok' | 'empty' | 'malformed' | 'extra' | 'unauthorized' | 'denied' | 'unknown' | 'unavailable'
type AdminFixtureWindow = {
  aisoAdminQuery: (query: DirectoryQuery) => void
  aisoAdminHealth: (health: unknown) => void
  aisoAdminActivation: (enabled: boolean) => void
  aisoAdminCohorts: (enabled: boolean) => void
  aisoAdminLang: (lang: string) => void
}
type DirectoryNet = {
  nonGetRequests: string[]
  unexpectedRequests: string[]
  activationReads: string[]
  cohortReads: string[]
  pageErrors: string[]
  activationMode: ActivationMode
  cohortMode: CohortMode
  holdAccount: (accountId: string) => void
  releaseAccount: (accountId: string) => void
  holdCohort: (accountId: string) => void
  releaseCohort: (accountId: string) => void
}

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const WEEK = '2026-12-14'
const FIRST = '2026-12-02T08:04:00.000Z'
const LATEST = '2026-12-16T09:10:00.000Z'
const ANSWER_AT = '2026-12-15T08:35:00.000Z'
const A_MARKER = 'UNIQUE-A-MARKER'
const B_MARKER = 'UNIQUE-B-MARKER'
const PAGE2_MARKER = 'UNIQUE-A-PAGE2'
const SECRET = 'SECRET_ERROR'
const ACME_ID = 'aaaa1111-1111-4111-8111-aaaaaaaa0001'
const HARBOUR_ID = 'bbbb2222-2222-4222-8222-bbbbbbbb0003'
const ORCHID_ID = 'cccc3333-3333-4333-8333-cccccccc0005'
const NORTHSTAR_ID = 'dddd4444-4444-4444-8444-dddddddd0001'
const PAGE2_ID = 'eeee5555-5555-4555-8555-eeeeeeee0026'
const COHORT_OBSERVED = '2026-12-18T01:30:00.000Z'
const COHORT_WEEK = '2026-11-30'
const COHORT_UNKNOWN_WEEK = '2026-11-23'
const COHORT_ZERO_WEEK = '2026-11-16'
const COHORT_STATUS_WEEK = '2026-11-09'

function copyFor(lang: string) {
  return (lang === 'en' ? en : zh).adminDirectory
}
function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => Object.hasOwn(values, key) ? String(values[key]) : match)
}
function activationQuery(accountId: string | null, page = 1, q = '', view: DirectoryQuery['view'] = 'activation'): DirectoryQuery {
  return { view, page, q, accountId }
}
function row(accountId: string, id: string, brand: string, state: ActivationHealthRow['state'], fields: Partial<ActivationHealthRow> = {}): ActivationHealthRow {
  const unavailable = state === 'unavailable'
  return {
    id,
    account_id: accountId,
    brand,
    state,
    reason: unavailable ? 'unknown' : state === 'blocked' ? fields.reason ?? 'unknown' : null,
    week: WEEK,
    active: unavailable ? null : fields.active ?? 2,
    expected: unavailable ? null : fields.expected ?? null,
    saved: unavailable ? null : fields.saved ?? null,
    classified: unavailable ? null : fields.classified ?? null,
    unresolved: unavailable ? null : fields.unresolved ?? null,
    first_useful_at: unavailable ? null : fields.first_useful_at ?? null,
    last_useful_at: unavailable ? null : fields.last_useful_at ?? null,
  }
}
function pageOf(accountId: string, page: number, rows: ActivationHealthRow[], hasMore: boolean): ActivationPage {
  const payload = { view: 'activation' as const, page, rows, hasMore }
  const decoded = decodeActivationPage(payload, accountId, page)
  if (!decoded) throw new Error(`Activation fixture failed the Task 2 allowlist for ${accountId} page ${page}`)
  return decoded
}
function accountARows(): ActivationHealthRow[] {
  return [
    row(ACCOUNT_A, ACME_ID, `Acme ${A_MARKER}`, 'configure', { active: 0 }),
    row(ACCOUNT_A, HARBOUR_ID, 'Harbour', 'incomplete', {
      active: 3, expected: 5, saved: 3, classified: 2, unresolved: 1, first_useful_at: FIRST, last_useful_at: LATEST,
    }),
    row(ACCOUNT_A, ORCHID_ID, 'Orchid', 'absent', { expected: 2, saved: 0, classified: 0, unresolved: 0 }),
  ]
}
function accountBRows(): ActivationHealthRow[] {
  return [
    row(ACCOUNT_B, NORTHSTAR_ID, `Northstar ${B_MARKER}`, 'answer', {
      expected: 4, saved: 4, classified: 4, unresolved: 0, first_useful_at: ANSWER_AT, last_useful_at: ANSWER_AT,
    }),
  ]
}
function activationResponse(accountId: string, page: number, q: string, mode: ActivationMode): { status: number; body: unknown } {
  if (mode === 'denied') return { status: 403, body: { error: 'Forbidden' } }
  if (mode === 'unknown') return { status: 404, body: { error: 'NOT_FOUND' } }
  if (mode === 'unavailable') return { status: 503, body: { error: 'DIRECTORY_UNAVAILABLE' } }
  const query = q.trim().toLowerCase()
  let payload: ActivationPage
  if (mode === 'empty') payload = pageOf(accountId, page, [], false)
  else if (accountId === ACCOUNT_B) payload = pageOf(ACCOUNT_B, page, page === 1 ? accountBRows().filter(item => item.brand.toLowerCase().includes(query)) : [], false)
  else if (page === 2) payload = pageOf(ACCOUNT_A, 2, [row(ACCOUNT_A, PAGE2_ID, PAGE2_MARKER, 'ready', { active: 1 })].filter(item => item.brand.toLowerCase().includes(query)), false)
  else payload = pageOf(ACCOUNT_A, page, accountARows().filter(item => item.brand.toLowerCase().includes(query)), query === '')
  if (mode === 'malformed') return { status: 200, body: { ...payload, extra: SECRET } }
  return { status: 200, body: payload }
}
function legacyDirectory(view: string, page: number, accountId: string | null) {
  return {
    view,
    page,
    hasMore: false,
    rows: [{ id: accountId ?? 'synthetic-user', account_id: accountId ?? ACCOUNT_A, name: 'Synthetic Owner' }],
  }
}
function allowedRequest(url: URL) {
  if (url.origin !== 'https://admin.fixture') return false
  return url.pathname === '/en' || url.pathname === '/zh-HK' || url.pathname === '/favicon.ico' || url.pathname === '/api/admin/directory' || url.pathname === '/api/admin/activation-cohorts'
}
function cohortRow(week: string, patch: Partial<ActivationCohort> = {}): ActivationCohort {
  return {
    week,
    brands: 4,
    usefulWithin7d: 2,
    medianHours: 2,
    noStart: 1,
    matureRuns: 2,
    maturingRuns: 1,
    completed: 1,
    allAbsent: 1,
    pending: 0,
    partial: 1,
    failed: 0,
    blocked: 0,
    unknown: 0,
    ...patch,
  }
}
function accountACohorts(): ActivationCohort[] {
  return [
    cohortRow(COHORT_WEEK),
    cohortRow(COHORT_UNKNOWN_WEEK, {
      usefulWithin7d: 1, medianHours: 3, noStart: 0, matureRuns: 4, maturingRuns: 0,
      completed: 3, allAbsent: 1, pending: 0, partial: 0, failed: 0, blocked: 0, unknown: 1,
    }),
    cohortRow(COHORT_ZERO_WEEK, {
      usefulWithin7d: 0, medianHours: null, noStart: 4, matureRuns: 0, maturingRuns: 0,
      completed: 0, allAbsent: 0, pending: 0, partial: 0, failed: 0, blocked: 0, unknown: 0,
    }),
    cohortRow(COHORT_STATUS_WEEK, {
      brands: 6, usefulWithin7d: 1, medianHours: 4, noStart: 1, matureRuns: 5, maturingRuns: 0,
      completed: 1, allAbsent: 0, pending: 1, partial: 1, failed: 1, blocked: 1, unknown: 0,
    }),
  ]
}
function cohortsPage(rows: ActivationCohort[]): ActivationCohortsResponse {
  const payload = { view: 'activation-cohorts' as const, observedAt: COHORT_OBSERVED, rows }
  const decoded = decodeActivationCohorts(payload)
  if (!decoded) throw new Error('Cohort fixture failed the allowlist')
  return decoded
}
function cohortResponse(accountId: string, mode: CohortMode): { status: number; json?: unknown; body?: string; contentType?: string } {
  if (mode === 'unauthorized') return { status: 401, json: { error: 'Unauthorized', extra: SECRET } }
  if (mode === 'denied') return { status: 403, json: { error: 'Forbidden', extra: SECRET } }
  if (mode === 'unknown') return { status: 404, json: { error: 'NOT_FOUND', extra: SECRET } }
  if (mode === 'unavailable') return { status: 503, json: { error: 'DIRECTORY_UNAVAILABLE', extra: SECRET } }
  if (mode === 'malformed') return { status: 200, body: '{"view":"activation-cohorts"', contentType: 'application/json' }
  const payload = cohortsPage(mode === 'empty' || accountId === ACCOUNT_B ? [] : accountACohorts())
  if (mode === 'extra') return { status: 200, json: { ...payload, extra: SECRET } }
  return { status: 200, json: payload }
}
function assertClean(net: DirectoryNet) {
  expect(net.nonGetRequests).toEqual([])
  expect(net.unexpectedRequests).toEqual([])
  expect(net.pageErrors).toEqual([])
}
async function installDirectory(page: Page): Promise<DirectoryNet> {
  const gates = new Map<string, { promise: Promise<void>; resolve: () => void }>()
  const cohortGates = new Map<string, { promise: Promise<void>; resolve: () => void }>()
  const net: DirectoryNet = {
    nonGetRequests: [],
    unexpectedRequests: [],
    activationReads: [],
    cohortReads: [],
    pageErrors: [],
    activationMode: 'ok',
    cohortMode: 'ok',
    holdAccount(accountId) {
      let resolve = () => {}
      const promise = new Promise<void>(done => { resolve = done })
      gates.set(accountId, { promise, resolve })
    },
    releaseAccount(accountId) {
      gates.get(accountId)?.resolve()
      gates.delete(accountId)
    },
    holdCohort(accountId) {
      let resolve = () => {}
      const promise = new Promise<void>(done => { resolve = done })
      cohortGates.set(accountId, { promise, resolve })
    },
    releaseCohort(accountId) {
      cohortGates.get(accountId)?.resolve()
      cohortGates.delete(accountId)
    },
  }
  page.on('pageerror', error => { net.pageErrors.push(error.message) })
  page.on('request', request => {
    const url = new URL(request.url())
    if (!allowedRequest(url)) net.unexpectedRequests.push(`${request.method()} ${request.url()}`)
  })
  await page.route('**/api/admin/directory**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const view = url.searchParams.get('view')
    const accountId = url.searchParams.get('accountId')
    const pageNumber = Number(url.searchParams.get('page') ?? '1')
    const q = url.searchParams.get('q') ?? ''
    if (method !== 'GET') {
      net.nonGetRequests.push(`${method} ${url.pathname}${url.search}`)
      await route.fulfill({ status: 405, json: { error: 'METHOD_NOT_ALLOWED' } })
      return
    }
    if (view === 'activation') net.activationReads.push(accountId ?? '')
    if (view === 'activation' && accountId && gates.has(accountId)) await gates.get(accountId)!.promise
    try {
      if (view === 'activation' && accountId) {
        const reply = activationResponse(accountId, pageNumber, q, net.activationMode)
        await route.fulfill({ status: reply.status, json: reply.body })
        return
      }
      await route.fulfill({ json: legacyDirectory(view ?? 'users', pageNumber, accountId) })
    } catch {
      // The product may abort an in-flight read after a scope change.
    }
  })
  await page.route('**/api/admin/activation-cohorts**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const accountId = url.searchParams.get('accountId')
    if (method !== 'GET') {
      net.nonGetRequests.push(`${method} ${url.pathname}${url.search}`)
      await route.fulfill({ status: 405, json: { error: 'METHOD_NOT_ALLOWED' } })
      return
    }
    net.cohortReads.push(accountId ?? '')
    if (accountId && cohortGates.has(accountId)) await cohortGates.get(accountId)!.promise
    try {
      const reply = cohortResponse(accountId ?? '', net.cohortMode)
      if (reply.body !== undefined) {
        await route.fulfill({ status: reply.status, contentType: reply.contentType ?? 'application/json', body: reply.body })
        return
      }
      await route.fulfill({ status: reply.status, json: reply.json })
    } catch {
      // The product may abort an in-flight cohort read after a scope change.
    }
  })
  return net
}
async function setAdminState(page: Page, query: DirectoryQuery, enabled: boolean) {
  await page.evaluate(({ query, enabled }) => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminActivation !== 'function') throw new Error('aisoAdminActivation is missing')
    if (typeof api.aisoAdminQuery !== 'function') throw new Error('aisoAdminQuery is missing')
    api.aisoAdminActivation(enabled)
    api.aisoAdminQuery(query)
  }, { query, enabled })
}
async function setActivationEnabled(page: Page, enabled: boolean) {
  await page.evaluate(value => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminActivation !== 'function') throw new Error('aisoAdminActivation is missing')
    api.aisoAdminActivation(value)
  }, enabled)
}
async function setDirectoryQuery(page: Page, query: DirectoryQuery) {
  await page.evaluate(value => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminQuery !== 'function') throw new Error('aisoAdminQuery is missing')
    api.aisoAdminQuery(value)
  }, query)
}
async function setCohortsEnabled(page: Page, enabled: boolean) {
  await page.evaluate(value => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminCohorts !== 'function') throw new Error('aisoAdminCohorts is missing')
    api.aisoAdminCohorts(value)
  }, enabled)
}
async function setAdminCohortState(page: Page, query: DirectoryQuery, activationEnabled: boolean, cohortsEnabled: boolean) {
  await page.evaluate(({ query, activationEnabled, cohortsEnabled }) => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminActivation !== 'function') throw new Error('aisoAdminActivation is missing')
    if (typeof api.aisoAdminQuery !== 'function') throw new Error('aisoAdminQuery is missing')
    if (typeof api.aisoAdminCohorts !== 'function') throw new Error('aisoAdminCohorts is missing')
    api.aisoAdminActivation(activationEnabled)
    api.aisoAdminCohorts(cohortsEnabled)
    api.aisoAdminQuery(query)
  }, { query, activationEnabled, cohortsEnabled })
}
async function setAdminLang(page: Page, lang: string) {
  await page.evaluate(value => {
    const api = window as unknown as Partial<AdminFixtureWindow>
    if (typeof api.aisoAdminLang !== 'function') throw new Error('aisoAdminLang is missing')
    api.aisoAdminLang(value)
  }, lang)
}
async function expectNoCohortWeek(page: Page) {
  await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
}
async function expectHeldCohortFlight(page: Page, lang: string, stillVisible: Locator) {
  const cohorts = cohortCopy(lang)
  await expect(stillVisible).toBeVisible()
  await expectNoCohortWeek(page)
  const disclosure = await openCohortDisclosure(page, lang)
  await expect(disclosure.getByRole('status')).toContainText(cohorts.loading)
  await expect(disclosure.getByRole('alert')).toHaveCount(0)
  await expectNoCohortWeek(page)
  await expect(stillVisible).toBeVisible()
  return disclosure
}
function cohortCopy(lang: string) {
  return copyFor(lang).activation.cohorts
}
function cohortDisclosure(page: Page, lang: string) {
  return page.locator('details').filter({ has: page.getByText(cohortCopy(lang).title, { exact: true }) })
}
async function openCohortDisclosure(page: Page, lang: string) {
  const disclosure = cohortDisclosure(page, lang)
  await expect(disclosure.locator('summary')).toBeVisible()
  if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').click()
  await expect(disclosure).toHaveAttribute('open', '')
  return disclosure
}
async function formatObservedAt(page: Page, lang: string) {
  return page.evaluate(({ lang, iso }) => new Intl.DateTimeFormat(lang, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(iso)), { lang, iso: COHORT_OBSERVED })
}
async function formatWeek(page: Page, lang: string, week: string) {
  return page.evaluate(({ lang, week }) => new Intl.DateTimeFormat(lang, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(`${week}T00:00:00.000Z`)), { lang, week })
}
async function ignoreAbortSignal(page: Page) {
  await page.evaluate(() => {
    const original = window.fetch.bind(window)
    window.fetch = (input, init) => original(input, { ...init, signal: undefined })
  })
}
async function openAdmin(page: Page, lang: string, theme: 'light' | 'dark' = 'light') {
  await fixture(page, lang, theme)
  const net = await installDirectory(page)
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.goto(`https://admin.fixture/${lang}`)
  await expect(page.getByRole('heading', { name: copyFor(lang).title })).toBeVisible()
  return net
}
function assertCleanNetwork(net: DirectoryNet) {
  assertClean(net)
}
async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
}
async function expectAxeClean(page: Page) {
  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations.filter(issue => issue.impact === 'serious' || issue.impact === 'critical').map(issue => issue.id)).toEqual([])
}
async function expectVisibleFocus(target: Locator) {
  await expect(target).toBeFocused()
  const focus = await target.evaluate(element => {
    const style = window.getComputedStyle(element)
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth),
      boxShadow: style.boxShadow,
    }
  })
  const outline = focus.outlineStyle !== 'none' && focus.outlineWidth > 0
  const ring = Boolean(focus.boxShadow && focus.boxShadow !== 'none')
  expect(outline || ring, JSON.stringify(focus)).toBe(true)
}
async function tabToFocus(page: Page, target: Locator) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  let reached = false
  for (let step = 0; step < 40 && !reached; step += 1) {
    await page.keyboard.press('Tab')
    reached = await target.evaluate(element => document.activeElement === element)
  }
  expect(reached).toBe(true)
  await expectVisibleFocus(target)
}
async function expectVisibleTargets(page: Page) {
  const targets = await page.evaluate(() => [...document.querySelectorAll('a[href], button, summary, input, select, textarea')].flatMap(element => {
    const style = window.getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return []
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return []
    return [{ name: (element.getAttribute('aria-label') || element.textContent || element.tagName).trim().slice(0, 60), width: rect.width, height: rect.height }]
  }))
  expect(targets.length).toBeGreaterThan(0)
  for (const target of targets) {
    expect(target.height, target.name).toBeGreaterThanOrEqual(44)
    expect(target.width, target.name).toBeGreaterThanOrEqual(44)
  }
}

test.describe('activation health', () => {
  test.describe.configure({ timeout: 90_000 })
  for (const lang of ['en', 'zh-HK'] as const) {
    test(`stays in scope (${lang})`, async ({ page }) => {
      const copy = copyFor(lang)
      const net = await openAdmin(page, lang)
      await ignoreAbortSignal(page)
      net.holdAccount(ACCOUNT_A)
      await setAdminState(page, activationQuery(ACCOUNT_A), true)
      await expect.poll(() => net.activationReads.includes(ACCOUNT_A)).toBe(true)
      await expect(page.getByRole('status').filter({ hasText: copy.loading })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await setDirectoryQuery(page, activationQuery(ACCOUNT_B))
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      const lateA = page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === '/api/admin/directory' && url.searchParams.get('view') === 'activation' && url.searchParams.get('accountId') === ACCOUNT_A
      })
      net.releaseAccount(ACCOUNT_A)
      await lateA
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      const acme = page.locator('article').filter({ hasText: A_MARKER })
      await acme.locator('summary').click()
      await expect(acme.locator('details')).toHaveAttribute('open', '')
      await setDirectoryQuery(page, activationQuery(ACCOUNT_B))
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.locator('article').filter({ hasText: A_MARKER })).toHaveCount(0)
      await expect(page.locator('details[open]')).toHaveCount(0)

      const other = lang === 'en' ? 'zh-HK' : 'en'
      await page.goto(`https://admin.fixture/${other}`)
      await expect(page.getByRole('heading', { name: copyFor(other).title })).toBeVisible()
      await setAdminState(page, activationQuery(ACCOUNT_B), true)
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.locator('details[open]')).toHaveCount(0)

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, 'Harbour'))
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.getByText('Orchid')).toHaveCount(0)
      await expect(page.locator('#admin-search')).toHaveValue('Harbour')

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 2))
      await expect(page.getByRole('heading', { name: PAGE2_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.getByText('Harbour')).toHaveCount(0)
      await expect(page.getByRole('link', { name: copyFor(other).previous, exact: true })).toHaveAttribute('href', new RegExp(`accountId=${ACCOUNT_A}`))

      await setDirectoryQuery(page, activationQuery(null, 1, '', 'accounts'))
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.getByText(PAGE2_MARKER)).toHaveCount(0)
      await expect(page.getByText(B_MARKER)).toHaveCount(0)
      await expect(page.locator('details[open]')).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: copyFor(other).datasets }).getByRole('link', { name: copyFor(other).views.activation })).toHaveCount(0)
      expect(net.activationReads.every(id => id === ACCOUNT_A || id === ACCOUNT_B)).toBe(true)
      assertCleanNetwork(net)
    })

    test(`recovers from unavailable data (${lang})`, async ({ page }) => {
      const copy = copyFor(lang)
      const net = await openAdmin(page, lang)
      net.activationMode = 'malformed'
      await setAdminState(page, activationQuery(ACCOUNT_A), true)
      await expect(page.getByRole('alert')).toContainText(copy.activation.invalid)
      await expect(page.getByText('Harbour')).toHaveCount(0)
      await expect(page.getByText(SECRET)).toHaveCount(0)
      await expect(page.locator('details[open]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: copy.retry, exact: true })).toBeVisible()

      net.activationMode = 'denied'
      await page.getByRole('button', { name: copy.retry, exact: true }).click()
      await expect(page.getByRole('alert')).toContainText(copy.denied)
      await expect(page.getByText(copy.empty, { exact: true })).toHaveCount(0)
      await expect(page.getByText('Harbour')).toHaveCount(0)

      net.activationMode = 'unknown'
      await page.getByRole('button', { name: copy.retry, exact: true }).click()
      await expect(page.getByRole('alert')).toContainText(copy.activation.unknownSelection)
      await expect(page.getByRole('button', { name: copy.retry, exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: copy.activation.backToAccounts, exact: true })).toHaveAttribute('href', `/admin?lang=${lang}&view=accounts&page=1`)
      await expect(page.getByText('Harbour')).toHaveCount(0)

      net.activationMode = 'unavailable'
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'users'))
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByRole('alert')).toContainText(copy.unavailable)
      const retry = page.getByRole('button', { name: copy.retry, exact: true })
      await expect(retry).toBeVisible()
      net.activationMode = 'ok'
      await retry.click()
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)

      net.activationMode = 'empty'
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'users'))
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByText(copy.empty, { exact: true })).toBeVisible()
      await expect(page.getByText('Harbour')).toHaveCount(0)
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: fill(copy.pageSummary, { page: 1, count: 0 }) })).toBeVisible()
      await expect(page.getByRole('link', { name: copy.activation.accountRuns, exact: true })).toHaveAttribute('href', `/admin?lang=${lang}&view=runs&page=1&accountId=${ACCOUNT_A}`)
      expect(net.activationReads.length).toBeGreaterThan(0)
      assertCleanNetwork(net)
    })

    test(`stays hidden when disabled (${lang})`, async ({ page }) => {
      const copy = copyFor(lang)
      const net = await openAdmin(page, lang)
      const datasets = page.getByRole('navigation', { name: copy.datasets })
      expect(DIRECTORY_VIEWS).toHaveLength(9)
      await expect(datasets.getByRole('link', { name: copy.views.activation })).toHaveCount(0)
      for (const view of DIRECTORY_VIEWS) await expect(datasets.getByRole('link', { name: copy.views[view], exact: true })).toBeVisible()
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByRole('alert')).toContainText(copy.activation.unknownSelection)
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      expect(net.activationReads).toEqual([])
      expect(net.nonGetRequests).toEqual([])

      await setActivationEnabled(page, true)
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      await expect(datasets.getByRole('link', { name: copy.views.activation, exact: true })).toBeVisible()
      const readsOn = [...net.activationReads]
      expect(readsOn.length).toBeGreaterThan(0)

      await setActivationEnabled(page, false)
      await expect(page.getByRole('alert')).toContainText(copy.activation.unknownSelection)
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(datasets.getByRole('link', { name: copy.views.activation })).toHaveCount(0)
      expect(net.activationReads).toEqual(readsOn)

      await setDirectoryQuery(page, activationQuery(ACCOUNT_B))
      expect(net.activationReads).toEqual(readsOn)
      await expect(page.getByText(B_MARKER)).toHaveCount(0)

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'brands'))
      for (const view of DIRECTORY_VIEWS) await expect(datasets.getByRole('link', { name: copy.views[view], exact: true })).toBeVisible()
      await expect(datasets.getByRole('link', { name: copy.views.activation })).toHaveCount(0)
      expect(net.activationReads).toEqual(readsOn)
      assertCleanNetwork(net)
    })
  }

  for (const lang of ['en', 'zh-HK'] as const) {
    for (const width of [320, 390, 768, 1440] as const) {
      for (const theme of ['light', 'dark'] as const) {
        test(`supports keyboard and reflow ${lang} ${width} ${theme}`, async ({ page }) => {
          const copy = copyFor(lang)
          await page.setViewportSize({ width, height: 900 })
          const net = await openAdmin(page, lang, theme)
          await setAdminState(page, activationQuery(ACCOUNT_A), true)
          await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
          await expect(page.getByRole('status').filter({ hasText: fill(copy.pageSummary, { page: 1, count: 3 }) })).toBeVisible()
          const harbour = page.locator('article').filter({ hasText: 'Harbour' })
          const summary = harbour.locator('summary')
          await tabToFocus(page, summary)
          await page.keyboard.press('Enter')
          await expect(harbour.locator('details')).toHaveAttribute('open', '')
          await expect(harbour.getByText(copy.activation.activeQuestions)).toBeVisible()
          await page.keyboard.press('Space')
          await expect(harbour.locator('details')).not.toHaveAttribute('open')
          const runs = page.getByRole('link', { name: copy.activation.accountRuns, exact: true })
          await tabToFocus(page, runs)
          await expect(runs).toHaveAttribute('href', `/admin?lang=${lang}&view=runs&page=1&accountId=${ACCOUNT_A}`)
          await expect(page.getByRole('navigation', { name: copy.datasets }).getByRole('link', { name: copy.views.activation, exact: true })).toHaveAttribute('href', new RegExp(`view=activation.*accountId=${ACCOUNT_A}`))
          await expect(page.getByRole('link', { name: copy.allAccounts, exact: true })).toHaveAttribute('href', `/admin?lang=${lang}&view=accounts&page=1`)
          await expect(page.getByRole('link', { name: copy.allAccounts, exact: true })).not.toHaveAttribute('href', /accountId=/)
          await expect(page.getByRole('link', { name: copy.next, exact: true })).toHaveAttribute('href', new RegExp(`page=2`))
          await expect(page.getByRole('link', { name: copy.next, exact: true })).toHaveAttribute('href', new RegExp(`accountId=${ACCOUNT_A}`))
          const other = lang === 'en' ? 'zh-HK' : 'en'
          const language = page.getByRole('link', { name: lang === 'en' ? '繁體中文' : 'English', exact: true })
          await expect(language).toHaveAttribute('href', new RegExp(`lang=${other}`))
          await expect(language).toHaveAttribute('href', new RegExp(`accountId=${ACCOUNT_A}`))
          await expectVisibleTargets(page)
          await expectNoOverflow(page)
          await expectAxeClean(page)
          expect(net.activationReads.length).toBeGreaterThan(0)
          expect(net.activationReads.every(id => id === ACCOUNT_A)).toBe(true)
          assertCleanNetwork(net)
        })
      }
    }
  }
})

test.describe('activation cohorts', () => {
  test.describe.configure({ timeout: 120_000 })
  for (const lang of ['en', 'zh-HK'] as const) {
    test(`render truthful mature rows (${lang})`, async ({ page }) => {
      const cohorts = cohortCopy(lang)
      const net = await openAdmin(page, lang)
      await setAdminCohortState(page, activationQuery(ACCOUNT_A), true, true)
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      const disclosure = cohortDisclosure(page, lang)
      await expect(disclosure.locator('summary')).toBeVisible()
      await expect(disclosure.getByText(cohorts.title, { exact: true })).toBeVisible()
      await expect(disclosure.getByText(cohorts.range, { exact: true })).toBeVisible()
      await expect(disclosure).not.toHaveAttribute('open')
      await tabToFocus(page, disclosure.locator('summary'))
      await page.keyboard.press('Enter')
      await expect(disclosure).toHaveAttribute('open', '')
      const observed = fill(cohorts.observedAt, { time: await formatObservedAt(page, lang) })
      await expect(disclosure.locator(`time[dateTime="${COHORT_OBSERVED}"]`)).toHaveText(observed)
      await expect(disclosure.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveText(await formatWeek(page, lang, COHORT_WEEK))
      await expect(disclosure.locator(`time[dateTime="${COHORT_UNKNOWN_WEEK}"]`)).toHaveText(await formatWeek(page, lang, COHORT_UNKNOWN_WEEK))
      await expect(disclosure.locator(`time[dateTime="${COHORT_ZERO_WEEK}"]`)).toHaveText(await formatWeek(page, lang, COHORT_ZERO_WEEK))
      await expect(disclosure.locator(`time[dateTime="${COHORT_STATUS_WEEK}"]`)).toHaveText(await formatWeek(page, lang, COHORT_STATUS_WEEK))
      const weekItem = (week: string) => disclosure.locator('li').filter({ has: page.locator(`time[dateTime="${week}"]`) })
      await expect(weekItem(COHORT_WEEK).locator('p').filter({ has: page.getByText(cohorts.allAbsent, { exact: true }) })).toHaveText(`${cohorts.allAbsent} 1`)
      await expect(weekItem(COHORT_STATUS_WEEK).locator('div').filter({ has: page.getByText(cohorts.pending, { exact: true }) }).locator('dd')).toHaveText('1')
      await expect(weekItem(COHORT_STATUS_WEEK).locator('div').filter({ has: page.getByText(cohorts.partial, { exact: true }) }).locator('dd')).toHaveText('1')
      await expect(weekItem(COHORT_STATUS_WEEK).locator('div').filter({ has: page.getByText(cohorts.failed, { exact: true }) }).locator('dd')).toHaveText('1')
      await expect(weekItem(COHORT_STATUS_WEEK).locator('div').filter({ has: page.getByText(cohorts.blocked, { exact: true }) }).locator('dd')).toHaveText('1')
      await expect(disclosure.getByText('2 / 4 (50%)', { exact: true })).toBeVisible()
      await expect(disclosure.getByText('0 / 4 (0%)', { exact: true })).toHaveCount(2)
      await expect(disclosure.locator('dd').filter({ hasText: '1 / 2 (50%)' })).toHaveCount(1)
      await expect(disclosure.getByText('3 / 4 (75%)')).toHaveCount(0)
      await expect(disclosure.getByText('0 / 0')).toHaveCount(0)
      await expect(disclosure.getByText(cohorts.unknownRate)).toBeVisible()
      await expect(disclosure.locator('[aria-hidden="true"]').filter({ hasText: '\u2014' })).toHaveCount(1)
      await expect(disclosure.getByText(cohorts.missing, { exact: true })).toHaveCount(1)
      for (const key of ['brands', 'firstUseful', 'noStart', 'median', 'matureRuns', 'stillMaturing', 'completed', 'allAbsent', 'pending', 'partial', 'failed', 'blocked', 'unknown'] as const) {
        await expect(disclosure.getByText(cohorts[key], { exact: true }).first()).toBeVisible()
      }
      await expect(disclosure.getByText(cohorts.limitation)).toBeVisible()
      await expect(disclosure.getByText(cohorts.empty)).toHaveCount(0)
      await expect(disclosure.getByRole('button', { name: cohorts.retry, exact: true })).toHaveCount(0)
      await expect(page.getByText(SECRET)).toHaveCount(0)
      await expect(page.getByText('{"view"')).toHaveCount(0)
      await page.keyboard.press('Space')
      await expect(disclosure).not.toHaveAttribute('open')
      expect(net.cohortReads).toEqual([ACCOUNT_A])
      expect(net.cohortReads.every(id => id === ACCOUNT_A)).toBe(true)
      assertCleanNetwork(net)
    })

    test(`stays scoped and independent (${lang})`, async ({ page }) => {
      const copy = copyFor(lang)
      const cohorts = cohortCopy(lang)
      const net = await openAdmin(page, lang)
      await ignoreAbortSignal(page)
      await setAdminState(page, activationQuery(ACCOUNT_A), true)
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      expect(net.cohortReads).toEqual([])
      expect(net.nonGetRequests).toEqual([])

      net.holdCohort(ACCOUNT_A)
      await setCohortsEnabled(page, true)
      await expect.poll(() => net.cohortReads.includes(ACCOUNT_A)).toBe(true)
      const loading = cohortDisclosure(page, lang)
      await expect(loading.locator('summary')).toBeVisible()
      await loading.locator('summary').click()
      await expect(loading.getByRole('status')).toContainText(cohorts.loading)
      await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
      await setDirectoryQuery(page, activationQuery(ACCOUNT_B))
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
      const lateA = page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === '/api/admin/activation-cohorts' && url.searchParams.get('accountId') === ACCOUNT_A
      })
      net.releaseCohort(ACCOUNT_A)
      await lateA
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()
      await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
      const emptyDisclosure = await openCohortDisclosure(page, lang)
      await expect(emptyDisclosure.getByText(cohorts.empty)).toBeVisible()
      await expect(emptyDisclosure.locator(`time[dateTime="${COHORT_OBSERVED}"]`)).toBeVisible()
      await expect(page.getByRole('heading', { name: B_MARKER })).toBeVisible()

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      const ready = await openCohortDisclosure(page, lang)
      await expect(ready.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      const readsAfterA = net.cohortReads.length
      const harbourHeading = page.getByRole('heading', { name: 'Harbour', exact: true })

      await setCohortsEnabled(page, false)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      await expect(harbourHeading).toBeVisible()
      expect(net.cohortReads.length).toBe(readsAfterA)
      net.holdCohort(ACCOUNT_A)
      await setCohortsEnabled(page, true)
      await expect.poll(() => net.cohortReads.length).toBe(readsAfterA + 1)
      const flagHeld = await expectHeldCohortFlight(page, lang, harbourHeading)
      net.releaseCohort(ACCOUNT_A)
      await expect(flagHeld.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      const readsAfterFlag = net.cohortReads.length

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 2))
      await expect(page.getByRole('heading', { name: PAGE2_MARKER })).toBeVisible()
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      expect(net.cohortReads.length).toBe(readsAfterFlag)
      net.holdCohort(ACCOUNT_A)
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(harbourHeading).toBeVisible()
      await expect.poll(() => net.cohortReads.length).toBe(readsAfterFlag + 1)
      const reuseHeld = await expectHeldCohortFlight(page, lang, harbourHeading)
      net.releaseCohort(ACCOUNT_A)
      await expect(reuseHeld.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      const readsAfterReuse = net.cohortReads.length

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, 'Harbour'))
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      expect(net.cohortReads.length).toBe(readsAfterReuse)

      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'brands'))
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      expect(net.cohortReads.length).toBe(readsAfterReuse)

      net.activationMode = 'unavailable'
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByRole('alert')).toContainText(copy.unavailable)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      expect(net.cohortReads.length).toBe(readsAfterReuse)

      net.activationMode = 'empty'
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'users'))
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      net.holdCohort(ACCOUNT_A)
      const beforeEmpty = net.cohortReads.length
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(page.getByText(copy.empty, { exact: true })).toBeVisible()
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      await expect.poll(() => net.cohortReads.length).toBe(beforeEmpty + 1)
      const emptyHeld = await expectHeldCohortFlight(page, lang, page.getByText(copy.empty, { exact: true }))
      net.releaseCohort(ACCOUNT_A)
      await expect(emptyHeld.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      await expect(page.getByText(copy.empty, { exact: true })).toBeVisible()

      net.activationMode = 'ok'
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A, 1, '', 'users'))
      await setDirectoryQuery(page, activationQuery(ACCOUNT_A))
      await expect(harbourHeading).toBeVisible()
      const restored = await openCohortDisclosure(page, lang)
      await expect(restored.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()

      for (const mode of ['unauthorized', 'denied', 'unknown', 'unavailable', 'malformed', 'extra'] as const) {
        net.cohortMode = mode
        await setCohortsEnabled(page, false)
        await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
        await expect(harbourHeading).toBeVisible()
        net.holdCohort(ACCOUNT_A)
        const before = net.cohortReads.length
        await setCohortsEnabled(page, true)
        await expect.poll(() => net.cohortReads.length).toBe(before + 1)
        const failed = await expectHeldCohortFlight(page, lang, harbourHeading)
        net.releaseCohort(ACCOUNT_A)
        await expect(failed.getByRole('alert')).toContainText(cohorts.unavailable)
        await expect(failed.getByRole('button', { name: cohorts.retry, exact: true })).toBeVisible()
        await expectNoCohortWeek(page)
        await expect(harbourHeading).toBeVisible()
        await expect(page.getByText(SECRET)).toHaveCount(0)
        await expect(page.getByText('Unauthorized')).toHaveCount(0)
        await expect(page.getByText('DIRECTORY_UNAVAILABLE')).toHaveCount(0)
      }

      net.cohortMode = 'unavailable'
      await setCohortsEnabled(page, false)
      await setCohortsEnabled(page, true)
      const unavailable = await openCohortDisclosure(page, lang)
      const retry = unavailable.getByRole('button', { name: cohorts.retry, exact: true })
      await expect(retry).toBeVisible()
      const retryReads = net.cohortReads.length
      await new Promise(resolve => setTimeout(resolve, 1000))
      expect(net.cohortReads.length).toBe(retryReads)
      net.cohortMode = 'ok'
      await retry.click()
      await expect.poll(() => net.cohortReads.length).toBe(retryReads + 1)
      await expect(unavailable.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      await expect(unavailable.getByRole('alert')).toHaveCount(0)

      const readsOn = net.cohortReads.length
      await setCohortsEnabled(page, false)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
      expect(net.cohortReads.length).toBe(readsOn)
      await setCohortsEnabled(page, true)
      await expect(page.getByText(cohorts.title, { exact: true })).toBeVisible()
      expect(net.cohortReads.length).toBe(readsOn + 1)
      const localeReady = await openCohortDisclosure(page, lang)
      await expect(localeReady.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      const other = lang === 'en' ? 'zh-HK' : 'en'
      const beforeLocale = net.cohortReads.length
      net.holdCohort(ACCOUNT_A)
      await setAdminLang(page, other)
      await expect(page.getByRole('heading', { name: copyFor(other).title })).toBeVisible()
      await expect(harbourHeading).toBeVisible()
      await expect.poll(() => net.cohortReads.length).toBe(beforeLocale + 1)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      const switched = await expectHeldCohortFlight(page, other, harbourHeading)
      net.releaseCohort(ACCOUNT_A)
      await expect(switched.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      await expect(switched.getByText(cohortCopy(other).title, { exact: true })).toBeVisible()
      await setAdminLang(page, lang)
      await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
      await expect(harbourHeading).toBeVisible()
      await setCohortsEnabled(page, false)
      await setActivationEnabled(page, false)
      await expect(page.getByRole('alert')).toContainText(copy.activation.unknownSelection)
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      await expect(page.getByText(A_MARKER)).toHaveCount(0)
      const readsDisabled = net.cohortReads.length
      await setCohortsEnabled(page, true)
      await expect(page.getByRole('alert')).toContainText(copy.activation.unknownSelection)
      expect(net.cohortReads.length).toBe(readsDisabled)

      await page.goto(`https://admin.fixture/${other}`)
      await expect(page.getByRole('heading', { name: copyFor(other).title })).toBeVisible()
      await expect(page.getByText(cohorts.title, { exact: true })).toHaveCount(0)
      await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
      await setAdminCohortState(page, activationQuery(ACCOUNT_A), true, true)
      await expect(page.getByRole('heading', { name: A_MARKER })).toBeVisible()
      const otherDisclosure = await openCohortDisclosure(page, other)
      await expect(otherDisclosure.getByText(cohortCopy(other).title, { exact: true })).toBeVisible()
      await expect(otherDisclosure.locator(`time[dateTime="${COHORT_WEEK}"]`)).toBeVisible()
      await setDirectoryQuery(page, activationQuery(null, 1, '', 'accounts'))
      await expect(page.getByText(cohortCopy(other).title, { exact: true })).toHaveCount(0)
      await expect(page.locator(`time[dateTime="${COHORT_WEEK}"]`)).toHaveCount(0)
      expect(net.cohortReads.every(id => id === ACCOUNT_A || id === ACCOUNT_B)).toBe(true)
      expect(net.cohortReads.every(id => id !== '')).toBe(true)
      assertCleanNetwork(net)
    })
  }

  for (const lang of ['en', 'zh-HK'] as const) {
    for (const width of [320, 390, 768, 1440] as const) {
      for (const theme of ['light', 'dark'] as const) {
        test(`supports keyboard and reflow ${lang} ${width} ${theme}`, async ({ page }) => {
          const cohorts = cohortCopy(lang)
          await page.setViewportSize({ width, height: 900 })
          const net = await openAdmin(page, lang, theme)
          await setAdminCohortState(page, activationQuery(ACCOUNT_A), true, true)
          await expect(page.getByRole('heading', { name: 'Harbour', exact: true })).toBeVisible()
          const disclosure = cohortDisclosure(page, lang)
          await expect(disclosure.locator('summary')).toBeVisible()
          await tabToFocus(page, disclosure.locator('summary'))
          await page.keyboard.press('Enter')
          await expect(disclosure).toHaveAttribute('open', '')
          await expect(disclosure.getByText('2 / 4 (50%)', { exact: true })).toBeVisible()
          await expect(disclosure.getByText('0 / 4 (0%)', { exact: true })).toHaveCount(2)
          await expect(disclosure.getByText(cohorts.unknownRate)).toBeVisible()
          await page.keyboard.press('Space')
          await expect(disclosure).not.toHaveAttribute('open')
          await page.keyboard.press('Enter')
          await expect(disclosure).toHaveAttribute('open', '')
          await expectVisibleTargets(page)
          await expectNoOverflow(page)
          await expectAxeClean(page)
          net.cohortMode = 'unavailable'
          await setCohortsEnabled(page, false)
          await setCohortsEnabled(page, true)
          const failed = await openCohortDisclosure(page, lang)
          const retry = failed.getByRole('button', { name: cohorts.retry, exact: true })
          await expect(retry).toBeVisible()
          await tabToFocus(page, retry)
          await expectVisibleTargets(page)
          await expectNoOverflow(page)
          await expectAxeClean(page)
          expect(net.cohortReads).toEqual([ACCOUNT_A, ACCOUNT_A])
          expect(net.activationReads.every(id => id === ACCOUNT_A)).toBe(true)
          assertCleanNetwork(net)
        })
      }
    }
  }
})
