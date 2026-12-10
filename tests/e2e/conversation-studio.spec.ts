import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import { savedStudioEvidence } from '../../__tests__/helpers/studio-evidence'
import { platformName } from '../../lib/brand-month/labels'

function escapeRegExp(text: string) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

const LIVE_ANSWER_ROUTE = 'https://studio.fixture/api/dashboard/clients/*/studio/answer'

async function fixture(page: Page, lang: string, empty = false, scan = false, liveCap?: number, quotaError = false, free = false, reads = false, opportunities: 'saved' | 'empty' | 'pending' = 'saved', attach: 'ready' | 'empty' | 'unavailable' = 'ready', streaming = false, remaining?: number) {
  // Native smooth scrolling can keep a mobile target moving as replies grow.
  // Use supported reduced motion, without forced clicks or skipped assertions.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const directory = process.env.STUDIO_HTML_DIR ?? '.next/component-fixtures/STUDIO'
  const js = readFileSync(`${directory}/fixture.js`, 'utf8')
  const css = readFileSync(`${directory}/build.css`, 'utf8')
  const requests: string[] = []
  const liveRequests: { prompt: string; platforms: string[]; language: string; threadId: string; position: number; attachedSourceId?: string }[] = []
  const liveAccepts: string[] = []
  const saveRequests: { source: unknown; ruleVersion: string; fingerprint: string; locale: string }[] = []
  // Block and record ALL attempted outbound requests, including provider URLs,
  // unexpected same-origin calls and browser-triggered source prefetches.
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort() })
  const keywordRequests: string[] = []
  await page.route('https://studio.fixture/api/dashboard/clients/*/studio/dataforseo', route => {
    const { keyword } = route.request().postDataJSON()
    keywordRequests.push(keyword)
    return route.fulfill({ json: { snapshot: {
      status: 'ok', keyword, locationPending: true, locationCode: 2344, languageCode: 'zh-TW',
      week: { weekStart: '2026-11-02', timeZone: 'Asia/Hong_Kong', remaining: 19, cap: 20 },
      items: [{ rank: 1, title: 'Bakery guide', url: 'https://bakery.example/guide', domain: 'bakery.example' }],
    } } })
  })
  await page.route(LIVE_ANSWER_ROUTE, route => {
    const body = route.request().postDataJSON()
    liveRequests.push(body)
    liveAccepts.push(route.request().headers()['accept'] ?? '')
    if (quotaError) return route.fulfill({ status: 429, json: { error: 'STUDIO_QUOTA_EXCEEDED' } })
    const answerList = body.platforms.map((platform: string) => ({
      platform, coverage: platform === 'gemini-flash' ? 'present' : 'missing',
      answer: platform === 'gemini-flash' ? 'MOCK LIVE ANSWER' : null,
      model: 'mock-live-model', startedAt: '2026-10-28T00:00:00Z', durationMs: 12, finishReason: 'stop', grounding: 'none',
      searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
      citations: [{ url: 'https://source.example/live', title: 'Live source' }, { url: 'http://127.0.0.1/private', title: 'Unsafe' }],
      error: platform === 'gemini-flash' ? null : 'PROVIDER_UNAVAILABLE',
    }))
    const reply = { quota: { cap: 5, remaining: 3, scope: 'account' }, answers: answerList }
    if (streaming) {
      // One SSE body: the client parser applies deltas, then replaces the partial
      // text with the terminal reply the buffered route would have returned.
      const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
      return route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8',
        body: [frame('start', { platforms: body.platforms }), frame('delta', { platform: 'gemini-flash', text: 'MOCK LIVE ' }), frame('delta', { platform: 'gemini-flash', text: 'ANSWER' }), frame('done', reply)].join('') })
    }
    return route.fulfill({ json: reply })
  })
  await page.route('**/api/clients/*/work-items', route => {
    saveRequests.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: { item: { id: '55555555-5555-4555-8555-555555555555', clientId: '11111111-1111-4111-8111-111111111111', status: 'draft' } } })
  })
  const params = new URLSearchParams()
  if (empty) params.set('empty', '1')
  if (scan) params.set('scan', '1')
  if (liveCap !== undefined) params.set('live', String(liveCap))
  if (remaining !== undefined) params.set('remaining', String(remaining))
  if (streaming) params.set('streaming', '1')
  if (free) params.set('free', '1')
  if (reads) params.set('reads', '1')
  params.set('opps', opportunities)
  params.set('attach', attach)
  const url = `https://studio.fixture/${lang}${params.size ? `?${params}` : ''}`
  await page.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Studio fixture</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
  }))
  await page.goto(url)
  return { copy: (lang === 'en' ? en : zh).conversationStudio, requests, liveRequests, liveAccepts, saveRequests, keywordRequests }
}

async function openHistoryList(page: Page, label: string) {
  const history = page.getByRole('navigation', { name: label, exact: true })
  const collapsed = history.getByRole('button', { name: label, exact: true, expanded: false })
  if (await collapsed.isVisible()) await collapsed.click()
  const list = history.getByRole('list')
  await expect(list).toBeVisible()
  return list
}

async function holdStream(page: Page) {
  // Playwright fulfills the whole response at once. Release two real SSE frames
  // separately so the test can read an earlier message while the answer grows.
  await page.evaluate(() => {
    const original = window.fetch.bind(window)
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (!response.headers.get('content-type')?.includes('text/event-stream')) return response
      const frames = (await response.text()).trimEnd().split('\n\n')
      const encoder = new TextEncoder()
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(frames.slice(0, 2).join('\n\n') + '\n\n'))
          window.addEventListener('studio-next-delta', () => controller.enqueue(encoder.encode(frames[2] + '\n\n')), { once: true })
          window.addEventListener('studio-settle', () => {
            controller.enqueue(encoder.encode(frames[3] + '\n\n'))
            controller.close()
          }, { once: true })
        },
      }), { headers: response.headers })
    }
  })
}

for (const lang of ['en', 'zh-HK']) {
  test(`home tasks fill and focus, filters narrow cards, and start opens discussion in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const home = page.locator('#studio-home')
    await expect(home).toBeVisible()
    await expect(page.getByRole('log')).toHaveCount(0)
    await expect(home.locator('.as-template')).toHaveCount(6)
    await expect(home.locator('.as-filter')).toHaveCount(5)
    const composer = page.locator('#studio-composer')
    await expect(home.getByText(copy.featureShellNote, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: copy.heroTitle, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: copy.chooseDocuments, exact: true })).toBeEnabled()
    await expect(page.getByText(copy.sources.unavailable, { exact: true })).toBeVisible()
    for (const [category, keys] of [
      ['discover', ['opportunity', 'competitors']], ['improve', ['improve', 'brief']],
      ['monitor', ['pulse']], ['report', ['report']],
    ] as const) {
      const chip = page.getByRole('button', { name: copy.filters[category], exact: true })
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await expect(home.locator('.as-template')).toHaveCount(keys.length)
      for (const key of keys) await expect(home.getByRole('button', { name: copy.templates[key].label, exact: true })).toBeVisible()
    }
    await page.getByRole('button', { name: copy.filters.all, exact: true }).click()
    for (const key of ['opportunity', 'improve', 'brief', 'competitors', 'pulse', 'report'] as const) {
      await page.getByRole('button', { name: copy.templates[key].label, exact: true }).click()
      await expect(composer).toHaveValue(copy.templates[key].prompt)
      await expect(composer).toBeFocused()
    }
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await expect(composer).toHaveValue(copy.templates.brief.prompt)
    await expect(composer).toBeFocused()
    await page.locator('button[type="submit"]').click()
    await expect(home).toHaveCount(0)
    await expect(page.getByRole('log')).toBeVisible()
    await expect(page.locator('.as-template')).toHaveCount(0)
    expect(requests).toEqual([])
  })
  test(`keyword research uses the submitted question and shows the ranked source in ${lang}`, async ({ page }) => {
    const { copy, keywordRequests, requests } = await fixture(page, lang)
    const question = lang === 'en' ? 'Where can I buy sourdough?' : '哪裡可以買到酸種麵包？'
    await page.getByRole('button', { name: copy.templates.competitors.label, exact: true }).click()
    await page.locator('#studio-composer').fill(question)
    expect(keywordRequests).toEqual([])
    await page.locator('button[type="submit"]').click()

    await page.locator('.as-turn-details > summary').click()
    const snapshot = page.locator('section.as-note').filter({ hasText: copy.dfs.status.ok })
    await expect(snapshot).toContainText(question)
    expect(keywordRequests).toEqual([question])
    expect(requests).toEqual([])
    await snapshot.getByText(copy.dfs.items, { exact: true }).click()
    await expect(snapshot.getByRole('link', { name: 'Bakery guide' })).toHaveAttribute('href', 'https://bakery.example/guide')
  })

  test(`live Send shows the answer, safe sources and partial failure in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5)
    await expect(page.getByText(copy.live.badge, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.scopeNote, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.live.notice, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.live.temporaryCap, { exact: true })).toHaveCount(0)
    await page.locator('.as-platform-picker > summary').click()
    await page.getByRole('checkbox', { name: 'ChatGPT', exact: true }).check()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2'), exact: true }).click()
    const panel = page.getByRole('region', { name: copy.live.replyLabel.replace('{number}', '1'), exact: true })
    await expect(panel).not.toContainText(copy.live.unverified)
    await expect(panel).toHaveClass(/as-live-result/)
    await expect(panel.getByRole('heading', { name: copy.live.title, exact: true })).toBeVisible()
    const surfaces = await panel.evaluate(el => ({
      live: getComputedStyle(el).backgroundColor,
      saved: getComputedStyle(document.querySelector('.as-saved-reply .as-result')!).backgroundColor,
      border: parseFloat(getComputedStyle(el).borderLeftWidth),
    }))
    expect(surfaces.live).not.toBe(surfaces.saved)
    expect(surfaces.border).toBeGreaterThanOrEqual(3)
    await expect(panel).toContainText('MOCK LIVE ANSWER')
    await expect(panel).toContainText(copy.live.missing)
    const record = savedStudioEvidence.observations[0]
    const action = page.getByRole('button', { name: copy.answerAction.observation.replace('{platform}', platformName(record.platform)).replace('{question}', record.question), exact: true })
    await expect(action).toBeVisible()
    await action.click()
    await expect(page.locator('#studio-inspected-source-0')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(action).toBeFocused()
    await page.locator('.as-turn-details > summary').click()
    await page.locator('.as-turn-details').getByRole('button', { name: `${copy.evidence.open} · Gemini`, exact: true }).click()
    const inspector = page.getByRole('dialog', { name: copy.evidence.panelTitle })
    await expect(inspector).toContainText(copy.live.searchUnknown)
    await expect(inspector).toContainText('mock-live-model')
    // The start time is shown readably (Hong Kong time); the exact instant stays machine-readable.
    await expect(inspector.locator('time[datetime="2026-10-28T00:00:00Z"]').first()).toBeVisible()
    await expect(inspector).not.toContainText('2026-10-28T00:00:00Z')
    await expect(inspector.getByRole('link', { name: 'Live source' }).first()).toHaveAttribute('href', 'https://source.example/live')
    await expect(inspector.getByRole('link', { name: 'Unsafe' })).toHaveCount(0)
    await expect(page.locator('#studio-inspected-live-0')).toBeFocused()
    await inspector.getByRole('button', { name: copy.evidence.close, exact: true }).click()
    await expect(page.getByRole('log')).toContainText(copy.evidence.savedSummary)
    // LIVE now carries the persisted thread and turn so the server can replay this
    // conversation; the fixture assigns the first turn position 0.
    expect(liveRequests).toHaveLength(1)
    expect(liveRequests[0]).toMatchObject({ prompt: copy.templates.brief.prompt, platforms: ['gemini-flash', 'gpt-4o'], language: lang, threadId: expect.any(String), position: 0 })
    await page.locator('#studio-composer').fill('Second question only')
    await page.locator('button[type="submit"]').click()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2'), exact: true }).click()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toHaveCount(2)
    expect(liveRequests[1]).toMatchObject({ prompt: 'Second question only', platforms: ['gemini-flash', 'gpt-4o'], language: lang, threadId: liveRequests[0].threadId, position: 1 })
    expect(requests).toEqual([])
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
      for (const width of [320, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await page.reload()
    await expect(page.locator('#studio-home')).toBeVisible()
    expect(requests).toEqual([])
  })

  test(`streaming preserves the reader’s position through the final reply in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests, liveAccepts } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', true)
    await holdStream(page)
    await page.locator('.as-platform-picker > summary').click()
    await page.getByRole('checkbox', { name: 'ChatGPT', exact: true }).check()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2'), exact: true }).click()
    const panel = page.getByRole('region', { name: copy.live.replyLabel.replace('{number}', '1'), exact: true })
    await expect(panel.getByText('MOCK LIVE', { exact: true })).toBeInViewport()
    await expect(page.locator('.as-answer').last()).toBeFocused()
    const question = page.locator('.as-question').last()
    const readingTop = await question.evaluate(node => {
      node.scrollIntoView({ block: 'start', behavior: 'instant' })
      return node.getBoundingClientRect().top
    })
    await page.evaluate(() => window.dispatchEvent(new Event('studio-next-delta')))
    await expect(panel.getByText('MOCK LIVE ANSWER', { exact: true })).toBeAttached()
    expect(await question.evaluate(node => node.getBoundingClientRect().top)).toBeCloseTo(readingTop, 0)
    await page.evaluate(() => window.dispatchEvent(new Event('studio-settle')))
    await expect(panel.locator('.as-live-answer')).toHaveCount(2)
    expect(await question.evaluate(node => node.getBoundingClientRect().top)).toBeCloseTo(readingTop, 0)
    await expect(panel).toContainText('MOCK LIVE ANSWER')
    await expect(panel).toContainText(copy.live.missing)
    // The browser negotiated SSE, and the terminal reply replaced the partial
    // streaming text rather than being appended to it.
    expect(liveAccepts[0]).toContain('text/event-stream')
    expect(liveRequests).toHaveLength(1)
    expect(liveRequests[0]).toMatchObject({ prompt: copy.templates.brief.prompt, platforms: ['gemini-flash', 'gpt-4o'], language: lang })
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toHaveCount(1)
    await expect(page.getByText(copy.live.streaming, { exact: true })).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test(`weekly Pulse keeps its original stream in evidence and shows missing models inline in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', true)
    await holdStream(page)
    await page.locator('.as-platform-picker > summary').click()
    await page.getByRole('checkbox', { name: 'ChatGPT', exact: true }).check()
    await page.getByRole('button', { name: copy.templates.pulse.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2'), exact: true }).click()
    const details = page.locator('.as-turn-details')
    await expect(page.getByRole('button', { name: copy.live.stop })).toBeVisible()
    await expect(details.getByText('MOCK LIVE', { exact: true })).toBeAttached()
    await expect(page.getByText('MOCK LIVE', { exact: true })).toBeHidden()
    await details.locator(':scope > summary').click()
    await expect(details.getByText('MOCK LIVE', { exact: true })).toBeVisible()
    await details.locator(':scope > summary').click()
    await page.evaluate(() => {
      window.dispatchEvent(new Event('studio-next-delta'))
      window.dispatchEvent(new Event('studio-settle'))
    })
    await expect(page.getByText(copy.live.missing, { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: copy.pulseAnswer.weekly })).toBeVisible()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeHidden()
    await details.locator(':scope > summary').click()
    await expect(details.getByText('MOCK LIVE ANSWER', { exact: true })).toBeVisible()
  })

  test(`attaches one approved source explicitly and only sends its id with ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5)
    const choose = page.getByRole('button', { name: copy.chooseDocuments, exact: true })
    await expect(choose).toBeEnabled()
    await choose.click()
    await page.getByRole('button', { name: /Approved brand facts/ }).click()
    const badge = `${copy.attach.badge} · Approved brand facts`
    await expect(page.locator('form').getByText(badge, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText(badge)
    expect(liveRequests).toHaveLength(1)
    expect(liveRequests[0]).toMatchObject({
      prompt: copy.templates.brief.prompt, platforms: ['gemini-flash'], language: lang,
      attachedSourceId: '33333333-3333-4333-8333-333333333333',
      threadId: expect.any(String), position: 0,
    })
    await page.locator('form').getByRole('button', { name: copy.attach.clear, exact: true }).click()
    await expect(page.locator('form').getByText(badge, { exact: true })).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test(`attach picker keeps empty and unavailable choices honest in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'empty')
    await page.getByRole('button', { name: copy.chooseDocuments, exact: true }).click()
    await expect(page.getByText(copy.attach.empty, { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: copy.attach.manageSources, exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/11111111-1111-4111-8111-111111111111/sources`)
    const unavailable = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'unavailable')
    await page.getByRole('button', { name: unavailable.copy.chooseDocuments, exact: true }).click()
    await expect(page.getByText(unavailable.copy.attach.unavailable, { exact: true })).toBeVisible()
  })

  test(`page improvement uses only owned saved scans and held outcomes stay explicit in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, false, true)
    await page.getByRole('button', { name: copy.templates.improve.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const log = page.getByRole('log')
    await expect(log.getByTestId('owned-scan-evidence')).toBeHidden()
    await page.locator('.as-turn-details > summary').click()
    await expect(log.getByTestId('owned-scan-evidence')).toBeVisible()
    await expect(log).not.toContainText('offers sourdough')
    await expect(log.locator('.as-conclusion-headline')).toBeVisible()
    await expect(log.locator('.as-research li')).toHaveCount(2)
    await expect(log.locator('.as-research')).not.toContainText('2026-10-26')
    for (const task of ['opportunity', 'report'] as const) {
      await page.getByRole('button', { name: copy.title, exact: true }).click()
      await page.getByRole('button', { name: copy.templates[task].label, exact: true }).click()
      await page.locator('button[type="submit"]').click()
      if (task === 'report') {
        await expect(log.getByRole('link', { name: copy.answerAction.report })).toHaveAttribute('href', /40000000-0000-4000-8000-000000000001/)
      } else {
        await expect(log.getByRole('button', { name: copy.saveWorkItemDraft }).first()).toBeVisible()
      }
    }
    expect(requests).toEqual([])
  })

  test(`opportunity READ shows saved suggestions, honest empty/pending states and I5 in ${lang}`, async ({ page }) => {
    const saved = await fixture(page, lang)
    await page.getByRole('button', { name: saved.copy.templates.opportunity.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const log = page.getByRole('log')
    await page.locator('.as-turn-details > summary').click()
    await expect(log.getByRole('heading', { name: 'Review question coverage', exact: true })).toBeVisible()
    await expect(log.getByRole('heading', { name: 'Review frequently asked questions', exact: true })).toBeVisible()
    await expect(log).toContainText('30000000-0000-4000-8000-000000000001')
    await expect(log).toContainText('c11_faq')
    await expect(log.getByRole('link', { name: saved.copy.destinations.opportunities, exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/11111111-1111-4111-8111-111111111111/opportunities`)
    expect(saved.requests).toEqual([])

    for (const state of ['empty', 'pending'] as const) {
      const next = await fixture(page, lang, false, false, undefined, false, false, false, state)
      await page.getByRole('button', { name: next.copy.templates.opportunity.label, exact: true }).click()
      await page.locator('button[type="submit"]').click()
      await expect(page.getByRole('log')).toContainText(next.copy.templates.opportunity[state])
      await expect(page.getByRole('log')).not.toContainText('Review question coverage')
      expect(next.requests).toEqual([])
    }
  })

  test(`saves a saveable opportunity as a real work-item draft in ${lang}`, async ({ page }) => {
    const { copy, requests, saveRequests } = await fixture(page, lang)
    await page.getByRole('button', { name: copy.templates.opportunity.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const log = page.getByRole('log')
    const save = log.getByRole('button', { name: copy.saveWorkItemDraft, exact: true }).first()
    await expect(save).toBeEnabled()
    await save.click()
    await expect(log.getByRole('link', { name: copy.openWorkItemDraft, exact: true }).first())
      .toHaveAttribute('href', `/${lang}/dashboard/11111111-1111-4111-8111-111111111111/work-items/55555555-5555-4555-8555-555555555555/versions`)
    await expect(log).toContainText(copy.workItemDraftSaved)
    expect(saveRequests).toEqual([{
      source: { kind: 'pulse-metric', id: '30000000-0000-4000-8000-000000000001' },
      ruleVersion: 'pulse-brand-absent.v1',
      fingerprint: 'a'.repeat(64),
      locale: lang,
    }])
    expect(requests).toEqual([])
  })

  test(`cap zero allows saved-evidence sends without any model transport in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 0)
    await expect(page.getByText(copy.live.disabled, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await expect(page.locator('button[type="submit"]')).toBeEnabled()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText(copy.evidence.savedSummary)
    expect(liveRequests).toEqual([])
    expect(requests).toEqual([])
  })

  test(`a plan with no platforms still allows saved-evidence sends in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5, false, true)
    await expect(page.getByText(copy.live.upgrade, { exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await expect(page.locator('.as-platform-picker')).toHaveCount(0)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await expect(page.locator('button[type="submit"]')).toBeEnabled()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText(copy.evidence.savedSummary)
    expect(liveRequests).toEqual([])
    expect(requests).toEqual([])
  })

  test(`the composer's Send button never overlaps its tools on a 375px screen in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const { copy } = await fixture(page, lang, false, false, 5)
    await page.locator('#studio-composer').fill('A question')
    const send = await page.locator('button[type="submit"]').boundingBox()
    const choose = await page.getByRole('button', { name: copy.chooseDocuments, exact: true }).boundingBox()
    expect(send && choose).toBeTruthy()
    const overlaps = send!.x < choose!.x + choose!.width && choose!.x < send!.x + send!.width && send!.y < choose!.y + choose!.height && choose!.y < send!.y + send!.height
    expect(overlaps).toBe(false)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  })

  test(`Send shows what it will spend in AI replies, and the cost goes when LIVE is off, in ${lang}`, async ({ page }) => {
    const { copy, liveRequests } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', false, 4)
    const send = page.locator('button[type="submit"]')
    // Written out rather than derived from the ICU message, so a broken plural shows up here.
    const cost = (count: number) => lang === 'en' ? `${count} AI ${count === 1 ? 'reply' : 'replies'} (4 left)` : `${count} 個 AI 回覆（尚餘 4 個）`
    await page.locator('#studio-composer').fill('Which buying questions do we miss?')
    // The first live platform is selected by default: Send names the one reply it uses.
    await expect(send.locator('.as-send-cost')).toHaveText(cost(1))
    // The cost is visual only; the button is still called Send and describes the full cost.
    await expect(page.getByRole('button', { name: copy.send, exact: true })).toBeVisible()
    await expect(send).toHaveAccessibleDescription(copy.live.sendCostDescriptionLeft.replace('{count}', '1').replace('{remaining}', '4'))
    const picker = page.locator('.as-platform-picker')
    await picker.locator('summary').click()
    await picker.getByRole('checkbox', { name: 'ChatGPT', exact: true }).check()
    await expect(send.locator('.as-send-cost')).toHaveText(cost(2))
    for (const box of await picker.getByRole('checkbox').all()) await box.uncheck()
    await expect(send.locator('.as-send-cost')).toHaveCount(0)
    await expect(send).not.toHaveAttribute('aria-describedby')
    await send.click()
    await expect(page.locator('.as-answer .as-conclusion')).toBeVisible()
    expect(liveRequests).toEqual([])
  })

  test(`deselecting every live model still sends the weekly question from saved evidence in ${lang}`, async ({ page }) => {
    const { copy, liveRequests } = await fixture(page, lang, false, false, 5)
    const picker = page.locator('.as-platform-picker')
    await picker.locator('summary').click()
    await picker.getByRole('checkbox', { name: 'Gemini' }).uncheck()
    await expect(picker.locator('summary')).toHaveText(copy.live.savedMode)
    await expect(page.locator('form').getByText(copy.live.selectPlatform)).toBeVisible()
    await page.locator('#studio-composer').fill(copy.templates.pulse.prompt)
    await page.locator('#studio-composer').press('Enter')
    await expect(page.locator('.as-answer .as-conclusion')).toBeVisible()
    expect(liveRequests).toEqual([])
    await picker.locator('summary').click()
    await picker.getByRole('checkbox', { name: 'Gemini' }).check()
    await expect(picker.locator('summary')).toHaveText(copy.live.selector.replace('{count}', '1'))
  })

  test(`quota rejection preserves saved evidence and keeps saved-only sends open in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5, true)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('alert')).toHaveText(copy.live.exhausted.replace('{cap}', '5'))
    await expect(page.locator('form').getByText(copy.live.savedOnly, { exact: true })).toHaveCount(1)
    await expect(page.locator('.as-platform-picker input').first()).toBeDisabled()
    await expect(page.getByRole('log')).toContainText(copy.evidence.savedSummary)
    expect(liveRequests).toHaveLength(1)
    // Exhausted LIVE must not block the saved-evidence path: a second Send still
    // saves an answer and never calls the paid route again.
    await page.locator('#studio-composer').fill('Saved-only follow-up')
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText('Saved-only follow-up')
    expect(liveRequests).toHaveLength(1)
    expect(requests).toEqual([])
  })

  test(`saved evidence, citations and temporary threads without outbound HTTP in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await expect(page.getByText(copy.savedBadge, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.scopeNote, { exact: true })).toHaveCount(0)
    await expect(page.getByText(copy.savedNotice, { exact: true })).toHaveCount(0)
    const composer = page.locator('#studio-composer')
    const send = page.locator('button[type="submit"]')
    const log = page.getByRole('log')
    await expect(send).toBeDisabled()
    await composer.fill('   ')
    await expect(send).toBeDisabled()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await expect(composer).toHaveValue(copy.templates.brief.prompt)
    await expect(composer).toBeFocused()
    await send.click()
    await expect(log).toContainText(copy.evidence.savedSummary)
    await expect(log).toContainText('Example Brand offers sourdough.')
    await expect(log).toContainText(copy.evidence.historicalQuote)
    await expect(log.locator('.as-answer')).toBeFocused()
    const savedReply = log.locator('.as-saved-reply').filter({ has: page.locator('.as-conclusion-headline') })
    await expect(savedReply.locator('.as-conclusion-headline')).toBeInViewport()
    expect(await savedReply.evaluate(node => {
      const question = node.closest('.as-answer')?.previousElementSibling
      const trace = node.closest('.as-answer')?.querySelector('.as-trace')
      const composer = document.querySelector('#studio-composer')
      return Boolean(question?.matches('.as-question') && trace && composer
        && (node.compareDocumentPosition(trace) & Node.DOCUMENT_POSITION_FOLLOWING)
        && (trace.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING))
    })).toBe(true)
    await log.locator('.as-turn-details > summary').click()
    await log.getByRole('button', { name: `${copy.evidence.open} [1]`, exact: true }).click()
    const inspector = page.getByRole('dialog', { name: copy.evidence.panelTitle })
    await expect(inspector.getByRole('link', { name: 'Bread', exact: true })).toHaveAttribute('href', 'https://example.com/bread')
    await expect(inspector).toContainText('30000000-0000-4000-8000-000000000001')
    // Readable for people; the exact instant stays machine-readable.
    await expect(inspector.locator('time[datetime="2026-10-27T03:00:00Z"]').first()).toBeAttached()
    await expect(inspector).not.toContainText('2026-10-27T03:00:00Z')
    await expect(inspector).toContainText(copy.evidence.searchUnknown)
    await expect(inspector).toContainText(copy.evidence.status.missing)
    await expect(inspector).toContainText(copy.evidence.status.unsupported)
    await page.keyboard.press('Escape')
    await expect(composer).toHaveValue('')
    await composer.fill('Keep this draft')
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    await expect(log).toHaveCount(0)
    await composer.fill('unrelated helicopters')
    await send.click()
    await expect(log).toContainText(copy.evidence.insufficient)
    await expect(log).not.toContainText('offers sourdough')
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    const history = await openHistoryList(page, copy.recentThreadsTitle)
    await history.getByRole('button').filter({ hasText: copy.templates.brief.label }).click()
    await expect(composer).toHaveValue('Keep this draft')
    await expect(log).not.toContainText('unrelated helicopters')
    // Clear the selected task explicitly before asking an unrelated question.
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    await page.getByRole('button', { name: copy.templates.pulse.label, exact: true }).click()
    await page.getByRole('button', { name: copy.skillChip.clear, exact: true }).click()
    await composer.fill('Is sourdough gluten free today?')
    await send.click()
    await expect(log).toContainText(copy.evidence.questionLimit)
    expect(requests).toEqual([])
    await page.reload()
    await expect(page.locator('#studio-home')).toBeVisible()
    await expect(log).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test(`all saved-data templates and insufficient competitor comparison in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    for (const key of ['pulse', 'report', 'competitors'] as const) {
      if (await page.locator('#studio-discussion').count()) await page.getByRole('button', { name: copy.title, exact: true }).click()
      await page.getByRole('button', { name: copy.templates[key].label, exact: true }).click()
      await page.locator('button[type="submit"]').click()
      if (key === 'pulse') {
        await expect(page.getByRole('log').getByRole('link', { name: copy.pulseAnswer.weekly })).toBeVisible()
        continue
      }
      await expect(page.getByRole('log')).toContainText(key === 'competitors' ? copy.evidence.comparisonLimit : copy.evidence.savedSummary)
      await expect(page.getByRole('log')).toContainText('Example Brand offers sourdough.')
    }
    expect(requests).toEqual([])
  })

  test(`empty evidence stays insufficient and has no invented sources in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, true)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const log = page.getByRole('log')
    await expect(log.locator('.as-conclusion-headline')).toBeVisible()
    await expect(log.locator('.as-turn-details')).toHaveCount(0)
    await expect(log.locator('.as-research')).toHaveCount(0)
    await expect(log.getByRole('link')).toHaveCount(0)
    await expect(log.getByRole('button', { name: copy.branchBrief })).toBeVisible()
    await expect(page.locator('#studio-discussion > header')).not.toContainText('2026-10-26')
    expect(requests).toEqual([])
  })

  test(`IME, accessibility and reflow in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, false, true)
    const composer = page.locator('#studio-composer')
    await composer.fill('廣東話測試')
    await composer.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 })
    await expect(page.getByRole('log')).toHaveCount(0)
    await expect(composer).toHaveValue('廣東話測試')
    await composer.press('End')
    await composer.press('Shift+Enter')
    await expect(composer).toHaveValue('廣東話測試\n')
    await expect(page.getByRole('log')).toHaveCount(0)
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText(copy.evidence.insufficient)
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await composer.fill('Follow-up question')
    await composer.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 })
    await composer.press('End')
    await composer.press('Shift+Enter')
    await expect(composer).toHaveValue('Follow-up question\n')
    await expect(page.locator('.as-answer-label')).toHaveCount(1)
    await page.locator('button[type="submit"]').click()
    const latest = page.locator('.as-answer').last()
    await latest.locator('.as-turn-details > summary').click()
    await latest.getByRole('button', { name: copy.evidence.open, exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(copy.evidence.noSources)
    await page.keyboard.press('Escape')
    await composer.fill('x'.repeat(300))
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
      for (const width of [320, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    expect(requests).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`studio-${lang}.png`), fullPage: true })
  })

  test(`discussion header, actual research and result actions expose existing evidence in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const header = page.locator('#studio-discussion > header')
    await expect(header).not.toContainText(copy.briefEyebrow)
    // Unedited task sends are titled "<label> · <date>" so repeat runs of a task are told apart.
    await expect(header.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^${escapeRegExp(copy.templates.brief.label)} · .+`))
    await expect(header).not.toContainText(copy.localeBadge)
    await expect(header).not.toContainText(copy.savedWeek.replace('{week}', '2026-10-26'))
    await expect(page.locator('.as-question')).toContainText(copy.templates.brief.prompt)
    await expect(page.locator('.as-answer-label')).toHaveText(copy.answerLabel)
    const steps = page.locator('.as-research')
    await page.locator('.as-turn-details > summary').click()
    await expect(steps.getByText(copy.evidence.stepsTitle, { exact: true })).toBeVisible()
    await expect(steps.locator('li')).toHaveCount(3)
    await expect(steps).toContainText('2026-10-26')
    await expect(steps).not.toContainText(/DataForSEO|Firecrawl|GSC|OpenRouter/)
    await expect(page.getByRole('heading', { name: 'Which bakery offers sourdough?', exact: true })).toBeVisible()
    await expect(page.getByText(copy.honesty.searchDemandPending, { exact: true })).toBeVisible()
    // The card opens the aside and focuses the selected source without a request.
    await page.getByRole('button', { name: `${copy.evidence.open} [1]`, exact: true }).click()
    await expect(page.getByRole('link', { name: 'Bread', exact: true })).toBeVisible()
    await expect(page.locator('[id$="source-0"]')).toBeFocused()
    await expect(page.locator('#aiso-studio aside')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('textbox', { name: copy.followUpLabel, exact: true })).toBeVisible()
    expect(requests).toEqual([])
  })

  test(`inspector contains focus, closes and honestly presents loaded reads in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, true, undefined, false, false, true)
    await page.getByRole('button', { name: copy.templates.report.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await page.locator('.as-turn-details > summary').click()
    const trigger = page.getByRole('button', { name: `${copy.evidence.open} [1]`, exact: true })
    await trigger.click()
    const inspector = page.getByRole('dialog', { name: copy.evidence.panelTitle })
    await expect(inspector).toBeVisible()
    await expect(page.locator('#studio-inspected-source-0')).toBeFocused()
    for (const key of ['brandDocuments', 'searchConsole', 'dataForSeo', 'firecrawl', 'aiCitations'] as const) await expect(inspector).toContainText(copy.evidence[key])
    await expect(inspector).toContainText('Approved brand facts')
    await expect(inspector).toContainText(copy.evidence.approvedVersion.replace('{version}', '2'))
    await expect(inspector).toContainText(copy.evidence.documentsReadOnly)
    await expect(inspector).toContainText(copy.evidence.sync.synced)
    await expect(inspector).toContainText(copy.gsc.title)
    await expect(inspector).toContainText(copy.gsc.country)
    await expect(inspector).toContainText(copy.gsc.status.ok)
    await expect(inspector).toContainText(copy.gsc.complete.replace('{date}', '2026-10-30'))
    await expect(inspector).toContainText(`${copy.gsc.clicks}: 20`)
    await expect(inspector).toContainText(`${copy.gsc.impressions}: 500`)
    await expect(inspector).not.toContainText(copy.evidence.notQueried)
    await expect(inspector).not.toContainText(copy.gsc.notRun)
    // Post–Stage 6 vendor opacity: evidence backends appear under plan-generic names only.
    await expect(inspector).not.toContainText(/DataForSEO|Firecrawl/)
    await expect(inspector).toContainText(copy.evidence.coverageMeaning)
    await expect(inspector).not.toContainText(copy.honesty.noEstimatedNumbers)
    await expect(inspector).toContainText('40000000-0000-4000-8000-000000000001')
    await expect(inspector.getByRole('button')).toHaveCount(1)
    const close = inspector.getByRole('button', { name: copy.evidence.close, exact: true })
    await close.focus()
    await inspector.evaluate(el => { el.scrollTop = 0 })
    await inspector.hover()
    await page.mouse.wheel(0, 250)
    await expect.poll(() => inspector.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    // The last focusable control: "Technical details" disclosures now follow the links.
    const lastLink = inspector.locator('a[href], summary').last()
    await lastLink.focus()
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(lastLink).toBeFocused()
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
      for (const width of [1440, 900, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const geometry = await page.locator('.as-inspector').evaluate(el => ({ width: el.getBoundingClientRect().width, columns: getComputedStyle(el.parentElement!).gridTemplateColumns.split(' ').length }))
        expect(geometry.columns).toBe(width > 900 ? 2 : 1)
        if (width > 900) expect(geometry.width).toBe(240)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await page.keyboard.press('Escape')
    await expect(inspector).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await close.click()
    await expect(trigger).toBeFocused()
    // A later unrelated answer must not borrow a previous turn's sources.
    await page.locator('#studio-composer').fill('unrelated helicopters')
    await page.locator('button[type="submit"]').click()
    const latest = page.locator('.as-answer').last()
    await latest.locator('.as-turn-details > summary').click()
    await latest.getByRole('button', { name: copy.evidence.open, exact: true }).click()
    await expect(inspector).toContainText('unrelated helicopters')
    await expect(inspector).toContainText(copy.evidence.noSources)
    await expect(inspector).not.toContainText('30000000-0000-4000-8000-000000000001')
    await page.keyboard.press('Escape')
    expect(liveRequests).toEqual([])
    expect(requests).toEqual([])
  })

  test(`separate brief carries context, isolates drafts, sends explicitly and clears on reload in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5)
    const toast = page.locator('.as-toast')
    await expect(toast).toHaveAttribute('role', 'status')
    await expect(toast).toHaveAttribute('aria-live', 'polite')
    await expect(toast).toHaveAttribute('aria-atomic', 'true')
    await expect(toast).toBeEmpty()
    await page.getByRole('button', { name: copy.templates.pulse.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText(copy.pulseAnswer.originalReply, { exact: true })).toBeAttached()
    await expect(page.getByRole('link', { name: copy.pulseAnswer.weekly })).toBeVisible()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeHidden()
    const original = page.locator('.as-turn-details > summary')
    await expect(original).toHaveText(lang === 'en' ? 'View evidence (1 observation)' : '查看依據（1 筆觀察）')
    await expect(page.getByText(copy.pulseAnswer.originalReply, { exact: true })).toBeHidden()
    await original.click()
    await expect(page.getByText(copy.pulseAnswer.originalReply, { exact: true })).toBeVisible()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeVisible()
    await original.click()
    await expect(page.getByRole('link', { name: copy.pulseAnswer.weekly })).toBeVisible()
    const composer = page.locator('#studio-composer')
    await composer.fill('Keep source draft')
    await page.locator('.as-turn-details > summary').click()
    await page.getByRole('button', { name: copy.branchBrief, exact: true }).click()
    await expect(toast).toHaveText(copy.branchOpened)
    await expect(toast).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const title = copy.branchTitle.replace('{title}', copy.templates.pulse.label)
    const header = page.locator('#studio-discussion > header')
    await expect(header.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^${escapeRegExp(title)} · .+`))
    await expect(header).not.toContainText(copy.discussionEyebrow)
    await expect(header).toContainText(copy.branchedFrom.replace('{title}', copy.templates.pulse.label))
    await expect(header).not.toContainText(copy.templates.pulse.prompt)
    await expect(header).not.toContainText(copy.savedWeek.replace('{week}', '2026-10-26'))
    await expect(page.locator('.as-question')).toHaveCount(0)
    await expect(page.locator('.as-research')).toHaveCount(0)
    const summary = [copy.evidence.savedSummary, copy.evidence.summaryScope, copy.honesty.searchDemandPending].join(' ')
    await expect(composer).toHaveValue(copy.branchContextPrompt.replace('{goal}', copy.templates.pulse.prompt).replace('{prompt}', copy.templates.pulse.prompt).replace('{summary}', summary))
    await expect(composer).toBeFocused()
    expect(await composer.evaluate(el => {
      const textarea = el as HTMLTextAreaElement
      return { start: textarea.selectionStart, end: textarea.selectionEnd, scroll: textarea.scrollTop }
    })).toEqual({ start: 0, end: 0, scroll: 0 })
    expect(liveRequests).toHaveLength(1)
    // Branching itself never dispatches. Explicit send keeps the original B2 shape.
    const briefPrompt = await composer.inputValue()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeAttached()
    await expect(toast).toHaveText(copy.followUpSent)
    expect(liveRequests[1]).toMatchObject({ prompt: briefPrompt, platforms: ['gemini-flash'], language: lang, threadId: expect.any(String), position: expect.any(Number) })
    await expect(header).not.toContainText(copy.discussionEyebrow)
    await composer.fill('Keep brief draft')
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    const history = await openHistoryList(page, copy.recentThreadsTitle)
    await expect(history.getByRole('listitem')).toHaveCount(2)
    await history.getByRole('button').filter({ hasText: new RegExp(`^${escapeRegExp(copy.templates.pulse.label)} · `) }).click()
    await expect(composer).toHaveValue('Keep source draft')
    await expect(page.locator('.as-question')).toHaveCount(1)
    await expect(header).not.toContainText(copy.discussionEyebrow)
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    await openHistoryList(page, copy.recentThreadsTitle)
    await history.getByRole('button').filter({ hasText: new RegExp(`^${escapeRegExp(title)} · `) }).click()
    await expect(composer).toHaveValue('Keep brief draft')
    await page.reload()
    await expect(page.locator('#studio-home')).toBeVisible()
    await expect(composer).toHaveValue('')
    await expect(toast).toBeEmpty()
    expect(liveRequests).toHaveLength(2)
    expect(requests).toEqual([])
  })

  test(`brief branches use the selected turn and keep unverified source bodies out of the seed in ${lang}`, async ({ page }) => {
    const { copy, requests, liveRequests } = await fixture(page, lang, false, false, 5, false, false, true)
    const composer = page.locator('#studio-composer')
    await page.getByRole('button', { name: copy.templates.pulse.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText(copy.pulseAnswer.originalReply, { exact: true })).toBeAttached()
    await expect(page.getByRole('link', { name: copy.pulseAnswer.weekly })).toBeVisible()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeHidden()
    await composer.fill('unrelated helicopters')
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toHaveCount(2)
    await expect(page.locator('.as-toast')).toHaveText(copy.followUpSent)
    await composer.fill('Source-only unsent text')
    await page.locator('.as-turn-details > summary').last().click()
    await page.getByRole('button', { name: copy.branchBrief, exact: true }).last().click()
    const seed = await composer.inputValue()
    expect(seed).toContain(copy.templates.pulse.prompt)
    expect(seed).toContain('unrelated helicopters')
    expect(seed).toContain(copy.evidence.insufficient)
    expect(seed).toContain(copy.evidence.questionLimit)
    expect(seed).toContain(copy.honesty.searchDemandPending)
    expect(seed).not.toMatch(/MOCK LIVE ANSWER|Example Brand offers sourdough|Approved brand facts|Source-only unsent text/)
    expect(seed.length).toBeLessThanOrEqual(1000)
    await expect(composer).toBeFocused()
    expect(await composer.evaluate(el => (el as HTMLTextAreaElement).selectionStart)).toBe(0)
    await expect(page.getByRole('log')).toBeEmpty()
    await expect(page.locator('.as-toast')).toHaveText(copy.branchOpened)
    await expect(page.getByRole('button', { name: copy.chooseDocuments, exact: true })).toBeEnabled()
    expect(liveRequests).toHaveLength(2)
    await composer.fill('Editable brief only')
    await expect(composer).toHaveValue('Editable brief only')
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    await expect(page.locator('.as-toast')).toBeEmpty()
    const history = await openHistoryList(page, copy.recentThreadsTitle)
    await history.getByRole('button').filter({ hasText: new RegExp(`^${escapeRegExp(copy.templates.pulse.label)} · `) }).click()
    await expect(composer).toHaveValue('Source-only unsent text')
    // The earlier card must still branch its own result, not the latest turn.
    await page.locator('.as-turn-details > summary').first().click()
    await page.getByRole('button', { name: copy.branchBrief, exact: true }).first().click()
    const earlierSeed = await composer.inputValue()
    expect(earlierSeed).toContain(copy.evidence.savedSummary)
    expect(earlierSeed).not.toContain('unrelated helicopters')
    expect(liveRequests).toHaveLength(2)
    expect(requests).toEqual([])
  })

  test(`research, saved/live honesty and inspector remain reachable with the keyboard in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, false, false, 5)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText('MOCK LIVE ANSWER', { exact: true })).toBeVisible()
    const tabTo = async (selector: string) => {
      for (let i = 0; i < 50; i++) {
        await page.keyboard.press('Tab')
        if (await page.locator(selector).evaluate(el => el === document.activeElement)) return
      }
      throw Error(`Keyboard could not reach ${selector}`)
    }
    await tabTo('.as-turn-details > summary')
    await page.keyboard.press('Enter')
    await expect(page.locator('.as-research li')).toHaveCount(3)
    await expect(page.getByText(copy.honesty.searchDemandPending, { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: copy.live.title, exact: true })).toBeVisible()
    await expect(page.locator('.as-live-result')).not.toContainText(copy.live.unverified)
    await tabTo('.as-saved-reply > .as-result .as-result-actions > button:first-child')
    await page.keyboard.press('Enter')
    const inspector = page.getByRole('dialog', { name: copy.evidence.panelTitle })
    await expect(inspector).toContainText(copy.evidence.coverageMeaning)
    await expect(inspector).not.toContainText(copy.honesty.noEstimatedNumbers)
    await page.keyboard.press('Escape')
    await tabTo('.as-model-actions button[aria-haspopup="dialog"]')
    await page.keyboard.press('Enter')
    await expect(inspector).toContainText(copy.live.searchUnknown)
    await expect(page.locator('#studio-inspected-live-0')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByText(copy.honesty.missingIsNotZero, { exact: true })).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(requests).toEqual([])
  })

  test(`live model Markdown renders as safe text and links in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang, false, false, 5)
    await page.unroute(LIVE_ANSWER_ROUTE)
    await page.route(LIVE_ANSWER_ROUTE, route => route.fulfill({
      json: {
        quota: { cap: 5, remaining: 4, scope: 'account' },
        answers: [{
          platform: 'gemini-flash', coverage: 'present',
          answer: '**Bold**\n\n- one\n- two\n\n`code` [ok](https://example.com/a) [bad](javascript:alert(1)) <script>alert(1)</script>',
          model: 'mock-live-model', startedAt: '2026-10-28T00:00:00Z', durationMs: 1, finishReason: 'stop', grounding: 'none',
          searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' }, citations: [], error: null,
        }],
      },
    }))
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const panel = page.getByRole('region', { name: copy.live.replyLabel.replace('{number}', '1'), exact: true })
    await expect(panel.locator('strong').first()).toHaveText('Bold')
    await expect(panel.locator('ul.as-md-list > li')).toHaveCount(2)
    await expect(panel.getByRole('link', { name: 'ok', exact: true })).toHaveAttribute('href', 'https://example.com/a')
    await expect(panel.getByRole('link', { name: 'bad', exact: true })).toHaveCount(0)
    await expect(panel.locator('script')).toHaveCount(0)
    await expect(panel).toContainText('<script>alert(1)</script>')
  })

  test(`live answers copy to the clipboard in ${lang}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { copy } = await fixture(page, lang, false, false, 5)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const panel = page.getByRole('region', { name: copy.live.replyLabel.replace('{number}', '1'), exact: true })
    await expect(panel).toContainText('MOCK LIVE ANSWER')
    await page.locator('.as-turn-details > summary').click()
    await page.locator('.as-model-actions').getByRole('button', { name: copy.live.copy, exact: true }).click()
    await expect(page.locator('.as-model-actions').getByRole('button', { name: copy.live.copied, exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('MOCK LIVE ANSWER')
  })

  test(`stopping a live answer returns control and reads the saved turn back in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', true)
    await page.unroute(LIVE_ANSWER_ROUTE)
    await page.route(LIVE_ANSWER_ROUTE, async route => {
      // Hold the answer open so the stop control is reachable; the client aborts
      // it, and this best-effort fulfilment simply never lands.
      await new Promise(resolve => setTimeout(resolve, 5000))
      try { await route.fulfill({ json: { quota: { cap: 5, remaining: 4, scope: 'account' }, answers: [] } }) } catch { /* request was aborted */ }
    })
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('button', { name: copy.live.stop, exact: true })).toBeVisible()
    await page.getByRole('button', { name: copy.live.stop, exact: true }).click()
    await expect(page.locator('.as-toast')).toHaveText(copy.live.stopped)
    await expect(page.getByRole('button', { name: copy.live.stop, exact: true })).toHaveCount(0)
    await expect(page.locator('#studio-composer')).toBeVisible()
    expect(requests).toEqual([])
  })

  test(`a failed live answer offers an edit-and-retry path in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang, false, false, 5)
    await page.unroute(LIVE_ANSWER_ROUTE)
    await page.route(LIVE_ANSWER_ROUTE, route => route.fulfill({ status: 500, json: { error: 'STUDIO_ANSWER_UNKNOWN' } }))
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const retry = page.getByRole('button', { name: copy.live.retryPrompt, exact: true })
    await expect(retry).toBeVisible()
    await retry.click()
    await expect(page.locator('#studio-composer')).toHaveValue(copy.templates.brief.prompt)
  })

  test(`the composer confirms multi-model cost on send in ${lang}`, async ({ page }) => {
    const { copy, liveRequests } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', false, 3)
    await expect(page.getByText(copy.live.remainingComposer.replace('{count}', '3').replace('{cap}', '5'), { exact: true })).toHaveCount(0)
    await page.locator('.as-platform-picker > summary').click()
    await page.getByRole('checkbox', { name: 'ChatGPT', exact: true }).check()
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    const confirm = page.getByRole('group', { name: copy.live.confirmTitle })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText(copy.live.confirmCost.replaceAll('{count}', '2').replace('{cap}', '5'))
    expect(liveRequests).toEqual([])
    await page.getByRole('button', { name: copy.threadActions.cancel, exact: true }).click()
    await expect(confirm).toHaveCount(0)
    await page.locator('button[type="submit"]').click()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2'), exact: true }).click()
    await expect(page.getByRole('log')).toBeVisible()
    // The model request is sent only after the turn is saved (async): poll, never read once.
    await expect.poll(() => liveRequests.length).toBe(1)
    expect(liveRequests[0].platforms).toEqual(['gemini-flash', 'gpt-4o'])
  })

  test(`zero remaining starts saved-only without blocking Send in ${lang}`, async ({ page }) => {
    const { copy, liveRequests } = await fixture(page, lang, false, false, 5, false, false, false, 'saved', 'ready', false, 0)
    await expect(page.getByText(copy.live.savedOnly, { exact: true })).toBeVisible()
    await expect(page.getByText(copy.live.remainingComposer.replace('{count}', '0').replace('{cap}', '5'), { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toContainText(copy.evidence.savedSummary)
    expect(liveRequests).toEqual([])
  })

  test(`landing offers the last discussion first and resumes it in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await page.getByRole('button', { name: copy.templates.brief.label, exact: true }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('log')).toBeVisible()
    await expect(page.locator('h1.as-thread-heading')).toContainText(copy.templates.brief.label)
    await page.getByRole('button', { name: copy.title, exact: true }).click()
    const resume = page.locator('.as-resume')
    await expect(resume).toBeVisible()
    await expect(resume).toContainText(copy.resumeLast)
    await expect(resume).toContainText(copy.templates.brief.label)
    const resumeComesFirst = await page.evaluate(() => {
      const card = document.querySelector('.as-resume')
      const templates = document.querySelector('#studio-home .as-template')
      return Boolean(card && templates && (card.compareDocumentPosition(templates) & Node.DOCUMENT_POSITION_FOLLOWING))
    })
    expect(resumeComesFirst).toBe(true)
    await resume.click()
    await expect(page.getByRole('log')).toBeVisible()
    expect(requests).toEqual([])
  })
}
