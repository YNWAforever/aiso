import {expect} from 'vitest'
import type {Page} from '@playwright/test'
import axe from 'axe-core'
import {writeFileSync} from 'node:fs'
import {output} from './host'
import type {Locale} from './scenarios'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

/** Follow contextual links and reload the destination. Never submit any human decision. */
export async function walkLinks(page:Page,origin:string,lang:Locale) {
  const t=(lang==='en'?en:zh).weeklyReview
  const btn=(name:string)=>page.getByRole('button',{name,exact:true})
  const panel=page.getByTestId('weekly-panel')
  const live=page.locator('.uat-livebar')
  const findings:{caseId:string;check:string;pass:boolean;actual:string}[]=[]
  const record=async(caseId:string,check:string,pass:boolean,actual:string)=>{
    findings.push({caseId,check,pass,actual})
    writeFileSync(output+'/links-'+lang+'.json',JSON.stringify(findings,null,2))
    await page.screenshot({path:output+'/links-'+caseId+'-'+lang+'.png'})
    expect.soft(pass,caseId+' '+check+' — '+actual).toBe(true)
  }
  const open=async (id:string)=>{
    await page.goto('about:blank')
    await page.goto(origin+'/#'+lang+'/'+id)
    await page.getByTestId('uat-app').waitFor()
  }
  const view=()=>live.locator('[aria-pressed=true]').innerText()
  await open('02')
  await page.setViewportSize({width:375,height:812})
  const menu=btn(lang==='en'?'Menu':'選單')
  await menu.press('Enter')
  const sidebar=page.locator('.uat-rail')
  await page.addScriptTag({content:axe.source})
  const audit=await page.evaluate(async()=>{
    const engine=(window as unknown as {axe:typeof axe}).axe
    const {violations,incomplete,passes}=await engine.run('.uat-shell',{
      runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},
    })
    return {violations:violations.map(v=>v.id),incomplete:incomplete.map(v=>v.id),passed:passes.length}
  })
  writeFileSync(output+'/menu-'+lang+'.json',JSON.stringify(audit,null,2))
  expect.soft(audit.violations).toEqual([])
  expect.soft(audit.incomplete).toEqual([])
  await page.keyboard.press('Tab')
  expect(await sidebar.evaluate(el=>el.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  expect(await sidebar.locator('button').last().evaluate(el=>el===document.activeElement)).toBe(true)
  await page.keyboard.press('Tab')
  expect(await sidebar.locator('button').first().evaluate(el=>el===document.activeElement)).toBe(true)
  await page.keyboard.press('Escape')
  await sidebar.waitFor({state:'hidden'})
  expect(await menu.evaluate(el=>el===document.activeElement)).toBe(true)
  await page.screenshot({path:output+'/menu-'+lang+'.png'})
  await menu.click()
  await page.setViewportSize({width:1280,height:800})
  await page.locator('main:not([inert])').waitFor()
  console.log(lang,'menu keyboard containment, Escape, focus return and resize passed')
  await page.locator('.uat-livebar button').nth(1).click()
  await btn(t.ready).waitFor()
  await page.reload()
  await page.getByTestId('weekly-panel').locator('form,dl').first().waitFor()
  await record('02','Keep the approved report selected on reload',await btn(t.ready).count()===1,await view())

  await open('06')
  await btn(t.createWork).click()
  const workLink=page.getByRole('link',{name:t.openWork})
  const workId=new URL((await workLink.getAttribute('href'))!,origin).hash.slice(1)
  await workLink.click()
  await btn(t.startWork).waitFor()
  const target=page.locator('#'+workId)
  await page.waitForFunction(()=>document.fonts.status==='loaded')
  const position=await target.evaluate(el=>Math.round(el.getBoundingClientRect().top))
  await record('06','Open the linked work card in the viewport',position>=0 && position<page.viewportSize()!.height-40 &&
    await target.evaluate(el=>el===document.activeElement),'card top '+position+'px')

  await open('09')
  await btn(t.measureWork).click()
  await btn(t.captureNext).waitFor()
  await page.getByRole('link',{name:t.sourceReport}).click()
  const source=page.getByTestId('source-evidence')
  await source.locator('dl').waitFor()
  const original=await source.innerText()
  await record('09','Do not substitute the current week for the source report',
    original.includes('15 / 30') && original.includes('420') && original.includes('1,100') &&
    await page.getByTestId('executive-report-body').count()===0,original)
  await page.keyboard.press('Escape')
  await page.getByRole('link',{name:t.nextReport}).click()
  await page.locator('#weekly-evidence').waitFor()
  expect(await page.locator('#weekly-evidence').innerText()).toContain('60%')

  await open('10')
  const other=lang==='en'?'Trail Essentials':'行山用品'
  const customer=page.locator('li[id^="recovery-"]').filter({hasText:other})
  await customer.getByRole('link',{name:t.manage}).click()
  await page.locator('.uat-warning,[data-testid="executive-report-body"]').first().waitFor()
  await record('10','Do not substitute Harbour Bags for the disconnected customer',
    await page.getByTestId('executive-report-body').count()===0 && await customer.isVisible() &&
    await page.locator('.uat-warning').isVisible(),await view())
  await page.getByRole('link',{name:t.openQueue,exact:true}).first().click()
  await btn(t.acknowledgeWork).waitFor()

  await open('12')
  await btn(t.revoke).press('Enter')
  await btn(t.confirmRevoke).click()
  await btn(t.save).waitFor()
  await live.locator('button').nth(1).click()
  await panel.getByText(t.hold.changed).waitFor()
  await page.reload()
  await panel.locator('form,p').filter({hasNotText:t.loading}).first().waitFor()
  const preserved=await panel.getByText(t.hold.changed).count()===1 && await panel.locator('ol li').count()===0
  await record('12','Preserve revoked report and warning after reload',preserved,await view())
}
