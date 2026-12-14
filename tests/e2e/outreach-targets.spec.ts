import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'

type Copy = Record<string, string> & { pitch: Record<string, string> }
const target = (over: Record<string, unknown>) => ({
  url: 'https://best.example/top-banks', domain: 'best.example', title: 'Top banks in Hong Kong', pageType: 'listicle',
  questions: [{ id: 'q1', question: 'Best bank for startups?' }, { id: 'q2', question: 'Cheapest business account?' }], activeQuestions: 5,
  platforms: ['perplexity-s'], competitorsNamed: ['HSBC'], brandNamed: false, excerpt: 'HSBC leads the list.',
  outcome: 'read', checkedAt: '2026-12-01T00:00:00.000Z', group: 'gap', ...over,
})
// Already ranked, the way the route returns them: gap, neither, unread, listed.
const targets = [
  target({}),
  target({ url: 'https://news.example/fintech', domain: 'news.example', title: 'Fintech news roundup', pageType: 'news', competitorsNamed: [], group: 'neither', excerpt: null }),
  target({ url: 'https://slow.example/guide', domain: 'slow.example', title: 'A very slow guide', pageType: null, competitorsNamed: [], brandNamed: null, outcome: 'timeout', group: 'unread', excerpt: null }),
  target({ url: 'https://closed.example/list', domain: 'closed.example', title: null, pageType: null, competitorsNamed: [], brandNamed: null, outcome: 'disallowed', group: 'unread', excerpt: null }),
  target({ url: 'https://mine.example/review', domain: 'mine.example', title: 'Our review roundup', pageType: 'review', competitorsNamed: [], brandNamed: true, group: 'listed', excerpt: null }),
]
const payload = (list: unknown[], state = 'ready') => ({ targets: list, state, weeks: ['2026-12-07'], activeQuestions: 5, total: list.length, page: 1, pageSize: 50 })

async function fixture(page: Page, lang: string, mode: 'explorer' | 'basic') {
  const dir = process.env.OUTREACH_HTML_DIR
  if (!dir) throw new Error('Outreach fixtures required; skips are not acceptance')
  const html = readFileSync(`${dir}/${lang}-${mode}.html`, 'utf8'), js = readFileSync(`${dir}/fixture.js`, 'utf8'), css = readFileSync(`${dir}/build.css`, 'utf8')
  const copy = JSON.parse(readFileSync(`${dir}/${lang}-copy.json`, 'utf8')) as Copy
  await page.route('**/*', route => route.abort())
  await page.route('https://outreach.fixture/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="${lang}"><head><title>Outreach targets acceptance</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>${html}<script>${js}</script></body></html>` }))
  return copy
}
const open = async (page: Page) => {
  await page.goto('https://outreach.fixture/')
  await page.waitForFunction(() => Boolean((window as Window & { outreachFixtureReady?: boolean }).outreachFixtureReady))
}

for (const lang of ['en', 'zh-HK']) {
  test(`ranked targets, keyboard tabs, axe and no overflow ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, 'explorer')
    let calls = 0
    await page.route('**/api/dashboard/clients/*/citations/outreach-targets*', route => { calls++; return route.fulfill({ json: payload(targets) }) })
    await open(page)

    const allTab = page.getByRole('tab', { name: copy.tab_all, exact: true })
    const outreachTab = page.getByRole('tab', { name: copy.tab_outreach, exact: true })
    await expect(allTab).toHaveAttribute('aria-selected', 'true')
    expect(calls).toBe(0)

    await allTab.focus()
    await page.keyboard.press('ArrowRight')
    await expect(outreachTab).toBeFocused()
    await expect(outreachTab).toHaveAttribute('aria-selected', 'true')
    const panel = page.getByRole('tabpanel', { name: copy.tab_outreach, exact: true })
    await expect(panel).toBeVisible()

    // The pitch brief first (open: this payload has no brief), then groups in order gap, neither, unread, listed.
    const headings = await panel.getByRole('heading', { level: 3 }).allTextContents()
    expect(headings.map(h => h.replace(/\s*\(\d+\)$/, ''))).toEqual([copy.pitch.brief_title, copy.group_gap, copy.group_neither, copy.group_unread, copy.group_listed])
    await expect(panel.getByText(copy.pitch.needs_brief, { exact: true })).toHaveCount(targets.length)

    const first = panel.getByRole('link', { name: /Top banks in Hong Kong/ })
    await expect(first).toHaveAttribute('href', 'https://best.example/top-banks')
    await expect(first).toHaveAttribute('target', '_blank')
    await expect(first).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(panel.getByText(copy.cited_by.replace('{count}', '2').replace('{total}', '5'))).toHaveCount(targets.length)
    await expect(panel.getByText(copy.status_missing, { exact: true })).toHaveCount(2)
    await expect(panel.getByText(copy.status_listed, { exact: true })).toBeVisible()
    await expect(panel.getByText(copy.status_disallowed, { exact: true })).toBeVisible()
    await expect(panel.getByText(copy.reason_timeout, { exact: true })).toBeVisible()
    // Unread pages are never worded as "doesn't name the brand".
    await expect(panel.getByRole('region', { name: copy.group_unread }).getByText(copy.status_missing, { exact: true })).toHaveCount(0)

    await page.keyboard.press('Home')
    await expect(allTab).toBeFocused()
    await expect(allTab).toHaveAttribute('aria-selected', 'true')

    await outreachTab.click()
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test(`pitch area: draft, edit, save and the top-N run ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, 'explorer')
    const draft = {
      url: targets[0].url, contactEmail: 'editor@best.example', contactSource: 'page', contactFoundOn: targets[0].url,
      subject: 'Could Acme be considered?', body: 'Hello,\n\nPlease consider us.', language: 'en', usedClaims: ['brief point 1'],
      briefVersion: 1, pageRead: false, status: 'drafted', pitchedAt: null, draftedAt: '2026-12-14T01:00:00.000Z', editedAt: null,
    }
    const list = targets.map((row, i) => ({ ...row, draft: i === 0 ? draft : null }))
    const pitch = { briefVersion: 2, attemptsLeft: 17, topN: 5 }
    const patches: unknown[] = []
    const posts: string[] = []
    await page.route('**/api/dashboard/clients/*/citations/outreach-targets?*', route => route.fulfill({ json: { ...payload(list), pitch } }))
    await page.route('**/api/dashboard/clients/*/citations/outreach-targets/draft', async route => {
      const body = route.request().postDataJSON() as { url: string; subject?: string; action?: string }
      if (route.request().method() === 'PATCH' && (body.action === 'dismiss' || body.action === 'restore')) {
        patches.push(body)
        return route.fulfill({ json: { url: body.url, dismissed: body.action === 'dismiss' } })
      }
      if (route.request().method() === 'PATCH') {
        patches.push(body)
        return route.fulfill({ json: { draft: { ...draft, ...body, editedAt: '2026-12-14T03:00:00.000Z' } } })
      }
      posts.push(body.url)
      // The first request hits the weekly cap at once, while the second is still in flight: nothing new starts.
      if (posts.length === 1) return route.fulfill({ status: 429, json: { error: 'DRAFT_LIMIT_REACHED', resetsAt: '2026-12-21T00:00:00.000Z' } })
      await new Promise(resolve => setTimeout(resolve, 300))
      return route.fulfill({ json: { draft: { ...draft, url: body.url, briefVersion: 2, pageRead: true }, attemptsLeft: 16 } })
    })
    await open(page)
    await page.getByRole('tab', { name: copy.tab_outreach, exact: true }).click()
    const panel = page.getByRole('tabpanel', { name: copy.tab_outreach, exact: true })

    await expect(panel.getByText(copy.pitch.older_brief, { exact: true })).toBeVisible()
    await expect(panel.getByText(copy.pitch.not_reread, { exact: true })).toBeVisible()
    await expect(panel.getByText(copy.pitch.source_page, { exact: true })).toBeVisible()
    await expect(panel.getByText(copy.pitch.attempts_left.replace('{left}', '17').replace('{total}', '20'))).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await panel.getByLabel(copy.pitch.subject_label, { exact: true }).fill('A new subject')
    await panel.getByRole('button', { name: copy.pitch.save_changes_for.replace('{name}', 'Top banks in Hong Kong') }).click()
    await expect.poll(() => patches.slice(0, 1)).toEqual([{ url: targets[0].url, subject: 'A new subject' }])
    await expect(panel.getByText(copy.pitch.saved, { exact: true })).toBeVisible()

    // Dismissal belongs to the target: a row with no draft can be hidden, shown again and restored.
    const lastName = 'Our review roundup'
    await panel.getByRole('button', { name: copy.pitch.dismiss_for.replace('{name}', lastName) }).click()
    await expect(panel.getByRole('link', { name: new RegExp(lastName) })).toHaveCount(0)
    const toggle = panel.getByRole('button', { name: copy.pitch.show_dismissed.replace('{count}', '1') })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: copy.pitch.restore_for.replace('{name}', lastName) }).click()
    await expect(panel.getByRole('button', { name: copy.pitch.dismiss_for.replace('{name}', lastName) })).toBeVisible()
    expect(patches.slice(1)).toEqual([{ url: targets[4].url, action: 'dismiss' }, { url: targets[4].url, action: 'restore' }])

    await panel.getByRole('button', { name: copy.pitch.top_n.replace('{count}', '5') }).click()
    await expect(panel.getByText(copy.pitch.limit_reached.split('{date}')[0].trim(), { exact: false })).toBeVisible()
    // Two at a time, and none started after the 429; the one in flight finished and drafted.
    await expect(panel.getByRole('button', { name: copy.pitch.redraft_for.replace('{name}', 'A very slow guide') })).toBeVisible()
    expect(posts).toEqual([targets[1].url, targets[2].url])
  })

  test(`empty state for a brand with no buying questions ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, 'explorer')
    await page.route('**/api/dashboard/clients/*/citations/outreach-targets*', route => route.fulfill({ json: payload([], 'no_questions') }))
    await open(page)
    await page.getByRole('tab', { name: copy.tab_outreach, exact: true }).click()
    await expect(page.getByText(copy.empty_no_questions_title, { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: copy.empty_no_questions_cta })).toHaveAttribute('href', `/${lang}/dashboard/client-1/prompts#buying-questions`)
  })

  // The real page on a Basic plan with the flag on: the tab exists, its panel is the upgrade note.
  test(`upgrade note and no request on a Basic plan ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, 'basic')
    let calls = 0
    await page.route('**/api/**', route => { calls++; return route.abort() })
    await open(page)
    await page.getByRole('tab', { name: copy.tab_outreach, exact: true }).click()
    const panel = page.getByRole('tabpanel', { name: copy.tab_outreach, exact: true })
    await expect(panel.getByText(copy.upgrade_title, { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: copy.upgrade_cta })).toHaveAttribute('href', `/${lang}/pricing`)
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(calls).toBe(0)
  })
}
