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
      const prompts = match[1] === 'aurora' ? [active, { ...active, id: 'two', question: 'Paused?', is_active: false }] : []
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
    await choose.selectOption('one')
    await url.fill(target)
    await expect(planner.getByRole('radio')).toHaveCount(1)
    await expect(planner.getByRole('radio')).toBeChecked()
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
    await url.fill(`${target}?invalid=1`)
    await expect(brief).toHaveCount(0)
    await expect(preview).toBeDisabled()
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
    await url.fill(target)
    await page.getByText('Renew session').click()
    await expect(url).toHaveValue('')
    status = 503
    await page.getByText('Switch client').click()
    await expect(planner.getByRole('alert')).toHaveText(copy.readError)
    status = 403
    await planner.getByText(copy.retry).click()
    await expect(planner.getByRole('alert')).toHaveText(copy.denied)
    await expect(planner.getByRole('textbox')).toHaveCount(0)
    await expect(planner).not.toContainText(active.question)
    status = 200
    await page.reload()
    await expect(choose).toHaveValue('')
    await expect(url).toHaveValue('')
    await expect(page).toHaveURL(address)
    expect(reads).toEqual(['aurora', 'other', 'other', 'aurora', 'aurora', 'aurora'])
    expect(unexpected).toEqual([])
  })
}
