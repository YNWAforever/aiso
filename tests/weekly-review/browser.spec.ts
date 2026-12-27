import { beforeAll, afterAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { chromium, type Browser } from '@playwright/test'
import { checkWorksheet } from './worksheet-check'
import axe from 'axe-core'
import { build } from 'vite'
import { resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { call, editor, pages, path, report, resetActor, route, scope, seed, session,settings } from '../../__tests__/weekly-review/fixture'
import { randomUUID } from 'node:crypto'
import { POST as approve } from '@/app/api/clients/[clientId]/enterprise/[action]/route'
import { GET as customers, POST as snapshotHealth } from '@/app/api/dashboard/weekly-reviews/route'
import { template } from '@/lib/integrations/weekly-review/contract'
import { calibratedForecast } from '@/lib/integrations/weekly-review/outlook'
import { exceptionSummary } from '@/lib/integrations/weekly-review/exceptions'
import { exampleReplay, exampleSuite, exampleSession, inspectSession, inspectSuite } from '@/lib/integrations/weekly-review/replay'
import { acceptanceExample, inspectAcceptance } from '@/lib/integrations/weekly-review/acceptance'
import { readEnterpriseArtifact, saveEnterpriseArtifact, decideEnterpriseArtifact } from '@/lib/enterprise/store'
import { offlineReview } from '@/lib/integrations/weekly-review/creative-max'
import { ids } from '../../__tests__/enterprise/fixture'
import { pastWork } from '../../__tests__/weekly-review/past-work'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import {signedExample} from './intake-fixture'
import origins from './fixtures/origin-examples.json'
import {addPilotReviewer} from '../../__tests__/weekly-review/peer-fixture'

const output = process.env.WEEKLY_UAT_WALKTHROUGH==='retest'
  ? 'artifacts/weekly-review-s30-uat/application' : 'artifacts/weekly-review-s30'
let browser: Browser
let css = '', js = ''
beforeAll(async () => {
  mkdirSync(output, { recursive: true })
  const bundle = await build({
    configFile: false, logLevel: 'error',
    resolve: { alias: { '@': resolve('.') } },
    define: { 'process.env.NODE_ENV': '"development"' },
    build: { write: false, lib: { entry: 'tests/weekly-review/client.tsx', name: 'WeeklyTest', formats: ['iife'] } },
  })
  for (const group of Array.isArray(bundle) ? bundle : [bundle]) {
    if (!('output' in group)) continue
    for (const item of group.output) {
      if (item.type === 'chunk') js = item.code
      else if (item.fileName.endsWith('.css')) css = String(item.source)
    }
  }
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--log-file=' + resolve(output, 'chromium.log')],
  })
})
beforeEach(async () => {
  const pg = await seed()
  await pg.exec('reset role')
  await pg.query("update clients set brand_name=case when id=$1 then 'Harbour Bags' else 'Trail Essentials' end where account_id=$2",
    [ids.client, ids.account])
  await pg.exec('set role aeo_app')
})
afterEach(async () => { await session.pg?.close() })
afterAll(async () => { await browser?.close() })

it('validates and exports names in the offline mapping worksheet',async()=>checkWorksheet(browser,output))

it.each(['en','zh-HK'])('monitors carried exceptions, personal reminders and expiry in %s',async lang=>{
  const t=(lang==='en'?en:zh).weeklyReview.inbox
  const peer=await addPilotReviewer()
  const {revision}=await (await call({op:'grant',revision:0,settings})).json()
  await call({op:'diagnose'})
  const diagnosticAt=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  const base={revision,diagnosticAt,runVersion:2,reviewVersion:1,validationVersion:1}
  await call({op:'decideSandbox',revision,diagnosticAt,runVersion:2,reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',validationVersion:0})
  const save=(validationVersion:number,pairCheck:string)=>call({...base,validationVersion,pairCheck,op:'recordPilotFollowup',
    expectedRevision:validationVersion-1,choice:{contractRevision:7,source:'fixture',actions:Array(6).fill('request'),
      ...(validationVersion===3?{renewalVersion:4}:{}),
      reviewUntil:new Date(Date.now()+3600000).toISOString()}})
  expect((await save(1,'a'.repeat(64))).status).toBe(200)
  session.user=peer
  expect((await call({...base,pairCheck:'a'.repeat(64),op:'recordPilotReview',expectedRevision:1,
    choice:{findings:['clear','mismatch','clear','clear','escalate','clear']}})).status).toBe(200)
  resetActor()
  expect((await call({...base,op:'validateSandbox'})).status).toBe(200)
  const pairCheck='b'.repeat(64)
  expect((await save(2,pairCheck)).status).toBe(200)
  const reserve=await addPilotReviewer('Standby')
  const assigned=await call({...base,pairCheck,validationVersion:2,op:'assignPilotReviewer',expectedRevision:2,
    choice:{assignee:peer,backup:reserve,assignmentVersion:0}})
  expect((await assigned.json()).history[0].prior.carried).toBe(true)
  session.user=peer
  const page=await browser.newPage({locale:lang,viewport:{width:1180,height:872}})
  const errors:string[]=[]
  const writes:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async handler=>{
    const req=handler.request(),url=new URL(req.url())
    if(url.origin!=='http://localhost'){errors.push('external request');return handler.abort()}
    if(req.method()==='POST' && url.pathname===path && req.postDataJSON().op==='managePilot'){
      const value=req.postDataJSON()
      if(Object.keys(value).sort().join(',')!=='expectedRevision,kind,op,revision,version') errors.push('unexpected fields')
      writes.push(value.kind)
      const response=await route(new Request(req.url(),{method:'POST',headers:req.headers(),body:req.postData()}))
      return handler.fulfill({status:response.status,contentType:'application/json',body:await response.text()})
    }
    if(req.method()!=='GET'){errors.push('unexpected write');return handler.abort()}
    if(url.pathname==='/app.js') return handler.fulfill({contentType:'text/javascript',body:js})
    if(url.pathname==='/app.css') return handler.fulfill({contentType:'text/css',body:css})
    if(url.pathname==='/api/dashboard/weekly-reviews'){
      const res=await customers(new Request(req.url()))
      const body=await res.text()
      if(url.searchParams.get('group')==='pilot' && /pairCheck|findings|assignee|digest|signature|ticket|packet/i.test(body)) errors.push('private data')
      return handler.fulfill({status:res.status,contentType:'application/json',body})
    }
    return handler.fulfill({contentType:'text/html',body:'<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'})
  })
  try{
    await page.goto('http://localhost/'+lang+'/dashboard')
    const box=page.getByTestId('pilot-reminders')
    const downloadSummary=async(name:string)=>{
      const [file]=await Promise.all([page.waitForEvent('download'),box.getByRole('button',{name:t.download}).click()])
      const raw=readFileSync(await file.path(),'utf8')
      expect(raw).not.toMatch(/clientId|reviewer|actor|accountId|Harbour Bags|Second manager|packet|digest|signature|pairCheck/i)
      const report=JSON.parse(raw)
      expect(report).toMatchObject({format:'weekly-pilot-operations.v1',pilot:'hold',humanSignoff:'pending',
        liveRelease:'blocked',vendorConnected:false,externalSpend:0})
      writeFileSync(output+'/operations-'+name+'-'+lang+'.json',raw)
      return report
    }
    const capture=async(name:string)=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
      expect(await box.innerText()).not.toContain('weeklyReview.')
      await box.screenshot({path:output+'/'+name+'-'+lang+'.png'})
    }
    await box.getByText(t.task.recheck,{exact:false}).waitFor()
    await box.getByText(t.carried.replace('{n}','2')).waitFor()
    await box.getByLabel(t.mine).check()
    await box.getByText(t.yours).waitFor()
    expect(await box.getByRole('listitem').count()).toBe(1)
    await capture('reminder-mine')
    expect(await downloadSummary('personal')).toMatchObject({scope:'mine',counts:{total:1,soon:1,open:2,covered:1,exposed:0}})
    await page.setViewportSize({width:375,height:812})
    await capture('reminder-mobile')
    await page.addScriptTag({content:axe.source})
    const audit=await box.evaluate(async el=>{
      const r=await (window as unknown as {axe:typeof axe}).axe.run(el,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
      return {violations:r.violations.map(v=>v.id),incomplete:r.incomplete.map(v=>v.id),passed:r.passes.length}
    })
    writeFileSync(output+'/axe-reminders-'+lang+'.json',JSON.stringify(audit))
    expect(audit.violations).toEqual([])
    await box.getByLabel(t.mine).uncheck()
    await box.getByText(t.yours).waitFor()
    await page.setViewportSize({width:1180,height:872})
    session.user=reserve
    await box.getByRole('button',{name:t.refresh}).click()
    await box.getByText(t.standby).waitFor()
    expect(await box.innerText()).not.toContain(t.task.recheck)
    expect(await box.innerText()).toContain(t.cover.covered)
    await capture('coverage-standby')
    session.user=peer
    const pg=session.pg!
    await pg.exec('reset role')
    await pg.query("update weekly_review_pilot_history set review_until=clock_timestamp()-interval '1 second' where account_id=$1 and client_id=$2 and grant_revision=$3 and version=2",[ids.account,ids.client,revision])
    await pg.exec('set role aeo_app')
    await box.getByRole('button',{name:t.refresh}).click()
    await box.getByText(t.task.renew,{exact:false}).waitFor()
    await capture('reminder-expired')
    expect(await downloadSummary('expired')).toMatchObject({scope:'account',priority:'claim',counts:{overdue:1,unowned:1}})
    await box.getByLabel(t.mine).check()
    await box.getByText(t.empty).waitFor()
    expect(writes).toEqual([])
    await box.getByLabel(t.mine).uncheck()
    const press=async(name:string)=>box.getByRole('button',{name,exact:true}).click()
    await press(t.take)
    await box.getByText(t.escalation.owned).waitFor()
    await capture('escalation-owned')
    await press(t.release)
    await box.getByText(t.escalation.unowned).waitFor()
    await press(t.take)
    await press(t.renew)
    await box.getByText(t.confirm).waitFor()
    await capture('renewal-confirm')
    await press(t.cancel)
    expect(writes).toEqual(['take','release','take'])
    await press(t.renew)
    await press(t.start)
    await box.getByText(t.task.renewing,{exact:false}).waitFor()
    await capture('renewal-started')
    expect(await downloadSummary('renewing')).toMatchObject({priority:'renewal',counts:{renewing:1,unowned:0}})
    await page.setViewportSize({width:375,height:812})
    await capture('renewal-mobile')
    expect(writes).toEqual(['take','release','take','renew'])
    expect(await box.getByRole('button',{name:t.release,exact:true}).count()).toBe(0)
    expect(session.tasks).toHaveLength(0)
    resetActor()
    expect((await call({...base,op:'validateSandbox',validationVersion:2})).status).toBe(200)
    expect((await save(3,'c'.repeat(64))).status).toBe(409)
    session.user=peer
    const replacement=await save(3,'c'.repeat(64))
    expect(replacement.status).toBe(200)
    const updated=await replacement.json()
    expect(updated.history[0]).toMatchObject({version:3,renewedFrom:2,assignment:null,review:null,prior:{version:1,carried:true}})
    expect(updated).toMatchObject({liveRelease:'blocked',humanSignoff:'pending',externalSpend:0})
    await press(t.refresh)
    await box.getByText(t.task.assign,{exact:false}).waitFor()
    await page.setViewportSize({width:1180,height:872})
    await capture('renewal-replacement')
    expect(await box.getByText(t.saved.renew).count()).toBe(0)
    expect(await downloadSummary('replacement')).toMatchObject({priority:'findings',counts:{renewing:0,overdue:0,open:2,exposed:1,covered:0}})
    expect(await box.getByRole('listitem').count()).toBe(1)
    expect(errors).toEqual([])
    console.log(lang,'reminders: two carried findings, one owner, cancelled then renewed, one replacement, no external calls')
  }finally{await page.close();resetActor()}
})

// Browser requests go straight to the real route functions with an isolated test session and PGlite.
// No web server, remote service, storage state or test login path is exposed.
it.each(['en','zh-HK'])('offline acceptance for keyboard, access changes and rollback in %s',lang=>exercise(lang,true))
it.each(['en','zh-HK'])('manages a grant and reviews a persisted draft in %s',lang=>exercise(lang,false))

// Open a second isolated browser context with a fresh manager read and no first-session state.
// Exercise the real panel and route again. Only read operations are accepted here.
async function verifyReopen(lang:string,props:object,expected:string){
  const t=(lang==='en'?en:zh).weeklyReview
  const page=await browser.newPage({viewport:{width:1100,height:940}})
  const errors:string[]=[]
  const seen:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async routeRequest=>{
    const req=routeRequest.request(),url=new URL(req.url())
    if(url.origin!=='http://localhost'){errors.push('external');return routeRequest.abort()}
    if(url.pathname==='/app.js') return routeRequest.fulfill({contentType:'text/javascript',body:js})
    if(url.pathname==='/app.css') return routeRequest.fulfill({contentType:'text/css',body:css})
    if(url.pathname==='/reopen') return routeRequest.fulfill({contentType:'text/html',body:
      '<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head>'+
      '<body><script id="reopen" type="application/json">'+JSON.stringify(props).replaceAll('<','\\u003c')+
      '</script><div id="root"></div><script src="/app.js"></script></body></html>'})
    if(url.pathname!==path || req.method()!=='POST' || req.postDataJSON().op!=='preparePilot'){
      errors.push('unexpected write');return routeRequest.abort()
    }
    const body=req.postData()!
    const {pairCheck,...metadata}=JSON.parse(body)
    if(pairCheck) seen.push(pairCheck)
    if(Object.keys(metadata).length!==6 || /ticket|digest|signature|capture-1|sha256|packet|local_start/i.test(body)) errors.push('raw data')
    const response=await route(new Request(req.url(),{method:'POST',headers:req.headers(),body}))
    return routeRequest.fulfill({status:response.status,contentType:'application/json',body:await response.text()})
  })
  const load=(label:string,name:string,suffix='')=>page.getByLabel(label,{exact:true}).setInputFiles({
    name:'input.json',mimeType:'application/json',buffer:Buffer.from(readFileSync(output+'/'+name+'.json','utf8')+suffix),
  })
  const capture=async(name:string,testId:string)=>{
    await page.getByTestId(testId).screenshot({path:output+'/'+name+'-'+lang+'.png'})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  }
  try{
    await page.goto('http://localhost/reopen')
    expect(await page.evaluate(()=>localStorage.length+sessionStorage.length)).toBe(0)
    await load(t.profilePick,'example-edited-profile')
    await page.getByText(t.profileLoaded).waitFor()
    await load(t.pilotCompare,'mapped-'+lang)
    await page.getByText(t.mappingStatus.matched).waitFor()
    await load(t.catalogueLoad,'catalogue-'+lang)
    await page.getByText(t.catalogueMatch).waitFor()
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:t.interopRun}).click()])
    await page.getByLabel(t.interopLoad).setInputFiles(await download.path())
    await page.getByText(t.pilotReview.runControls).waitFor()
    await page.getByRole('button',{name:t.drillRun}).click()
    await page.getByText(t.pilotReview.complete).waitFor()
    await load(t.intake.contract,'discovery-'+lang)
    await page.getByText(t.freshness.pair.required).waitFor()
    await load(t.intake.capture,'capture-'+lang,' ')
    await page.getByText(t.freshness.pair.different).waitFor()
    expect(seen.at(-1)).not.toBe(expected)
    await page.getByText(t.peer.next.match).waitFor()
    await capture('pair-mismatch','peer-review')
    await load(t.intake.capture,'capture-'+lang)
    await page.getByText(t.freshness.pair.matched).waitFor()
    expect(seen.at(-1)).toBe(expected)
    await load(t.assurance.pick,'origin-'+lang)
    await page.getByText(t.peer.next.handover).waitFor()
    await capture('pair-reopened','peer-review')
    await load(t.freshness.pick,'handover-'+lang)
    await page.getByText(t.freshness.result.current).waitFor()
    await capture('session-current','pilot-handover')
    // Simulate a tab returning after the evidence deadline, before throttled timers have run.
    const deadline=JSON.parse(readFileSync(output+'/handover-'+lang+'.json','utf8')).reviewUntil
    await page.clock.setFixedTime(new Date(deadline))
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText(t.pilotStale).waitFor()
    expect(await page.getByTestId('pilot-handover').count()).toBe(0)
    expect(errors).toEqual([])
    expect(await page.evaluate(()=>localStorage.length+sessionStorage.length)).toBe(0)
    console.log(lang,'isolated reviewer session rejected a one-byte change, matched the original pair, rechecked the export and invalidated it at expiry')
  }finally{await page.close()}
}

async function exercise(lang:string,acceptance:boolean) {
  resetActor()
  let { artifactId, hash } = await report()
  const loadSnapshot = async () => JSON.stringify((await readEnterpriseArtifact(scope, artifactId))!.payload).replaceAll('<', '\\u003c')
  let snapshot = await loadSnapshot()
  const t = (lang === 'en' ? en : zh).weeklyReview
  const page = await browser.newPage({ locale: lang, viewport: { width: 1200, height: 940 } })
  page.setDefaultTimeout(18000)
  const errors: string[] = []
  let posted = 0
  const onboardingBodies:string[]=[]
  const comparisonBodies:string[]=[]
  const pilotBodies:string[]=[]
  const historyBodies:string[]=[]
  const peerBodies:string[]=[]
  const assignments:string[]=[]
  let failSnapshot = false
  let failAnswers = false
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', async intercept => {
    const req = intercept.request(), url = new URL(req.url())
    if (url.origin !== 'http://localhost') {
      errors.push(url.origin)
      return intercept.abort()
    }
    if (url.pathname === path || url.pathname === '/api/dashboard/weekly-reviews') {
      if (failAnswers && url.searchParams.has('group') && url.pathname===path) {
        failAnswers=false
        return intercept.fulfill({status:503,contentType:'application/json',body:'{}'})
      }
      if (req.method() === 'POST') posted++
      if (req.method()==='POST' && req.postDataJSON()?.op==='prepareOnboarding') onboardingBodies.push(req.postData()!)
      if (req.method()==='POST' && req.postDataJSON()?.op==='prepareCompatibility') comparisonBodies.push(req.postData()!)
      if (req.method()==='POST' && req.postDataJSON()?.op==='preparePilot') pilotBodies.push(req.postData()!)
      if (req.method()==='POST' && req.postDataJSON()?.op==='recordPilotFollowup') historyBodies.push(req.postData()!)
      if (req.method()==='POST' && req.postDataJSON()?.op==='recordPilotReview') peerBodies.push(req.postData()!)
      if (req.method()==='POST' && req.postDataJSON()?.op==='assignPilotReviewer') assignments.push(req.postData()!)
      if (failSnapshot && url.pathname==='/api/dashboard/weekly-reviews' && req.method()==='POST') {
        failSnapshot=false
        return intercept.fulfill({ status:500,contentType:'application/json',body:'{}' })
      }
      const request = new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() })
      const response = url.pathname === path ? await route(request) :
        await (req.method() === 'POST' ? snapshotHealth : customers)(request)
      return intercept.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() })
    }
    if (url.pathname === '/app.js') return intercept.fulfill({ contentType: 'text/javascript', body: js })
    if (url.pathname === '/app.css') return intercept.fulfill({ contentType: 'text/css', body: css })
    if (!['/connections','/report','/' + lang + '/dashboard', '/' + lang + '/dashboard/' + ids.client + '/actions'].includes(url.pathname)) return intercept.abort()
    return intercept.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <link rel="stylesheet" href="/app.css"></head><body data-client-id="${ids.client}"
      ${url.pathname === '/report' ? 'data-artifact-id="' + artifactId + '" data-hash="' + hash + '"' : ''}>
      <script type="application/json" id="snapshot">${url.pathname === '/report' ? snapshot : 'null'}</script>
      <div id="root"></div><script src="/app.js"></script></body></html>` })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const screenshots=new Set<string>()
  const capture = async (name: string, panel = 'weekly-panel') => {
    expect(screenshots.has(name),name).toBe(false)
    screenshots.add(name)
    expect(await page.getByTestId(panel).innerText()).not.toContain('weeklyReview.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByTestId(panel).screenshot({ path: output + '/' + name + '-' + lang + '.png' })
  }
  const audit=async (view:string,selector:string)=>{
    await page.addScriptTag({content:axe.source})
    const result=await page.evaluate(async selector=>{
      const engine=(window as unknown as {axe:typeof axe}).axe
      const {passes,violations,incomplete}=await engine.run(selector,{
        runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},
      })
      return {passed:passes.map(row=>row.id),incomplete:incomplete.map(row=>row.id),
        violations:violations.map(row=>({id:row.id,impact:row.impact,targets:row.nodes.map(n=>n.target)}))}
    },selector)
    writeFileSync(output+'/axe-'+view+'-'+lang+'.json',JSON.stringify(result,null,2))
    expect(result.violations).toEqual([])
  }
  const openChecks=async()=>page.getByTestId('weekly-checks').locator('summary').first().click()
  try {
    await page.goto('http://localhost/connections')
    await page.getByLabel(t.pages).fill(pages.join('\n'))
    await page.getByLabel(t.consent).check()
    await button(t.save).click()
    await button(t.revoke).waitFor()
    if (acceptance) {
      await page.setViewportSize({width:320,height:780})
      const panel=page.getByTestId('weekly-panel')
      const initial=posted
      await button(t.revoke).focus()
      await page.keyboard.press('Enter')
      expect(posted).toBe(initial)
      const confirm=page.getByTestId('permission-confirm')
      await confirm.waitFor()
      expect(await confirm.evaluate(el=>el.contains(document.activeElement))).toBe(true)
      await capture('revoke-confirm','permission-confirm')
      await page.keyboard.press('Escape')
      expect(await button(t.revoke).evaluate(el=>el===document.activeElement)).toBe(true)
      await button(t.renew).click()
      await confirm.getByRole('button').first().click()
      expect(posted).toBe(initial)
      await capture('permission-mobile')
      await audit('permission','[data-testid="weekly-panel"]')
      const refresh=async()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')))
      session.user=editor
      await refresh()
      await panel.getByText(t.manager).waitFor()
      expect(await button(t.revoke).count()).toBe(0)
      expect(await page.getByLabel(t.pages).isDisabled()).toBe(true)
      await capture('permission-readonly')
      session.user=ids.manager
      await refresh()
      await button(t.revoke).waitFor()
      await button(t.renew).click()
      const grant=await (await call()).json()
      expect((await call({op:'grant',revision:grant.revision,settings:grant.settings})).ok).toBe(true)
      await confirm.getByRole('button').last().click()
      await panel.getByRole('alert').waitFor()
      await capture('permission-conflict')
      await button(t.refresh).click()
      await button(t.revoke).waitFor()
      const release={artifactId,hash,revision:grant.revision+1}
      await call({op:'request',...release})
      await session.tasks.shift()!()
      session.user=ids.admin
      await page.goto('http://localhost/report')
      await button(t.accept).waitFor()
      await button(t.answers).focus()
      failAnswers=true
      await page.keyboard.press('Space')
      const answers=page.getByTestId('weekly-answers')
      await answers.getByText(t.answerLoadFailed).waitFor()
      expect(await answers.getByText(t.answerUnavailable).count()).toBe(0)
      await capture('answers-retry','weekly-answers')
      for (let tab=0;tab<4;tab++) await page.keyboard.press('Tab')
      expect(await button(t.retryAnswers).evaluate(el=>el===document.activeElement)).toBe(true)
      await page.keyboard.press('Enter')
      await answers.getByText(/lightweight/).first().waitFor()
      await capture('answers-narrow','weekly-answers')
      await audit('draft','[data-testid="weekly-panel"]')
      session.user=null
      await refresh()
      await panel.getByRole('alert').waitFor()
      expect(await answers.count()).toBe(0)
      expect(await button(t.accept).count()).toBe(0)
      await capture('access-lost')
      session.user=ids.admin
      await button(t.refresh).click()
      await button(t.accept).waitFor()
      process.env.FEATURE_WEEKLY_REVIEW='0'
      await refresh()
      await panel.getByRole('alert').waitFor()
      expect(await button(t.accept).count()).toBe(0)
      expect(await page.getByTestId('executive-report-body').isVisible()).toBe(true)
      process.env.FEATURE_WEEKLY_REVIEW='1'
      await button(t.refresh).click()
      await button(t.accept).waitFor()
      expect(await (await call(undefined,{artifactId,hash})).json()).toMatchObject({status:'draft'})
      session.user=ids.manager
      await page.goto('http://localhost/'+lang+'/dashboard/'+ids.client+'/actions')
      await page.getByTestId('weekly-monitor').locator('dl').first().waitFor()
      await audit('monitor','[data-testid="weekly-monitor"]')
      await page.goto('http://localhost/'+lang+'/dashboard')
      await page.getByText('Harbour Bags',{exact:true}).first().waitFor()
      await audit('portfolio','[data-testid="weekly-customers"]')
      expect(errors).toEqual([])
      return
    }
    await openChecks()
    await button(t.checkAgain).click()
    await page.getByText(t.checks.ready).waitFor()
    await button(t.reviewRelease).click()
    await page.getByText(t.releasePending).waitFor()
    expect(await button(t.sandboxRun).count()).toBe(0)
    await capture('release-incomplete','weekly-release')
    await button(t.diagnose).click()
    await page.getByText(/MCP 2025-06-18/).waitFor()
    await page.reload()
    await openChecks()
    await page.getByText(t.guards.replace('{passed}', '3')).waitFor()
    await page.getByText(t.rehearsal.replace('{passed}','8').replace('{total}','8')).waitFor()
    const beforeReceipt = posted
    const [file] = await Promise.all([page.waitForEvent('download'),button(t.readinessReceipt).click()])
    const receipt = JSON.parse(readFileSync(await file.path(),'utf8'))
    expect(receipt).toEqual({ format:'weekly-readiness.v1',mode:'offline',liveVerified:false,externalSpend:0,
      protocol:'2025-06-18',checkedAt:expect.any(String),status:'ready',actions:{passed:4,total:4},
      guards:{passed:3,total:3},recovery:{passed:8,total:8} })
    expect(posted).toBe(beforeReceipt)
    writeFileSync(output + '/readiness-' + lang + '.json',JSON.stringify(receipt,null,2))
    await capture('permissions')
    await button(t.reviewRelease).click()
    await page.getByText(t.releasePassed).waitFor()
    await page.getByText(t.releaseBlocked).waitFor()
    const [releaseFile]=await Promise.all([page.waitForEvent('download'),button(t.releaseSave).click()])
    const releaseText=readFileSync(await releaseFile.path(),'utf8')
    const releaseReport=JSON.parse(releaseText)
    expect(releaseReport).toMatchObject({format:'weekly-release-review.v1',offlinePassed:true,
      liveRelease:'blocked',externalSpend:0,liveVerified:false})
    expect(Object.values(releaseReport.checks)).toEqual(Array(8).fill(true))
    expect(releaseText).not.toContain(ids.client)
    writeFileSync(output+'/release-review-'+lang+'.json',releaseText)
    await capture('release','weekly-release')
    const beforeSandbox=posted
    await button(t.sandboxRun).click()
    await page.getByText(t.sandboxPassed).waitFor()
    const [sandboxFile]=await Promise.all([page.waitForEvent('download'),button(t.sandboxSave).click()])
    const sandboxText=readFileSync(await sandboxFile.path(),'utf8')
    const sandbox=JSON.parse(sandboxText)
    expect(sandbox).toMatchObject({passed:true,mode:'in-process',submissions:2,reads:4,negotiations:6,
      vendorConnected:false,externalSpend:0,liveRelease:'blocked'})
    expect(Object.values(sandbox.checks)).toEqual(Array(8).fill(true))
    expect(sandboxText).not.toMatch(/clientId|accountId|receipt|reference|http/i)
    expect(posted).toBe(beforeSandbox+1)
    writeFileSync(output+'/sandbox-'+lang+'.json',sandboxText)
    await capture('sandbox','weekly-sandbox')
    await page.setViewportSize({width:375,height:812})
    await capture('sandbox-mobile','weekly-sandbox')
    await page.setViewportSize({width:1200,height:940})
    expect(await button(t.acceptLocal).isDisabled()).toBe(true)
    const decisionPanel=page.getByTestId('local-acceptance')
    const beforeReturn=posted
    await button(t.returnLocal).click()
    expect(posted).toBe(beforeReturn)
    await button(t.saveVerdict).click()
    await decisionPanel.getByText(t.localVerdict.return,{exact:true}).waitFor()
    await capture('sandbox-returned','local-acceptance')
    expect(await button(t.onboardDownload).count()).toBe(0)
    await button(t.sandboxRun).click()
    await page.getByText(t.runsRepeated).waitFor()
    await page.getByText(t.verdictStale).waitFor()
    await page.reload()
    await openChecks()
    await page.getByText(t.runsRepeated).waitFor()
    expect(await page.getByTestId('sandbox-history').locator('li').count()).toBe(2)
    expect(await button(t.runsDownload).count()).toBe(0)
    await button(t.reviewRelease).click()
    const [historyFile]=await Promise.all([page.waitForEvent('download'),button(t.runsDownload).click()])
    const historyText=readFileSync(await historyFile.path(),'utf8')
    expect(JSON.parse(historyText)).toMatchObject({format:'weekly-sandbox-history.v1',repeated:true,
      liveRelease:'blocked',externalSpend:0,vendorConnected:false,liveVerified:false,
      runs:[{version:2,passed:true},{version:1,passed:true}]})
    expect(historyText).not.toMatch(/accountId|actor|receipt|reference|clientId|http/i)
    writeFileSync(output+'/sandbox-history-'+lang+'.json',historyText)
    await capture('sandbox-history','sandbox-history')
    const beforeAccept=posted
    await button(t.acceptLocal).click()
    await capture('acceptance-confirm','local-acceptance')
    expect(posted).toBe(beforeAccept)
    await button(t.saveVerdict).click()
    await button(t.downloadVerdict).waitFor()
    expect(posted).toBe(beforeAccept+1)
    await page.reload()
    await openChecks()
    expect(await decisionPanel.getByRole('status').innerText()).toBe(t.localVerdict.accept)
    expect(await button(t.downloadVerdict).count()).toBe(0)
    await button(t.reviewRelease).click()
    const [verdictDownload]=await Promise.all([page.waitForEvent('download'),button(t.downloadVerdict).click()])
    const decisionText=readFileSync(await verdictDownload.path(),'utf8')
    expect(JSON.parse(decisionText)).toMatchObject({format:'weekly-local-acceptance.v1',decision:'accept',version:2,runVersion:2,
      mode:'in-process',vendorConnected:false,liveVerified:false,liveRelease:'blocked',externalSpend:0})
    expect(decisionText).not.toMatch(/reviewer|Manager|clientId|accountId|actor|receipt|reference|http/i)
    writeFileSync(output+'/local-acceptance-'+lang+'.json',decisionText)
    await capture('accepted','local-acceptance')
    await page.setViewportSize({width:375,height:812})
    await capture('accepted-mobile','local-acceptance')
    await page.setViewportSize({width:1200,height:940})
    const [kitDownload]=await Promise.all([page.waitForEvent('download'),button(t.onboardDownload).click()])
    const kitText=readFileSync(await kitDownload.path(),'utf8')
    expect(JSON.parse(kitText)).toMatchObject({mode:'offline',liveRelease:'blocked',vendorConnected:false,externalSpend:0})
    expect(kitText).not.toContain(ids.client)
    writeFileSync(output+'/onboarding-'+lang+'.json',kitText)
    const verifyKit=(value:string)=>page.getByLabel(t.onboardCheck).setInputFiles({
      name:'offline-onboarding.json',mimeType:'application/json',buffer:Buffer.from(value),
    })
    await verifyKit(kitText.replace('budget-exceeded','private-onboarding-test'))
    await page.getByText(t.onboardStatus.recovery).waitFor()
    await capture('onboarding-rejected','sandbox-onboarding')
    await verifyKit(kitText)
    await page.getByText(t.onboardStatus.matched).waitFor()
    const [kitResult]=await Promise.all([page.waitForEvent('download'),button(t.onboardSave).click()])
    const result=readFileSync(await kitResult.path(),'utf8')
    writeFileSync(output+'/onboarding-result-'+lang+'.json',result)
    expect(JSON.parse(result)).toMatchObject({passed:true,status:'matched',liveRelease:'blocked',externalSpend:0})
    expect(onboardingBodies).toHaveLength(3)
    for (const body of onboardingBodies) expect(Object.keys(JSON.parse(body)).sort()).toEqual(
      ['diagnosticAt','op','reviewVersion','revision','runVersion'])
    await capture('onboarding','sandbox-onboarding')
    await button(t.validationRun).click()
    await page.getByText(t.validationPassed).waitFor()
    const [validationDownload]=await Promise.all([page.waitForEvent('download'),button(t.validationExport).click()])
    const validation=readFileSync(await validationDownload.path(),'utf8')
    expect(JSON.parse(validation)).toMatchObject({mode:'offline',passed:true,version:1,liveRelease:'blocked',externalSpend:0,
      vendorConnected:false,liveVerified:false,checks:{isolation:true,expiry:true,catalogue:true}})
    expect(validation).not.toMatch(/accountId|clientId|packetId|actor|reference|http/i)
    writeFileSync(output+'/validation-'+lang+'.json',validation)
    await capture('sandbox-checks','sandbox-validation')
    await page.setViewportSize({width:375,height:812})
    await capture('sandbox-checks-mobile','sandbox-validation')
    await page.setViewportSize({width:1200,height:940})
    const [compatFile]=await Promise.all([page.waitForEvent('download'),button(t.compatSample).click()])
    const compatText=readFileSync(await compatFile.path(),'utf8')
    const compareExport=(text:string)=>page.getByLabel(t.compatCompare).setInputFiles({
      name:'candidate.json',mimeType:'application/json',buffer:Buffer.from(text),
    })
    await compareExport(compatText.replaceAll('sample-run-1','example-1'))
    await page.getByText(t.compatStatus.mismatch).waitFor()
    await capture('compatibility-rejected','sandbox-compatibility')
    expect(await page.getByTestId('weekly-pilot').count()).toBe(0)
    expect(await page.getByTestId('sandbox-conformance').count()).toBe(0)
    await compareExport(compatText.replaceAll('sample-run-1','private-local-receipt'))
    await page.getByText(t.compatStatus.compatible).waitFor()
    const [compatReceipt]=await Promise.all([page.waitForEvent('download'),button(t.compatExport).click()])
    const proof=readFileSync(await compatReceipt.path(),'utf8')
    expect(JSON.parse(proof)).toMatchObject({passed:true,counts:{actions:4,connections:3,recovery:8},
      vendorConnected:false,liveVerified:false,liveRelease:'blocked',externalSpend:0})
    expect(proof).not.toMatch(/private-local-receipt|packet|reference|clientId|accountId|actor|http/i)
    expect(comparisonBodies).toHaveLength(3)
    for (const body of comparisonBodies) expect(Object.keys(JSON.parse(body)).sort()).toEqual(
      ['diagnosticAt','op','reviewVersion','revision','runVersion','validationVersion'])
    writeFileSync(output+'/compatibility-'+lang+'.json',proof)
    await capture('compatibility','sandbox-compatibility')
    const [conformanceFile]=await Promise.all([page.waitForEvent('download'),button(t.conformanceExport).click()])
    const conformance=readFileSync(await conformanceFile.path(),'utf8')
    expect(JSON.parse(conformance)).toMatchObject({passed:true,mode:'offline',vendorConnected:false,
      liveRelease:'blocked',liveVerified:false,externalSpend:0})
    expect(Object.values(JSON.parse(conformance).checks)).toEqual(Array(8).fill(true))
    expect(conformance).not.toMatch(/private-local-receipt|reference|clientId|accountId|actor|http/i)
    writeFileSync(output+'/conformance-'+lang+'.json',conformance)
    await capture('conformance','sandbox-conformance')
    await page.setViewportSize({width:375,height:812})
    await capture('compatibility-mobile','sandbox-compatibility')
    await capture('conformance-mobile','sandbox-conformance')
    await page.setViewportSize({width:1200,height:940})
    {
      const pilot=page.getByTestId('weekly-pilot')
      await pilot.getByText(t.pilotHold).waitFor()
      expect(await button(t.pilotExport).count()).toBe(0)
      const pilotFile=async(name:string)=>{
        const [file]=await Promise.all([page.waitForEvent('download'),button(name).click()])
        return readFileSync(await file.path(),'utf8')
      }
      const loadPilot=(name:string,text:string)=>page.getByLabel(name).setInputFiles({
        name:'mapping.json',mimeType:'application/json',buffer:Buffer.from(text),
      })
      const mapping=await pilotFile(t.profileTemplate)
      writeFileSync(output+'/profile-'+lang+'.json',mapping)
      await loadPilot(t.profilePick,mapping.replace('sample_status','sample_start'))
      await pilot.getByRole('alert').waitFor()
      expect(await button(t.pilotSample).isDisabled()).toBe(true)
      await capture('mapping-rejected','weekly-pilot')
      const edited=mapping.replace('sample_start','local_start').replace('mentions','local_mention_count')
      await loadPilot(t.profilePick,edited)
      await pilot.getByText(t.profileLoaded).click()
      expect(await pilot.innerText()).toContain('local_mention_count')
      await capture('mapping','pilot-aliases')
      await pilot.getByText(t.profileLoaded).click()
      const mappedText=await pilotFile(t.pilotSample)
      const kit=JSON.parse(mappedText)
      expect(kit.packet.contract.tools[0].name).toBe('local_start')
      expect(kit.packet.session.connections[0].call.request.params.arguments)
        .toEqual({local_mention_count:18,labelled:30,unlabelled:2,sample_size:32,population:32})
      expect(mappedText).not.toMatch(/accountId|clientId|actorId|example\.com|https?:/i)
      writeFileSync(output+'/mapped-'+lang+'.json',mappedText)
      kit.packet.session.connections[1].catalogue.response.result.nextCursor='private-catalogue'
      await loadPilot(t.pilotCompare,JSON.stringify(kit))
      await pilot.getByText(t.mappingStatus.reconnect).waitFor()
      await capture('pilot-drift','weekly-pilot')
      const rejected=JSON.parse(await pilotFile(t.pilotExport))
      expect(rejected).toMatchObject({localReview:'fixMapping',pilot:'hold',mapping:{status:'reconnect',passed:false}})
      await loadPilot(t.pilotCompare,mappedText.replaceAll('sample-run-1','handoff-reference'))
      await pilot.getByText(t.mappingStatus.matched).waitFor()
      expect(JSON.parse(await pilotFile(t.pilotExport))).toMatchObject({localReview:'checkContract',pilot:'hold'})
      const catalogue=await pilotFile(t.catalogueDownload)
      writeFileSync(output+'/catalogue-'+lang+'.json',catalogue)
      const changed=JSON.parse(catalogue)
      changed.tools[0].inputSchema.additionalProperties=true
      changed.tools[1].outputSchema.oneOf[1].properties.proposal.properties.step.enum.pop()
      await loadPilot(t.catalogueLoad,JSON.stringify(changed))
      await pilot.getByText(t.schemaIssue.submitInput).waitFor()
      await pilot.getByText(t.schemaIssue.readOutput).waitFor()
      expect(await button(t.interopRun).count()).toBe(0)
      await capture('schema-drift','catalogue-review')
      const driftReport=JSON.parse(await pilotFile(t.verificationExport))
      expect(driftReport).toMatchObject({passed:false,findings:[
        {boundary:'submitInput',field:'root',rule:'closed'},
        {boundary:'readOutput',field:'complete.result.action',rule:'values'},
      ]})
      writeFileSync(output+'/contract-drift-'+lang+'.json',JSON.stringify(driftReport,null,2))
      await loadPilot(t.catalogueLoad,catalogue)
      await pilot.getByText(t.catalogueMatch).waitFor()
      await capture('schema-match','catalogue-review')
      const verification=await pilotFile(t.verificationExport)
      expect(JSON.parse(verification)).toMatchObject({format:'weekly-contract-verification.v1',passed:true,
        pilot:'hold',humanSignoff:'pending',vendorContractVerified:false,origin:'unverified',findings:[]})
      expect(verification).not.toMatch(/local_start|local_mention_count|ticket|packet|clientId|accountId|https?:/i)
      writeFileSync(output+'/contract-verification-'+lang+'.json',verification)
      const exchange=await pilotFile(t.interopRun)
      writeFileSync(output+'/exchange-'+lang+'.json',exchange)
      expect(exchange).not.toMatch(/accountId|clientId|actorId|example\.com|https?:/i)
      const swapped=JSON.parse(exchange)
      expect(swapped.sessions.map((s:{calls:unknown[]})=>s.calls.length)).toEqual([4,2])
      const [second,first]=swapped.sessions[1].calls
      second.response.result.structuredContent.proposal=first.response.result.structuredContent.proposal
      await loadPilot(t.interopLoad,JSON.stringify(swapped))
      await pilot.getByText(t.interopStatus.isolation).waitFor()
      await capture('crossed-jobs','interop-review')
      const failedTrace=JSON.parse(await pilotFile(t.pilotExport))
      expect(failedTrace).toMatchObject({localReview:'compareTrace',pilot:'hold',
        interoperability:{replay:{status:'isolation',passed:false}}})
      await loadPilot(t.interopLoad,exchange.replaceAll('sample-a','private-trace-id'))
      await pilot.getByText(t.pilotReview.runControls).waitFor()
      const pending=JSON.parse(await pilotFile(t.pilotExport))
      expect(pending).toMatchObject({pilot:'hold',controlledTest:{status:'pending',passed:[]}})
      await capture('controls-pending','pilot-controls')
      await button(t.drillRun).click()
      await pilot.getByText(t.drillStatus.passed).waitFor()
      await pilot.getByText(t.pilotReview.complete).waitFor()
      await capture('controls-passed','pilot-controls')
      await capture('resumed-jobs','interop-review')
      const readiness=await pilotFile(t.pilotExport)
      expect(JSON.parse(readiness)).toMatchObject({format:'weekly-pilot-readiness.v3',catalogue:{passed:true,issues:[]},
        controlledTest:{status:'passed',mode:'local-playback',jobsPerTrial:1,submissionLimit:1,readLimit:2,spendLimit:0,missing:[]},
        interoperability:{fileOrigin:'unverified',local:{passed:true,submissions:2,reads:4},replay:{passed:true,connections:2}}})
      expect(JSON.parse(readiness).controlledTest.passed).toHaveLength(8)
      expect(readiness).not.toMatch(/private-trace-id|sample-a|sample-b|exchangeId|ticket|sandbox-connection/i)
      expect(JSON.parse(readiness)).toMatchObject({pilot:'hold',humanSignoff:'pending',vendorContractVerified:false,
        sandboxVerified:false,vendorConnected:false,liveVerified:false,liveRelease:'blocked',externalSpend:0,
        mapping:{passed:true,actions:4,controls:8,extraHolds:3,recovery:8},queueClear:true,localReview:'complete'})
      expect(readiness).not.toMatch(/local_start|local_mention_count|handoff-reference|private-catalogue|packet|accountId|clientId|https?:/i)
      writeFileSync(output+'/pilot-readiness-'+lang+'.json',readiness)
      const delivery=signedExample(true)
      const discovery=pilot.getByTestId('intake')
      const register=pilot.getByTestId('governance')
      await discovery.getByText(t.intake.state.contract).waitFor()
      expect(await page.getByLabel(t.intake.capture).count()).toBe(0)
      await loadPilot(t.intake.contract,delivery.contract)
      await discovery.getByText(t.intake.state.capture).waitFor()
      await loadPilot(t.intake.capture,JSON.stringify({...delivery.capture,revision:8}))
      await discovery.getByText(t.intake.issue.binding).waitFor()
      await capture('intake-mismatch','intake')
      const badIntake=JSON.parse(await pilotFile(t.intake.export))
      expect(badIntake).toMatchObject({pilot:'hold',review:{status:'capture',capture:{status:'binding'}}})
      const rawCapture=JSON.stringify(delivery.capture,null,2)
      await loadPilot(t.intake.capture,rawCapture)
      await discovery.getByText(t.intake.state.fixtureOnly).waitFor()
      const a=t.assurance
      await loadPilot(a.pick,JSON.stringify(origins.default7))
      await discovery.getByText(a.origin.pair).waitFor()
      await capture('origin-rejected','origin')
      await loadPilot(a.pick,JSON.stringify(origins.edited7))
      await discovery.getByText(a.origin.example).waitFor()
      await capture('origin-verified','origin')
      await capture('intake-match','intake')
      expect(await register.getByRole('combobox').count()).toBe(6)
      await register.getByLabel(t.pilotGate.sandboxAccess).selectOption('correct')
      await register.getByLabel(t.pilotGate.operations).selectOption('escalate')
      await capture('governance','governance')
      const follow=await pilotFile(t.intake.export)
      const checkedRegister=JSON.parse(follow)
      expect(checkedRegister).toMatchObject({format:'weekly-pilot-governance.v1',pilot:'hold',humanSignoff:'pending',
        languages:{en:'pending','zh-HK':'pending'},externalSpend:0,escalations:1,vendorConnected:false,
        liveRelease:'blocked',review:{status:'fixtureOnly',contract:{pages:2,revision:7},
          capture:{frames:22,submissions:2,sessions:2,reads:4},origin:'unverified'}})
      expect(checkedRegister.rows.map((row:{followUp:string})=>row.followUp))
        .toEqual(['request','correct','request','request','escalate','request'])
      expect(checkedRegister.rows.every((row:{decision:string})=>row.decision==='pending')).toBe(true)
      expect(follow).not.toMatch(/local_start|local_mention_count|capture-1|page-2|ticket|clientId|accountId|packet|digest|sha256/i)
      writeFileSync(output+'/governance-'+lang+'.json',follow)
      writeFileSync(output+'/discovery-'+lang+'.json',delivery.contract)
      writeFileSync(output+'/capture-'+lang+'.json',rawCapture)
      writeFileSync(output+'/origin-'+lang+'.json',JSON.stringify(origins.edited7,null,2))
      const records=pilot.getByTestId('pilot-history')
      const exercise=pilot.getByTestId('pilot-acceptance')
      const peer=await addPilotReviewer()
      const backup=await addPilotReviewer('Third manager')
      await button(a.save).click()
      await records.locator('summary').first().waitFor()
      expect(await button(a.save).isDisabled()).toBe(true)
      const held=JSON.parse(await pilotFile(a.export))
      expect(held.outstanding).toEqual(['followUps'])
      expect(held.history).toHaveLength(1)
      const panel=pilot.getByTestId('peer-review')
      const handover=pilot.getByTestId('pilot-handover')
      const assignReviewer=async()=>{
        await panel.getByTestId('reviewer-workload').getByRole('button',{name:t.assignment.select.replace('{name}','Second manager')}).click()
        expect(await panel.getByLabel(t.assignment.reviewer,{exact:true}).inputValue()).toBe(peer)
        await panel.getByLabel(t.cover.backup,{exact:true}).selectOption(backup)
        await button(t.assignment.assign).click()
        await button(t.assignment.release).waitFor()
      }
      const changeReviewer=async(user:string)=>{
        session.user=user
        await button(t.peer.refresh).click()
        await page.locator('[data-testid="weekly-pilot"][aria-busy="false"]').waitFor()
      }
      const assess=async(findings:string[])=>{
        const selects=panel.getByRole('combobox')
        await selects.first().waitFor()
        expect(await selects.count()).toBe(6)
        expect(await button(t.peer.record).isDisabled()).toBe(true)
        for(const [i,value] of findings.entries()) await selects.nth(i).selectOption(value)
        const rechecks=panel.getByRole('checkbox')
        if(await rechecks.count()){
          expect(await rechecks.count()).toBe(2)
          await rechecks.first().check()
          expect(await button(t.peer.record).isDisabled()).toBe(true)
          await capture('recheck-required','peer-review')
          await rechecks.last().check()
          await selects.nth(1).selectOption('missing')
          expect(await rechecks.first().isChecked()).toBe(false)
          await selects.nth(1).selectOption('clear')
          await rechecks.first().check()
          await capture('recheck-confirmed','peer-review')
        }
        expect(await button(t.peer.record).isEnabled()).toBe(true)
      }
      await panel.getByText(t.peer.separation).waitFor()
      expect(await button(t.peer.record).count()).toBe(0)
      await capture('peer-author','peer-review')
      await assignReviewer()
      await capture('assigned-reviewer','pilot-assignment')
      await panel.getByTestId('reviewer-workload').getByText(t.assignment.current).waitFor()
      await panel.getByTestId('reviewer-workload').getByRole('button',{name:t.assignment.select.replace('{name}','Third manager')}).waitFor()
      await capture('reviewer-balance','reviewer-workload')
      await button(t.assignment.release).click()
      await panel.getByText(t.assignment.open).waitFor()
      await assignReviewer()
      await changeReviewer(backup)
      await panel.getByText(t.cover.mine).waitFor()
      expect(await button(t.peer.record).count()).toBe(0)
      await capture('standby-role','peer-review')
      await changeReviewer(peer)
      await panel.getByText(t.assignment.mine).waitFor()
      await assess(['clear','mismatch','clear','clear','escalate','clear'])
      expect(await panel.locator('select').nth(1).locator('[value="clear"]').isDisabled()).toBe(true)
      await capture('peer-findings','peer-review')
      await audit('peer-review','[data-testid="peer-review"]')
      await button(t.peer.record).click()
      await handover.getByText(t.peer.next.correct).waitFor()
      await capture('handover-exceptions','pilot-handover')
      const blocked=await pilotFile(t.peer.download)
      const firstCheck=JSON.parse(blocked)
      expect(firstCheck).toMatchObject({status:'blocked',next:'correct',independent:'returned',acceptance:'held',
        exceptions:[{gate:'sandboxAccess',finding:'mismatch'},{gate:'operations',finding:'escalate'}]})
      writeFileSync(output+'/handover-blocked-'+lang+'.json',blocked)
      await changeReviewer(ids.manager)
      await register.getByLabel(t.pilotGate.sandboxAccess).selectOption('request')
      await register.getByLabel(t.pilotGate.operations).selectOption('request')
      await button(a.save).click()
      await exercise.getByText(a.result.complete).waitFor()
      await panel.getByText(t.peer.separation).waitFor()
      await handover.getByText(t.peer.next.independent).waitFor()
      expect(await handover.getByTestId('peer-exceptions').count()).toBe(1)
      await capture('handover-recheck','pilot-handover')
      await assignReviewer()
      await changeReviewer(peer)
      await assess(Array(6).fill('clear'))
      await button(t.peer.record).click()
      await handover.getByText(t.peer.next.handover).waitFor()
      await changeReviewer(ids.manager)
      await panel.getByText(t.peer.status.checked).waitFor()
      await capture('peer-complete','peer-review')
      await capture('handover-prepared','pilot-handover')
      const packet=await pilotFile(t.peer.download)
      const finalCheck=JSON.parse(packet)
      expect(finalCheck).toMatchObject({format:'weekly-pilot-handover.v2',status:'prepared',next:'handover',pair:'matched',
        rechecks:[{gate:'sandboxAccess',fromVersion:1,status:'resolved'},{gate:'operations',fromVersion:1,status:'resolved'}],
        independent:'checked',acceptance:'held',pilot:'hold',liveRelease:'blocked',vendorConnected:false,
        languages:{en:'pending','zh-HK':'pending'},humanSignoff:'pending',externalSpend:0,exceptions:[],
        reviews:[{version:2,state:'checked'},{version:1,state:'returned'}]})
      expect(finalCheck.pending).toHaveLength(6)
      expect(finalCheck.assignment).toEqual({version:1,state:'assigned',backup:'available'})
      expect(packet).not.toContain('Third manager')
      expect(packet).not.toContain('Second manager')
      expect(packet).not.toMatch(/author_id|reviewer_id|accountId|clientId|sha256|digest|signature|packet|capture-1|local_start/i)
      expect(packet).not.toContain(peer)
      writeFileSync(output+'/handover-'+lang+'.json',packet)
      await loadPilot(t.freshness.pick,blocked)
      await handover.getByText(t.freshness.result.changed).waitFor()
      await capture('handover-superseded','freshness')
      await loadPilot(t.freshness.pick,packet)
      await handover.getByText(t.freshness.result.current).waitFor()
      await capture('handover-current','freshness')
      const savedMetadata=JSON.parse(pilotBodies[0])
      session.user=peer
      try {
        const fresh=await call(savedMetadata)
        expect(fresh.status).toBe(200)
        const {binding}=await fresh.json()
        await verifyReopen(lang,{clientId:ids.client,revision:savedMetadata.revision,
          diagnosticAt:savedMetadata.diagnosticAt,binding},JSON.parse(historyBodies[1]).pairCheck)
      } finally {session.user=ids.manager}
      await records.locator('summary').nth(1).click()
      await capture('followup-history','pilot-history')
      await capture('local-acceptance-checks','pilot-acceptance')
      const assessment=await pilotFile(a.export)
      const result=JSON.parse(assessment)
      expect(result).toMatchObject({format:'weekly-pilot-acceptance.v1',exercise:'complete',acceptance:'held',
        provenance:{status:'example'},outstanding:[],humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},
        vendorContractVerified:false,sandboxVerified:false,liveRelease:'blocked',pilot:'hold',externalSpend:0})
      expect(result.history.map((item:{version:number})=>item.version)).toEqual([2,1])
      expect(assessment).not.toMatch(/digest|signature|ticket|packet|accountId|clientId|sha256|capture-1|local_start/i)
      writeFileSync(output+'/pilot-acceptance-'+lang+'.json',assessment)
      await capture('pilot','weekly-pilot')
      await page.setViewportSize({width:375,height:812})
      await capture('history-mobile','pilot-history')
      await capture('handover-mobile','pilot-handover')
      await capture('acceptance-mobile','pilot-acceptance')
      await capture('governance-mobile','governance')
      await capture('intake-mobile','intake')
      await capture('pilot-mobile','weekly-pilot')
      await capture('resumed-mobile','interop-review')
      await capture('controls-mobile','pilot-controls')
      await audit('pilot','[data-testid="weekly-pilot"]')
      await page.setViewportSize({width:1200,height:940})
      await loadPilot(a.compare,delivery.contract+' ')
      await discovery.getByText(a.comparison.conflict).waitFor()
      expect(await button(a.adopt).count()).toBe(0)
      await capture('revision-conflict','revision')
      await button(a.dismiss).click()
      await exercise.getByText(a.result.complete).waitFor()
      await loadPilot(a.compare,signedExample(true,8).contract)
      await discovery.getByText(a.comparison.newer).waitFor()
      await capture('revision-next','revision')
      await button(a.adopt).click()
      await discovery.getByText(t.intake.state.capture).waitFor()
      expect(await page.getByLabel(a.pick).count()).toBe(0)
      await exercise.getByText(a.result.incomplete).waitFor()
      expect(await records.locator('summary').count()).toBe(2)
      await button(t.intake.clear).click()
      await loadPilot(t.intake.contract,'{"unknown":"private-entry"}')
      await discovery.getByText(t.intake.issue.format).waitFor()
      expect(await discovery.innerText()).not.toContain('private-entry')
      expect(await register.getByLabel(t.pilotGate.operations).inputValue()).toBe('request')
      expect(await page.getByLabel(t.intake.capture).count()).toBe(0)
      await button(t.intake.clear).click()
      await discovery.getByText(t.intake.state.contract).waitFor()
      await loadPilot(t.catalogueLoad,catalogue)
      await pilot.getByText(t.pilotReview.runExchange).waitFor()
      expect(await pilot.getByTestId('pilot-controls').count()).toBe(0)
      expect(await pilot.getByTestId('interop-review').getByText(t.interopStatus.missing).count()).toBe(2)
      await button(t.profileReset).click()
      expect(await button(t.pilotExport).count()).toBe(0)
      expect(await pilot.getByTestId('governance').count()).toBe(0)
      expect(pilotBodies).toHaveLength(41)
      expect(assignments.map(raw=>JSON.parse(raw).choice.assignmentVersion)).toEqual([0,1,2,0])
      for(const raw of assignments){
        const assignment=JSON.parse(raw).choice
        expect(Object.keys(assignment).sort()).toEqual(assignment.assignee?
          ['assignee','assignmentVersion','backup']:['assignee','assignmentVersion'])
        if(assignment.assignee) expect(assignment.backup).toBe(backup)
        expect(raw).not.toMatch(/digest|signature|ticket|packet|accountId|clientId|sha256|capture-1|local_start/i)
      }
      expect(peerBodies).toHaveLength(2)
      for(const [i,body] of peerBodies.entries()){
        const parsed=JSON.parse(body)
        expect(Object.keys(parsed.choice).sort()).toEqual(i?['assignmentVersion','findings','recheck']:['assignmentVersion','findings'])
        expect(parsed.choice.assignmentVersion).toBe(i?1:3)
        if(i) expect(parsed.choice.recheck).toEqual({version:1,indices:[1,4]})
        expect(parsed.pairCheck).toBe(JSON.parse(historyBodies[i]).pairCheck)
        expect(parsed.expectedRevision).toBe(i+1)
        expect(body).not.toMatch(/actorId|reviewerId|digest|signature|ticket|packet|accountId|clientId|sha256|capture-1|local_start/i)
      }
      const pg=session.pg!
      await pg.exec('reset role')
      await pg.query("select enterprise_set_role($1,$2,$3,'viewer',1,$4,'End reviewer fixture')",
        [ids.account,ids.manager,peer,randomUUID()])
      await pg.query("select enterprise_set_role($1,$2,$3,'viewer',1,$4,'End backup fixture')",
        [ids.account,ids.manager,backup,randomUUID()])
      await pg.exec('set role aeo_app')
      expect(historyBodies).toHaveLength(2)
      for(const value of historyBodies){
        expect(JSON.parse(value).pairCheck).toMatch(/^[a-f0-9]{64}$/)
        expect(Object.keys(JSON.parse(value).choice).sort()).toEqual(['actions','contractRevision','reviewUntil','source'])
        expect(value).not.toMatch(/digest|signature|ticket|packet|accountId|clientId|sha256|capture-1|local_start/i)
      }
      for(const value of pilotBodies){
        const {pairCheck,...metadata}=JSON.parse(value)
        if(pairCheck) expect(pairCheck).toMatch(/^[a-f0-9]{64}$/)
        expect(Object.keys(metadata).sort()).toEqual(['diagnosticAt','op','reviewVersion','revision','runVersion','validationVersion'])
      }
    }
    await page.getByText(t.contractReview).click()
    const beforeFile = posted
    const compare = async (value: object) => page.getByLabel(t.contractPick).setInputFiles({
      name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
    })
    await compare({ ...template, maxUnits: 1 })
    await page.getByText(t.contractResult.allowance).waitFor()
    await compare(template)
    await page.getByText(t.contractResult.matched).waitFor()
    expect(posted).toBe(beforeFile)
    await capture('contract')
    await page.getByText(t.replayTitle).click()
    const replay = (value: object) => page.getByLabel(t.replayPick).setInputFiles({
      name: 'local-transcript.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
    })
    const mismatched = structuredClone(exampleReplay)
    mismatched.exchanges[1].response.id = 99
    await replay(mismatched)
    await page.getByText(t.replayResult.id).waitFor()
    await replay(exampleReplay)
    await page.getByText(t.replayResult.matched).waitFor()
    expect(posted).toBe(beforeFile)
    await capture('replay')
    await page.getByText(t.suiteTitle).click()
    const inspect = (value: object) => page.getByLabel(t.suiteFile).setInputFiles({
      name: 'scenarios.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
    })
    const bad = structuredClone(exampleSuite)
    bad.cases[0].transcript.exchanges[0].response.id = 98
    await inspect(bad)
    await page.getByText(t.suiteFail).waitFor()
    await inspect(exampleSuite)
    await page.getByText(t.suitePass).waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), button(t.suiteReceipt).click()])
    expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual(inspectSuite(JSON.stringify(exampleSuite)))
    expect(posted).toBe(beforeFile)
    await capture('suite', 'weekly-suite')
    await page.getByText(t.sessionTitle).click()
    const replaySession = (sample: object) => page.getByLabel(t.sessionPick).setInputFiles({
      name:'session.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample)),
    })
    const changed = structuredClone(exampleSession)
    Object.assign(changed.connections[1].catalogue.response.result,{ nextCursor:'private-value' })
    await replaySession(changed)
    await page.getByText(t.sessionResult.catalogue).waitFor()
    expect(await page.getByTestId('weekly-session').innerText()).not.toContain('private-value')
    await capture('session-drift','weekly-session')
    await replaySession(exampleSession)
    await page.getByText(t.sessionResult.matched).waitFor()
    const [sessionFile] = await Promise.all([page.waitForEvent('download'),button(t.sessionSave).click()])
    const sessionResult = JSON.parse(readFileSync(await sessionFile.path(),'utf8'))
    expect(sessionResult).toEqual(inspectSession(JSON.stringify(exampleSession)))
    writeFileSync(output+'/session-result-'+lang+'.json',JSON.stringify(sessionResult,null,2))
    expect(posted).toBe(beforeFile)
    await capture('session','weekly-session')
    await page.getByText(t.acceptanceTitle).click()
    const [sampleFile] = await Promise.all([page.waitForEvent('download'),button(t.acceptanceExample).click()])
    const sampleText=readFileSync(await sampleFile.path(),'utf8')
    expect(JSON.parse(sampleText)).toEqual(acceptanceExample())
    writeFileSync(output+'/recovery-cases.json',sampleText)
    const uploadCases = (value: string) => page.getByLabel(t.acceptanceFile).setInputFiles({
      name:'recovery.json',mimeType:'application/json',buffer:Buffer.from(value),
    })
    await uploadCases(sampleText.replace('budget-exceeded','private-value'))
    await page.getByText(t.acceptanceFail).waitFor()
    expect(await page.getByTestId('weekly-acceptance').innerText()).not.toContain('private-value')
    await capture('acceptance-failure','weekly-acceptance')
    await uploadCases(sampleText)
    await page.getByText(t.acceptancePass).waitFor()
    const [verdict] = await Promise.all([page.waitForEvent('download'),button(t.acceptanceReceipt).click()])
    const resultText=readFileSync(await verdict.path(),'utf8')
    expect(JSON.parse(resultText)).toEqual(inspectAcceptance(sampleText))
    writeFileSync(output+'/acceptance-result-'+lang+'.json',resultText)
    expect(posted).toBe(beforeFile)
    await capture('acceptance','weekly-acceptance')
    await page.goto('http://localhost/report')
    await button(t.ready).click()
    await page.getByText(t.status.queued).waitFor()
    await page.goto('about:blank')
    await session.tasks.shift()!()
    session.user = ids.admin
    await page.goto('http://localhost/report')
    await button(t.accept).waitFor()
    expect(await page.getByRole('link', { name: t.evidence }).getAttribute('href')).toBe('#weekly-evidence')
    await capture('draft')
    await button(t.answers).click()
    const answers = page.getByTestId('weekly-answers')
    await answers.getByText(/lightweight/).first().waitFor()
    await capture('answers')
    await button(t.next).click()
    await answers.getByText(lang === 'en' ? '2 of 2' : '第 2 頁，共 2 頁').waitFor()
    await button(t.unknownLabel + ' · 2').click()
    await answers.getByText(/not enough information/).first().waitFor()
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('unknown-mobile')
    await page.setViewportSize({ width: 1200, height: 940 })
    await button(t.answers).click()
    await page.getByRole('link', { name: t.evidence }).click()
    expect(await page.locator('#weekly-evidence').innerText()).toContain('60%')
    expect(page.url()).toContain('#weekly-evidence')
    for (const decision of ['return','dismiss','accept'] as const) {
      await button(t[decision]).click()
      await page.getByText(t.result[decision], { exact: true }).last().waitFor()
      await page.reload()
      await page.getByText(t.history).waitFor()
      expect(await page.locator('ol li').first().textContent()).toContain(t.result[decision])
    }
    expect(await page.locator('ol li').count()).toBe(3)
    await capture('history')
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('mobile')
    await page.emulateMedia({ media: 'print' })
    expect(await page.getByTestId('weekly-panel').isVisible()).toBe(false)
    expect(await page.getByTestId('executive-report-body').isVisible()).toBe(true)
    await page.emulateMedia({ media: 'screen' })
    session.user = ids.manager
    await page.setViewportSize({ width: 1080, height: 920 })
    await page.goto('http://localhost/report')
    await button(t.createWork).waitFor()
    await capture('handoff')
    await button(t.createWork).click()
    const workLink = await page.getByRole('link', { name: t.openWork }).getAttribute('href')
    const currentItem = page.locator('#' + workLink!.split('#')[1])
    const grant = await (await call()).json()
    // A second independent fixture snapshot has no classifiable answers. The
    // resulting evidence check should precede the normal unmentioned-answer task.
    const sample = JSON.parse(snapshot)
    sample.visibility = { ...sample.visibility, classified: 0, answerPresence: null, unknown: sample.visibility.observations }
    const additional = await saveEnterpriseArtifact(scope, ids.manager, 'executive_report', sample)
    await decideEnterpriseArtifact(scope, ids.admin, { artifactId: additional.id, decision: 'approved',
      reason: 'Approved fixture', requestId: randomUUID() })
    const spare = { artifactId: additional.id, hash: additional.content_hash, revision: grant.revision }
    await call({ ...spare, op: 'request' })
    await session.tasks.shift()!()
    session.user = ids.admin
    await call({ ...spare, op: 'decide', decision: 'accept', version: 1 })
    session.user = ids.manager
    await call({ ...spare, op: 'createWork', version: 2 })
    await page.getByRole('link', { name: t.openWork }).click()
    await page.getByLabel(t.autoEnable).check()
    await page.getByLabel(t.reminderDays).selectOption('3')
    await button(t.policySave).click()
    await page.getByText(t.policySaved).waitFor()
    await page.reload()
    await button(t.policySave).waitFor()
    expect(await page.getByLabel(t.autoEnable).isChecked()).toBe(true)
    expect(await page.getByLabel(t.reminderDays).inputValue()).toBe('3')
    await button(t.changeLimit).click()
    const limit = page.getByLabel(t.capacityLabel.replace('{name}', 'Alex Chan'))
    await limit.fill('1')
    await limit.locator('..').getByRole('button', { name: t.saveLimit }).click()
    await page.getByText(t.limitSaved).waitFor()
    await capture('capacity', 'weekly-monitor')
    await button(t.cancel).click()
    await page.reload()
    await page.getByText(t.capacityUsed.replace('{open}', '0').replace('{limit}', '1')).waitFor()
    await capture('balance', 'weekly-monitor')
    await page.getByLabel(t.responseTarget).selectOption('8')
    await button(t.saveTarget).click()
    await page.getByText(t.targetSaved).waitFor()
    const raise = page.getByTestId('weekly-ranking').locator('li').last().getByRole('button', { name: t.vote.raise })
    await raise.click()
    await page.getByText(t.voteSaved).waitFor()
    await page.reload()
    expect(await raise.getAttribute('aria-pressed')).toBe('true')
    expect(await page.getByTestId('weekly-ranking').locator('li').first().innerText()).toContain(t.rankReason.classification)
    await capture('ranking', 'weekly-ranking')
    const profile=page.getByTestId('rank-policy')
    const beforePolicy=posted
    await profile.locator('summary').click()
    await page.getByLabel(t.optimiseLabel).selectOption('reduced')
    await page.getByLabel(t.trialLabel).selectOption('7')
    await button(t.optimiseReview).click()
    await capture('policy-preview','rank-policy')
    expect(posted).toBe(beforePolicy)
    await button(t.optimiseConfirm).click()
    await page.getByText(t.optimiseSaved).waitFor()
    await page.reload()
    await profile.locator('summary').click()
    expect(await page.getByLabel(t.optimiseLabel).inputValue()).toBe('reduced')
    await capture('policy-versions','policy-history')
    await capture('trial-active','rank-policy')
    await button(t.policyReuse.replace('{n}','0')).click()
    expect(await page.getByLabel(t.optimiseLabel).inputValue()).toBe('standard')
    const beforeTrial=posted
    await button(t.trialRestore).click()
    expect(await button(t.trialConfirm).isDisabled()).toBe(true)
    await page.getByLabel(t.decisionReason).selectOption('continuity')
    await capture('decision-reason','policy-trial')
    await capture('trial-restore','policy-trial')
    await capture('trial-empty','trial-results')
    expect(posted).toBe(beforeTrial)
    await button(t.trialConfirm).click()
    await page.getByText(t.optimiseSaved).waitFor()
    await page.reload()
    await profile.locator('summary').click()
    expect(await page.getByLabel(t.optimiseLabel).inputValue()).toBe('standard')
    expect(await page.getByTestId('policy-history').locator('li').count()).toBe(3)
    expect(await page.getByTestId('policy-history').innerText()).toContain(t.decisionWhy.continuity)
    expect(await page.getByTestId('policy-history').getByTestId('trial-results').innerText()).toContain(t.trialSignal.limited)
    await capture('policy-restored','policy-history')
    await page.setViewportSize({width:375,height:812})
    await capture('policy-mobile','rank-policy')
    await page.setViewportSize({width:1080,height:920})
    await profile.locator('summary').click()
    const beforeStability = posted
    await page.getByText(t.sensitivityTitle).click()
    expect(await page.getByTestId('ranking-sensitivity').innerText()).toContain(t.positionUnchanged)
    await capture('reliability','weekly-ranking')
    expect(posted).toBe(beforeStability)
    await page.getByText(t.sensitivityTitle).click()
    await page.getByText(t.slotSuggestions).click()
    await page.getByLabel(t.windowFrom).selectOption('2')
    await page.getByLabel(t.windowUntil).selectOption('6')
    await page.getByLabel(t.weekends).check()
    expect(await button(t.useSuggestion).count()).toBe(2)
    await capture('suggestions', 'weekly-suggestions')
    const beforeBooking = posted
    await page.getByTestId('compare-schedules').getByText(t.earliest,{exact:true}).click()
    expect(await page.getByLabel(t.slotStrategy).inputValue()).toBe('earliest')
    await capture('schedule-comparison','compare-schedules')
    await page.getByLabel(t.slotStrategy).selectOption('compact')
    const times = await page.getByTestId('weekly-suggestions').locator('ul time').allInnerTexts()
    const usage=page.getByTestId('weekly-utilisation')
    await usage.locator('summary').filter({hasText:'Manager'}).click()
    expect(await usage.locator('time:visible').count()).toBe(7)
    expect(await usage.innerText()).toContain(t.utilPreview+' 2')
    await capture('utilisation-preview','weekly-suggestions')
    await capture('compact','weekly-suggestions')
    await button(t.reviewSlots.replace('{count}','2')).click()
    await capture('batch-review','weekly-suggestions')
    expect(posted).toBe(beforeBooking)
    await button(t.confirmSlots.replace('{count}','2')).click()
    await page.getByText(t.batchBooked).waitFor()
    expect(posted).toBe(beforeBooking+1)
    await page.reload()
    await page.getByTestId('weekly-schedule').waitFor()
    expect(await page.getByTestId('weekly-schedule').locator('time').allInnerTexts()).toEqual([...times].sort())
    await capture('batch-booked','weekly-schedule')
    await page.getByTestId('weekly-suggestions').locator('summary').first().click()
    await page.getByLabel(t.weekends).check()
    await usage.locator('summary').filter({hasText:'Manager'}).click()
    expect(await usage.innerText()).toContain(t.utilBooked+' 2 /')
    await capture('utilisation','weekly-suggestions')
    await page.getByText(t.forecastTitle, { exact: true }).click()
    await page.getByLabel(t.forecastExtra).selectOption('1')
    await page.getByText(t.forecastExcess.replace('{count}','3'), { exact: true }).first().waitFor()
    await capture('forecast', 'weekly-forecast')
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('forecast-mobile', 'weekly-forecast')
    await capture('ranking-mobile', 'weekly-ranking')
    await page.setViewportSize({ width: 1080, height: 920 })
    await page.getByText(t.forecastTitle, { exact: true }).click()
    await currentItem.getByRole('button', { name: t.reviewTransfer }).click()
    expect(await page.getByLabel(t.assignedTo).inputValue()).toBe(editor)
    const due = new Date(Date.now()+3*86400000).toISOString().slice(0,10)
    await page.getByLabel(t.deadline).fill(due)
    await capture('assignment', 'weekly-monitor')
    await button(t.savePlan).click()
    await currentItem.getByText(t.changes).waitFor()
    session.user = ids.admin
    await call({ ...spare, op: 'decide', decision: 'dismiss', version: 2 })
    session.user = ids.manager
    await page.reload()
    await page.getByText(t.changes).click()
    await button(t.myWork).click()
    await page.getByText(t.noMine).waitFor()
    session.user = editor
    await page.reload()
    await button(t.myWork).click()
    const requestsBefore = posted
    await page.getByText(t.slotSuggestions).click()
    await page.getByLabel(t.weekends).check()
    await page.setViewportSize({ width:375, height:812 })
    await capture('suggestions-mobile','weekly-suggestions')
    await page.setViewportSize({ width:1080, height:920 })
    const proposed = await page.getByTestId('weekly-suggestions').locator('ul time').innerText()
    expect(posted).toBe(requestsBefore)
    await button(t.useSuggestion).click()
    await page.getByTestId('weekly-schedule').getByText(proposed).waitFor()
    await page.reload()
    await page.getByTestId('weekly-schedule').getByText(proposed).waitFor()
    await button(t.releaseSlot).click()
    await button(t.addSlot).click()
    await page.getByLabel(t.slotDate).fill(due)
    await page.getByLabel(t.slotTime).selectOption('09:00')
    await button(t.saveSlot).click()
    await button(t.moveSlot).click()
    expect(await page.getByLabel(t.slotTime).locator('option', { hasText: '09:00' }).getAttribute('disabled')).toBe('')
    await page.getByLabel(t.slotTime).selectOption('09:30')
    await button(t.saveSlot).click()
    await currentItem.getByText(due + ' 09:30 UTC').waitFor()
    await page.reload()
    await page.getByTestId('weekly-schedule').getByText(due + ' 09:30 UTC').waitFor()
    await capture('schedule', 'weekly-monitor')
    await button(t.escalateWork).click()
    await page.getByText(t.queueNotice.requested, { exact: true }).waitFor()
    expect(await button(t.acknowledgeWork).count()).toBe(0)
    session.user = ids.manager
    await page.reload()
    await button(t.acknowledgeWork).waitFor()
    await page.getByText(t.changes).click()
    expect(await currentItem.locator('details').innerText()).toContain(t.assignmentEvent.escalated.replace('{actor}', 'Alex Chan'))
    await capture('escalation', 'weekly-monitor')
    await session.pg!.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,week_start,
      health,open_count,overdue,escalations,exceptions,unmeasured,blocked,actor_id,automatic)
      select $1,$2,$3,date_trunc('week',now() at time zone 'UTC')::date-i*7,
        case when i=1 then 'watch' when i=2 then 'clear' else 'attention' end,i,case when i=3 then 1 else 0 end,
        0,case when i=3 then 1 else 0 end,0,0,$4,true from generate_series(1,3) i`,
      [ids.account,ids.client,grant.revision,ids.manager])
    await page.getByRole('link', { name: t.viewCustomers }).click()
    await page.getByRole('link', { name: t.openQueue }).waitFor()
    const advice=page.getByTestId('recovery-advice')
    await advice.getByText(t.adviceStep.escalations).waitFor()
    expect(await advice.getByRole('link',{name:t.adviceInspect}).getAttribute('href')).toContain('#weekly-monitor')
    await capture('advice','recovery-advice')
    await button(t.actionBegin).click()
    await button(t.trackedActions+' 1').click()
    await page.getByText('Trail Essentials').waitFor({state:'hidden'})
    await button(t.actionComplete).waitFor()
    await capture('action-open','weekly-customers')
    await page.reload()
    await button(t.actionComplete).waitFor()
    await advice.getByRole('link',{name:t.adviceCustomer}).click()
    expect(page.url()).toContain('#recovery-'+ids.client)
    failSnapshot=true
    await button(t.healthSave).click()
    await page.getByTestId('weekly-customers').getByRole('alert').waitFor()
    await button(t.refresh).click()
    await button(t.healthSave).click()
    await page.getByRole('status').first().waitFor()
    await button(t.healthSave).click()
    await page.getByText(t.healthUnchanged).waitFor()
    await page.getByText(t.healthHistory, { exact: false }).click()
    expect(await page.locator('details').filter({hasText:t.healthHistory}).innerText()).toContain(t.healthDirection.worsening)
    await button(t.startRecovery).click()
    await button(t.checkRecovery).waitFor()
    await button(t.portfolioGroup.active + ' 1').click()
    await page.getByText('Trail Essentials').waitFor({ state:'hidden' })
    const selectPlan = page.getByLabel(t.selectPlan.replace('{name}', 'Harbour Bags'))
    await selectPlan.check()
    await capture('portfolio', 'weekly-customers')
    const batch = button(t.checkSelected.replace('{count}', '1'))
    await batch.click()
    await page.getByText(t.batchReport.replace('{saved}','0').replace('{stale}','1').replace('{failed}','0')).waitFor()
    await capture('customers', 'weekly-customers')
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('customers-mobile', 'weekly-customers')
    await page.setViewportSize({ width: 1080, height: 920 })
    await page.getByRole('link', { name: t.openQueue }).click()
    await button(t.acknowledgeWork).click()
    await page.getByText(t.queueNotice.acknowledged, { exact: true }).waitFor()
    await button(t.startWork).click()
    await button(t.completeWork).waitFor()
    await page.reload()
    await button(t.completeWork).waitFor()
    await capture('queue', 'weekly-monitor')
    await button(t.completeWork).click()
    await button(t.measureWork).click()
    expect(await page.getByTestId('weekly-schedule').count()).toBe(0)
    await page.getByText(t.notReady).waitFor()
    await page.getByRole('link', { name: t.viewCustomers }).click()
    const beforeClose=posted
    await button(t.actionComplete).click()
    await capture('action-review','recovery-actions')
    expect(posted).toBe(beforeClose)
    await button(t.actionSave).click()
    await button(t.trackedActions+' 0').waitFor()
    await page.reload()
    await page.getByTestId('recovery-actions').getByText(t.actionSignal.replace('{initial}','1').replace('{now}','0'),{exact:false}).waitFor()
    await capture('action-history','recovery-actions')
    await page.getByTestId('action-outcomes').locator('summary').click()
    await capture('action-outcomes','action-outcomes')
    await capture('action-durability','action-durability')
    await button(t.checkRecovery).waitFor()
    await selectPlan.check()
    await batch.click()
    await page.getByText(t.batchReport.replace('{saved}','1').replace('{stale}','0').replace('{failed}','0')).waitFor()
    await page.getByText(t.recoveryDone.split('{date}')[0]).waitFor()
    await page.getByText(t.recoveryMeasure.withinWeek).waitFor()
    expect(await page.getByTestId('durability').getByText(t.durable.pending,{ exact:true }).count()).toBe(3)
    expect(await page.getByTestId('customer-recovery').innerText()).toContain('1 → 0')
    await capture('recovery-outcomes','recovery-outcomes')
    expect(await page.getByTestId('durability').innerText()).toContain(t.dayMark.replace('{days}','21'))
    await page.setViewportSize({width:375,height:812})
    await capture('durability-mobile','recovery-outcomes')
    await page.setViewportSize({width:1080,height:920})
    await capture('recovered', 'weekly-customers')
    await page.getByLabel(t.leadLabel).selectOption('120')
    await button(t.takeFollowup).click()
    await page.getByText(t.followupSaved).waitFor()
    await button(t.myFollowups+' 1').click()
    await page.getByText('Trail Essentials').waitFor({state:'hidden'})
    await capture('my-followups','weekly-customers')
    await page.reload()
    await button(t.leaveFollowup).waitFor()
    expect(await page.getByLabel(t.leadLabel).inputValue()).toBe('120')
    await page.setViewportSize({width:375,height:812})
    await capture('followup-mobile','customer-recovery')
    await page.setViewportSize({width:1080,height:920})
    // Move the existing observations before the recovered episode to open its first follow-up window.
    const db=session.pg!
    await db.exec('reset role')
    await db.query(`update weekly_review_health_history set week_start=week_start-35,
      captured_at=(week_start-35)::timestamp at time zone 'UTC' where account_id=$1 and client_id=$2`,[ids.account,ids.client])
    await db.query(`update weekly_review_recovery_events set recorded_at=now()-
      case when kind='started' then interval '9 days' else interval '8 days' end
      where account_id=$1 and client_id=$2 and grant_revision=$3`,[ids.account,ids.client,grant.revision])
    await db.exec('set role aeo_app')
    await page.reload()
    await button(t.watchTitle+' 1').click()
    await page.getByText('Trail Essentials').waitFor({state:'hidden'})
    await page.getByText(t.watchReason.due).waitFor()
    await advice.getByText(t.adviceStep.checkpoint).waitFor()
    await capture('advice-due','recovery-advice')
    await capture('watch','weekly-customers')
    await button(t.saveCheckpoint.replace('{days}','7')).click()
    await page.getByText(t.checkpointSaved).waitFor()
    await button(t.watchTitle+' 0').waitFor()
    await page.reload()
    await button(t.watchTitle+' 0').waitFor()
    expect(await page.getByTestId('durability').getByText(t.durable.sustained,{exact:true}).first().locator('..').innerText()).toContain('1')
    await capture('checkpoint','weekly-customers')
    // Advance the fixture to a closed day-seven observation with an early owner.
    await db.exec('reset role')
    const params=[ids.account,ids.client,grant.revision]
    await db.query(`update weekly_review_recovery_actions set recorded_at=recorded_at-interval '16 days'
      where account_id=$1 and client_id=$2 and grant_revision=$3`,params)
    await db.query(`update weekly_review_recovery_events set recorded_at=recorded_at-interval '8 days'
      where account_id=$1 and client_id=$2 and grant_revision=$3`,params)
    await db.query(`update weekly_review_followup_events set recorded_at=now()-interval '15 days'
      where account_id=$1 and client_id=$2 and grant_revision=$3`,params)
    await db.query(`update weekly_review_health_history set captured_at=now()-interval '8 days',
      week_start=date_trunc('week',(now()-interval '8 days') at time zone 'UTC')::date
      where account_id=$1 and client_id=$2 and grant_revision=$3 and captured_at>now()-interval '1 day'`,params)
    await db.exec('set role aeo_app')
    await page.reload()
    await page.getByText(t.cohortTitle).click()
    const effectiveness=page.getByTestId('recovery-effectiveness')
    await effectiveness.getByText(t.cohortOwned,{exact:true}).waitFor()
    expect(await effectiveness.innerText()).toContain('1 / 1')
    await capture('effectiveness-groups','recovery-outcomes')
    await page.getByText(t.causeTitle).click()
    expect(await page.getByTestId('recovery-causes').innerText()).toContain(t.escalations)
    await capture('cause-analysis','recovery-outcomes')
    await page.getByTestId('action-outcomes').locator('summary').click()
    expect(await page.getByTestId('action-durability').innerText()).toContain(
      t.durableDay.replace('{days}','14').replace('{total}','1').replace('{held}','1'))
    await capture('action-followup','action-durability')
    expect(await page.getByTestId('customer-improvements').innerText()).toContain(t.improvementThrough.replace('{days}','14'))
    await capture('signal-progress','customer-improvements')
    await button(t.outcomeFilter.lasting+' 0').click()
    await page.getByText(t.noMatches).waitFor()
    const past = await pastWork(grant.revision, true)
    await page.goto('about:blank')
    session.user = ids.admin
    const later = await report(null)
    const approval = await approve(new Request('http://localhost/decision', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artifactId: later.artifactId,
        decision: 'approved', reason: 'Reviewed', requestId: randomUUID() }) }),
    { params: Promise.resolve({ clientId: ids.client, action: 'decision' }) })
    expect(approval.status).toBe(200)
    await session.tasks.shift()!()
    session.user = ids.manager
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    const series = page.locator('#weekly-' + past)
    await series.getByText(t.weekRecorded, { exact: false }).waitFor()
    await series.getByRole('cell', { name: t.pp.replace('{value}', '+10'), exact: true }).waitFor()
    await page.reload()
    await page.getByText(t.outcome, { exact: true }).waitFor()
    expect(await page.locator('table').innerText()).toContain('+10')
    const weeks = series.locator('button[aria-pressed]')
    expect(await weeks.count()).toBe(3)
    await weeks.nth(1).click()
    expect(await page.locator('table').innerText()).toContain('14 / 30')
    await weeks.last().click()
    expect(await page.locator('table').innerText()).toContain('18 / 30')
    await page.getByText(t.effectTitle).waitFor()
    expect(await page.getByTestId('weekly-effectiveness').innerText()).toContain(t.effectState.higher)
    await capture('effectiveness', 'weekly-effectiveness')
    await capture('outcomes', 'weekly-monitor')
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('outcomes-mobile', 'weekly-monitor')
    await page.emulateMedia({ media: 'print' })
    expect(await page.getByTestId('weekly-monitor').isVisible()).toBe(false)
    await page.emulateMedia({ media: 'screen' })
    const second = await report()
    artifactId = second.artifactId
    hash = second.hash
    snapshot = await loadSnapshot()
    await page.goto('http://localhost/report')
    await button(t.ready).click()
    await page.getByText(t.status.queued).waitFor()
    const read = vi.spyOn(offlineReview!, 'read').mockImplementationOnce(async reference => ({ reference, status: 'unknown' }))
    await session.pg!.query("update weekly_reviews set updated_at=now()-interval '70 seconds' where artifact_id=$1",[artifactId])
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    await page.getByText(t.risk.delay).waitFor()
    await capture('early-warning','weekly-prevention')
    expect(read).not.toHaveBeenCalled()
    await session.tasks.shift()!()
    await page.goto('http://localhost/report')
    await button(t.checkReceipt).waitFor()
    await capture('recovery')
    await session.pg!.exec('reset role')
    await session.pg!.query("update weekly_review_response_targets set recorded_at=now()-interval '9 hours' where account_id=$1 and client_id=$2",
      [ids.account,ids.client])
    await session.pg!.query("update weekly_reviews set updated_at=now()-interval '7 hours' where artifact_id=$1",[artifactId])
    await session.pg!.exec('set role aeo_app')
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    const openJob = page.getByRole('link', { name: t.openJob })
    await openJob.waitFor()
    await page.getByText(t.caseTarget.replace('{hours}','8'), { exact:false }).waitFor()
    expect(await openJob.getAttribute('href')).toContain(artifactId)
    await page.getByRole('link',{name:t.reviewCases}).click()
    expect(page.url()).toContain('#weekly-exceptions')
    await capture('prevention','weekly-prevention')
    await capture('deadlines','weekly-demand')
    await button(t.takeException).click()
    await button(t.releaseException).waitFor()
    expect(await page.getByTestId('weekly-prevention').count()).toBe(0)
    await page.reload()
    await button(t.releaseException).waitFor()
    await page.getByText(t.exceptionHistory).click()
    expect(await page.getByText(t.takenBy.replace('{name}', 'Manager'), { exact: false }).count()).toBe(1)
    await capture('attention', 'weekly-monitor')
    await button(t.releaseException).click()
    await button(t.takeException).waitFor()
    await page.goto('http://localhost/report')
    await button(t.checkReceipt).click()
    await button(t.answers).waitFor()
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[0]).toEqual(read.mock.calls[1])
    read.mockRestore()
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    const summary = page.getByTestId('weekly-response')
    await summary.waitFor()
    expect(await page.getByLabel(t.responseTarget).inputValue()).toBe('8')
    await summary.getByText(t.caseGroup.reconcile).waitFor()
    expect(await summary.getByText(t.responseVerified).locator('..').locator('dd').innerText()).toBe('1')
    await capture('response', 'weekly-response')
    await seedHistory(grant.revision,past)
    await page.reload()
    const trend = page.getByTestId('weekly-trend')
    await trend.getByText(t.claimTrend).waitFor()
    expect(await trend.locator('li').count()).toBe(4)
    expect(await trend.innerText()).toContain('1 / 3')
    expect(await page.getByTestId('weekly-accuracy').innerText()).toContain('1 / 1')
    await page.getByTestId('weekly-confidence').getByText(t.confidenceState.uncertain).waitFor()
    await page.getByTestId('ranking-gains').locator('summary').click()
    expect(await page.getByTestId('ranking-gains').locator('summary').innerText()).not.toContain('100')
    expect(await page.getByTestId('ranking-gains').innerText()).toContain(t.gainWeek.replace('{matched}','1').replace('{gained}','1').replace('{lost}','0'))
    await capture('gains-mobile','rank-validation')
    expect(await page.getByTestId('rank-validation').innerText()).toContain('1 / 1')
    await capture('validation-mobile','rank-validation')
    expect(await page.getByTestId('ranking-repeat').getByText(t.repeatState.consistent,{exact:true})
      .locator('..').locator('dd').innerText()).toBe('1')
    const beforeDemand=posted
    await page.getByLabel(t.demandCapacity).fill('1')
    const methodPanel=page.getByTestId('adaptive-forecast')
    await methodPanel.waitFor()
    const estimate=Number((await page.getByTestId('weekly-demand').locator('strong').first().innerText()).match(/\d+/)?.[0])
    expect(estimate).toBeGreaterThan(1)
    await page.getByText(t.demandShortfall.replace('{n}',String(estimate-1))).waitFor()
    await capture('adaptive-mobile','adaptive-forecast')
    await page.getByText(t.forecastValidation).click()
    await page.getByText(t.errorMetric.mae,{exact:true}).waitFor()
    await capture('forecast-validation-mobile','forecast-validation')
    await capture('demand-mobile','weekly-demand')
    expect(posted).toBe(beforeDemand)
    await capture('trend','weekly-response')
    await capture('accuracy','weekly-accuracy')
    await page.setViewportSize({ width:1080, height:920 })
    await capture('trend-desktop','weekly-response')
    await capture('accuracy-desktop','weekly-accuracy')
    await capture('demand','weekly-demand')
    await capture('forecast-validation','forecast-validation')
    await capture('validation','rank-validation')
    await profile.locator('summary').click()
    expect(await page.getByTestId('policy-history').innerText()).toContain(t.policyNumber.replace('{version}','2'))
    await capture('policy-scorecard','policy-history')
    const liveTrial=page.getByTestId('policy-trial')
    expect(await liveTrial.innerText()).toContain(t.trialCompared.replace('{trialCorrect}','1')
      .replace('{priorCorrect}','1').replace('{gained}','0').replace('{lost}','0'))
    await capture('trial-results','policy-trial')
    await capture('adaptive','adaptive-forecast')
    await page.getByLabel(t.demandCapacity).fill('12')
    await page.getByText(t.demandCovered).waitFor()
    await page.getByText(t.calibrationTitle).click()
    await page.getByTestId('forecast-confidence').waitFor()
    await capture('confidence','forecast-confidence')
    await page.getByTestId('method-accuracy').getByText(t.methodTitle).waitFor()
    await capture('method-accuracy','method-accuracy')
    expect(await page.getByTestId('forecast-drift').locator('li').count()).toBe(4)
    await capture('forecast-drift','forecast-drift')
    await capture('forecast-preview','forecast-calibration')
    const beforeAdjust=posted
    await button(t.adjustReview).click()
    await capture('recalibration','forecast-adjustment')
    expect(posted).toBe(beforeAdjust)
    await page.getByTestId('forecast-adjustment').getByRole('button').last().click()
    await page.getByText(t.calibrationRecorded).waitFor()
    await page.reload()
    expect(await page.getByLabel(t.demandCapacity).inputValue()).toBe('')
    await page.getByText(t.calibrationTitle).click()
    await page.getByText(t.calibrationRecorded).waitFor()
    expect(await button(t.calibrationSave).count()).toBe(0)
    await capture('adjusted','adjustment-results')
    await capture('calibration','forecast-calibration')
    await page.getByTestId('forecast-reliability').getByText(t.forecastError,{exact:true}).waitFor()
    expect(await page.getByTestId('forecast-reliability').innerText())
      .toContain(t.reliabilityBasis.replace('{used}','4').replace('{skipped}','1'))
    await capture('forecast-reliability','forecast-reliability')
    await page.setViewportSize({width:375,height:812})
    await capture('calibration-mobile','forecast-calibration')
    await page.setViewportSize({width:1080,height:920})
    // Exercise confirmation separately from the earlier same-owner batch workflow.
    await page.goto('about:blank')
    const addWork=async()=>{
      const next={...await report(),revision:grant.revision}
      await call({...next,op:'request'})
      await session.tasks.shift()!()
      session.user=ids.admin
      await call({...next,op:'decide',decision:'accept',version:1})
      session.user=ids.manager
      expect((await call({...next,op:'createWork',version:2})).status).toBe(200)
    }
    for (let i=0;i<2;i++) await addWork()
    const alternate='00000000-0000-4000-8000-000000000005'
    await db.exec('reset role')
    await db.query("insert into profiles(id,account_id,display_name) values($1,$2,'Jamie Lee')",[alternate,ids.account])
    await db.query("select enterprise_set_role($1,$2,$3,'editor',0,$4,'Alternative reviewer')",
      [ids.account,ids.manager,alternate,randomUUID()])
    await db.exec('set role aeo_app')
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    await page.getByText(t.slotSuggestions).click()
    const beforeMove=posted
    const compareOwners=page.getByLabel(t.moveCompare)
    expect(await compareOwners.locator('option').count()).toBe(2)
    await compareOwners.selectOption(alternate)
    await page.getByTestId('allocation-advice').getByText(t.allocationHint.available).waitFor()
    await compareOwners.selectOption(editor)
    await page.getByTestId('allocation-advice').getByText(t.allocationHint.full).waitFor()
    await button(t.moveReview).click()
    await capture('owner-advice','capacity-move')
    expect(await usage.locator('summary').filter({hasText:'Alex Chan'}).innerText()).toContain(t.utilPreview+' 1')
    expect(await usage.locator('summary').filter({hasText:'Manager'}).innerText()).toContain(t.utilPreview+' 0')
    const proposedTime=await page.getByTestId('capacity-move').locator('time').innerText()
    await capture('move-review','weekly-suggestions')
    expect(posted).toBe(beforeMove)
    await button(t.moveConfirm).click()
    await page.getByText(t.moveSaved).waitFor()
    expect(posted).toBe(beforeMove+1)
    await page.reload()
    const booked=page.getByTestId('weekly-schedule')
    await booked.getByText(proposedTime).waitFor()
    expect(await booked.innerText()).toContain('Alex Chan')
    await capture('move-booked','weekly-schedule')
    await page.goto('about:blank')
    expect((await call({op:'setCapacity',revision:grant.revision,memberId:alternate,capacityVersion:0,limit:0})).status).toBe(200)
    expect((await call({op:'setCapacity',revision:grant.revision,memberId:editor,capacityVersion:1,limit:4})).status).toBe(200)
    for (let i=0;i<4;i++) await addWork()
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    await page.getByText(t.slotSuggestions).click()
    const beforeAllocation=posted
    const plans=page.getByTestId('transfer-advice')
    await plans.getByRole('button').filter({hasText:t.earliest}).click()
    expect(await page.getByLabel(t.slotStrategy).inputValue()).toBe('earliest')
    await capture('plan-advice','transfer-advice')
    await page.getByLabel(t.slotStrategy).selectOption('spread')
    await button(t.allocationReview.replace('{n}','2')).click()
    const group=page.getByTestId('allocation')
    expect(await group.locator('li').count()).toBe(2)
    await capture('allocation','weekly-suggestions')
    await page.setViewportSize({width:375,height:812})
    await capture('allocation-mobile','allocation')
    await page.setViewportSize({width:1080,height:920})
    expect(posted).toBe(beforeAllocation)
    await button(t.allocationConfirm.replace('{n}','2')).click()
    await page.getByText(t.allocationSaved).waitFor()
    expect(posted).toBe(beforeAllocation+1)
    await page.reload()
    await booked.waitFor()
    expect(await booked.locator('time').count()).toBe(3)
    await capture('allocated','weekly-schedule')
    const transferred=page.locator((await booked.locator('a').first().getAttribute('href'))!)
    await transferred.getByRole('button',{name:t.startWork,exact:true}).click()
    await transferred.getByRole('button',{name:t.completeWork,exact:true}).click()
    await transferred.getByRole('button',{name:t.measureWork,exact:true}).waitFor()
    await page.reload()
    await page.getByTestId('allocation-efficiency').locator('summary').click()
    await page.getByText(t.allocationEfficiency.replace('{n}','3')).waitFor()
    expect(await page.getByTestId('allocation-efficiency').innerText()).toContain('1 / 1')
    await capture('transfer-results','allocation-efficiency')
    await capture('strategy-outcomes','strategy-outcomes')
    expect(await page.getByTestId('owner-performance').innerText()).toContain('Alex Chan')
    await page.setViewportSize({width:375,height:812})
    await capture('owner-mobile','owner-performance')
    await page.setViewportSize({width:1080,height:920})
    await profile.locator('summary').click()
    await button(t.trialKeep).click()
    await page.getByLabel(t.decisionReason).selectOption('judgement')
    await button(t.trialConfirm).click()
    await page.getByText(t.optimiseSaved).waitFor()
    await page.reload()
    await profile.locator('summary').click()
    await capture('decision-outcomes','ranking-outcomes-4')
    await page.goto('http://localhost/connections')
    await button(t.revoke).click()
    await button(t.confirmRevoke).click()
    await button(t.save).waitFor()
    await page.goto('http://localhost/report')
    await page.getByText(t.hold.changed).waitFor()
    expect(await page.locator('ol li').count()).toBe(0)
    expect(errors).toEqual([])
  } catch (error) {
    console.error(errors, await page.locator('body').innerText())
    throw error
  } finally { resetActor();vi.restoreAllMocks(); await page.close() }
}

/** Historical test data only. The browser checks timing across weeks and first vs latest outcomes. */
async function seedHistory(revision: number, higher: string) {
  const pg = session.pg!
  const lower = await pastWork(revision,'legacy')
  expect((await call({op:'setRankPolicy',revision,rankVersion:2,profile:'reduced',days:7})).status).toBe(200)
  const policy={profile:'reduced',version:3}
  await pg.exec('reset role')
  await pg.query(`update weekly_review_work_events set facts=jsonb_set(facts,'{visibility,present}','12'::jsonb)
    where account_id=$1 and client_id=$2 and work_item_id=$3 and kind='measured'`,[ids.account,ids.client,lower])
  await pg.query("update weekly_review_grants set updated_at=now()-interval '29 days' where account_id=$1 and client_id=$2",
    [ids.account,ids.client])
  await pg.query(`update weekly_review_work_events set rank_at_start=case when work_item_id=$3 then $5::jsonb else $6::jsonb end
    where account_id=$1 and client_id=$2 and work_item_id in ($3,$4) and kind='started'`,
    [ids.account,ids.client,higher,lower,JSON.stringify({position:1,priority:3,score:0.1,policy,
      peers:[{id:lower,position:2,reversedByVotes:true,baselineTied:false,trialOrder:1}]}),
      JSON.stringify({position:2,priority:3,score:0,peers:[],policy})])
  await pg.exec('set role aeo_app')
  // Five completed predictions (one overlap), one in progress and one future period.
  await pg.query(`insert into weekly_review_forecasts(account_id,client_id,grant_revision,actor_id,
    recorded_at,starts_on,method,predicted,samples,radius,standard_prediction)
    select $1,$2,$3,$4,now()-(i+1)*interval '24 hours',(now() at time zone 'UTC')::date-i,
      case when i=14 then 'weighted' else 'mean' end,case when i=7 then 2 else 4 end,4,2,
      case when i=7 then 2 else 4 end from (values (2),(7),(10),(14),(21),(28)) periods(i)`,
    [ids.account,ids.client,revision,ids.manager])
  await pg.query(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
    decision_version,actor_id,kind,report_id,report_hash,facts)
    select e.account_id,e.client_id,e.job_id,e.work_item_id,e.grant_revision,e.decision_version,e.actor_id,
      'measured',m.report_id,m.report_hash,jsonb_set(m.facts,'{visibility,present}','12'::jsonb)
    from weekly_review_work_events e join weekly_review_work_events m on e.account_id=m.account_id and e.client_id=m.client_id
    where e.account_id=$1 and e.client_id=$2 and e.work_item_id=$3 and e.kind='created'
      and m.work_item_id=$4 and m.kind='measured' order by m.recorded_at desc limit 1`,
    [ids.account,ids.client,lower,higher])
  await pg.query(`insert into weekly_review_exception_events(account_id,client_id,job_id,grant_revision,
      occurrence,version,actor_id,kind,recorded_at,opened_at)
    select e.account_id,e.client_id,e.job_id,e.grant_revision,'queued:'||i||'-'||j,1,e.actor_id,'take',at_time,
      at_time-case when j<=4-i then interval '30 minutes' else interval '25 hours' end
    from weekly_review_work_events e cross join generate_series(1,3) i cross join generate_series(1,(4-i)*3) j
      cross join lateral (select (date_trunc('week',now() at time zone 'UTC')-i*interval '7 days'+interval '3 days')
        at time zone 'UTC' as at_time) dt
    where e.account_id=$1 and e.client_id=$2 and e.kind='started' and e.work_item_id=$3`,
    [ids.account,ids.client,higher])
  // The two last complete fixture periods overestimate demand under the same method.
  const summary=await exceptionSummary({...scope,actor:ids.manager,domain:'example.com'},revision)
  const method=calibratedForecast(summary)!.method
  await pg.exec('reset role')
  await pg.query(`update weekly_review_forecasts set method=$4,predicted=12
    where account_id=$1 and client_id=$2 and grant_revision=$3
      and (now() at time zone 'UTC')::date-starts_on in (7,14)`,[ids.account,ids.client,revision,method])
  await pg.exec('set role aeo_app')
}
