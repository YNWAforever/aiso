import type {Page} from '@playwright/test'
import {writeFileSync} from 'node:fs'
import {expect} from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import {output} from './host'
import {scenarios,type Locale} from './scenarios'

/** Exercise realistic transitions outside the scripted happy path, in a fresh browser context. */
export async function walkTransitions(page:Page,origin:string,lang:Locale){
  const t=(lang==='en'?en:zh).weeklyReview
  const box=page.getByTestId('pilot-reminders')
  const btn=(name:string)=>box.getByRole('button',{name,exact:true})
  const inbox=t.inbox
  const errors:string[]=[],writes:string[]=[]
  const results:{id:string;pass:boolean;actual:string}[]=[]
  const evidence=async(id:string,pass:boolean,actual:string)=>{
    results.push({id,pass,actual})
    writeFileSync(output+'/transitions-'+lang+'.json',JSON.stringify(results,null,2))
    await page.screenshot({path:output+'/'+id+'-'+lang+'.png'})
    expect.soft(pass,id+' '+actual).toBe(true)
  }
  const focused=async()=>page.evaluate(()=>document.activeElement?.tagName==='BODY'?'body':
    (document.activeElement?.textContent??'').trim().slice(0,100))
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const req=route.request()
    if(new URL(req.url()).origin!==origin){errors.push('external request');return route.abort()}
    if(req.method()==='POST' && req.postDataJSON()?.op==='managePilot') writes.push(req.postDataJSON().kind)
    return route.continue()
  })
  await page.goto(origin+'/#'+lang+'/13')
  await box.getByText(inbox.standby).waitFor()
  const standby=await box.innerText()
  await evidence('standby-copy',!standby.includes(inbox.task.review) && !standby.includes(inbox.task.recheck),
    standby.split('\n').filter(line=>[inbox.standby,inbox.task.review,inbox.task.recheck].some(s=>line.includes(s))).join(' | '))
  // Follow another link pasted into the same tab, including the language and fixture role.
  const other=lang==='en'?'zh-HK':'en'
  await page.goto(origin+'/#'+other+'/14')
  const expected=scenarios.find(s=>s.id==='14')![other][0]
  const heading=page.getByRole('heading',{name:expected,exact:true})
  await heading.waitFor({timeout:4000}).catch(()=>{})
  const actual=await page.locator('h1').first().innerText()
  if(actual===expected) await btn((other==='en'?en:zh).weeklyReview.inbox.take).waitFor()
  await evidence('case-link',actual===expected && await page.locator('html').getAttribute('lang')===other,
    'URL '+new URL(page.url()).hash+' · '+actual)
  await page.goto('about:blank')
  await page.goto(origin+'/#'+lang+'/14')
  await btn(inbox.take).press('Enter')
  await btn(inbox.release).waitFor()
  const afterTake=await focused()
  await evidence('take-focus',afterTake===inbox.release,afterTake)
  await page.reload()
  await btn(inbox.release).press('Enter')
  await btn(inbox.take).waitFor()
  const afterRelease=await focused()
  await evidence('release-focus',afterRelease===inbox.take,afterRelease)
  await page.reload()
  await btn(inbox.take).waitFor()
  expect(writes).toEqual(['take','release'])
  await page.locator('[data-case="15"]').click()
  await btn(inbox.renew).press('Enter')
  await btn(inbox.cancel).waitFor()
  const startFocus=await focused()
  await evidence('renew-focus',startFocus===inbox.cancel,startFocus)
  await page.keyboard.press('Escape')
  await btn(inbox.renew).waitFor({timeout:2500}).catch(()=>{})
  const afterCancel=await focused()
  await evidence('renew-escape',afterCancel===inbox.renew && !(await btn(inbox.start).isVisible()),afterCancel)
  if(await btn(inbox.cancel).isVisible()) await btn(inbox.cancel).click()
  await btn(inbox.renew).click()
  await btn(inbox.cancel).click()
  expect(await focused()).toBe(inbox.renew)
  expect(writes).toEqual(['take','release'])
  await btn(inbox.renew).click()
  await btn(inbox.start).press('Enter')
  await box.getByText(inbox.task.renewing,{exact:false}).waitFor()
  const afterStart=await focused()
  await evidence('renew-complete',afterStart===inbox.openReview,afterStart)
  await page.reload()
  await box.getByText(inbox.task.renewing,{exact:false}).waitFor()
  expect(writes).toEqual(['take','release','renew'])
  expect(await btn(inbox.renew).count()).toBe(0)
  expect(await btn(inbox.release).count()).toBe(0)
  expect(errors).toEqual([])
}
