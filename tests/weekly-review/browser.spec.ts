import { beforeAll, afterAll, expect, it } from 'vitest'
import { chromium, type Browser } from '@playwright/test'
import { build } from 'vite'
import { resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { pages, path, report, resetActor, route, scope, seed, session } from '../../__tests__/weekly-review/fixture'
import { readEnterpriseArtifact } from '@/lib/enterprise/store'
import { ids } from '../../__tests__/enterprise/fixture'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const output = 'artifacts/weekly-review'
let browser: Browser
let css = '', js = ''
beforeAll(async () => {
  mkdirSync(output, { recursive: true })
  await seed()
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
afterAll(async () => { await browser?.close(); await session.pg?.close() })

// Browser requests go straight to the real route functions with an isolated test session and PGlite.
// No web server, remote service, storage state or test login path is exposed.
it.each(['en', 'zh-HK'])('manages a grant and reviews a persisted draft in %s', async lang => {
  resetActor()
  const { artifactId, hash } = await report()
  const snapshot = JSON.stringify((await readEnterpriseArtifact(scope, artifactId))!.payload).replaceAll('<', '\\u003c')
  const t = (lang === 'en' ? en : zh).weeklyReview
  const page = await browser.newPage({ locale: lang, viewport: { width: 1200, height: 940 } })
  page.setDefaultTimeout(12000)
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', async intercept => {
    const req = intercept.request(), url = new URL(req.url())
    if (url.origin !== 'http://localhost') {
      errors.push(url.origin)
      return intercept.abort()
    }
    if (url.pathname === path) {
      const response = await route(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() }))
      return intercept.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() })
    }
    if (url.pathname === '/app.js') return intercept.fulfill({ contentType: 'text/javascript', body: js })
    if (url.pathname === '/app.css') return intercept.fulfill({ contentType: 'text/css', body: css })
    if (!['/connections','/report'].includes(url.pathname)) return intercept.abort()
    return intercept.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <link rel="stylesheet" href="/app.css"></head><body data-client-id="${ids.client}"
      ${url.pathname === '/report' ? 'data-artifact-id="' + artifactId + '" data-hash="' + hash + '"' : ''}>
      <script type="application/json" id="snapshot">${url.pathname === '/report' ? snapshot : 'null'}</script>
      <div id="root"></div><script src="/app.js"></script></body></html>` })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const capture = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByTestId('weekly-panel').screenshot({ path: output + '/' + name + '-' + lang + '.png' })
  }
  try {
    await page.goto('http://localhost/connections')
    await page.getByLabel(t.pages).fill(pages.join('\n'))
    await page.getByLabel(t.consent).check()
    await button(t.save).click()
    await button(t.revoke).waitFor()
    await capture('permissions')
    await page.goto('http://localhost/report')
    await button(t.ready).click()
    await page.getByText(t.status.waiting, { exact: false }).waitFor()
    session.user = ids.admin
    await button(t.accept).waitFor()
    expect(await page.getByRole('link', { name: t.evidence }).getAttribute('href')).toBe('#weekly-evidence')
    await capture('draft')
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
  } finally { await page.close() }
})
