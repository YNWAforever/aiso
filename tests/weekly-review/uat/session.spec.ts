import {afterAll,beforeAll,expect,it} from 'vitest'
import {chromium,type Browser, type Page, type Locator} from '@playwright/test'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {bundle,output,startDemo,saveGuide} from './host'
import {samplePages,scenarios,type Locale} from './scenarios'
import {editor} from '../../../__tests__/weekly-review/fixture'
import {createWorkbook} from './workbook'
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
  const shot=async(id:string,locator:Locator)=>{
    const key=id+'-'+lang
    const bytes=await locator.screenshot({path:output+'/'+key+'.png'})
    images[key]='data:image/png;base64,'+bytes.toString('base64')
    expect(await app.innerText()).not.toContain('weeklyReview.')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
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
  expect(await panel.innerText()).toContain(t.local)
  await shot('01',panel)
  await current('02')
  await page.getByText(t.manager,{exact:true}).waitFor()
  expect(await page.getByLabel(t.pages).isDisabled()).toBe(true)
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
  for(const metric of ['480','12,000','1,200','36','18','30','12']) expect(summary).toContain(metric)
  await shot('03',panel)
  await current('04')
  await btn(t.answers).press('Space')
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
  await page.emulateMedia({media:'screen'})
  await current('05')
  for(const decision of ['return','dismiss','accept'] as const) {
    await btn(t[decision]).click()
    await panel.getByText(t.result[decision],{exact:true}).first().waitFor()
    await page.reload()
    await panel.getByText(t.history).waitFor()
    expect(await panel.locator('ol li').first().innerText()).toContain(t.result[decision])
  }
  expect(await panel.locator('ol li').count()).toBe(3)
  expect(await btn(t.accept).isDisabled()).toBe(true)
  await shot('05',panel)
  await current('06')
  await btn(t.createWork).click()
  const link=page.getByRole('link',{name:t.openWork})
  await link.waitFor()
  await page.reload()
  await link.click()
  await btn(t.startWork).waitFor()
  expect(await page.locator('article[id^="weekly-"]').count()).toBe(1)
  await shot('06',work)
  await current('07')
  await btn(t.managePlan).click()
  await page.getByLabel(t.assignedTo).selectOption(editor)
  await btn(t.savePlan).click()
  await work.getByText(t.changes).waitFor()
  await page.reload()
  await work.getByText(t.changes).click()
  expect(await work.innerText()).toContain('Alex Chan')
  await shot('07',work)
  await current('08')
  await btn(t.startWork).click()
  await btn(t.completeWork).click()
  await btn(t.measureWork).click()
  await page.getByText(t.notReady).waitFor()
  await shot('08',work)
  await page.reload()
  await btn(t.measureWork).waitFor()
  await current('09')
  await btn(t.measureWork).click()
  await work.getByText(t.outcome,{exact:true}).waitFor()
  const changes=await work.locator('table').innerText()
  expect(changes).toContain('+10')
  expect(changes).toContain('480')
  expect(changes).toContain('420')
  await shot('09',work)
  await page.reload()
  await btn(t.captureNext).click()
  await page.getByText(t.notReady).waitFor()
  await current('10')
  await btn(t.startRecovery).click()
  await btn(t.checkRecovery).click()
  await page.getByText(t.recoveryConflict).waitFor()
  await btn(t.healthSave).click()
  await page.getByTestId('weekly-customers').getByRole('status').first().waitFor()
  await btn(t.healthSave).click()
  await page.getByText(t.healthUnchanged).waitFor()
  await page.locator('.uat-livebar button').nth(2).click()
  await btn(t.acknowledgeWork).click()
  await btn(t.acknowledgeWork).waitFor({state:'hidden'})
  await page.locator('.uat-livebar button').nth(3).click()
  await btn(t.checkRecovery).click()
  await page.getByText(t.recoveryDone.split('{date}')[0]).waitFor()
  expect(await page.getByTestId('customer-recovery').innerText()).toContain('1 → 0')
  await shot('10',page.getByTestId('customer-recovery').first())
  await current('11')
  await panel.getByText(t.hold.approval).waitFor()
  expect(await btn(t.answers).count()).toBe(0)
  expect(await btn(t.ready).count()).toBe(0)
  await shot('11',panel)
  await current('12')
  await btn(t.revoke).press('Enter')
  await page.getByTestId('permission-confirm').waitFor()
  await page.keyboard.press('Escape')
  expect(await btn(t.revoke).evaluate(el=>el===document.activeElement)).toBe(true)
  await btn(t.revoke).click()
  await btn(t.confirmRevoke).click()
  await btn(t.save).waitFor()
  await reportTab()
  await panel.getByText(t.hold.changed).waitFor()
  expect(await panel.locator('ol li').count()).toBe(0)
  expect(await page.getByTestId('executive-report-body').isVisible()).toBe(true)
  await shot('12',panel)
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
    expect(await page.locator('.uat-row:visible').count()).toBe(12)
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
