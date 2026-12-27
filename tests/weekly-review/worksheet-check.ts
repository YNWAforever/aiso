import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {Browser} from '@playwright/test'
import {build} from 'vite'
import {expect} from 'vitest'
import axe from 'axe-core'
import {inspectProfile,sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import {signedExample} from './intake-fixture'
import origins from './fixtures/origin-examples.json'

/** Standalone preparatory worksheet. No approval binding, server, storage or mock pilot session. */
export async function checkWorksheet(browser:Browser,output:string) {
  const labels=({pilotTitle,pilotGate,aliasGroup,profileRules,catalogueMatch,catalogueHelp,catalogueLoad,
    catalogueDownload,schemaIssue,boundaryName,contractRule,verificationExport,intake,interopStatus,assurance,brief,deliverySet,evidenceCheck}:typeof en.weeklyReview)=>({
      pilotTitle,pilotGate,aliasGroup,profileRules,catalogueMatch,catalogueHelp,catalogueLoad,catalogueDownload,
      schemaIssue,boundaryName,contractRule,verificationExport,intake,interopStatus,assurance,brief,deliverySet,evidenceCheck})
  const result=await build({
    configFile:false,logLevel:'error',resolve:{alias:{'@':resolve('.')}},
    define:{WORKSHEET_COPY:JSON.stringify([labels(en.weeklyReview),labels(zh.weeklyReview)])},
    build:{write:false,lib:{entry:'tests/weekly-review/worksheet.ts',name:'MappingWorksheet',formats:['iife']}},
  })
  let code=''
  for(const item of Array.isArray(result)?result:[result]) {
    if('output' in item) for(const part of item.output) if(part.type==='chunk') code=part.code
  }
  expect(code.length).toBeGreaterThan(0)
  const html=readFileSync('tests/weekly-review/worksheet.html','utf8')
    .replace('/* WORKSHEET */',()=>code.replace(/<\/script/gi,'<\\/script'))
  const filename=resolve(output,'Mapping-worksheet.html')
  writeFileSync(filename,html)
  const profile=JSON.stringify(sampleProfile,null,2)+'\n'
  writeFileSync(output+'/weekly-mapping-profile.json',profile)
  const page=await browser.newPage({offline:true,viewport:{width:1280,height:960}})
  const errors:string[]=[]
  page.on('request',r=>{if(!r.url().startsWith('file:') && !r.url().startsWith('blob:')) errors.push('external request')})
  page.on('pageerror',e=>errors.push(e.message))
  try {
    await page.goto(pathToFileURL(filename).href)
    expect(await page.locator('section input').count()).toBe(27)
    expect(await page.locator('#blockers li').count()).toBe(6)
    const exportTools=async()=>{
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#generate').click()])
      return readFileSync(await download.path(),'utf8')
    }
    const compare=(text:string)=>page.locator('#catalogue').setInputFiles({
      name:'catalogue.json',mimeType:'application/json',buffer:Buffer.from(text),
    })
    const catalogue=await exportTools()
    const {contract,capture}=signedExample()
    const newer=signedExample(false,8)
    const evidence=JSON.stringify(capture,null,2)
    writeFileSync(output+'/discovery-example.json',contract)
    writeFileSync(output+'/capture-example.json',evidence)
    writeFileSync(output+'/origin-example.json',JSON.stringify(origins.default7,null,2))
    writeFileSync(output+'/discovery-revision-8.json',newer.contract)
    writeFileSync(output+'/capture-revision-8.json',JSON.stringify(newer.capture,null,2))
    writeFileSync(output+'/origin-revision-8.json',JSON.stringify(origins.default8,null,2))
    const loadIntake=(id:string,raw:string)=>page.locator('#'+id).setInputFiles({
      name:'sample.json',mimeType:'application/json',buffer:Buffer.from(raw),
    })
    const together=(...texts:string[])=>page.locator('#delivery').setInputFiles(texts.map((raw,i)=>({
      name:'example-'+i+'.json',mimeType:'application/json',buffer:Buffer.from(raw),
    })))
    await together(contract,evidence,JSON.stringify(origins.default8))
    await page.getByText(en.weeklyReview.deliverySet.error.origin).waitFor()
    expect(await page.locator('#intake-download').isVisible()).toBe(false)
    const independent=readFileSync('tests/weekly-review/fixtures/independent-catalogue.json','utf8')
    await together(contract,evidence,JSON.stringify({...JSON.parse(independent),maxUnits:1}))
    await page.getByText(en.weeklyReview.schemaIssue.allowance,{exact:false}).waitFor()
    expect(await page.locator('#intake-download').isVisible()).toBe(false)
    const originalReceipt=readFileSync(output+'/origin-example.json','utf8')
    await together(originalReceipt,evidence,contract,independent)
    await page.getByText(en.weeklyReview.deliverySet.next.example,{exact:false}).waitFor()
    expect(await page.locator('#intake-details').textContent()).toContain(en.weeklyReview.deliverySet.coverage.matched)
    const [selection]=await Promise.all([page.waitForEvent('download'),page.locator('#intake-download').click()])
    const summary=JSON.parse(readFileSync(await selection.path(),'utf8'))
    expect(summary.intake.catalogue).toEqual({status:'matched',boundaries:['submitInput','submitOutput','readInput','readOutput']})
    const [reference]=await Promise.all([page.waitForEvent('download'),page.locator('#file-save').click()])
    const raw=readFileSync(await reference.path(),'utf8')
    expect(JSON.parse(raw)).toMatchObject({format:'weekly-contract-comparison.v2',revision:7,catalogue:true,origin:true,liveApproval:false,vendorContractVerified:false})
    expect(raw).not.toMatch(/sample_start|capture-1|ticket|sha256|digest|signature/i)
    writeFileSync(output+'/worksheet-comparison.json',raw)
    await page.locator('#clear-intake').click()
    await together(independent,evidence,contract,originalReceipt)
    await page.locator('#file-compare').waitFor()
    await loadIntake('file-load',raw)
    await page.getByText(en.weeklyReview.evidenceCheck.status.matched).waitFor()
    await loadIntake('origin',originalReceipt+' ')
    await page.getByText(en.weeklyReview.assurance.origin.example,{exact:false}).waitFor()
    expect(await page.locator('#file-status').textContent()).toBe(en.weeklyReview.evidenceCheck.status.unchecked)
    await loadIntake('file-load',raw)
    await page.getByText(en.weeklyReview.evidenceCheck.status.changed).waitFor()
    for(const [id,lang,labels] of [['english','en',en.weeklyReview],['chinese','zh-HK',zh.weeklyReview]] as const){
      await page.locator('#'+id).click()
      const changes=page.locator('#file-differences li')
      expect(await changes.count()).toBe(1)
      expect(await changes.innerText()).toBe(labels.evidenceCheck.role.origin+' · '+labels.evidenceCheck.difference.different)
      await page.locator('#file-compare').screenshot({path:output+'/worksheet-difference-'+lang+'.png'})
    }
    await page.locator('#english').click()
    expect(JSON.stringify(summary)).not.toMatch(/sample_start|capture-1|ticket|page-2|sha256|digest/i)
    await loadIntake('capture',evidence)
    expect(await page.locator('#file-differences li').count()).toBe(0)
    await page.getByText(en.weeklyReview.intake.state.fixtureOnly).waitFor()
    expect(await page.locator('#intake-details').textContent()).toContain(en.weeklyReview.deliverySet.coverage.absent)
    expect(await page.locator('#set-pick').isVisible()).toBe(false)
    await page.locator('#clear-intake').click()
    await loadIntake('discovery',contract)
    await page.getByText(en.weeklyReview.intake.state.capture).waitFor()
    await loadIntake('capture',evidence.replaceAll('"capture-1"','"foreign"'))
    await page.getByText(en.weeklyReview.interopStatus.isolation,{exact:false}).waitFor()
    await loadIntake('capture',evidence)
    await page.getByText(en.weeklyReview.intake.state.fixtureOnly).waitFor()
    await loadIntake('origin',JSON.stringify(origins.default8))
    await page.getByText(en.weeklyReview.assurance.origin.pair,{exact:false}).waitFor()
    await loadIntake('origin',JSON.stringify(origins.default7))
    await page.getByText(en.weeklyReview.assurance.origin.example,{exact:false}).waitFor()
    for(const [id,lang,labels] of [['english','en',en.weeklyReview],['chinese','zh-HK',zh.weeklyReview]] as const){
      await page.locator('#'+id).click()
      await page.getByText(labels.intake.state.fixtureOnly).waitFor()
      await page.locator('#intake').screenshot({path:output+'/worksheet-evidence-'+lang+'.png'})
      const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#intake-download').click()])
      const text=readFileSync(await file.path(),'utf8')
      expect(JSON.parse(text)).toMatchObject({format:'weekly-intake-review.v2',status:'fixtureOnly',origin:'unverified',pilot:'hold',
        provenance:{status:'example'},playback:{status:'passed',missing:[]},intake:{next:'example',checks:8,owner:'integration'},
        contract:{revision:7,pages:2},capture:{status:'matched',frames:22},humanSignoff:'pending'})
      expect(text).not.toMatch(/sample_start|capture-1|ticket|page-2|sha256|digest/i)
      expect(JSON.parse(text).playback.passed).toHaveLength(8)
      expect(await page.locator('#intake-details').textContent()).toContain(labels.brief.capture+' · 8 / 8')
      writeFileSync(output+'/intake-review-'+lang+'.json',text)
      await loadIntake('candidate',newer.contract)
      await page.getByText(labels.assurance.comparison.newer,{exact:false}).waitFor()
      await page.locator('#intake').screenshot({path:output+'/worksheet-revision-'+lang+'.png'})
      await page.locator('#dismiss').click()
    }
    await page.locator('#english').click()
    await loadIntake('candidate',newer.contract)
    await page.locator('#adopt').click()
    await page.getByText(en.weeklyReview.intake.state.capture).waitFor()
    expect(await page.locator('#origin-pick').isVisible()).toBe(false)
    writeFileSync(output+'/weekly-tool-catalogue.json',catalogue)
    const drift=JSON.parse(catalogue)
    drift.tools[0].outputSchema.additionalProperties=true
    await compare(JSON.stringify(drift))
    await page.getByText(en.weeklyReview.schemaIssue.submitOutput).waitFor()
    const [diagnosis]=await Promise.all([page.waitForEvent('download'),page.locator('#report').click()])
    const failed=JSON.parse(readFileSync(await diagnosis.path(),'utf8'))
    expect(failed).toMatchObject({passed:false,vendorContractVerified:false,humanSignoff:'pending',
      findings:[{boundary:'submitOutput',field:'root',rule:'closed'}]})
    writeFileSync(output+'/worksheet-rejection.json',JSON.stringify(failed,null,2))
    await compare(catalogue)
    await page.getByText(en.weeklyReview.catalogueMatch).waitFor()
    await page.screenshot({path:output+'/worksheet-en.png'})
    const save=page.locator('#save')
    const submit=page.locator('#tools-submit')
    await submit.fill('sample_status')
    expect(await page.locator('#intake-download').isVisible()).toBe(false)
    expect(await page.locator('#capture').isVisible()).toBe(false)
    expect(await page.locator('#report').isVisible()).toBe(false)
    expect(await page.locator('#verdict').textContent()).toBe('')
    expect(await page.locator('#generate').isDisabled()).toBe(true)
    expect(await save.isDisabled()).toBe(true)
    await submit.fill('local_start')
    await page.locator('#counts-present').fill('local_mention_count')
    await page.locator('#chinese').click()
    await compare(catalogue)
    await page.getByText(zh.weeklyReview.schemaIssue.tools).waitFor()
    const revised=await exportTools()
    writeFileSync(output+'/example-edited-catalogue.json',revised)
    await compare(revised)
    await page.getByText(zh.weeklyReview.catalogueMatch).waitFor()
    expect(await submit.inputValue()).toBe('local_start')
    expect(await save.isEnabled()).toBe(true)
    await page.screenshot({path:output+'/worksheet-zh-HK.png'})
    const [download]=await Promise.all([page.waitForEvent('download'),save.click()])
    const edited=readFileSync(await download.path(),'utf8')
    expect(inspectProfile(edited).profile?.aliases.tools.submit).toBe('local_start')
    writeFileSync(output+'/example-edited-profile.json',edited)
    await page.locator('#reset').click()
    expect(await submit.inputValue()).toBe(sampleProfile.aliases.tools.submit)
    const load=(text:string)=>page.locator('#file').setInputFiles({name:'labels.json',mimeType:'application/json',buffer:Buffer.from(text)})
    await load('{"url":"private-address"}')
    await page.locator('#feedback[data-invalid="true"]').waitFor()
    expect(await save.isDisabled()).toBe(true)
    expect(await page.locator('body').innerText()).not.toContain('private-address')
    await load(edited)
    await page.locator('#feedback[data-invalid="false"]').waitFor()
    await compare(revised)
    await page.getByText(zh.weeklyReview.catalogueMatch).waitFor()
    expect(await submit.inputValue()).toBe('local_start')
    await page.addScriptTag({content:axe.source})
    for(const [id,lang] of [['english','en'],['chinese','zh-HK']]){
      await page.locator('#'+id).click()
      await page.setViewportSize({width:375,height:812})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
      const checks=await page.evaluate(async()=>{
        const report=await (window as unknown as {axe:typeof axe}).axe.run(document,{
          runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
        return {violations:report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),
          incomplete:report.incomplete.map(v=>v.id),passed:report.passes.length}
      })
      writeFileSync(output+'/axe-worksheet-'+lang+'.json',JSON.stringify(checks,null,2))
      expect(checks.violations).toEqual([])
      expect(checks.incomplete).toEqual([])
      await page.evaluate(()=>window.scrollTo(0,0))
      await page.screenshot({path:output+'/worksheet-mobile-'+lang+'.png'})
    }
    expect(errors).toEqual([])
  } finally {await page.close()}
}
