import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

async function openFixture(page: Page, lang: string, scan?: string) {
  const url = new URL(`https://onboarding.fixture/${lang}`)
  if (scan) url.searchParams.set('scan', scan)
  const dir = process.env.AISO_ONBOARDING_HTML_DIR
  if (!dir) throw new Error('AISO_ONBOARDING_HTML_DIR is required; generate the real component fixture first')
  const js = readFileSync(`${dir}/fixture.js`, 'utf8'),css=readFileSync(`${dir}/build.css`,'utf8')
  await page.route('**/*', route => route.abort())
  await page.route(requestUrl => requestUrl.href === url.href, route => route.fulfill({ contentType: 'text/html',
    body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Onboarding recovery</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>` }))
  await page.goto(url.href)
  await page.waitForFunction(() => Boolean((window as Window & { aisoFixtureReady?: boolean }).aisoFixtureReady))
}
async function finalStep(page: Page, lang: string) {
  const next = lang === 'en' ? 'Continue' : '繼續'
  await page.getByRole('button', { name: next, exact: true }).click()
  await page.getByRole('textbox', { name: lang === 'en' ? 'Your website domain' : '你的網站域名' }).fill('synthetic.test')
  await page.getByRole('button', { name: next, exact: true }).click()
  await page.locator('#onboarding-language').selectOption(lang === 'en' ? 'zh-HK' : 'en')
  await page.locator('#onboarding-region').selectOption('TW')
  await page.getByRole('button', { name: next, exact: true }).click()
  await page.locator('#onboarding-description').fill('Persistent synthetic draft')
}
for (const lang of ['en', 'zh-HK']) {
  test(`keeps the brand region when tracking a different market in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    await page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true }).click()
    const region = page.locator('#onboarding-region')
    const market = page.locator('#onboarding-market')
    await region.selectOption('HK')
    await expect(market).toHaveValue('HK')
    await market.selectOption('TW')
    await page.reload()
    await expect(region).toHaveValue('HK')
    await expect(market).toHaveValue('TW')
    await region.selectOption('SG')
    await expect(market).toHaveValue('TW')
    await page.getByRole('button', { name: lang === 'en' ? 'Continue' : '繼續', exact: true }).click()
    const submitted = page.waitForRequest('**/api/onboarding/complete')
    await page.route('**/api/onboarding/complete', route => route.fulfill({ json: {
      clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'pending' },
    } }))
    await page.getByRole('button', { name: /later|稍後/ }).click()
    expect((await submitted).postDataJSON()).toMatchObject({ region: 'SG', market: 'TW', deferQuestions: true })
  })
  test(`clearing the question market keeps the brand region through a retry in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const next = page.getByRole('button', { name: lang === 'en' ? 'Continue' : '繼續', exact: true })
    await page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true }).click()
    await page.locator('#onboarding-market').selectOption('')
    await page.reload()
    await expect(page.locator('#onboarding-market')).toHaveValue('')
    await expect(page.locator('#onboarding-region')).toHaveValue('TW')
    await next.click()
    const clientId = '11111111-1111-4111-8111-111111111111'
    const submitted: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      const body = route.request().postDataJSON()
      submitted.push(body)
      return route.fulfill({ json: { clientId, progress: { prompts: body.market ? 'ready' : 'pending' } } })
    })
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
    await page.getByRole('button', { name: lang === 'en' ? 'Choose question language and market' : '選擇問題語言及市場', exact: true }).click()
    expect(submitted).toHaveLength(1)
    expect(submitted[0]).toMatchObject({ region: 'TW', market: null })
    await page.locator('#onboarding-market').selectOption('HK')
    await next.click()
    await page.getByRole('button', { name: lang === 'en' ? 'Retry question setup' : '重試問題設定', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', `/${lang}/dashboard/${clientId}`)
    expect(submitted).toHaveLength(3)
    expect(submitted[1]).toEqual({ ...submitted[0], deferQuestions: true })
    expect(submitted[2]).toMatchObject({ clientId, region: 'TW', market: 'HK' })
    expect(submitted[2].intentKey).not.toBe(submitted[0].intentKey)
  })
  test(`concurrent Settings edits lead back to the saved brand in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const clientId = '11111111-1111-4111-8111-111111111111'
    let requests = 0
    await page.route('**/api/onboarding/complete', route => ++requests === 1
      ? route.fulfill({ json: { clientId, progress: { prompts: 'failed' } } })
      : route.fulfill({ status: 409, json: { error: 'ONBOARDING_COMPETITORS_CHANGED' } }))
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact:true }).click()
    await page.locator('#onboarding-competitor').fill('Updated rival')
    await page.getByRole('button', { name: lang === 'en' ? 'Retry question setup' : '重試問題設定', exact:true }).click()
    await expect(page.getByRole('alert')).toContainText(lang === 'en' ? 'changed in Settings' : '已在設定中更改')
    await expect(page.getByRole('link', { name: lang === 'en' ? 'Review saved brands' : '覆核已儲存的品牌' })).toHaveAttribute('href', `/${lang}/dashboard/${clientId}`)
  })
  test(`a confirmed alias cannot also be counted as a competitor in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    await page.locator('#onboarding-competitor').fill('Studio Rival')
    await page.locator('#onboarding-competitor').press('Enter')
    await page.locator('#onboarding-aliases').fill('ＳＴＵＤＩＯ Rival')
    const bodies: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
    })
    const finish = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
    await finish.click()
    await expect(page.getByRole('alert')).toContainText(lang === 'en' ? 'alternate name' : '品牌名稱或別名')
    expect(bodies).toHaveLength(0)
    await page.getByRole('button', { name: /Studio Rival/ }).click()
    await finish.click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard\/11111111/)
    expect(bodies[0].brandAliases).toEqual(['ＳＴＵＤＩＯ Rival'])
    expect(bodies[0].competitors).toBeUndefined()
  })
  test(`deferring questions saves the reviewed brand and opens its workspace in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    await page.locator('#onboarding-aliases').fill('合成品牌')
    const bodies: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'pending' } } })
    })
    await page.getByRole('button', { name: /later|稍後/ }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ deferQuestions: true, brandAliases: ['合成品牌'], market: 'TW', description: 'Persistent synthetic draft' })
    await expect(page.locator('html')).toHaveAttribute('data-navigation', `/${lang}/dashboard/11111111-1111-4111-8111-111111111111?step=overview`)
  })
  test(`recovery checks the earlier save before generating for the edited brand in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const clientId = '11111111-1111-4111-8111-111111111111'
    const bodies: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      const body = route.request().postDataJSON()
      bodies.push(body)
      if (bodies.length === 1) return route.abort('failed')
      return route.fulfill({ json: { clientId, progress: { prompts: body.deferQuestions ? 'pending' : 'ready' } } })
    })
    const finish = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
    await finish.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.locator('#onboarding-aliases').fill('新名稱')
    await finish.click()
    await expect.poll(() => bodies.length).toBeGreaterThan(1)
    expect(bodies[1]).toEqual({ ...bodies[0], deferQuestions: true })
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard\/11111111/)
    expect(bodies[2]).toMatchObject({ clientId, brandAliases: ['新名稱'] })
    expect(bodies[2].intentKey).not.toBe(bodies[0].intentKey)
    expect(bodies[2].deferQuestions).not.toBe(true)
  })
  test(`partial seed resumes the same intent and brand after reload in ${lang}`, async ({ page }) => {
    await openFixture(page, lang); await finalStep(page, lang)
    const clientId = '11111111-1111-4111-8111-111111111111'
    const bodies: Array<Record<string, unknown>> = []
    await page.route('**/api/onboarding/complete', route => {
      const body = route.request().postDataJSON(); bodies.push(body)
      return route.fulfill({ json: { clientId, intentKey: body.intentKey, trialEndsAt: '2026-10-10T00:00:00.000Z',
        progress: { clientId, prompts: bodies.length === 1 ? 'failed' : 'ready', promptCount: bodies.length === 1 ? 0 : 24, retryable: bodies.length === 1 } } })
    })
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
    const workspace = page.getByRole('button', { name: lang === 'en' ? 'Open workspace' : '開啟工作區', exact: true })
    await expect(workspace).toBeVisible()
    await page.screenshot({ path: `${process.env.AISO_ONBOARDING_HTML_DIR}/${lang}-partial.png`, fullPage: true })
    await workspace.click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', `/${lang}/dashboard/${clientId}?step=overview`)
    await page.reload()
    await expect(page.locator('#onboarding-description')).toHaveValue('Persistent synthetic draft')
    await page.getByRole('button', { name: lang === 'en' ? 'Retry question setup' : '重試問題設定', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard\/11111111/)
    expect(bodies).toHaveLength(2)
    expect(bodies[1].intentKey).toBe(bodies[0].intentKey)
    expect(bodies[1].clientId).toBe(clientId)
    expect(bodies[1].description).toBe('Persistent synthetic draft')
    expect(bodies[0]).toMatchObject({ language: lang === 'en' ? 'zh-HK' : 'en', market: 'TW' })
    expect(bodies[1]).toMatchObject({ language: bodies[0].language, market: 'TW' })
  })
  for (const [status, error] of [[403, 'Claim unavailable'], [404, 'Scan not found'], [409, 'Scan belongs to another account']] as const) {
    test(`a rejected scan (${status}) can be removed without losing the brand in ${lang}`, async ({ page }) => {
      const scan = '22222222-2222-4222-8222-222222222222'
      await openFixture(page, lang, scan)
      await finalStep(page, lang)
      const bodies: Record<string, unknown>[] = []
      const reconcile = status === 403
      await page.route('**/api/onboarding/complete', route => {
        const body = route.request().postDataJSON()
        bodies.push(body)
        if (reconcile && bodies.length === 1) return route.fulfill({ status: 503, json: { error: 'Claim unavailable' } })
        if (body.scanId) return route.fulfill({ status, json: { error } })
        return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
      })
      const finish = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
      const removeScan = page.getByRole('button', { name: lang === 'en' ? 'Remove scan from setup' : '從設定中移除掃描', exact: true })
      await finish.click()
      if (reconcile) {
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(removeScan).toHaveCount(0)
        await page.locator('#onboarding-description').fill('Updated after temporary network failure')
        await finish.click()
      }
      await expect(removeScan).toBeVisible()
      await page.reload()
      await removeScan.click()
      await page.reload()
      await expect(removeScan).toHaveCount(0)
      await finish.click()
      await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard\/11111111/)
      expect(bodies).toHaveLength(reconcile ? 3 : 2)
      if (reconcile) expect(bodies[1]).toEqual({ ...bodies[0], deferQuestions: true })
      expect(bodies[0].scanId).toBe(scan)
      expect(bodies.at(-1)).toEqual({ ...bodies[0], scanId: undefined, description: reconcile ? 'Updated after temporary network failure' : bodies[0].description })
    })
  }
  test(`competitor website checks distinguish unavailable checks from unreachable sites in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const checks = [
      { name: 'Limited', status: 429, result: {} },
      { name: 'Unknown', status: 200, result: {} },
      { name: 'Unavailable', status: 503, result: {} },
      { name: 'Offline', status: 200, result: { status: 'unreachable' } },
    ]
    for (const check of checks) {
      await page.route('**/api/domain-check', route => route.fulfill({ status: check.status, json: check.result }), { times: 1 })
      await page.locator('#onboarding-competitor').fill(check.name)
      await page.locator('#onboarding-competitor-domain').fill(`${check.name.toLowerCase()}.test`)
      await page.locator('#onboarding-competitor-domain').press('Enter')
      const chip = page.getByRole('button', { name: new RegExp(check.name) }).locator('..')
      const unchecked = lang === 'en' ? 'Website check unavailable' : '暫時無法檢查網站'
      const unreachable = lang === 'en' ? 'Website unreachable' : '網站未能連接'
      await expect(chip).toContainText(check.name === 'Offline' ? unreachable : unchecked)
      await expect(chip).toContainText(`${check.name.toLowerCase()}.test`)
    }
  })

  test(`a pending competitor website survives reload and is included on finish in ${lang}`, async ({page}) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const name = page.locator('#onboarding-competitor'), website = page.locator('#onboarding-competitor-domain')
    await name.fill('Rival Studio')
    await name.press('Enter')
    await name.fill('ＲＩＶＡＬ Studio')
    const pasted = 'https://www.rival.test/' + 'workshops/'.repeat(30)
    await website.fill(pasted)
    await page.reload()
    await expect(website).toHaveValue(pasted)
    await expect(name).toHaveValue('ＲＩＶＡＬ Studio')
    const bodies: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      bodies.push(route.request().postDataJSON())
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
    })
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard/)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ competitors: ['Rival Studio'], competitorDomains: [{ name: 'Rival Studio', domain: 'rival.test' }] })
  })
  test(`a rejected competitor keeps its name and website available for correction in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const name = page.locator('#onboarding-competitor'), website = page.locator('#onboarding-competitor-domain')
    await name.fill('Synthetic Brand')
    await website.fill('rival.test')
    await website.press('Enter')
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(name).toHaveValue('Synthetic Brand')
    await expect(website).toHaveValue('rival.test')
  })
  test(`pasted competitors keep overflow editable and require one name per website in ${lang}`, async ({ page }) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    const name = page.locator('#onboarding-competitor'), website = page.locator('#onboarding-competitor-domain')
    const names = Array.from({ length: 11 }, (_, i) => `競爭對手 ${i + 1} Studio`)
    const submitted: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/complete', route => {
      submitted.push(route.request().postDataJSON())
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
    })
    const finish = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
    await name.fill(names.join('\n'))
    await website.fill('studio.test')
    await finish.click()
    await expect(page.getByRole('alert')).toContainText(lang === 'en' ? 'one competitor name' : '一個競爭對手名稱')
    await expect(name).toHaveValue(names.join('\n'))
    await website.fill('')
    await finish.click()
    await expect(page.getByRole('alert')).toContainText('10')
    await expect(name).toHaveValue(names[10])
    await page.reload()
    await expect(name).toHaveValue(names[10])
    expect(submitted).toHaveLength(0)
    await name.fill('')
    await finish.click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard/)
    expect(submitted).toHaveLength(1)
    expect(submitted[0].competitors).toEqual(names.slice(0, 10))
  })
  test(`completion keeps the submitted form stable during a slow save in ${lang}`, async ({page}) => {
    await openFixture(page, lang)
    await finalStep(page, lang)
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/onboarding/complete', async route => {
      await held
      await route.fulfill({ status: 503, json: { error: 'ONBOARDING_UNAVAILABLE' } })
    })
    const requested = page.waitForRequest('**/api/onboarding/complete')
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
    await requested
    try {
      await expect(page.locator('#onboarding-description')).toBeDisabled()
      await expect(page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true })).toBeDisabled()
    } finally { release() }
    await expect(page.locator('#onboarding-description')).toBeEnabled()
    await expect(page.locator('#onboarding-description')).toHaveValue('Persistent synthetic draft')
  })
  test(`corrected onboarding details can be submitted after a validation rejection and reload in ${lang}`, async ({page}) => {
    await openFixture(page,lang); await finalStep(page,lang)
    const descriptions: string[] = []
    await page.route('**/api/onboarding/complete', route => {
      const {description} = route.request().postDataJSON()
      descriptions.push(description)
      return description === 'Corrected profile'
        ? route.fulfill({json:{clientId:'11111111-1111-4111-8111-111111111111',progress:{prompts:'ready'}}})
        : route.fulfill({status:400,json:{error:'Invalid onboarding input'}})
    })
    const submit = page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true})
    await submit.click(); await expect(page.getByRole('alert')).toBeVisible()
    await page.reload(); await page.locator('#onboarding-description').fill('Corrected profile')
    await submit.click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard\/11111111/)
    expect(descriptions).toEqual(['Persistent synthetic draft','Corrected profile'])
  })
  test(`a late check cannot erase a replacement competitor website in ${lang}`, async ({page}) => {
    await openFixture(page,lang); await finalStep(page,lang)
    let releaseOld!: () => void
    const held = new Promise<void>(resolve => { releaseOld = resolve })
    await page.route('**/api/domain-check', async route => {
      if (route.request().postDataJSON().url === 'old.test') {
        await held
        await route.fulfill({status:400,json:{error:'Invalid website'}})
      } else await route.fulfill({json:{status:'live'}})
    })
    async function addWebsite(domain: string) {
      await page.locator('#onboarding-competitor').fill('Rival')
      await page.locator('#onboarding-competitor-domain').fill(domain)
      await page.locator('#onboarding-competitor-domain').press('Enter')
    }
    await addWebsite('old.test')
    await page.getByRole('button',{name:/Rival/}).click()
    await addWebsite('new.test')
    await expect(page.locator('#onboarding-competitor-status')).toContainText('new.test')
    await expect(page.getByText('✓',{exact:true})).toBeVisible()
    const finished = page.waitForEvent('requestfinished', r => r.url().endsWith('/api/domain-check') && r.postDataJSON().url === 'old.test')
    releaseOld(); await finished
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(page.getByText('· new.test',{exact:true})).toBeVisible()
    await expect(page.getByText('✓',{exact:true})).toBeVisible()
  })
  test(`manual website entry supports typing, correcting and skipping a website in ${lang}`, async ({page}) => {
    await openFixture(page,lang)
    const next=page.getByRole('button',{name:lang==='en'?'Continue':'繼續',exact:true})
    await next.click()
    const website=page.locator('#onboarding-domain')
    await website.fill('unfinished'); await website.press('Enter')
    await expect(website).toBeFocused(); await expect(website).toHaveAttribute('aria-invalid','true')
    await website.fill(''); await website.pressSequentially('https://www.example.test/about?ref=hk')
    await expect(website).toHaveValue('https://www.example.test/about?ref=hk'); await next.click()
    await page.getByRole('button',{name:lang==='en'?'Back':'返回',exact:true}).click()
    await expect(website).toHaveValue('example.test')
    await page.getByRole('button',{name:lang==='en'?"Skip — I don't have a website yet":'略過——我暫時未有網站',exact:true}).click()
    await page.getByRole('button',{name:lang==='en'?'Back':'返回',exact:true}).click()
    await expect(website).toHaveValue('')
  })
  test(`network_rejection_releases_loading and preserves draft in ${lang}`, async ({ page }) => {
    await openFixture(page, lang); await finalStep(page, lang)
    await page.route('**/api/onboarding/complete', route => route.abort('failed'))
    const submit = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
    await submit.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(submit).toBeEnabled()
    await expect(page.locator('#onboarding-description')).toHaveValue('Persistent synthetic draft')
    await page.reload(); await expect(page.locator('#onboarding-description')).toHaveValue('Persistent synthetic draft')
  })
  test(`invalid JSON releases loading in ${lang}`, async ({ page }) => {
    await openFixture(page, lang); await finalStep(page, lang)
    await page.route('**/api/onboarding/complete', route => route.fulfill({ contentType: 'application/json', body: '{' }))
    const submit = page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true })
    await submit.click(); await expect(page.getByRole('alert')).toBeVisible(); await expect(submit).toBeEnabled()
  })
}

for(const lang of ['en','zh-HK'])test('skipped context is recovered with a new intent for the same brand '+lang,async({page})=>{
  await openFixture(page,lang)
  const next=lang==='en'?'Continue':'繼續'
  await page.getByRole('button',{name:next,exact:true}).click()
  await page.getByRole('button',{name:lang==='en'?"Skip — I don't have a website yet":'略過——我暫時未有網站',exact:true}).click()
  await page.getByRole('button',{name:lang==='en'?'Skip — set up later':'略過——稍後設定',exact:true}).click()
  const clientId='11111111-1111-4111-8111-111111111111'
  const bodies:Record<string,unknown>[]=[]
  await page.route('**/api/onboarding/complete',route=>{
    const body=route.request().postDataJSON()
    bodies.push(body)
    return route.fulfill({json:{clientId,intentKey:bodies[0].intentKey,progress:{prompts:body.language&&body.market?'ready':'pending',retryable:true}}})
  })
  await page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true}).click()
  await page.getByRole('button',{name:lang==='en'?'Choose question language and market':'選擇問題語言及市場',exact:true}).click()
  expect(bodies).toHaveLength(1)
  await page.locator('#onboarding-language').selectOption('zh-HK')
  await page.locator('#onboarding-region').selectOption('HK')
  await page.getByRole('button',{name:next,exact:true}).click()
  await page.getByRole('button',{name:lang==='en'?'Retry question setup':'重試問題設定',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard/)
  expect(bodies).toHaveLength(3)
  expect(bodies[1]).toEqual({...bodies[0],deferQuestions:true})
  expect(bodies[2].intentKey).not.toBe(bodies[0].intentKey)
  expect(bodies[2].clientId).toBe(clientId)
  expect(bodies[2]).toMatchObject({language:'zh-HK',market:'HK'})
})

for(const lang of ['en','zh-HK'])test('changed draft after lost create response reconciles the original intent before rebinding '+lang,async({page})=>{await openFixture(page,lang);await finalStep(page,lang);const bodies:Record<string,unknown>[]=[];await page.route('**/api/onboarding/complete',route=>{const body=route.request().postDataJSON();bodies.push(body);if(bodies.length===1)return route.abort('failed');return route.fulfill({json:{clientId:'11111111-1111-4111-8111-111111111111',progress:{prompts:bodies.length===2?'failed':'ready'}}})});const submit=page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true});await submit.click();await expect(page.getByRole('alert')).toBeVisible();await page.locator('#onboarding-description').fill('Changed after unknown outcome');await page.reload();await expect(page.locator('#onboarding-description')).toHaveValue('Changed after unknown outcome');await submit.click();await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard/);expect(bodies).toHaveLength(3);expect(bodies[1]).toEqual({ ...bodies[0], deferQuestions: true });expect(bodies[2].intentKey).not.toBe(bodies[0].intentKey);expect(bodies[2].clientId).toBe('11111111-1111-4111-8111-111111111111');expect(bodies[2].description).toBe('Changed after unknown outcome')});

for(const lang of ['en','zh-HK']){
 test('T29 storage failures keep manual input context and focus '+lang,async({page})=>{
  await openFixture(page,lang)
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
  await page.evaluate(()=>{
   const prototype=Storage.prototype
   prototype.getItem=()=>{throw new DOMException('Synthetic storage denied','SecurityError')}
   prototype.setItem=()=>{throw new DOMException('Synthetic storage denied','SecurityError')}
   prototype.removeItem=()=>{throw new DOMException('Synthetic storage denied','SecurityError')}
  })
  await page.locator('#brand-assist-url').fill('https://synthetic.test/path')
  await page.locator('#brand-assist-language').selectOption('zh-HK')
  await page.locator('#brand-assist-market').selectOption('TW')
  await page.getByRole('button',{name:lang==='en'?'Continue manually with these details':'保留資料並自行填寫',exact:true}).click()
  await expect(page.locator('#onboarding-brand')).toBeFocused()
  await page.locator('#onboarding-brand').fill('Manual storage-failure brand')
  const next=page.getByRole('button',{name:lang==='en'?'Continue':'繼續',exact:true}),back=page.getByRole('button',{name:lang==='en'?'Back':'返回',exact:true})
  await next.click();await expect(page.locator('#onboarding-domain')).toHaveValue('synthetic.test')
  await next.click();await expect(page.locator('#onboarding-language')).toHaveValue('zh-HK');await expect(page.locator('#onboarding-market')).toHaveValue('TW');await expect(page.locator('#onboarding-region')).toHaveValue('')
  await back.click();await back.click()
  await expect(page.locator('#brand-assist-url')).toHaveValue('https://synthetic.test/path')
  await expect(page.locator('#onboarding-brand')).toHaveValue('Manual storage-failure brand')
  expect(errors).toEqual([])
 })
 test('T29 draft recovery is isolated across synthetic account props '+lang,async({page})=>{
  await openFixture(page,lang)
  await page.locator('#onboarding-brand').fill('A private draft')
  await page.locator('#brand-assist-url').fill('https://a.synthetic.test/path')
  await page.locator('#brand-assist-language').selectOption('zh-HK')
  await page.locator('#brand-assist-market').selectOption('TW')
  await page.evaluate(()=>(window as unknown as{aisoFixtureSwitchAccount:(id:string)=>void}).aisoFixtureSwitchAccount('synthetic-account-B'))
  await expect(page.locator('#onboarding-brand')).toHaveValue('Synthetic Brand')
  await expect(page.locator('#brand-assist-url')).toHaveValue('')
  await expect(page.locator('#brand-assist-language')).toHaveValue('')
  await expect(page.locator('#brand-assist-market')).toHaveValue('')
  await page.evaluate(()=>(window as unknown as{aisoFixtureSwitchAccount:(id:string)=>void}).aisoFixtureSwitchAccount('synthetic-account'))
  await expect(page.locator('#onboarding-brand')).toHaveValue('A private draft')
  await expect(page.locator('#brand-assist-url')).toHaveValue('https://a.synthetic.test/path')
  await expect(page.locator('#brand-assist-language')).toHaveValue('zh-HK');await expect(page.locator('#brand-assist-market')).toHaveValue('TW')
  const next=page.getByRole('button',{name:lang==='en'?'Continue':'繼續',exact:true})
  await next.click();await next.click()
  await page.reload();await expect(page.locator('#onboarding-language')).toHaveValue('zh-HK');await expect(page.locator('#onboarding-market')).toHaveValue('TW');await expect(page.locator('#onboarding-region')).toHaveValue('')
  const back=page.getByRole('button',{name:lang==='en'?'Back':'返回',exact:true})
  await back.click();await back.click()
  await expect(page.locator('#brand-assist-url')).toHaveValue('https://a.synthetic.test/path')
 })
}

for(const lang of ['en','zh-HK']){
 test('T28 committed lost response reconciles without resubmitting edited ready setup '+lang,async({page})=>{
  await openFixture(page,lang);await finalStep(page,lang)
  const bodies:Record<string,unknown>[]=[]
  await page.route('**/api/onboarding/complete',route=>{
   const body=route.request().postDataJSON();bodies.push(body)
   if(bodies.length===1)return route.abort('failed')
   if(bodies.length>2)return route.fulfill({status:409,json:{error:'ONBOARDING_INTENT_CONFLICT'}})
   return route.fulfill({json:{clientId:'11111111-1111-4111-8111-111111111111',progress:{brand:'ready',prompts:'ready',promptCount:24}}})
  })
  const submit=page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true})
  await submit.click();await expect(page.getByRole('alert')).toBeVisible()
  await page.locator('#onboarding-description').fill('Retained edits after committed original')
  await page.reload();await submit.click()
  const workspace=page.getByRole('button',{name:lang==='en'?'Open workspace':'開啟工作區',exact:true})
  await expect(workspace).toBeVisible();expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual({ ...bodies[0], deferQuestions: true })
  await expect(submit).toBeDisabled()
  await expect(page.getByRole('status')).toContainText(lang==='en'?'Your edits have not been applied':'新的修改尚未套用')
  await page.reload();await expect(workspace).toBeVisible();await expect(submit).toBeDisabled()
  await workspace.click();await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard\/11111111/)
  const saved=await page.evaluate(()=>sessionStorage.getItem('aiso:onboarding:synthetic-account:new'))
  expect(JSON.parse(saved!).description).toBe('Retained edits after committed original')
  expect(bodies).toHaveLength(2)
 })
 test('T28 creation summary separates up to 24 questions from monitoring '+lang,async({page})=>{
  await openFixture(page,lang);await finalStep(page,lang)
  const summary=page.getByRole('region',{name:lang==='en'?'Confirm brand setup':'確認品牌設定'})
  await expect(summary).toContainText('Synthetic Brand');await expect(summary).toContainText('synthetic.test')
  await expect(summary).toContainText('24');await expect(summary).toContainText(lang==='en'?'confirmed separately':'另行確認')
 })
}
