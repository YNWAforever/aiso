import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { openOnboardingComponent } from '../fixtures/onboarding-browser'

for (const lang of ['en', 'zh-HK']) {
  test(`interrupted review restores edits and choices before applying the AI draft (${lang})`, async ({ page }) => {
    await openOnboardingComponent(page, lang)
    let generations = 0
    const completions: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/assist', route => {
      generations++
      return route.fulfill({ json: {
        brandName: 'Studio', domain: 'studio.test', description: 'Design classes.', language: 'zh-HK', market: 'HK',
        industry: 'education', sourceUrl: 'https://studio.test/', fetchedAt: '2026-12-01T00:00:00Z',
        names: [{ name: '學堂', relationship: 'shortName', quote: 'Studio 學堂' }, { name: 'Studio Plus', relationship: 'product', quote: 'Studio Plus classes' }],
        competitors: [{ name: 'Other Studio', domain: null }, { name: '學堂', domain: null }], evidence: [{ field: 'brandName', quote: 'Studio offers design classes.' }],
      } })
    })
    await page.route('**/api/onboarding/complete', route => {
      completions.push(route.request().postDataJSON())
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
    })
    await page.locator('#brand-assist-url').fill('studio.test')
    await page.locator('#brand-assist-language').selectOption('zh-HK')
    await page.locator('#brand-assist-market').selectOption('HK')
    await page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' }).click()
    await page.locator('#brand-draft-name').fill('Studio HK')
    await page.locator('#brand-draft-description').fill('Edited workshop description')
    await page.locator('fieldset').getByRole('checkbox', { name: /學堂/ }).check()
    await page.getByRole('checkbox', { name: /Other Studio/ }).uncheck()
    await page.reload()
    await expect(page.locator('#brand-draft-name')).toHaveValue('Studio HK')
    await expect(page.locator('#brand-draft-description')).toHaveValue('Edited workshop description')
    const switchAccount = (id: string) => page.evaluate(account => {
      if (!('aisoFixtureSwitchAccount' in window) || typeof window.aisoFixtureSwitchAccount !== 'function') throw new Error('Account switch fixture is unavailable')
      window.aisoFixtureSwitchAccount(account)
    }, id)
    await switchAccount('synthetic-account-B')
    await expect(page.locator('#brand-draft-name')).toHaveCount(0)
    await expect(page.locator('#brand-assist-url')).toHaveValue('')
    await switchAccount('synthetic-account')
    await expect(page.locator('fieldset').getByRole('checkbox', { name: /學堂/ })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Studio Plus/ })).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Other Studio/ })).not.toBeChecked()
    await expect(page.getByText('Studio offers design classes.')).toBeVisible()
    await expect(page.locator('#onboarding-brand')).toHaveValue('Synthetic Brand')
    expect(completions).toHaveLength(0)
    await page.getByRole('button', { name: lang === 'en' ? 'Use these details' : '使用這些資料' }).click()
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', /dashboard/)
    expect(generations).toBe(1)
    expect(completions).toHaveLength(1)
    expect(completions[0]).toMatchObject({ brandName: 'Studio HK', brandAliases: ['學堂'], description: 'Edited workshop description' })
    expect(completions[0].competitors).toBeUndefined()
  })
  for (const keep of [false, true]) {
    test(`changing the AI draft website lets the member ${keep ? 'keep' : 'replace'} earlier tracking details (${lang})`, async ({ page }) => {
      await openOnboardingComponent(page, lang)
      const submitted: Record<string, unknown>[] = []
      await page.route('**/api/onboarding/assist', route => {
        const { url } = route.request().postDataJSON()
        const brand = url === 'first.test' ? 'First' : 'Second'
        return route.fulfill({ json: { brandName: brand, domain: url, description: `${brand} classes`, industry: null,
          language: 'en', market: 'HK', sourceUrl: `https://${url}/`, fetchedAt: '2026-12-01T00:00:00Z',
          names: [
            { name: `${brand} Studio`, relationship: 'shortName', quote: `${brand} Studio classes` },
            { name: `${brand} Academy`, relationship: 'product', quote: `${brand} Academy courses` },
          ],
          competitors: [{ name: `${brand} Rival`, domain: null }] } })
      })
      await page.route('**/api/onboarding/complete', route => {
        submitted.push(route.request().postDataJSON())
        return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
      })
      const generate = page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' })
      await page.locator('#brand-assist-url').fill('first.test')
      await page.locator('#brand-assist-language').selectOption('en')
      await page.locator('#brand-assist-market').selectOption('HK')
      await generate.click()
      await page.getByRole('checkbox', { name: /First Studio/ }).check()
      await page.getByRole('button', { name: lang === 'en' ? 'Use these details' : '使用這些資料', exact: true }).click()
      const earlierNames = ['First Studio', 'Manual Name', ...Array.from({ length: 17 }, (_, i) => `Local ${i + 1}`)]
      await page.locator('#onboarding-aliases').fill(earlierNames.join('\n'))
      await page.locator('#onboarding-competitor').fill('Manual Rival')
      const back = page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true })
      await back.click()
      await page.locator('#onboarding-region').selectOption('SG')
      await back.click()
      await back.click()
      await page.locator('#brand-assist-url').fill('second.test')
      await generate.click()
      await page.getByRole('checkbox', { name: /Second Studio/ }).check()
      const extra = page.getByRole('checkbox', { name: /Second Academy/ })
      await extra.check()
      await page.reload()
      const keepEarlier = page.getByRole('button', { name: /Keep earlier names and competitors|保留之前的名稱和競爭對手/ })
      const replace = page.getByRole('button', { name: /Replace earlier names and competitors|取代之前的名稱和競爭對手/ })
      await expect(keepEarlier).toBeDisabled()
      await expect(keepEarlier).toHaveAccessibleDescription(/20/)
      await expect(replace).toBeEnabled()
      if (keep) await extra.uncheck()
      await (keep ? keepEarlier : replace).click()
      await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
      await expect.poll(() => submitted.length).toBe(1)
      expect(submitted[0]).toMatchObject({ brandName: 'Second', domain: 'second.test', region: 'SG', market: 'HK',
        brandAliases: keep ? [...earlierNames, 'Second Studio'] : ['Second Studio', 'Second Academy'],
        competitors: keep ? ['First Rival', 'Second Rival', 'Manual Rival'] : ['Second Rival'] })
    })
  }
  test(`AI draft is editable, requires confirmation, and keeps chosen context (${lang})`, async ({ page }) => {
    await openOnboardingComponent(page, lang)
    const requests: Record<string, unknown>[] = [], completions: Record<string, unknown>[] = []
    await page.route('**/api/onboarding/assist', route => {
      const body = route.request().postDataJSON(); requests.push(body)
      return route.fulfill({ json: { brandName: 'Suggested brand', domain: 'example.test', description: 'Synthetic design workshops.', industry: 'education', language: body.language, market: body.market, sourceUrl: body.url, fetchedAt: '2026-10-11T00:00:00Z' } })
    })
    await page.route('**/api/onboarding/complete', route => {
      const body = route.request().postDataJSON(); completions.push(body)
      return route.fulfill({ json: { clientId: '11111111-1111-4111-8111-111111111111', progress: { prompts: 'ready' } } })
    })
    const source = 'https://example.test/default.aspx'
    await page.locator('#brand-assist-url').fill(source)
    const generate = page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' })
    await expect(generate).toBeDisabled()
    await page.locator('#brand-assist-language').selectOption(lang === 'en' ? 'zh-HK' : 'en')
    await page.locator('#brand-assist-market').selectOption('TW')
    await generate.click()
    await expect(page.locator('#brand-draft-name')).toHaveValue('Suggested brand')
    await expect(page.getByText(source)).toBeVisible()
    expect(completions).toHaveLength(0)
    await page.locator('#brand-draft-name').fill('Reviewed brand')
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(axe.violations).toEqual([])
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', await page.evaluate(() => document.documentElement.clientWidth))
    await page.getByRole('button', { name: lang === 'en' ? 'Use these details' : '使用這些資料' }).click()
    expect(completions).toHaveLength(0)
    await page.reload()
    await expect(page.locator('#onboarding-description')).toHaveValue('Synthetic design workshops.')
    await page.getByRole('button', { name: lang === 'en' ? 'Go to my dashboard' : '前往我的儀表板', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-navigation', `/${lang}/dashboard/11111111-1111-4111-8111-111111111111`)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ url: source })
    expect(completions).toHaveLength(1)
    expect(completions[0]).toMatchObject({ brandName: 'Reviewed brand', domain: 'example.test', market: 'TW', language: lang === 'en' ? 'zh-HK' : 'en' })
  })
  test(`AI network failure releases the control and keeps manual setup available (${lang})`, async ({ page }, testInfo) => {
    await openOnboardingComponent(page, lang)
    await page.route('**/api/onboarding/assist', route => route.abort('failed'))
    await page.locator('#brand-assist-url').fill('example.test')
    await page.locator('#brand-assist-language').selectOption('en')
    await page.locator('#brand-assist-market').selectOption('HK')
    const generate = page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' })
    await generate.click(); await expect(page.getByRole('alert')).toBeVisible(); await expect(generate).toBeEnabled()
    await expect(page.locator('#brand-assist-url')).toHaveValue('example.test')
    await page.reload()
    await expect(page.locator('#brand-assist-url')).toHaveValue('example.test')
    await expect(page.locator('#brand-assist-language')).toHaveValue('en')
    await expect(page.locator('#brand-assist-market')).toHaveValue('HK')
    await page.getByRole('button', { name: lang === 'en' ? 'Continue manually with these details' : '保留資料並自行填寫', exact: true }).click()
    await expect(page.locator('#onboarding-brand')).toBeFocused()
    await page.getByRole('button', { name: lang === 'en' ? 'Continue' : '繼續', exact: true }).click()
    await expect(page.locator('#onboarding-domain')).toHaveValue('example.test')
    await page.getByRole('button', { name: lang === 'en' ? 'Continue' : '繼續', exact: true }).click()
    await expect(page.locator('#onboarding-language')).toHaveValue('en')
    await expect(page.locator('#onboarding-market')).toHaveValue('HK')
    await expect(page.locator('#onboarding-region')).toHaveValue('')
    await page.locator('#onboarding-language').selectOption('zh-HK')
    await page.locator('#onboarding-region').selectOption('SG')
    await page.locator('#onboarding-market').selectOption('TW')
    await page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true }).click()
    await page.locator('#onboarding-domain').fill('changed.test')
    await page.getByRole('button', { name: lang === 'en' ? 'Back' : '返回', exact: true }).click()
    await expect(page.locator('#brand-assist-url')).toHaveValue('changed.test')
    await expect(page.locator('#brand-assist-language')).toHaveValue('zh-HK')
    await expect(page.locator('#brand-assist-market')).toHaveValue('TW')
    await page.screenshot({ path: testInfo.outputPath('onboarding-recovery.png'), fullPage: true })
  })
  test(`manual takeover cancels a pending AI draft without applying its late result (${lang})`, async ({ page }) => {
    await openOnboardingComponent(page, lang)
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/onboarding/assist', async route => {
      await held
      await route.fulfill({ json: { brandName: 'Late suggestion', domain: 'late.test', description: 'Late result.', industry: null, language: 'en', market: 'HK', sourceUrl: 'https://late.test/', fetchedAt: '2026-10-12T00:00:00Z' } }).catch(() => { /* Browser cancelled this request. */ })
    })
    await page.locator('#brand-assist-url').fill('example.test')
    await page.locator('#brand-assist-language').selectOption('en')
    await page.locator('#brand-assist-market').selectOption('HK')
    const generate = page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' })
    const started = page.waitForRequest('**/api/onboarding/assist')
    await generate.click(); await started
    await page.getByRole('button', { name: lang === 'en' ? 'Continue manually with these details' : '保留資料並自行填寫', exact: true }).click()
    release()
    await expect(generate).toBeEnabled()
    await expect(page.locator('#onboarding-brand')).toBeFocused()
    await expect(page.locator('#brand-draft-name')).toHaveCount(0)
    await expect(page.locator('#onboarding-brand')).toHaveValue('Synthetic Brand')
    await expect(page.locator('#brand-assist-url')).toHaveValue('example.test')
  })
}

for (const lang of ['en', 'zh-HK']) {
  test(`AI competitor suggestions are reviewable and their websites are live-checked (${lang})`, async ({ page }) => {
    await openOnboardingComponent(page, lang)
    const checked: string[] = []
    await page.route('**/api/onboarding/assist', route => {
      const body = route.request().postDataJSON()
      return route.fulfill({ json: {
        brandName: 'Suggested brand', domain: 'example.test', description: 'Synthetic design workshops.',
        industry: 'education', language: body.language, market: body.market,
        sourceUrl: 'https://example.test/', fetchedAt: '2026-10-11T00:00:00Z', reviewRequired: true, evidence: [],
        competitors: [
          { name: 'Rival One', domain: 'rival-one.test' },
          { name: 'Rival Two', domain: 'rival-two.test' },
          { name: 'Rival Three', domain: null },
        ],
      } })
    })
    await page.route('**/api/domain-check', route => {
      checked.push(route.request().postDataJSON().url)
      return route.fulfill({ json: { status: 'live', domain: 'rival-one.test', pageTitle: 'Rival One' } })
    })
    await page.locator('#brand-assist-url').fill('example.test')
    await page.locator('#brand-assist-language').selectOption(lang === 'en' ? 'zh-HK' : 'en')
    await page.locator('#brand-assist-market').selectOption('TW')
    await page.getByRole('button', { name: lang === 'en' ? 'Draft my brand profile' : '草擬我的品牌資料' }).click()
    await expect(page.getByRole('heading', { name: lang === 'en' ? 'Suggested competitors' : '建議的競爭對手' })).toBeVisible()
    await expect(page.getByText(lang === 'en' ? 'no website' : '未有網站')).toBeVisible()
    // Unticking a proposal is how the member says no; it must not be added.
    await page.getByRole('checkbox', { name: /Rival Two/ }).uncheck()
    await page.getByRole('button', { name: lang === 'en' ? 'Use these details' : '使用這些資料' }).click()
    await expect(page.getByRole('button', { name: lang === 'en' ? 'Remove Rival One' : '移除Rival One', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: lang === 'en' ? 'Remove Rival Three' : '移除Rival Three', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Rival Two/ })).toHaveCount(0)
    // Only the confirmed proposal with a website is live-checked, and its result
    // is what the member sees before saving anything.
    await expect.poll(() => checked).toEqual(['rival-one.test'])
    await expect(page.getByText(lang === 'en' ? '✓ rival-one.test is live' : '✓ rival-one.test 可存取', { exact: true })).toBeVisible()
  })
}

for(const lang of ['en','zh-HK']){
 test('T32 source quotes and fetch time remain reviewable before any brand is created '+lang,async({page})=>{
  await openOnboardingComponent(page,lang)
  let creates=0
  await page.route('**/api/onboarding/complete',route=>{creates++;return route.fulfill({json:{}})})
  await page.route('**/api/onboarding/assist',route=>{
   const body=route.request().postDataJSON()
   return route.fulfill({json:{brandName:'Safe Studio',domain:'source.test',description:'Design workshops.',industry:null,language:body.language,market:body.market,sourceUrl:'https://source.test/',fetchedAt:'2026-10-13T00:00:00.000Z',reviewRequired:true,evidence:[{field:'brandName',quote:'Safe Studio provides design.'}]}})
  })
  await page.locator('#brand-assist-url').fill('source.test');await page.locator('#brand-assist-language').selectOption('en');await page.locator('#brand-assist-market').selectOption('HK')
  await page.getByRole('button',{name:lang==='en'?'Draft my brand profile':'草擬我的品牌資料',exact:true}).click()
  await expect(page.getByRole('heading',{name:lang==='en'?'Source excerpts to review':'待核對的來源引文',level:3})).toBeVisible()
  await expect(page.getByText('Safe Studio provides design.',{exact:true})).toBeVisible()
  await expect(page.locator('time')).toHaveAttribute('datetime','2026-10-13T00:00:00.000Z')
  await expect(page.getByText(lang==='en'?'A matching quote only confirms that text exists on the page. Check whether it supports each claim.':'引文相符只代表原頁有此文字；請核對是否支持每項描述。',{exact:true})).toBeVisible()
  expect(creates).toBe(0)
 })
 test('T32 missing source evidence stays unknown and accepts manual supplementation '+lang,async({page})=>{
  await openOnboardingComponent(page,lang)
  let creates=0
  await page.route('**/api/onboarding/complete',route=>{creates++;return route.fulfill({json:{}})})
  await page.route('**/api/onboarding/assist',route=>{
   const body=route.request().postDataJSON()
   return route.fulfill({json:{brandName:'',domain:'sparse.test',description:'',industry:null,language:body.language,market:body.market,sourceUrl:'https://sparse.test/',fetchedAt:'2026-10-13T00:00:00.000Z',reviewRequired:true,evidence:[]}})
  })
  await page.locator('#brand-assist-url').fill('sparse.test');await page.locator('#brand-assist-language').selectOption('en');await page.locator('#brand-assist-market').selectOption('HK')
  await page.getByRole('button',{name:lang==='en'?'Draft my brand profile':'草擬我的品牌資料',exact:true}).click()
  await expect(page.getByText(lang==='en'?'We couldn’t find a reliable excerpt. Try a public About page or fill in the missing details manually.':'找不到可靠引文。你可以試用公開的「關於我們」頁面，或手動補充資料。',{exact:true})).toBeVisible()
  await expect(page.locator('#brand-draft-name')).toHaveValue('')
  await expect(page.locator('#brand-draft-industry')).toHaveValue('')
  const use=page.getByRole('button',{name:lang==='en'?'Use these details':'使用這些資料',exact:true});await expect(use).toBeDisabled()
  await page.locator('#brand-draft-name').fill('Manually reviewed brand')
  await page.locator('#brand-draft-description').fill('Manual description')
  await use.click();await expect(page.locator('#onboarding-description')).toHaveValue('Manual description')
  expect(creates).toBe(0)
 })
}

for(const lang of ['en','zh-HK']){
 test('T32 changing request context ignores late replies and does not generate again '+lang,async({page})=>{
  await openOnboardingComponent(page,lang)
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve}),bodies:Record<string,unknown>[]=[]
  await page.route('**/api/onboarding/assist',async route=>{
   const body=route.request().postDataJSON();bodies.push(body);await held
   await route.fulfill({json:{brandName:'Old context brand',domain:'old.test',description:'Old context description',industry:null,language:body.language,market:body.market,sourceUrl:'https://old.test/',fetchedAt:'2026-10-13T00:00:00.000Z',reviewRequired:true,evidence:[]}}).catch(()=>{})
  })
  await page.locator('#brand-assist-url').fill('old.test');await page.locator('#brand-assist-language').selectOption('en');await page.locator('#brand-assist-market').selectOption('HK')
  await page.getByRole('button',{name:lang==='en'?'Draft my brand profile':'草擬我的品牌資料',exact:true}).click()
  await expect.poll(()=>bodies.length).toBe(1)
  await expect(page.locator('#brand-assist-url')).toBeEnabled()
  await page.locator('#brand-assist-url').fill('new.test');await page.locator('#brand-assist-language').selectOption('zh-HK');await page.locator('#brand-assist-market').selectOption('TW')
  release()
  await expect(page.getByRole('button',{name:lang==='en'?'Draft my brand profile':'草擬我的品牌資料',exact:true})).toBeEnabled()
  await expect(page.locator('#brand-draft-name')).toHaveCount(0)
  await expect(page.locator('#brand-assist-url')).toHaveValue('new.test')
  await expect(page.locator('#brand-assist-language')).toHaveValue('zh-HK');await expect(page.locator('#brand-assist-market')).toHaveValue('TW')
  expect(bodies).toHaveLength(1)
 })
}

for(const lang of ['en','zh-HK'])test('T35 minimal events remain nonblocking during actual onboarding '+lang,async({page})=>{
 const events:Array<Record<string,unknown>>=[]
 page.on('request',request=>{if(request.url().endsWith('/api/funnel-events'))events.push(request.postDataJSON())})
 await openOnboardingComponent(page,lang)
 await page.route('**/api/funnel-events',r=>r.abort('failed'))
 await page.getByRole('button',{name:lang==='en'?'Continue manually with these details':'保留資料並自行填寫',exact:true}).click()
 await expect(page.locator('#onboarding-brand')).toBeFocused()
 await page.route('**/api/onboarding/assist',route=>route.fulfill({json:{brandName:'Synthetic reviewed',description:'Private draft not telemetry',domain:'private.fixture',language:'en',market:'HK',sourceUrl:'https://private.fixture/',fetchedAt:'2026-10-13T00:00:00Z'}}))
 await page.locator('#brand-assist-url').fill('private.fixture');await page.locator('#brand-assist-language').selectOption('en');await page.locator('#brand-assist-market').selectOption('HK')
 await page.getByRole('button',{name:lang==='en'?'Draft my brand profile':'草擬我的品牌資料',exact:true}).click()
 await page.getByRole('button',{name:lang==='en'?'Use these details':'使用這些資料',exact:true}).click()
 await expect(page.locator('#onboarding-description')).toHaveValue('Private draft not telemetry')
 await expect.poll(()=>events.length).toBe(4)
 expect(events.map(e=>e.name)).toEqual(['onboarding_started','onboarding_manual_selected','brand_draft_requested','brand_draft_reviewed'])
 expect(new Set(events.map(e=>e.attemptId)).size).toBe(1)
 for(const event of events){expect(Object.keys(event).sort()).toEqual(['attemptId','locale','name']);expect(event.locale).toBe(lang)}
})
