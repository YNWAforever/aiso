import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { previewPromptRows, parsePromptCsv, type PromptBatchRow } from '@/lib/prompts/bulk'
import { pageCitationReport, parseCitationQuery } from '@/lib/citations/query'
import { buildCitationReport, citationReportCsv } from '@/lib/citations/report'
import type { AuditLoopData } from '../fixtures/audit-loop'
import type en from '@/messages/en.json'

async function fixture(page: Page, lang: string, mode: string) {
  const dir = process.env.AISO_AUDIT_LOOP_HTML_DIR
  if (!dir) throw new Error('Prepare actual audit-loop component fixtures')
  const data = JSON.parse(readFileSync(dir + '/data.json', 'utf8')) as AuditLoopData
  const messages = JSON.parse(readFileSync(dir + '/' + lang + '-copy.json', 'utf8')) as typeof en
  const js = readFileSync(dir + '/fixture.js', 'utf8')
  const css = readFileSync(dir + '/build.css', 'utf8')
  await page.route('**/*', route => route.abort())
  await page.route('https://audit-loop.fixture/**', route => {
    const query = parseCitationQuery(new URL(route.request().url()).searchParams)
    const all = buildCitationReport({
      context: { ownedDomains: [], competitors: [] },
      answers: Array.from({ length: 60 }, (_, i) => ({
        id: '55555555-5555-4555-8555-' + String(i).padStart(12, '0'),
        scan_week: '2026-10-05', platform: 'fixture', prompt_id: null, question: 'Immutable question ' + i,
        provider_citations: [{ url: i === 50 ? 'https://trustpilot.com/review' : 'https://site' + String(i).padStart(2, '0') + '.example/page' }],
      })),
    })
    data.report = pageCitationReport(all, query)
    const props = JSON.stringify({ mode, data, lang, messages }).replaceAll('<', String.fromCharCode(92) + 'u003c')
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Audit action loop</title><style>' + css + '</style></head><body><div id="root"></div><script type="application/json" id="fixture-props">' + props + '</script><script>' + js + '</script></body></html>',
    })
  })
  await page.setViewportSize({ width: test.info().project.name === 'mobile' ? 375 : 1280, height: 900 })
  return { data, messages }
}

for (const lang of ['en', 'zh-HK']) {
  test('24 selected prompt edits survive lost response and commit once ' + lang, async ({ page }) => {
    const { data, messages } = await fixture(page, lang, 'bulk')
    const c = messages.pulse
    let rows: PromptBatchRow[] = data.prompts.map(p => ({ ...p, category: p.category ?? 'brand_query', market: p.market ?? null }))
    let version = 'a'.repeat(32), mutations = 0
    const intents: string[] = []
    let lose = true
    await page.route('**/api/dashboard/clients/*/prompts/bulk', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { prompts: rows, version, recent: {} } })
      const body = route.request().postDataJSON()
      if (body.mode === 'preview') {
        const changes = body.csv ? parsePromptCsv(body.csv) : body.rows
        return route.fulfill({ json: { ...previewPromptRows(rows, changes), version } })
      }
      intents.push(body.intentKey)
      if (lose) {
        lose = false; mutations++; rows = body.changes; version = 'b'.repeat(32)
        return route.abort('failed')
      }
      return route.fulfill({ json: { updatedIds: rows.map(p => p.id), activeCount: 24, version } })
    })
    await page.goto('https://audit-loop.fixture/bulk')
    await page.getByText(c.qb_bulk_title, { exact: true }).click()
    await page.getByRole('button', { name: c.qb_bulk_select_visible.replace('{count}', '24'), exact: true }).click()
    await page.getByRole('combobox', { name: c.qb_language, exact: true }).selectOption('zh-HK')
    await page.getByRole('combobox', { name: c.qb_market, exact: true }).selectOption('TW')
    await page.getByRole('button', { name: c.qb_bulk_preview_selected, exact: true }).focus()
    await page.keyboard.press('Enter')
    const confirm = page.getByRole('button', { name: c.qb_bulk_confirm, exact: true })
    await expect(confirm).toBeEnabled()
    await confirm.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click() })
    await expect(page.getByRole('alert')).toHaveText(c.qb_bulk_unknown)
    await confirm.click()
    await expect(confirm).toHaveCount(0)
    expect(intents).toHaveLength(2)
    expect(intents[0]).toBe(intents[1])
    expect(mutations).toBe(1)
    expect(rows.every(p => p.language === 'zh-HK' && p.market === 'TW')).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test('source 51 is filterable, paginated and fully exportable ' + lang, async ({ page }) => {
    const { data, messages } = await fixture(page, lang, 'citations')
    const c = messages.citations
    await page.route('**/api/dashboard/clients/*/citations?*', route => {
      const report = buildCitationReport({
        context: { ownedDomains: [], competitors: [] },
        answers: Array.from({ length: 60 }, (_, i) => ({
          scan_week: '2026-10-05', platform: 'fixture', prompt_id: null, question: 'q' + i,
          provider_citations: [{ url: i === 50 ? 'https://trustpilot.com/review' : 'https://site' + String(i).padStart(2, '0') + '.example/page' }],
        })),
      })
      return route.fulfill({
        contentType: 'text/csv',
        body: citationReportCsv(pageCitationReport(report, parseCitationQuery(new URL(route.request().url()).searchParams))),
      })
    })
    await page.goto('https://audit-loop.fixture/citations')
    await page.getByRole('button', { name: c.kind_review, exact: true }).click()
    await expect(page.getByRole('row').filter({ hasText: 'trustpilot.com' }).first()).toBeVisible()
    await page.getByRole('row').filter({ hasText: 'trustpilot.com' }).first().getByText(c.answer_evidence, { exact: true }).click()
    await expect(page.getByRole('link', { name: /Immutable question 50/ }).first()).toHaveAttribute('href', /observation=55555555/)
    const downloaded = page.waitForEvent('download')
    await page.getByRole('link', { name: c.download, exact: true }).click()
    const download = await downloaded
    const path = await download.path()
    expect(readFileSync(path!, 'utf8').trim().split('\r\n')).toHaveLength(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(data.report.pages?.domains.total).toBeGreaterThan(0)
  })

  test('manual done and retest remain separate from draft save ' + lang, async ({ page }) => {
    const { data, messages } = await fixture(page, lang, 'work')
    const c = messages.opportunities
    let revision = data.item.revision
    let operations = {
      targetUrl: null as string | null, acceptanceCriteria: '', ownerId: null, dueAt: null,
      operationStatus: 'todo' as const, expectedRevision: revision, owners: [],
      evidence: data.groups[0].evidenceRefs, groupScope: { context: { runId: 'run-fixture' } },
    }
    const intents: string[] = []
    await page.route('**/api/clients/*/work-items/*/operations*', route => {
      const method = route.request().method()
      if (route.request().url().includes('retest=')) {
        return route.fulfill({ json: { comparable: false, delta: null, reasons: ['actual_model_unknown'] } })
      }
      if (method === 'PATCH') {
        operations = { ...operations, ...route.request().postDataJSON(), expectedRevision: ++revision } as typeof operations
        return route.fulfill({ json: operations })
      }
      if (method === 'POST') {
        intents.push(route.request().postDataJSON().intentKey)
        return route.fulfill({ status: 202, json: { run: { id: '66666666-6666-4666-8666-666666666666', week: '2026-10-05' } } })
      }
      return route.fulfill({ json: operations })
    })
    await page.route(/\/api\/clients\/[^/]+\/work-items\/[a-f0-9-]+(?:\?.*)?$/, route => {
      if (route.request().method() !== 'PATCH') return route.fulfill({ json: { item: data.item } })
      const body = route.request().postDataJSON()
      expect(body.expectedRevision).toBe(revision)
      return route.fulfill({ json: { item: { ...data.item, ...body, revision: ++revision } } })
    })
    await page.goto('https://audit-loop.fixture/work')
    await page.getByText(c.operationsTitle, { exact: true }).first().click()
    await page.getByRole('textbox', { name: c.targetUrl, exact: true }).fill('https://fixture.example/page')
    await page.getByRole('textbox', { name: c.acceptanceCriteria, exact: true }).fill('A human checks heading and answer coverage')
    await page.getByRole('combobox', { name: c.operationStatus, exact: true }).selectOption('done')
    await page.getByRole('button', { name: c.saveOperations, exact: true }).click()
    const start = page.getByRole('button', { name: c.startRetest, exact: true })
    await expect(start).toBeVisible()
    await start.click()
    await page.getByRole('button', { name: c.compareRetest, exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'actual_model_unknown' })).toContainText('actual_model_unknown')
    expect(intents).toHaveLength(1)
    await page.getByLabel(c.titleField, { exact: true }).fill('Edited after operations')
    await page.getByRole('button', { name: c.saveChanges, exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })
}

for (const lang of ['en', 'zh-HK']) {
  test('dirty work form retains conflict revision until explicit reload ' + lang, async ({ page }) => {
    const { data, messages } = await fixture(page, lang, 'work')
    const c = messages.opportunities
    let revision = data.item.revision
    let plan = {
      targetUrl: 'https://fixture.example/page', acceptanceCriteria: 'Saved original criteria',
      ownerId: null, dueAt: null, operationStatus: 'todo', expectedRevision: revision, owners: [],
      evidence: data.groups[0].evidenceRefs, groupScope: { context: { runId: 'run-fixture' } },
    }
    await page.route('**/api/clients/*/work-items/*/operations*', route => route.fulfill({ json: plan }))
    await page.goto('https://audit-loop.fixture/work')
    const summary = page.getByText(c.operationsTitle, { exact: true }).first()
    await summary.click()
    await expect(page.getByRole('textbox', { name: c.acceptanceCriteria, exact: true })).toHaveValue('Saved original criteria')
    await page.getByRole('textbox', { name: c.targetUrl, exact: true }).fill('https://fixture.example/local-dirty')
    plan = { ...plan, acceptanceCriteria: 'Changed by another tab', expectedRevision: ++revision }
    await summary.click()
    await summary.click()
    await expect(page.getByRole('alert')).toHaveText(c.operationsConflict)
    await expect(page.getByRole('textbox', { name: c.targetUrl, exact: true })).toHaveValue('https://fixture.example/local-dirty')
    await page.getByRole('button', { name: c.reloadOperations, exact: true }).click()
    await expect(page.getByRole('textbox', { name: c.acceptanceCriteria, exact: true })).toHaveValue('Changed by another tab')
    await expect(page.getByRole('textbox', { name: c.targetUrl, exact: true })).toHaveValue('https://fixture.example/page')
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}
