import { beforeAll, afterAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { chromium, type Browser } from '@playwright/test'
import { build } from 'vite'
import { resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { call, editor, pages, path, report, resetActor, route, scope, seed, session } from '../../__tests__/weekly-review/fixture'
import { randomUUID } from 'node:crypto'
import { POST as approve } from '@/app/api/clients/[clientId]/enterprise/[action]/route'
import { GET as customers, POST as snapshotHealth } from '@/app/api/dashboard/weekly-reviews/route'
import { template } from '@/lib/integrations/weekly-review/contract'
import { exampleReplay, exampleSuite, exampleSession, inspectSession, inspectSuite } from '@/lib/integrations/weekly-review/replay'
import { acceptanceExample, inspectAcceptance } from '@/lib/integrations/weekly-review/acceptance'
import { readEnterpriseArtifact, saveEnterpriseArtifact, decideEnterpriseArtifact } from '@/lib/enterprise/store'
import { offlineReview } from '@/lib/integrations/weekly-review/creative-max'
import { ids } from '../../__tests__/enterprise/fixture'
import { pastWork } from '../../__tests__/weekly-review/past-work'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const output = 'artifacts/weekly-review-s14'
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

// Browser requests go straight to the real route functions with an isolated test session and PGlite.
// No web server, remote service, storage state or test login path is exposed.
it.each(['en', 'zh-HK'])('manages a grant and reviews a persisted draft in %s', async lang => {
  resetActor()
  let { artifactId, hash } = await report()
  const loadSnapshot = async () => JSON.stringify((await readEnterpriseArtifact(scope, artifactId))!.payload).replaceAll('<', '\\u003c')
  let snapshot = await loadSnapshot()
  const t = (lang === 'en' ? en : zh).weeklyReview
  const page = await browser.newPage({ locale: lang, viewport: { width: 1200, height: 940 } })
  page.setDefaultTimeout(12000)
  const errors: string[] = []
  let posted = 0
  let failSnapshot = false
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', async intercept => {
    const req = intercept.request(), url = new URL(req.url())
    if (url.origin !== 'http://localhost') {
      errors.push(url.origin)
      return intercept.abort()
    }
    if (url.pathname === path || url.pathname === '/api/dashboard/weekly-reviews') {
      if (req.method() === 'POST') posted++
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
  const capture = async (name: string, panel = 'weekly-panel') => {
    expect(await page.getByTestId(panel).innerText()).not.toContain('weeklyReview.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByTestId(panel).screenshot({ path: output + '/' + name + '-' + lang + '.png' })
  }
  try {
    await page.goto('http://localhost/connections')
    await page.getByLabel(t.pages).fill(pages.join('\n'))
    await page.getByLabel(t.consent).check()
    await button(t.save).click()
    await button(t.revoke).waitFor()
    await button(t.checkAgain).click()
    await page.getByText(t.checks.ready).waitFor()
    await button(t.reviewRelease).click()
    await page.getByText(t.releasePending).waitFor()
    expect(await button(t.sandboxRun).count()).toBe(0)
    await capture('release-incomplete','weekly-release')
    await button(t.diagnose).click()
    await page.getByText(/MCP 2025-06-18/).waitFor()
    await page.reload()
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
    await button(t.sandboxRun).click()
    await page.getByText(t.runsRepeated).waitFor()
    await page.reload()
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
    await button(t.optimiseReview).click()
    await capture('policy-preview','rank-policy')
    expect(posted).toBe(beforePolicy)
    await button(t.optimiseConfirm).click()
    await page.getByText(t.optimiseSaved).waitFor()
    await page.reload()
    await profile.locator('summary').click()
    expect(await page.getByLabel(t.optimiseLabel).inputValue()).toBe('reduced')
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
    failSnapshot=true
    await button(t.healthSave).click()
    await page.getByTestId('weekly-customers').getByRole('alert').waitFor()
    await button(t.refresh).click()
    await button(t.healthSave).click()
    await page.getByRole('status').first().waitFor()
    await button(t.healthSave).click()
    await page.getByText(t.healthUnchanged).waitFor()
    await page.getByText(t.healthHistory, { exact: false }).click()
    expect(await page.locator('details').innerText()).toContain(t.healthDirection.worsening)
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
    await capture('adaptive','adaptive-forecast')
    await page.getByLabel(t.demandCapacity).fill('12')
    await page.getByText(t.demandCovered).waitFor()
    await page.getByText(t.calibrationTitle).click()
    await capture('forecast-preview','forecast-calibration')
    await button(t.calibrationSave).click()
    await page.getByText(t.calibrationRecorded).waitFor()
    await page.reload()
    expect(await page.getByLabel(t.demandCapacity).inputValue()).toBe('')
    await page.getByText(t.calibrationTitle).click()
    await page.getByText(t.calibrationRecorded).waitFor()
    expect(await button(t.calibrationSave).count()).toBe(0)
    await capture('calibration','forecast-calibration')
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
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    await page.getByText(t.slotSuggestions).click()
    const beforeMove=posted
    await button(t.moveReview).click()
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
    expect((await call({op:'setCapacity',revision:grant.revision,memberId:editor,capacityVersion:1,limit:4})).status).toBe(200)
    for (let i=0;i<4;i++) await addWork()
    await page.goto('http://localhost/' + lang + '/dashboard/' + ids.client + '/actions')
    await page.getByText(t.slotSuggestions).click()
    const beforeAllocation=posted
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
    await page.goto('http://localhost/connections')
    await button(t.revoke).click()
    await button(t.save).waitFor()
    await page.goto('http://localhost/report')
    await page.getByText(t.hold.changed).waitFor()
    expect(await page.locator('ol li').count()).toBe(0)
    expect(errors).toEqual([])
  } catch (error) {
    console.error(errors, await page.locator('body').innerText())
    throw error
  } finally { vi.restoreAllMocks(); await page.close() }
})

/** Historical test data only. The browser checks timing across weeks and first vs latest outcomes. */
async function seedHistory(revision: number, higher: string) {
  const pg = session.pg!
  const lower = await pastWork(revision,'legacy')
  await pg.exec('reset role')
  await pg.query(`update weekly_review_work_events set facts=jsonb_set(facts,'{visibility,present}','12'::jsonb)
    where account_id=$1 and client_id=$2 and work_item_id=$3 and kind='measured'`,[ids.account,ids.client,lower])
  await pg.query("update weekly_review_grants set updated_at=now()-interval '28 days' where account_id=$1 and client_id=$2",
    [ids.account,ids.client])
  await pg.query(`update weekly_review_work_events set rank_at_start=case when work_item_id=$3 then $5::jsonb else $6::jsonb end
    where account_id=$1 and client_id=$2 and work_item_id in ($3,$4) and kind='started'`,
    [ids.account,ids.client,higher,lower,JSON.stringify({position:1,priority:3,score:0.1,peers:[{ id:lower,position:2,reversedByVotes:true,baselineTied:false }]}),
      JSON.stringify({position:2,priority:3,score:0,peers:[]})])
  await pg.exec('set role aeo_app')
  // Two frozen historical predictions. The UI must keep a new forecast pending, even with zero claims so far.
  await pg.query(`insert into weekly_review_forecasts(account_id,client_id,grant_revision,actor_id,
    recorded_at,starts_on,method,predicted,samples,radius)
    select $1,$2,$3,$4,now()-(i+1)*interval '24 hours',(now() at time zone 'UTC')::date-i,
      'mean',case when i=7 then 2 else 4 end,4,2 from generate_series(7,14,7) i`,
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
}
