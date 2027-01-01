import {afterAll,beforeAll,expect,it} from 'vitest'
import {chromium,type Browser, type Page, type Locator} from '@playwright/test'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {bundle,output,startDemo,saveGuide} from './host'
import {samplePages,scenarios,sourceBuild,type Locale} from './scenarios'
import {blank,exportRecord} from './records'
import {editor,session} from '../../../__tests__/weekly-review/fixture'
import {ids} from '../../../__tests__/enterprise/fixture'
import axe from 'axe-core'
import {createWorkbook} from './workbook'
import {walkLinks} from './navigation'
import {walkTransitions} from './walkthrough'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const images:Record<string,string>={}
const locales:Locale[]=['en','zh-HK']
let server:Awaited<ReturnType<typeof startDemo>>
let browser:Browser
let assets:Awaited<ReturnType<typeof bundle>>

async function runCases(page:Page,lang:Locale) {
  const t=(lang==='en'?en:zh).weeklyReview
  const btn=(name:string)=>page.getByRole('button',{name,exact:true})
  const work=page.locator('article[id^="weekly-"]').first()
  const panel=page.getByTestId('weekly-panel')
  const app=page.getByTestId('uat-app')
  type Totals=Record<'jobs'|'dispatched'|'created'|'measured'|'snapshots'|'deliveries'|'recovery'|'operations',number>
  const observations:(Totals & {caseId:string;view:string;screenText:string;mobileOverflow:number;violations:unknown[]})[]=[]
  const countRows=async()=>{
    const [totals]=(await session.pg!.query<Totals>(`
      select (select count(*)::int from weekly_reviews where account_id=$1 and client_id=$2) jobs,
        (select count(*)::int from weekly_reviews where account_id=$1 and client_id=$2 and attempt>0) dispatched,
        (select count(*)::int from weekly_review_work_events where account_id=$1 and client_id=$2 and kind='created') created,
        (select count(*)::int from weekly_review_work_events where account_id=$1 and client_id=$2 and kind='measured') measured,
        (select count(*)::int from weekly_review_health_history where account_id=$1 and client_id=$2) snapshots,
      (select count(*)::int from weekly_review_recovery_events where account_id=$1 and client_id=$2) recovery,
      (select count(*)::int from weekly_review_pilot_operations where account_id=$1 and client_id=$2) operations,
        (select count(*)::int from enterprise_deliveries where account_id=$1) deliveries`,[ids.account,ids.client])).rows
    expect(totals).toMatchObject({dispatched:0,deliveries:0})
    return totals
  }
  const shot=async(id:string,locator:Locator)=>{
    const key=id+'-'+lang
    const bytes=await locator.screenshot({path:output+'/'+key+'.png'})
    images[key]='data:image/png;base64,'+bytes.toString('base64')
    expect(await app.innerText()).not.toContain('weeklyReview.')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    const size=page.viewportSize()!
    await page.setViewportSize({width:375,height:812})
    await page.addScriptTag({content:axe.source})
    const audit=await page.evaluate(async()=>{
      const engine=(window as unknown as {axe:typeof axe}).axe
      const {violations,incomplete,passes}=await engine.run('.uat-shell',{
        runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},
      })
      return {mobileOverflow:document.documentElement.scrollWidth-innerWidth,passedRules:passes.length,
        incomplete:incomplete.map(rule=>rule.id),
        violations:violations.map(rule=>({id:rule.id,impact:rule.impact,targets:rule.nodes.map(n=>n.target)}))}
    })
    await locator.screenshot({path:output+'/mobile-'+key+'.png'})
    observations.push({caseId:id,view:await page.locator('.uat-livebar [aria-pressed=true]').innerText(),
      screenText:await locator.innerText(),...audit,...await countRows()})
    writeFileSync(output+'/observations-'+lang+'.json',JSON.stringify(observations,null,2))
    expect.soft(audit.mobileOverflow,key+' horizontal overflow').toBe(0)
    expect.soft(audit.violations,key+' accessibility').toEqual([])
    expect.soft(audit.incomplete,key+' unresolved accessibility checks').toEqual([])
    await page.setViewportSize(size)
    console.log(lang,id,'verified')
  }
  const current=async(id:string)=>{
    await page.locator('[data-case="'+id+'"]').click()
    await app.waitFor()
  }
  const reportTab=()=>page.locator('.uat-livebar button').nth(1).click()
  await page.goto(server.origin+'/#'+lang+'/01')
  await btn(t.save).waitFor()
  await page.screenshot({path:output+'/desk-'+lang+'.png'})
  await page.getByLabel(t.pages).fill(samplePages.join('\n'))
  await page.getByLabel(t.consent).check()
  await btn(t.save).click()
  await page.locator('.uat-warning').waitFor()
  await page.getByLabel(t.consent).uncheck()
  await btn(t.save).click()
  await btn(t.revoke).waitFor()
  await page.reload()
  await btn(t.revoke).waitFor()
  expect(await page.getByLabel(t.pages).inputValue()).toBe(samplePages.join('\n'))
  expect(await page.getByLabel(t.consent).isChecked()).toBe(false)
  expect(await page.getByLabel(t.currencyLabel).inputValue()).toBe('HKD')
  expect(await panel.innerText()).toContain('Manager')
  expect(await panel.innerText()).toContain('HKT')
  expect(await panel.innerText()).toContain(t.local)
  await shot('01',panel)
  await current('02')
  await page.getByText(t.manager,{exact:true}).waitFor()
  expect(await page.getByLabel(t.pages).isDisabled()).toBe(true)
  expect(await page.getByLabel(t.currencyLabel).isDisabled()).toBe(true)
  expect(await page.getByLabel(t.consent).isDisabled()).toBe(true)
  expect(await btn(t.renew).count()).toBe(0)
  expect(await btn(t.revoke).count()).toBe(0)
  await shot('02',panel)
  await reportTab()
  await btn(t.ready).waitFor()
  await current('03')
  await btn(t.ready).click()
  await btn(t.answers).waitFor()
  await page.reload()
  await btn(t.answers).waitFor()
  const summary=await panel.innerText()
  expect(await panel.locator('dl dd').allTextContents()).toEqual(['480','12,000','1,200','36'])
  expect(summary).toContain(t.presence.replace('{present}','18').replace('{classified}','30'))
  expect(summary).toContain(lang==='en'?'2 unknown answers':'另有 2 個答案未能判讀')
  expect(await panel.locator('h3').innerText()).toContain('12')
  expect(await countRows()).toMatchObject({jobs:1,created:0})
  for(const metric of ['480','12,000','1,200','36','18','30','12']) expect(summary).toContain(metric)
  await shot('03',panel)
  await current('04')
  await btn(t.answers).focus()
  await page.keyboard.press('Space')
  expect(await btn(t.answers).getAttribute('aria-expanded')).toBe('true')
  const answers=page.getByTestId('weekly-answers')
  await answers.getByText(/lightweight/).first().waitFor()
  expect(await answers.locator('li').count()).toBe(6)
  await answers.getByRole('button',{name:t.next,exact:true}).click()
  await answers.getByText(lang==='en'?'2 of 2':'第 2 頁，共 2 頁').waitFor()
  expect(await answers.locator('li').count()).toBe(6)
  await btn(t.unknownLabel+' · 2').click()
  await answers.getByText(/not enough information/).first().waitFor()
  expect(await answers.locator('li').count()).toBe(2)
  await shot('04',answers)
  await page.getByRole('link',{name:t.evidence}).click()
  expect(await page.locator('#weekly-evidence').innerText()).toContain('60%')
  await page.emulateMedia({media:'print'})
  expect(await panel.isVisible()).toBe(false)
  expect(await page.getByTestId('executive-report-body').isVisible()).toBe(true)
  expect(await page.locator('.uat-head').isVisible()).toBe(false)
  expect(await answers.isVisible()).toBe(false)
  await page.screenshot({path:output+'/print-04-'+lang+'.png'})
  await page.pdf({path:output+'/report-04-'+lang+'.pdf',format:'A4',printBackground:true})
  await page.emulateMedia({media:'screen'})
  await current('05')
  for(const decision of ['return','dismiss','accept'] as const) {
    await btn(t[decision]).click()
    await panel.getByText(t.result[decision],{exact:true}).first().waitFor()
    await page.reload()
    await panel.getByText(t.history).waitFor()
    expect(await panel.locator('ol li').first().innerText()).toContain(t.result[decision])
    expect(await btn(t[decision]).isDisabled()).toBe(true)
  }
  expect(await panel.locator('ol li').count()).toBe(3)
  expect(await btn(t.accept).isDisabled()).toBe(true)
  expect(await panel.locator('ol li strong').allTextContents()).toEqual([t.result.accept,t.result.dismiss,t.result.return])
  expect(await countRows()).toMatchObject({jobs:1,created:0})
  await shot('05',panel)
  await current('06')
  await btn(t.createWork).click()
  const link=page.getByRole('link',{name:t.openWork})
  await link.waitFor()
  await page.reload()
  await link.waitFor()
  expect(await btn(t.createWork).count()).toBe(0)
  await link.click()
  await btn(t.startWork).waitFor()
  expect(await page.locator('article[id^="weekly-"]').count()).toBe(1)
  expect(await work.innerText()).toContain('Manager')
  expect(await work.innerText()).toMatch(/\d{4}-\d{2}-\d{2}/)
  expect(await countRows()).toMatchObject({created:1})
  await shot('06',work)
  await current('07')
  await btn(t.managePlan).click()
  const due=await page.getByLabel(t.deadline).inputValue()
  await page.getByLabel(t.assignedTo).selectOption(editor)
  await btn(t.savePlan).click()
  await work.getByText(t.changes).waitFor()
  await page.reload()
  await work.getByText(t.changes).click()
  expect(await work.innerText()).toContain(due)
  expect(await work.locator('details').filter({hasText:t.changes}).locator('li').count()).toBe(1)
  expect(await work.innerText()).toContain('Alex Chan')
  await shot('07',work)
  await current('08')
  await btn(t.startWork).click()
  await btn(t.completeWork).click()
  await btn(t.measureWork).click()
  await page.getByText(t.notReady).waitFor()
  expect(await work.innerText()).toContain(t.stage.done)
  expect(await work.locator('table').count()).toBe(0)
  expect(await countRows()).toMatchObject({measured:0})
  await page.getByText(t.notReady).screenshot({path:output+'/wait-08-'+lang+'.png'})
  await shot('08',work)
  await page.reload()
  await btn(t.measureWork).waitFor()
  expect(await work.innerText()).toContain(t.stage.done)
  expect(await work.locator('table').count()).toBe(0)
  expect(await countRows()).toMatchObject({measured:0})
  await current('09')
  await btn(t.measureWork).click()
  await work.getByText(t.outcome,{exact:true}).waitFor()
  const changes=await work.locator('table').innerText()
  expect(changes).toContain('+10')
  expect(changes).toContain('480')
  expect(changes).toContain('420')
  for (const metric of ['15 / 30','18 / 30','1,100','1,200','+100','+60']) expect(changes).toContain(metric)
  await shot('09',work)
  await page.reload()
  await btn(t.captureNext).click()
  await page.getByText(t.notReady).waitFor()
  expect(await countRows()).toMatchObject({measured:1})
  await current('10')
  await btn(t.startRecovery).click()
  await btn(t.checkRecovery).click()
  await page.getByText(t.recoveryConflict).waitFor()
  expect(await countRows()).toMatchObject({recovery:1})
  const disconnected=page.locator('li[id^="recovery-"]').filter({hasText:lang==='en'?'Trail Essentials':'行山用品'})
  expect(await disconnected.innerText()).toContain(t.connectionState.disconnected)
  await btn(t.healthSave).click()
  await page.getByTestId('weekly-customers').getByRole('status').first().waitFor()
  await btn(t.healthSave).click()
  await page.getByText(t.healthUnchanged).waitFor()
  expect(await countRows()).toMatchObject({snapshots:1})
  await page.locator('.uat-livebar button').nth(2).click()
  await btn(t.acknowledgeWork).click()
  await btn(t.acknowledgeWork).waitFor({state:'hidden'})
  await page.locator('.uat-livebar button').nth(3).click()
  await btn(t.checkRecovery).click()
  await page.getByText(t.recoveryDone.split('{date}')[0]).waitFor()
  expect(await page.getByTestId('customer-recovery').innerText()).toContain('1 → 0')
  expect(await countRows()).toMatchObject({recovery:2,snapshots:1})
  expect(await disconnected.innerText()).toContain(t.connectionState.disconnected)
  await shot('10',page.getByTestId('customer-recovery').first())
  await current('11')
  await panel.getByText(t.hold.approval).waitFor()
  await page.reload()
  await panel.getByText(t.hold.approval).waitFor()
  expect(await panel.locator('button,ol li').count()).toBe(0)
  expect(await countRows()).toMatchObject({jobs:0,created:0})
  expect(await btn(t.answers).count()).toBe(0)
  expect(await btn(t.ready).count()).toBe(0)
  await shot('11',panel)
  await current('12')
  await btn(t.revoke).press('Enter')
  await page.getByTestId('permission-confirm').waitFor()
  expect(await btn(t.cancel).evaluate(el=>el===document.activeElement)).toBe(true)
  await page.keyboard.press('Escape')
  expect(await btn(t.revoke).evaluate(el=>el===document.activeElement)).toBe(true)
  await btn(t.revoke).click()
  await btn(t.confirmRevoke).click()
  await btn(t.save).waitFor()
  await reportTab()
  await panel.getByText(t.hold.changed).waitFor()
  await page.reload()
  await panel.getByText(t.hold.changed).waitFor()
  expect(await btn(t.answers).count()).toBe(0)
  expect(await btn(t.createWork).count()).toBe(0)
  expect(await panel.locator('ol li').count()).toBe(0)
  expect(await page.getByTestId('executive-report-body').isVisible()).toBe(true)
  await shot('12',panel)

  const inbox=page.getByTestId('pilot-reminders')
  const ops=t.inbox
  const readOps=async()=>{
    const [file]=await Promise.all([page.waitForEvent('download'),btn(ops.download).click()])
    const raw=readFileSync(await file.path(),'utf8')
    expect(raw).not.toMatch(/Harbour Bags|海港手袋|clientId|accountId|reviewer|backup_id|actor_id|pairCheck/i)
    const result=JSON.parse(raw)
    expect(result).toMatchObject({humanSignoff:'pending',languages:{en:'pending','zh-HK':'pending'},pilot:'hold',externalSpend:0})
    return result
  }
  await current('13')
  await inbox.getByText(ops.standby).waitFor()
  await inbox.getByLabel(ops.mine).check()
  await inbox.getByText(ops.standby).waitFor()
  expect(await readOps()).toMatchObject({scope:'mine',counts:{total:1,covered:1,exposed:0}})
  expect(await countRows()).toMatchObject({operations:0})
  await shot('13',inbox)
  await current('14')
  await btn(ops.take).waitFor()
  const deadline=(await inbox.innerText()).split('\n').find(line=>line.includes('UTC'))
  expect(deadline).toBeTruthy()
  await btn(ops.take).click()
  await btn(ops.release).waitFor()
  await btn(ops.refresh).click()
  expect((await readOps()).counts).toMatchObject({overdue:1,unowned:0})
  await btn(ops.release).click()
  await inbox.getByText(ops.escalation.unowned).waitFor()
  expect((await readOps()).counts).toMatchObject({overdue:1,unowned:1})
  expect(await inbox.innerText()).toContain(deadline!)
  expect(await countRows()).toMatchObject({operations:2})
  await shot('14',inbox)
  await current('15')
  await btn(ops.renew).click()
  await inbox.getByRole('button',{name:ops.cancel,exact:true}).click()
  expect((await readOps()).counts.renewing).toBe(0)
  expect(await countRows()).toMatchObject({operations:1})
  await btn(ops.renew).click()
  await btn(ops.start).click()
  await inbox.getByText(ops.task.renewing,{exact:false}).waitFor()
  await btn(ops.refresh).click()
  expect((await readOps()).counts).toMatchObject({overdue:1,renewing:1,open:2})
  expect(await countRows()).toMatchObject({operations:2})
  await shot('15',inbox)
}

if(process.env.WEEKLY_UAT_SERVE==='1') {
  it('serves a single operator on this computer until stopped',async()=>{
    const demo=await startDemo(await bundle(),true)
    console.log('Weekly review UAT ready at '+demo.origin+'  |  Ctrl+C to stop')
    try { await Promise.race([demo.stopped,new Promise<void>(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve)})]) }
    finally {await demo.close()}
  },0)
} else {
  beforeAll(async()=>{
    assets=await bundle()
    server=await startDemo(assets)
    browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH})
  })
  afterAll(async()=>{await browser?.close();await server?.close()})

  it('makes the bilingual print workbook',async()=>createWorkbook(browser,output))

  it.each(locales)('compares private exports without changing the review in %s',async lang=>{
    const page=await browser.newPage({viewport:{width:1280,height:900}})
    const box=page.getByTestId('review-coordinator')
    const key='weekly-uat-v1-'+sourceBuild
    try{
      await page.goto(server.origin+'/#'+lang+'/sign')
      await page.locator('.uat-fields input').first().fill('QA local')
      const saved=await page.evaluate(k=>localStorage.getItem(k),key)
      const [only]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{
        name:lang==='en'?'Export English only':'只匯出繁體中文記錄',exact:true,
      }).click()])
      const record=JSON.parse(readFileSync(await only.path(),'utf8'))
      expect(record.reviews).toHaveLength(1)
      expect(record.reviews[0].language).toBe(lang)
      await box.locator('summary').click()
      const books={en:blank(),'zh-HK':blank()}
      books.en.name='QA private'
      books['zh-HK'].name='other private'
      const update=new Date().toISOString()
      books.en.cases['01']={state:'fail',actual:'private findings',issue:'secret-ID',updated:update}
      books['zh-HK'].cases['04']={state:'blocked',actual:'notes',issue:'issue.png',updated:update}
      const files=box.locator('input[data-round=current]')
      const load=async(slot:number,obj:object)=>files.nth(slot).setInputFiles({
        name:'private.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj)),
      })
      const download=box.locator('button.solid')
      await load(0,exportRecord(books,'zh-HK'))
      await box.getByRole('alert').waitFor()
      expect(await download.isDisabled()).toBe(true)
      await load(0,exportRecord(books,'en'))
      await load(1,exportRecord(books,'zh-HK'))
      await box.getByText(lang==='en'?'Blocked · 04':'受阻 · 04',{exact:true}).waitFor()
      expect(await box.innerText()).not.toMatch(/private|secret-ID|issue.png/)
      await page.addScriptTag({content:axe.source})
      const auditComparison=()=>page.evaluate(async()=>{
        const engine=(window as unknown as {axe:typeof axe}).axe
        const {violations,incomplete}=await engine.run('.uat-compare',{
          runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},
        })
        return {violations:violations.map(v=>v.id),incomplete:incomplete.map(v=>v.id)}
      })
      const audit=await auditComparison()
      expect(audit).toEqual({violations:[],incomplete:[]})
      writeFileSync(output+'/coordinator-scan-'+lang+'.json',JSON.stringify(audit))
      const [summary]=await Promise.all([page.waitForEvent('download'),download.click()])
      const text=readFileSync(await summary.path(),'utf8')
      expect(text).not.toMatch(/private|secret-ID|issue.png|notes|reviewer/i)
      expect(JSON.parse(text)).toMatchObject({build:sourceBuild,next:'resolve',pilot:'hold',humanSignoff:'pending',
        languages:{en:{failed:['01']},'zh-HK':{blocked:['04']}}})
      writeFileSync(output+'/sample-gaps-'+lang+'.json',text)
      for(const width of [1280,375]){
        await page.setViewportSize({width,height:900})
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
        await box.screenshot({path:output+'/coordinator-'+width+'-'+lang+'.png'})
      }
      const first=structuredClone(books)
      const earlierTime=Date.parse(update)-60_000
      const observed=new Date(earlierTime-1000).toISOString()
      first.en.cases['01'].updated=observed
      first['zh-HK'].cases['04']={state:'pass',actual:'prior',issue:'',updated:observed}
      for(const key of ['02','03']) first.en.cases[key]={state:'fail',actual:'private',issue:'case-file',updated:observed}
      books.en.cases['02']={state:'pass',actual:'retested',issue:'',updated:update}
      const current=exportRecord(books,'en')
      await load(0,current)
      const baseline=async(locale:Locale,record:object)=>box.locator('[data-language="'+locale+'"] input[data-round=earlier]').setInputFiles({
        name:'earlier.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(record)),
      })
      await baseline('en',current)
      await box.getByRole('alert').waitFor()
      expect(await download.isDisabled()).toBe(true)
      for(const locale of locales) await baseline(locale,exportRecord(first,locale,earlierTime))
      await box.getByTestId('retest-delta').nth(1).waitFor()
      // Keep practice records separate from the two blank human forms. No decision is recorded.
      if(lang==='en') for(const locale of locales){
        for(const [round,book,time] of [['earlier',first,earlierTime],['current',books,Date.now()]] as const){
          const demo=structuredClone(book)
          const record=demo[locale]
          record.name='SAMPLE ONLY · '+locale
          for(const finding of Object.values(record.cases)){
            if(finding.actual) finding.actual='Sample observation · 範例觀察'
            if(finding.issue) finding.issue='SAMPLE-01'
          }
          const example=exportRecord(demo,locale,time)
          expect(example.reviews[0]).toMatchObject({signed:'',verdict:'pending'})
          writeFileSync(output+'/practice-'+round+'-'+locale+'.json',JSON.stringify(example,null,2))
        }
      }
      const deltaAudit=await auditComparison()
      expect(deltaAudit).toEqual({violations:[],incomplete:[]})
      writeFileSync(output+'/retest-scan-'+lang+'.json',JSON.stringify(deltaAudit))
      const [retest]=await Promise.all([page.waitForEvent('download'),download.click()])
      const report=readFileSync(await retest.path(),'utf8')
      expect(JSON.parse(report)).toMatchObject({next:'retest',retests:{
        en:{passed:['02'],unconfirmed:['03'],open:['01']},'zh-HK':{regressed:['04']}},
        humanSignoff:'pending',jointDecision:'pending',liveApproval:false})
      expect(report).not.toMatch(/private|secret-ID|case-file|notes|reviewer|updated|earlier.json/i)
      writeFileSync(output+'/sample-retest-'+lang+'.json',report)
      for(const width of [1280,375]){
        await page.setViewportSize({width,height:900})
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
        await box.screenshot({path:output+'/retests-'+width+'-'+lang+'.png'})
      }
      const queue=box.getByTestId('follow-up-queue')
      const row=(key:string)=>queue.locator('[data-case-key="'+key+'"]')
      expect(await queue.locator('li').count()).toBe(3)
      expect(await row('en-02').count()).toBe(0)
      const date=(offset:number)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10)
      const loadPlan=async(raw:string)=>queue.locator('input[type=file]').setInputFiles({
        name:'sample.json',mimeType:'application/json',buffer:Buffer.from(raw),
      })
      await loadPlan(text)
      await queue.getByRole('alert').waitFor()
      expect(await row('en-01').locator('select').inputValue()).toBe('unassigned')
      const yesterday=date(-1)
      for(const [key,owner,due] of [['en-01','engineering',yesterday],['en-03','qa',date(0)],['zh-HK-04','product',date(1)]]){
        await row(key).locator('select').selectOption(owner)
        await row(key).locator('input[type=date]').fill(due)
      }
      expect(await queue.locator('[data-timing=overdue]').count()).toBe(1)
      const [file]=await Promise.all([page.waitForEvent('download'),queue.getByRole('button').click()])
      const plan=readFileSync(await file.path(),'utf8')
      expect(plan).not.toMatch(/private|secret-ID|issue.png|notes|reviewer|updated|observations|actual/)
      expect(JSON.parse(plan)).toMatchObject({build:sourceBuild,items:[
        {id:'01',language:'en',owner:'engineering',due:yesterday},{id:'03',owner:'qa'},{id:'04',language:'zh-HK',owner:'product'},
      ],jointDecision:'pending',humanSignoff:'pending',liveApproval:false})
      writeFileSync(output+'/practice-plan-'+lang+'.json',plan)
      await box.locator('button').last().click()
      await load(0,current)
      await load(1,exportRecord(books,'zh-HK'))
      await loadPlan(plan)
      await row('en-03').waitFor()
      expect(await row('en-01').locator('select').inputValue()).toBe('engineering')
      expect(await row('en-01').locator('input[type=date]').inputValue()).toBe(yesterday)
      for(const locale of locales) await baseline(locale,exportRecord(first,locale,earlierTime))
      await box.getByTestId('retest-delta').nth(1).waitFor()
      for(const width of [1280,375]){
        await page.setViewportSize({width,height:920})
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
        await queue.screenshot({path:output+'/followup-'+width+'-'+lang+'.png'})
      }
      const planAudit=await auditComparison()
      expect(planAudit).toEqual({violations:[],incomplete:[]})
      writeFileSync(output+'/plan-scan-'+lang+'.json',JSON.stringify(planAudit))
      await queue.locator('.uat-filter select').selectOption('overdue')
      expect(await queue.locator('li').count()).toBe(1)
      expect(await row('en-01').isVisible()).toBe(true)
      const [filtered]=await Promise.all([page.waitForEvent('download'),queue.getByRole('button').click()])
      expect(JSON.parse(readFileSync(await filtered.path(),'utf8')).items).toHaveLength(3)
      await queue.locator('.uat-filter select').selectOption('all')
      const after=structuredClone(books)
      Object.assign(after.en.cases['01'],{state:'pass',actual:'Sample retest',issue:'',updated:new Date().toISOString()})
      const updated=exportRecord(after,'en')
      await load(0,updated)
      const kept=queue.getByTestId('retained-cases')
      await kept.waitFor()
      expect(await kept.innerText()).toContain('en · 01')
      await row('en-03').locator('select').selectOption('operations')
      const [carried]=await Promise.all([page.waitForEvent('download'),queue.getByRole('button').click()])
      const savedPlan=readFileSync(await carried.path(),'utf8')
      const savedRows=JSON.parse(savedPlan)
      expect(savedRows.items).toHaveLength(2)
      expect(savedRows.rechecks).toEqual([JSON.parse(plan).items[0]])
      const [outcomes]=await Promise.all([page.waitForEvent('download'),download.click()])
      const rawOutcomes=readFileSync(await outcomes.path(),'utf8')
      expect(rawOutcomes).not.toMatch(/private|notes|engineering|"due"|openedAt|issue\.png|reviewer|\d{4}-\d{2}-\d{2}/i)
      expect(JSON.parse(rawOutcomes).followUp).toMatchObject({open:['en-03','zh-HK-04'],retested:['en-01'],overdue:[]})
      writeFileSync(output+'/practice-outcomes-'+lang+'.json',rawOutcomes)
      writeFileSync(output+'/practice-updated-plan-'+lang+'.json',savedPlan)
      // Use the last practice pass so its observation follows both language runs' plan openings.
      if(lang===locales[locales.length-1]){
        after.en.name='SAMPLE ONLY · en'
        for(const result of Object.values(after.en.cases)) if(result.actual) result.actual='Sample observation · 範例觀察'
        writeFileSync(output+'/practice-retested-en.json',JSON.stringify(exportRecord(after,'en'),null,2))
      }
      await box.locator('button').last().click()
      await load(0,updated)
      await load(1,exportRecord(books,'zh-HK'))
      await loadPlan(savedPlan)
      await row('en-03').waitFor()
      for(const locale of locales) await baseline(locale,exportRecord(first,locale,earlierTime))
      await kept.waitFor()
      for(const width of [1280,375]){
        await page.setViewportSize({width,height:910})
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
        await queue.screenshot({path:output+'/outcomes-'+width+'-'+lang+'.png'})
      }
      const outcomeAudit=await auditComparison()
      expect(outcomeAudit).toEqual({violations:[],incomplete:[]})
      writeFileSync(output+'/outcomes-scan-'+lang+'.json',JSON.stringify(outcomeAudit))
      await box.locator('[data-language="en"] .uat-retests button').click()
      await row('en-01').waitFor()
      expect(await row('en-01').locator('select').inputValue()).toBe('engineering')
      expect(await row('en-01').locator('input[type=date]').inputValue()).toBe(yesterday)
      expect(await row('en-03').locator('select').inputValue()).toBe('operations')
      expect(await box.getByTestId('retest-delta').count()).toBe(1)
      await load(1,{...record,build:'other'})
      await box.getByRole('alert').waitFor()
      expect(await download.isDisabled()).toBe(true)
      await box.locator('button').last().click()
      expect(await box.locator('article p').count()).toBe(0)
      expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(saved)
    }finally{await page.close()}
  })

  it('preserves a changed storage record and leaves the stale draft exportable',async()=>{
    const context=await browser.newContext()
    const first=await context.newPage()
    const other=await context.newPage()
    const key='weekly-uat-v1-'+sourceBuild
    try{
      for(const page of [first,other]){
        await page.goto(server.origin+'/#en/sign')
        await page.locator('.uat-fields input').first().waitFor()
      }
      await first.locator('.uat-fields input').first().fill('QA first')
      const saved=await first.evaluate(k=>localStorage.getItem(k),key)
      await other.locator('.uat-fields input').first().fill('QA second')
      expect(await first.evaluate(k=>localStorage.getItem(k),key)).toBe(saved)
      await other.getByRole('alert').waitFor()
      const [file]=await Promise.all([other.waitForEvent('download'),other.getByRole('button',{name:'Export results'}).click()])
      const exportData=JSON.parse(readFileSync(await file.path(),'utf8'))
      expect(exportData.reviews[0]).toMatchObject({name:'QA second',verdict:'pending'})
      expect(exportData.liveApproval).toBe(false)
      expect(await other.getByRole('button',{name:'Accept offline build'}).isDisabled()).toBe(true)
    }finally{await context.close()}
  })

  it.each(locales)('keeps a damaged checklist pending and isolates the intact language in %s',async lang=>{
    const page=await browser.newPage()
    const key='weekly-uat-v1-'+sourceBuild
    const intact=lang==='en'?'zh-HK':'en'
    try{
      await page.goto(server.origin+'/#'+intact+'/sign')
      await page.locator('.uat-fields input').first().fill('QA retained')
      const raw=await page.evaluate(([storage,locale])=>{
        const books=JSON.parse(localStorage.getItem(storage)!)
        books[locale].checks=[]
        books[locale].unexpected='ignored-field'
        const damaged=JSON.stringify(books)
        localStorage.setItem(storage,damaged)
        return damaged
      },[key,lang])
      await page.goto('about:blank')
      await page.goto(server.origin+'/#'+lang+'/sign')
      await page.locator('.uat-sign').waitFor()
      expect(await page.getByRole('alert').count()).toBe(1)
      expect(await page.locator('.uat-check input:checked').count()).toBe(0)
      await page.locator('.uat-fields input').first().fill('QA temporary')
      expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(raw)
      const [file]=await Promise.all([page.waitForEvent('download'),page.locator('.uat-bar .uat-btn').last().click()])
      const text=readFileSync(await file.path(),'utf8')
      expect(text).not.toContain('ignored-field')
      const results=JSON.parse(text).reviews
      expect(results.find((v:{language:string})=>v.language===intact).name).toBe('QA retained')
      expect(results.every((v:{verdict:string})=>v.verdict==='pending')).toBe(true)
    }finally{await page.close()}
  })

  it.each(locales)('checks case links and keyboard transitions in %s',async lang=>{
    const page=await browser.newPage({viewport:{width:1280,height:940},locale:lang})
    page.setDefaultTimeout(45000)
    try{await walkTransitions(page,server.origin,lang)}finally{await page.close()}
  })

  it.each(locales)('checks contextual navigation and reload in %s',async lang=>{
    const page=await browser.newPage({viewport:{width:1280,height:800},locale:lang})
    page.setDefaultTimeout(45000)
    try { await walkLinks(page,server.origin,lang) } finally { await page.close() }
  })

  it('isolates review notes, resets the sample and requires a human decision for each language',async()=>{
    const page=await browser.newPage({viewport:{width:1366,height:940}})
    const sent:string[]=[]
    page.on('request',req=>{if(req.method()==='POST') sent.push(req.postData()??'')})
    const btn=(name:string)=>page.getByRole('button',{name,exact:true})
    try {
      await page.goto(server.origin+'/#en/03')
      await btn(en.weeklyReview.ready).click()
      await btn(en.weeklyReview.answers).waitFor()
      await btn('Record result').click()
      const dialog=page.getByRole('dialog')
      await dialog.locator('select').selectOption('blocked')
      await dialog.locator('textarea').fill('QA-only observation')
      expect(await btn('Save result').isDisabled()).toBe(true)
      await dialog.locator('input').fill('QA-only ID')
      await btn('Save result').click()
      await page.reload()
      await btn('Blocked').waitFor()
      await btn(en.weeklyReview.answers).waitFor()
      page.once('dialog',prompt=>prompt.accept())
      await btn('Reset sample').click()
      await btn(en.weeklyReview.ready).waitFor()
      await btn('Blocked').waitFor()
      await btn('繁體中文').click()
      await btn('記錄結果').waitFor()
      await btn('驗收簽核清單').click()
      expect(await btn('接受離線版本').isDisabled()).toBe(true)
      await btn('English').click()
      const accept=btn('Accept offline build')
      expect(await accept.isDisabled()).toBe(true)
      expect(await page.locator('.uat-sign').innerText()).toContain('QA-only ID')
      await page.locator('.uat-fields input').nth(0).fill('QA-only reviewer')
      await page.locator('.uat-fields input').nth(1).fill('2026-12-27')
      await page.locator('.uat-fields input').nth(2).fill('QA-only browser')
      for (const box of await page.getByRole('checkbox').all()) await box.check()
      expect(await accept.isDisabled()).toBe(true)
      await page.locator('.uat-sign textarea').fill('QA-only hold')
      page.once('dialog',prompt=>prompt.dismiss())
      await btn('Place on hold').click()
      await page.getByRole('status').filter({hasText:'Pending'}).waitFor()
      // This throwaway browser has no human records. Preserve the hold/reopen regression check.
      page.once('dialog',prompt=>prompt.accept())
      await btn('Place on hold').click()
      await page.getByRole('status').filter({hasText:'On hold'}).waitFor()
      await page.locator('.uat-sign textarea').fill('QA-only updated')
      await page.getByRole('status').filter({hasText:'Pending'}).waitFor()
      expect(sent.join(' ')).not.toContain('QA-only')
      await page.setViewportSize({width:375,height:812})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
      await btn('Menu').click()
      await page.locator('[data-case="04"]').click()
      await btn(en.weeklyReview.answers).waitFor()
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    } finally {await page.close()}
  })

  it.each(locales)('rehearses all sample states in %s',async lang=>{
    const page=await browser.newPage({viewport:{width:1366,height:960},locale:lang})
    page.setDefaultTimeout(30000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>{
      if(new URL(r.request().url()).origin===server.origin) return r.continue()
      errors.push('Non-local request')
      return r.abort()
    })
    try {
      await runCases(page,lang)
      expect(errors).toEqual([])
    } catch(error) {
      console.error(errors,(await page.locator('body').innerText()).slice(-1700))
      await page.screenshot({path:output+'/debug-'+lang+'.png'})
      throw error
    } finally {await page.close()}
  })

  it('produces a portable offline guide from verified screens and keeps human results blank',async()=>{
    expect(Object.keys(images)).toHaveLength(scenarios.length*2)
    saveGuide(assets,images)
    const page=await browser.newPage({offline:true,viewport:{width:1366,height:960}})
    await page.goto(pathToFileURL(resolve(output,'UAT.html')).href)
    await page.locator('.uat-preview img').waitFor()
    await page.getByRole('button',{name:'Sign-off checklist'}).click()
    await page.screenshot({path:output+'/signoff.png',fullPage:true})
    expect(await page.getByRole('button',{name:'Accept offline build'}).isDisabled()).toBe(true)
    const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export results'}).click()])
    const text=readFileSync(await file.path(),'utf8')
    const blank=JSON.parse(text)
    expect(blank.liveApproval).toBe(false)
    for (const book of blank.reviews) {
      expect(book.verdict).toBe('pending')
      expect(book.cases.every((c:{state:string})=>c.state==='untested')).toBe(true)
    }
    writeFileSync(output+'/blank-record.json',text)
    await page.emulateMedia({media:'print'})
    expect(await page.locator('.uat-row:visible').count()).toBe(scenarios.length)
    await page.emulateMedia({media:'screen'})
    for(const locale of locales){
      await page.getByRole('button',{name:locale==='en'?'English':'繁體中文',exact:true}).click()
      for(const s of scenarios){
        await page.locator('[data-case="'+s.id+'"]').click()
        const image=page.locator('.uat-preview img')
        await image.evaluate(async img=>{await (img as HTMLImageElement).decode()})
        expect(await image.getAttribute('alt')).toBe(s[locale][0])
      }
    }
    await page.close()
  })

  it('ends the local session on request and leaves export available',async()=>{
    const page=await browser.newPage()
    try {
      await page.goto(server.origin+'/#en/sign')
      page.once('dialog',prompt=>prompt.accept())
      await page.getByRole('button',{name:'End local demo'}).click()
      await page.getByText('Local demo ended. You can still export results.').waitFor()
      await server.stopped
      expect(await page.getByRole('button',{name:'Export results'}).isEnabled()).toBe(true)
    }finally{await page.close()}
  })
}
