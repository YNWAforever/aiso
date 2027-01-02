import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import catalog from '../../__tests__/fixtures/site-audit-sample.json'

let script: string
let sheet: string
test.beforeAll(async () => {
  const { build } = await import('vite')
  const result = await build({
    configFile: false, envDir: false, logLevel: 'error',
    resolve: { alias: { '@': resolve('.') } },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'process.env': JSON.stringify({ NODE_ENV: 'production' }),
      process: JSON.stringify({ env: { NODE_ENV: 'production' }, argv: [] }),
    },
    oxc: { jsx: { development: false } },
    build: {
      write: false,
      lib: { entry: resolve('tests/fixtures/page-review.tsx'), name: 'PageReviewFixture', formats: ['iife'] },
    },
  })
  const bundle = Array.isArray(result) ? result[0] : result
  if (!('output' in bundle)) throw new Error('Expected an in-memory build, not a watcher')
  const chunk = bundle.output.find(item => item.type === 'chunk')
  const css = bundle.output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'))
  if (!chunk || chunk.type !== 'chunk' || !css || css.type !== 'asset') throw new Error('Page review fixture failed to bundle with CSS')
  script = chunk.code
  sheet = css.source.toString()
})

const target = 'https://catalog.example/products/mini'
const active = { id: 'one', client_id: 'aurora', question: 'Installation included?', market: 'HK', language: 'zh-HK', is_active: true }
const warranty = { ...active, id: 'three', question: 'What warranty applies?' }

for (const lang of ['en', 'zh-HK'] as const) {
  const copy = (lang === 'en' ? en : zh).siteSample.review
  test(`private page review stays local across edits and client switches (${lang})`, async ({ page }) => {
    const address = `https://page-review.fixture/${lang}`
    const reads: string[] = []
    const unexpected: string[] = []
    let status = 200
    page.on('pageerror', error => {
      unexpected.push('browser error')
      console.log('Fixture page error:', error.name, error.message)
    })
    page.on('console', message => {
      if (/catalog\.example|Private draft|Private question/.test(message.text())) unexpected.push('private log')
    })
    await page.exposeFunction('unexpectedWrite', () => unexpected.push('storage write'))
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => (window as Window & { unexpectedWrite?: () => void }).unexpectedWrite?.()
    })
    await page.route('**/*', route => {
      const request = route.request()
      if (request.method() === 'GET' && request.url() === address) {
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="${lang}"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></html>` })
      }
      if (request.method() === 'GET' && request.url() === 'https://page-review.fixture/fixture.css') return route.fulfill({ contentType: 'text/css', body: sheet })
      const match = /^https:\/\/page-review\.fixture\/api\/dashboard\/clients\/(aurora|other)\/prompts$/.exec(request.url())
      if (request.method() !== 'GET' || !match || request.postData()) {
        unexpected.push(request.method())
        return route.abort()
      }
      reads.push(match[1])
      const prompts = match[1] === 'aurora' ? [active, { ...active, id: 'two', question: 'Paused?', is_active: false }, warranty] : []
      return route.fulfill({ status, json: { prompts } })
    })

    await page.goto(address)
    const planner = page.getByTestId('page-review')
    const choose = planner.getByRole('combobox')
    const url = planner.getByRole('textbox', { name: copy.url, exact: true })
    const preview = planner.getByRole('button', { name: copy.preview })
    const brief = planner.getByRole('region', { name: copy.provisional })
    await expect(choose).toContainText('HK · zh-HK · Installation included?')
    await expect(choose).not.toContainText('Paused?')
    await expect(choose).toContainText('What warranty applies?')
    await choose.selectOption('one')
    await url.fill(target)
    const suggested = planner.getByTestId('suggested-page')
    await expect(suggested).toHaveAttribute('role', 'status')
    await expect(suggested.locator('.sr-only')).toHaveText(copy.selectedPage)
    await expect(suggested).toContainText(copy.suggested)
    await expect(suggested).toContainText(target)
    await expect(planner.getByRole('radio')).toHaveCount(0)
    await expect(planner).toContainText(copy.suggested)
    await expect(brief).toHaveCount(0)
    await preview.click()
    await expect(brief).toContainText(active.question)
    await expect(brief).toContainText(target)
    await expect(brief).toContainText(copy.evidence)
    await expect(brief.getByRole('textbox', { name: copy.proof, exact: true })).toHaveValue(copy.proofText)
    await brief.getByRole('textbox', { name: copy.check, exact: true }).fill('Private draft')
    await page.getByText('Render again').click()
    await expect(brief.getByRole('textbox', { name: copy.check, exact: true })).toHaveValue('Private draft')
    await url.fill('https://catalog.example/products/other')
    await expect(brief).toHaveCount(0)
    await expect(preview).toBeEnabled()
    await url.fill(`${target}?invalid=1`)
    await expect(brief).toHaveCount(0)
    await expect(preview).toBeDisabled()
    await url.fill(target)
    await expect(brief).toHaveCount(0)
    await expect(preview).toBeEnabled()
    await preview.click()
    await expect(brief).toBeVisible()
    await planner.getByText(copy.clear).click()
    await expect(choose).toBeFocused()
    await expect(choose).toHaveValue('')
    await expect(url).toHaveValue('')
    await expect(brief).toHaveCount(0)
    await choose.selectOption('one')
    await url.fill(target)
    await preview.click()
    await expect(brief.getByRole('textbox', { name: copy.check, exact: true })).toHaveValue(copy.checkText)
    await planner.locator('summary').click()
    await expect(brief).toHaveCount(0)
    const sample = (lang === 'en' ? en : zh).siteSample
    const sitemap = planner.getByRole('textbox', { name: sample.lists.sitemap, exact: true })
    const links = planner.getByRole('textbox', { name: sample.lists.links, exact: true })
    const plan = planner.getByRole('button', { name: sample.lists.plan })
    await sitemap.fill(catalog.sitemapUrls.join('\n'))
    await links.fill(catalog.homepageLinks.join('\n'))
    await plan.click()
    const options = planner.getByRole('radio')
    await expect(options).toHaveCount(8)
    await expect(preview).toBeDisabled()
    await options.nth(1).check()
    await preview.click()
    await expect(brief).toContainText('https://catalog.example/products/seasonal/aurora')
    await expect(brief).toContainText(`${sample.source.sitemap} · ${sample.source.homepage_link}`)
    await options.first().check()
    await expect(brief).toHaveCount(0)
    await preview.click()
    await links.fill('/help\n'.repeat(200) + '/too-late')
    await expect(brief).toHaveCount(0)
    await expect(options).toHaveCount(0)
    await sitemap.fill('')
    await plan.click()
    await expect(options).toHaveCount(1)
    await expect(planner).toContainText(sample.inventory.truncated.replace('{count}', '200'))
    await expect(planner.getByTestId('site-sample-preview')).not.toContainText('/too-late')
    await links.fill('/bad.pdf\n//outside.example/')
    await plan.click()
    await expect(options).toHaveCount(0)
    await expect(preview).toBeDisabled()
    await planner.locator('summary').click()
    await url.fill(target)
    await preview.click()
    await choose.selectOption('temporary')
    await expect(brief).toHaveCount(0)
    await planner.getByRole('textbox', { name: copy.temporary }).fill('Private question')
    await preview.click()
    await expect(brief).toContainText('Private question')
    await page.getByText('Switch client').click()
    await expect(planner).toContainText(copy.empty)
    await expect(planner).not.toContainText(active.question)
    await expect(url).toHaveValue('')
    await expect(planner.getByRole('textbox', { name: copy.temporary })).toHaveValue('')
    await expect(brief).toHaveCount(0)
    await planner.getByRole('textbox', { name: copy.temporary }).fill('Private question')
    await url.fill(target)
    await preview.click()
    await planner.getByText(copy.clear).click()
    await expect(url).toHaveValue('')
    await expect(brief).toHaveCount(0)
    await expect(planner.getByRole('textbox', { name: copy.temporary, exact: true })).toBeFocused()
    await url.fill(target)
    await page.getByText('Renew session').click()
    await expect(url).toHaveValue('')
    status = 503
    await page.getByText('Switch client').click()
    await expect(planner.getByRole('alert')).toHaveText(copy.readError)
    await planner.getByRole('button', { name: copy.retry }).click()
    await expect(planner.getByRole('button', { name: copy.retry })).toBeFocused()
    status = 200
    await planner.getByRole('button', { name: copy.retry }).click()
    await expect(choose).toBeFocused()
    await expect(planner).not.toContainText(copy.readError)
    status = 403
    await page.getByText('Switch client').click()
    await expect(planner.getByRole('alert')).toHaveText(copy.denied)
    await expect(planner.getByRole('alert')).toBeFocused()
    await expect(planner.getByRole('textbox')).toHaveCount(0)
    await expect(planner).not.toContainText(active.question)
    status = 200
    await page.reload()
    await expect(choose).toHaveValue('')
    await expect(url).toHaveValue('')
    await expect(page).toHaveURL(address)
    expect(reads).toEqual(['aurora', 'other', 'other', 'aurora', 'aurora', 'aurora', 'other', 'aurora'])
    expect(unexpected).toEqual([])
  })
}

for (const lang of ['en', 'zh-HK'] as const) {
  const messages = lang === 'en' ? en : zh
  const copy = messages.siteSample.review
  const lists = messages.siteSample.lists
  test(`review guards stay observable without private storage (${lang})`, async ({ page }) => {
    const address = `https://page-review.fixture/${lang}/guards`
    const unexpected: string[] = []
    page.on('pageerror', () => unexpected.push('browser error'))
    await page.exposeFunction('unexpectedWrite', () => unexpected.push('storage write'))
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => (window as Window & { unexpectedWrite?: () => void }).unexpectedWrite?.()
    })
    await page.route('**/*', route => {
      const request = route.request()
      if (request.method() === 'GET' && request.url() === address) {
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="${lang}"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></html>` })
      }
      if (request.method() === 'GET' && request.url() === 'https://page-review.fixture/fixture.css') return route.fulfill({ contentType: 'text/css', body: sheet })
      if (request.method() === 'GET' && request.url() === 'https://page-review.fixture/api/dashboard/clients/aurora/prompts') {
        return route.fulfill({ json: { prompts: [active, warranty] } })
      }
      unexpected.push(`${request.method()} ${new URL(request.url()).pathname}`)
      return route.abort()
    })

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://page-review.fixture' })
    await page.goto(address)
    const planner = page.getByTestId('page-review')
    const choose = planner.getByRole('combobox')
    const url = planner.getByRole('textbox', { name: copy.url, exact: true })
    const preview = planner.getByRole('button', { name: copy.preview })
    const brief = planner.getByRole('region', { name: copy.provisional })
    await choose.selectOption('one')
    await url.fill(target)

    const suggested = planner.getByTestId('suggested-page')
    await expect(suggested).toHaveAttribute('role', 'status')
    await expect(suggested.locator('.sr-only')).toHaveText(copy.selectedPage)
    await url.focus()
    await page.keyboard.press('Tab')
    await expect(planner.locator('summary')).toBeFocused()
    await expect(planner.getByRole('radio')).toHaveCount(0)

    await preview.click()
    await expect(brief).toBeVisible()
    await page.emulateMedia({ media: 'print' })
    await expect(planner).toBeHidden()
    await page.emulateMedia({ media: 'screen' })
    await expect(planner).toBeVisible()

    await choose.selectOption('three')
    await expect(brief).toHaveCount(0)
    await choose.selectOption('temporary')
    const temporary = planner.getByRole('textbox', { name: copy.temporary, exact: true })
    await temporary.fill('First temporary question')
    await preview.click()
    await expect(brief).toContainText('First temporary question')
    await temporary.fill('Changed temporary question')
    await expect(brief).toHaveCount(0)
    await preview.click()
    await expect(brief).toContainText('Changed temporary question')

    const renderAgain = page.getByText('Render again')
    await renderAgain.focus()
    await expect(renderAgain).toBeFocused()
    await page.evaluate(() => {
      const spacer = document.createElement('div')
      spacer.id = 'restore-scroll-spacer'
      spacer.style.height = '1200px'
      document.body.append(spacer)
      window.scrollTo({ top: 120, behavior: 'instant' })
    })
    const scrollBeforeRestore = await page.evaluate(() => window.scrollY)
    expect(scrollBeforeRestore).toBe(120)
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await expect(choose).toHaveValue('')
    await expect(url).toHaveValue('')
    await expect(brief).toHaveCount(0)
    await expect(temporary).toHaveCount(0)
    await expect(renderAgain).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeRestore)
    await page.evaluate(() => {
      document.getElementById('restore-scroll-spacer')?.remove()
      window.scrollTo({ top: 0, behavior: 'instant' })
    })

    await planner.locator('summary').click()
    const sitemap = planner.getByRole('textbox', { name: lists.sitemap, exact: true })
    const clipped = planner.getByRole('alert')
    const shortened = lists.clipped.replace('{count}', '50000')
    async function paste(text: string) {
      await page.evaluate(async value => { await navigator.clipboard.writeText(value) }, text)
      await page.keyboard.press('Control+V')
    }
    await sitemap.focus()
    await paste('/help\n'.repeat(9000))
    await expect(clipped).toHaveText(shortened)
    const retained = await sitemap.inputValue()
    expect(retained.length).toBeGreaterThan(0)
    expect(retained.length).toBeLessThan(50000)
    await sitemap.press('Backspace')
    expect((await sitemap.inputValue()).length).toBe(retained.length - 1)
    await expect(clipped).toHaveText(shortened)
    const firstLineEnd = (await sitemap.inputValue()).indexOf('\n') + 1
    await sitemap.evaluate((element, end) => (element as HTMLTextAreaElement).setSelectionRange(0, end), firstLineEnd)
    await paste('/chg\n')
    expect(await sitemap.inputValue()).toMatch(/^\/chg\n/)
    await expect(clipped).toHaveText(shortened)
    await page.keyboard.type('x')
    expect(await sitemap.inputValue()).toMatch(/^\/chg\nx/)
    await expect(clipped).toHaveText(shortened)
    const beforeIdenticalPaste = await sitemap.inputValue()
    await page.evaluate(async value => { await navigator.clipboard.writeText(value) }, beforeIdenticalPaste)
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Control+V')
    await expect(sitemap).toHaveValue(beforeIdenticalPaste)
    await sitemap.press('Backspace')
    expect((await sitemap.inputValue()).length).toBe(beforeIdenticalPaste.length - 1)
    await expect(clipped).toHaveText(shortened)
    await page.evaluate(async value => { await navigator.clipboard.writeText(value) }, '/products/final\n/help\n')
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Control+V')
    await expect(sitemap).toHaveValue('/products/final\n/help\n')
    await expect(clipped).toHaveCount(0)
    await page.keyboard.press('Control+Z')
    expect(await sitemap.inputValue()).not.toBe('/products/final\n/help\n')
    await expect(clipped).toHaveText(shortened)
    await sitemap.fill('')
    await expect(clipped).toHaveCount(0)
    expect(unexpected).toEqual([])
  })
}
