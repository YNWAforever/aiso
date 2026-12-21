import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import type { ObservationCopy } from '@/components/observations/copy'

const clientId = '11111111-1111-4111-8111-111111111111'
const promptId = '22222222-2222-4222-8222-222222222222'
async function fixture(page: Page, lang: string, sme = false): Promise<ObservationCopy> {
  const dir = process.env.C9B_HTML_DIR,
    css = process.env.C9B_CSS_PATH
  test.skip(!dir || !css, 'C9B fixture paths required')
  const copy = JSON.parse(readFileSync(`${dir}/${lang}-copy.json`, 'utf8'))
  const html = readFileSync(`${dir}/${lang}-${sme ? 'sme' : 'default'}.html`, 'utf8')
  const style = readFileSync(css!, 'utf8'),
    js = readFileSync(`${dir}/observation-fixture.js`, 'utf8')
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route(`https://observation.fixture/${lang}`, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>C9b observations</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${style}</style></head><body>${html}<script>${js}</script></body></html>`,
    }),
  )
  await page.goto(`https://observation.fixture/${lang}`)
  await page.waitForFunction(() =>
    Boolean(
      (window as Window & { observationFixtureReady?: boolean })
        .observationFixtureReady,
    ),
  )
  expect(errors).toEqual([])
  return copy
}
const response = (result: 'success' | 'incomplete' = 'success') => ({
  schemaVersion: 1,
  clientId,
  selectedWeek: '2026-09-01',
  weeks: ['2026-09-01', '2026-08-25'],
  questionsTruncated: false,
  questions: [],
  items: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      sourceKind: 'pulse-metric',
      promptId: null,
      question: 'Response historical question',
      platform: 'ChatGPT',
      scanWeek: '2026-09-01',
      recordedAt: null,
      collectedAt: null,
      model: null,
      market: null,
      result,
      hasAnswer: result === 'success',
      brandMentioned: result === 'success' ? false : null,
      currentPrompt: null,
      limitations: [],
    },
  ],
  counts: { recordedRows: 3, successfulRows: 1, incompleteRows: 2 },
  nextCursor: null as string | null,
})

async function openFilters(page: Page, copy: ObservationCopy) {
  const details = page.locator('details').filter({
    has: page.locator('summary', { hasText: copy.smeFilter }),
  }).first()
  if ((await details.getAttribute('open')) === null) {
    await details.locator(':scope > summary').click()
  }
}

async function openRecordingDetails(page: Page, copy: ObservationCopy) {
  const details = page.locator('details').filter({
    has: page.locator('summary', { hasText: copy.smeDetails }),
  }).first()
  if ((await details.getAttribute('open')) === null) {
    await details.locator(':scope > summary').click()
  }
}

for (const lang of ['en', 'zh-HK']) {
  for (const width of [390, 1440]) {
    test(`SME empty answers offer scoped read-only monitoring status at ${width}px in ${lang}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const copy = await fixture(page, lang, true)
      let writes = 0
      await page.route('**/api/**', route => {
        if (route.request().method() !== 'GET') writes++
        return route.fulfill({ json: { ...response(), items: [], nextCursor: null, counts: { recordedRows: 0, successfulRows: 0, incompleteRows: 0 } } })
      })
      await page.locator('summary').filter({ hasText: copy.smeFilter }).first().click()
      await page.getByRole('button', { name: copy.smeClearFilters, exact: true }).click()
      const status = page.getByRole('link', { name: copy.smeMonitoringStatus, exact: true })
      await expect(status).toBeVisible()
      await expect(status).toHaveAttribute('href', `/${lang}/dashboard/${clientId}?step=monitor&run=77777777-7777-4777-8777-777777777777#first-monitoring`)
      await status.focus()
      await expect(status).toBeFocused()
      expect(writes).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    })
    test(`SME answers keep filters, evidence and focus at ${width}px in ${lang}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const copy = await fixture(page, lang, true)
      const week = page.getByRole('combobox', { name: copy.week, exact: true })
      await expect(week).toBeVisible()
      const result = page.getByRole('combobox', { name: copy.result, exact: true })
      await expect(result).not.toBeVisible()
      const filter = page.locator('summary').filter({ hasText: copy.smeFilter }).first()
      await filter.focus()
      await page.keyboard.press('Enter')
      await expect(result).toBeVisible()
      const requests: URL[] = []
      await page.route('**/api/clients/*/observations?*', route => {
        requests.push(new URL(route.request().url()))
        return route.fulfill({ json: response() })
      })
      await page.getByRole('button', { name: copy.smeClearFilters, exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Response historical question' })).toBeVisible()
      expect(requests[0].searchParams.get('run')).toBe('77777777-7777-4777-8777-777777777777')
      expect(requests[0].searchParams.get('limit')).toBe('1')
      expect(requests[0].searchParams.get('week')).toBe('2026-09-01')
      expect(requests[0].searchParams.has('platform')).toBe(false)
      expect(requests[0].searchParams.has('result')).toBe(false)
      await result.selectOption('success')
      await expect(page.getByRole('status')).toBeEmpty()
      await expect(page.locator(`section[aria-label="${copy.smeStatsLabel}"]`)).toContainText('1')
      expect(requests.at(-1)?.searchParams.get('result')).toBe('success')
      await page.route('**/api/clients/*/observations/*', route => route.fulfill({ json: { observation: {
        ...response().items[0], rawAnswer: '<script>window.bad=true</script> Saved test answer.',
        promptSnapshot: null, brandSnapshot: null,
        requestedModel: 'test/requested', collector: 'test-collector', collectorVersion: 'test', providerRequestId: null,
        classification: { status: 'classified', method: 'test', version: 'test', brandMentioned: false, sentiment: 'unknown', matchedText: [] },
        links: [{ url: 'https://example.com/evidence', kind: 'text-link' }], providerFinishReason: null, searchEvidence: null, grounding: null,
      } } }))
      const trigger = page.getByRole('button', { name: copy.smeViewAnswer, exact: true })
      await trigger.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('<script>window.bad=true</script> Saved test answer.', { exact: true })).toBeVisible()
      await expect(dialog.getByText(copy.smeEvidenceNote, { exact: true })).toBeVisible()
      expect(await page.evaluate(() => Object.hasOwn(window, 'bad'))).toBe(false)
      await expect(dialog.getByText('test-collector', { exact: true })).not.toBeVisible()
      await dialog.locator('summary').click()
      await expect(dialog.getByText('test-collector', { exact: true })).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'https://example.com/evidence' })).toHaveAttribute('rel', 'noopener noreferrer')
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    })
  }
  test(`opens a confirmed no-overview record from an unversioned dashboard URL in ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, true)
    const row = { ...response().items[0], platform: 'google-aio', result: 'no_overview', brandMentioned: null, hasAnswer: false,
      aioContext: { locationCode: 2344, languageCode: 'zh-TW' } }
    await page.route('**/api/clients/*/observations?*', async route => {
      expect(new URL(route.request().url()).searchParams.get('v')).toBe('2')
      await route.fulfill({ json: { ...response(), schemaVersion: 2, items: [row], counts: { recordedRows: 1, successfulRows: 0, incompleteRows: 0, noOverviewRows: 1 } } })
    })
    await page.route('**/api/clients/*/observations/*', async route => {
      const query = new URL(route.request().url()).searchParams
      expect(query.get('v')).toBe('2')
      expect(query.get('run')).toBe('77777777-7777-4777-8777-777777777777')
      await route.fulfill({ json: { observation: { ...row, promptSnapshot: null, rawAnswer: null, classification: {} } } })
    })
    await page.locator('summary').filter({ hasText: copy.smeFilter }).first().click()
    await page.getByRole('combobox', { name: copy.result, exact: true }).selectOption('no_overview')
    await page.getByRole('button', { name: copy.smeViewRecord, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(copy.noOverviewNote)).toBeVisible()
    await expect(dialog.getByText('zh-TW')).toBeVisible()
    const url = new URL(page.url())
    expect(url.searchParams.get('observation')).toBe(row.id)
    expect(url.searchParams.has('v')).toBe(false)
    expect(url.searchParams.get('result')).toBe('no_overview')
  })

  test(`shows the conflicting brand name alongside the saved answer in ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang, true)
    const row = {
      ...response('incomplete').items[0], question: '光大證券國際嘅手續費同佣金點樣收費？',
      platform: 'google-aio', hasAnswer: true, brandMentioned: null,
    }
    const answer = '香港光大證券國際的手續費及佣金會按賬戶類別收取。'
    await page.route('**/api/clients/*/observations?*', route => route.fulfill({
      json: { ...response(), items: [row], counts: { recordedRows: 1, successfulRows: 0, incompleteRows: 1 } },
    }))
    await page.route('**/api/clients/*/observations/*', route => route.fulfill({ json: { observation: {
      ...row, rawAnswer: answer, limitations: ['mention-identity-unverified'],
      classification: { status: 'fallback', method: 'literal-absence', brandMentioned: null, sentiment: 'unknown', matchedText: ['光大證券國際'] },
      links: [], promptSnapshot: null, brandSnapshot: null,
    } } }))
    await page.locator('summary').filter({ hasText: copy.smeFilter }).first().click()
    await page.getByRole('combobox', { name: copy.result, exact: true }).selectOption('incomplete')
    await expect(page.getByRole('article')).toContainText(copy.smeMentionUnknown)
    await page.getByRole('button', { name: copy.smeViewAnswer, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(answer, {exact: true})).toBeVisible()
    await expect(dialog.getByText(copy.mentionIdentityUnverified, {exact: true})).toBeVisible()
    await expect(dialog.getByText(copy.smeNotMentioned, {exact: true})).toHaveCount(0)
  })

  test(`T09 original answer modal retries, keeps filters and restores focus in ${lang}`,async({page})=>{
    await page.setViewportSize({width:375,height:900})
    const copy=await fixture(page,lang)
    let calls=0
    await page.route('**/api/clients/*/observations/*',async route=>{
      if(++calls===1){await route.fulfill({status:503,json:{error:'OBSERVATIONS_UNAVAILABLE'}});return}
      const detail={...response().items[0],id:'33333333-3333-4333-8333-333333333333',question:'Frozen question',rawAnswer:'<script>window.bad=true</script> Original answer.',
        promptSnapshot:{question:'Frozen question',language:'en',market:'HK',category:null},brandSnapshot:{name:'Frozen brand',competitors:[]},
        model:'synthetic/old-served-model',requestedModel:'synthetic/requested-model',market:'HK',collector:'openrouter_api',collectorVersion:'fixture.v1',providerRequestId:'synthetic',
        classification:{status:'fallback',method:'literal-evidence-abstention',version:'fixture.v1',brandMentioned:null,sentiment:'unknown',matchedText:['Frozen brand']},
        links:[{url:'https://example.com/page',kind:'text-link'}],limitations:['collection-time-unrecorded']}
      if(calls===3){detail.rawAnswer='';detail.hasAnswer=false}
      await route.fulfill({json:{observation:detail}})
    })
    const trigger=page.getByRole('button',{name:copy.smeViewAnswer})
    await trigger.focus();await page.keyboard.press('Enter')
    const modal=page.getByRole('dialog',{name:copy.detailTitle})
    await expect(modal).toBeVisible();await expect(modal.getByRole('alert')).toContainText(copy.detailError)
    await modal.getByRole('button',{name:copy.retry}).click()
    await expect(modal.getByText('<script>window.bad=true</script> Original answer.',{exact:true})).toBeVisible()
    expect(await page.evaluate(()=>Object.hasOwn(window,'bad'))).toBe(false)
    await modal.locator('summary').filter({hasText:copy.smeTechnical}).click()
    await expect(modal.getByText('synthetic/old-served-model',{exact:true})).toBeVisible()
    await expect(modal.getByText(copy.textLink+':',{exact:true})).toBeVisible()
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([])
    expect(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true)
    await page.screenshot({path:`artifacts/aiso/T09/${lang}-detail.png`,fullPage:true})
    await page.keyboard.press('Escape');await expect(modal).toHaveCount(0);await expect(trigger).toBeFocused()
    await expect(page.getByRole('combobox',{name:copy.week,exact:true})).toHaveValue('2026-09-01')
    await trigger.click();await expect(page.getByRole('dialog').getByText(copy.noAnswer,{exact:true})).toBeVisible()
    await page.getByRole('button',{name:copy.closeDetail}).click();await expect(trigger).toBeFocused()
  })
  test(`C9b filters, preserves localized copy and reflows in ${lang}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 })
    const copy = await fixture(page, lang)
    await page.route('**/api/clients/*/observations?*', (route) =>
      route.fulfill({ json: response() }),
    )
    await openFilters(page, copy)
    await page
      .getByRole('combobox', { name: copy.result, exact: true })
      .selectOption('success')
    await expect(
      page.getByRole('heading', {
        name: 'Response historical question',
      }),
    ).toBeVisible()
    const stats = page.locator(`section[aria-label="${copy.smeStatsLabel}"]`)
    await expect(stats).toContainText(copy.smeRecorded)
    await expect(stats.locator('div').filter({ hasText: copy.smeRecorded })).toContainText('1')
    await expect(
      page.getByText(copy.smeGroupMeta.replace('{platforms}', '1').replace('{mentioned}', '0').replace('{notMentioned}', '1'), { exact: true }),
    ).toBeVisible()
    await openRecordingDetails(page, copy)
    await expect(
      page.getByText(copy.unknownModel, { exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('listitem').getByText(copy.smeNotMentioned, { exact: true })).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  })

  test(`C9b keyboard loading, failure and retry in ${lang}`, async ({
    page,
  }) => {
    const copy = await fixture(page, lang)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    await page.route('**/api/clients/*/observations?*', async (route) => {
      if (++calls === 1) {
        await gate
        await route.fulfill({
          status: 503,
          json: { error: 'OBSERVATIONS_UNAVAILABLE' },
        })
      } else await route.fulfill({ json: response() })
    })
    await openFilters(page, copy)
    const result = page.getByRole('combobox', {
      name: copy.result,
      exact: true,
    })
    await result.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Tab')
    await expect(result).toHaveValue('success')
    await expect(page.getByRole('status')).toHaveText(copy.loading)
    await result.focus()
    release()
    await expect(page.getByRole('alert')).toContainText(copy.loadError)
    await expect(result).toBeFocused()
    await page.getByRole('button', { name: copy.retry }).click()
    await expect(
      page.getByRole('heading', {
        name: 'Response historical question',
      }),
    ).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test(`C9b later filter wins a response race in ${lang}`, async ({ page }) => {
    const copy = await fixture(page, lang)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    await page.route('**/api/clients/*/observations?*', async (route) => {
      if (++calls === 1) {
        await gate
        await route
          .fulfill({
            json: {
              ...response(),
              counts: {
                recordedRows: 99,
                successfulRows: 99,
                incompleteRows: 0,
              },
            },
          })
          .catch(() => {})
      } else await route.fulfill({ json: response('incomplete') })
    })
    await openFilters(page, copy)
    const result = page.getByRole('combobox', {
      name: copy.result,
      exact: true,
    })
    await result.selectOption('success')
    await expect.poll(() => calls).toBe(1)
    await result.selectOption('incomplete')
    await expect(page.getByText(copy.noAnswer, { exact: true })).toBeVisible()
    release()
    await expect(
      page.locator(`section[aria-label="${copy.smeStatsLabel}"]`),
    ).not.toContainText('99')
    await expect(result).toHaveValue('incomplete')
  })

  /**
   * Submit the platform filter without racing the datalist popup.
   *
   * The field carries `list="observation-platforms"`, and Chromium spends the
   * first Enter dismissing an open popup rather than submitting the form.
   * Whether the popup is open depends on how many options `platforms` has
   * accumulated from earlier responses, so the same keystroke submitted on some
   * runs and not others. Both observed failures showed `submitPlatform` never
   * running at all: no request fired, and no alert appeared even though that
   * handler sets the error flag unconditionally on entry.
   *
   * That is browser behaviour, not a product defect — a person who meets an open
   * popup presses Enter twice, which is what every datalist does. The test was
   * the thing assuming one keystroke always submits.
   *
   * `requestSubmit()` fires the same submit event the key would, so every
   * assertion below still exercises ObservationWorkspace.submitPlatform.
   */
  async function submitPlatformFilter(page: Page): Promise<void> {
    await page
      .locator('form:has(input[name="platform"])')
      .evaluate(form => { (form as HTMLFormElement).requestSubmit() })
  }

  test(`C9b accepts and clears an unlisted bounded platform in ${lang}`, async ({
    page,
  }) => {
    const copy = await fixture(page, lang)
    await openFilters(page, copy)
    const requests: URLSearchParams[] = []
    await page.route('**/api/clients/*/observations?*', async (route) => {
      requests.push(new URL(route.request().url()).searchParams)
      await route.fulfill({ json: response() })
    })
    const platform = page.getByRole('combobox', {
      name: copy.platform,
      exact: true,
    })

    await platform.fill('DeepSeek')
    await submitPlatformFilter(page)
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0].get('platform')).toBe('DeepSeek')

    await platform.fill('')
    await submitPlatformFilter(page)
    await expect.poll(() => requests.length).toBe(2)
    expect(requests[1].has('platform')).toBe(false)

    const eighty = '😀'.repeat(80)
    await platform.fill(eighty)
    await submitPlatformFilter(page)
    await expect.poll(() => requests.length).toBe(3)
    expect(requests[2].get('platform')).toBe(eighty)

    await platform.fill(`${eighty}😀`)
    await submitPlatformFilter(page)
    await expect(page.getByRole('alert')).toHaveText(copy.platformInvalid)
    await expect.poll(() => requests.length).toBe(3)
    await expect(platform).toBeFocused()
  })
  test(`C9b pins filters, resets paging and retries the same page in ${lang}`, async ({
    page,
  }) => {
    const copy = await fixture(page, lang)
    await openFilters(page, copy)
    const requests: URLSearchParams[] = []
    let failPage = true
    await page.route('**/api/clients/*/observations?*', async (route) => {
      const query = new URL(route.request().url()).searchParams
      requests.push(query)
      if (query.has('cursor') && failPage) {
        failPage = false
        await route.fulfill({
          status: 503,
          json: { error: 'OBSERVATIONS_UNAVAILABLE' },
        })
        return
      }
      const data = response()
      data.nextCursor = 'second-page'
      if (query.has('cursor')) data.items[0].question = 'Second page question'
      await route.fulfill({ json: data })
    })
    await page
      .getByRole('combobox', { name: copy.question, exact: true })
      .selectOption(promptId)
    await expect(
      page.getByRole('heading', {
        name: 'Response historical question',
      }),
    ).toBeVisible()
    await expect(
      page.getByRole('combobox', { name: copy.question, exact: true }),
    ).toHaveValue(promptId)
    await expect(
      page.getByRole('option', { name: copy.archivedQuestion }),
    ).toHaveCount(1)
    await page
      .getByRole('combobox', { name: copy.platform, exact: true })
      .fill('ChatGPT')
    await page.getByRole('button', { name: copy.applyPlatform }).click()
    await expect.poll(() => requests.length).toBe(2)
    await expect(page.getByRole('status')).toBeEmpty()
    await page.getByRole('button', { name: copy.next }).click()
    await expect(page.getByRole('alert')).toContainText(copy.loadError)
    await page.getByRole('button', { name: copy.retry }).click()
    await expect(
      page.getByRole('heading', {
        name: 'Second page question',
      }),
    ).toBeVisible()
    expect(requests[2].toString()).toBe(requests[3].toString())
    expect(requests[3].get('cursor')).toBe('second-page')
    expect(requests[3].get('promptId')).toBe(promptId)
    expect(requests[3].get('platform')).toBe('ChatGPT')
    expect(requests[3].get('week')).toBe('2026-09-01')
    await page
      .getByRole('combobox', { name: copy.week, exact: true })
      .selectOption('2026-08-25')
    await expect.poll(() => requests.length).toBe(5)
    expect(requests[4].has('cursor')).toBe(false)
    expect(requests[4].get('week')).toBe('2026-08-25')
    await expect(page.getByRole('status')).toBeEmpty()
    await page
      .getByRole('combobox', { name: copy.result, exact: true })
      .selectOption('success')
    await expect.poll(() => requests.length).toBe(6)
    expect(requests[5].has('cursor')).toBe(false)
    expect(requests[5].get('week')).toBe('2026-08-25')
  })
}
