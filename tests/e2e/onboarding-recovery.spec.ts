import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

async function openFixture(page: Page, lang: string) {
  const dir = process.env.AISO_ONBOARDING_HTML_DIR
  if (!dir) throw new Error('AISO_ONBOARDING_HTML_DIR is required; generate the real component fixture first')
  const js = readFileSync(`${dir}/fixture.js`, 'utf8'),css=readFileSync(`${dir}/build.css`,'utf8')
  await page.route('**/*', route => route.abort())
  await page.route(`https://onboarding.fixture/${lang}`, route => route.fulfill({ contentType: 'text/html',
    body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Onboarding recovery</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>` }))
  await page.goto(`https://onboarding.fixture/${lang}`)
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
    await expect(page.getByRole('button', { name: lang === 'en' ? 'Open workspace' : '開啟工作區', exact: true })).toBeVisible()
    await page.screenshot({ path: `${process.env.AISO_ONBOARDING_HTML_DIR}/${lang}-partial.png`, fullPage: true })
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

for(const lang of ['en','zh-HK'])test('skipped context is recovered with a new intent for the same brand '+lang,async({page})=>{await openFixture(page,lang);const next=lang==='en'?'Continue':'繼續';await page.getByRole('button',{name:next,exact:true}).click();await page.getByRole('button',{name:lang==='en'?"Skip — I don't have a website yet":'略過——我暫時未有網站',exact:true}).click();await page.getByRole('button',{name:lang==='en'?'Skip — set up later':'略過——稍後設定',exact:true}).click();const bodies:Record<string,unknown>[]=[];await page.route('**/api/onboarding/complete',route=>{const body=route.request().postDataJSON();bodies.push(body);return route.fulfill({json:{clientId:'11111111-1111-4111-8111-111111111111',intentKey:bodies[0].intentKey,progress:{prompts:body.language&&body.market?'ready':'pending',retryable:true}}})});await page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true}).click();await page.getByRole('button',{name:lang==='en'?'Back':'返回',exact:true}).click();await page.locator('#onboarding-language').selectOption('zh-HK');await page.locator('#onboarding-region').selectOption('HK');await page.getByRole('button',{name:next,exact:true}).click();await page.getByRole('button',{name:lang==='en'?'Retry question setup':'重試問題設定',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard/);expect(bodies).toHaveLength(2);expect(bodies[1].intentKey).not.toBe(bodies[0].intentKey);expect(bodies[1].clientId).toBe('11111111-1111-4111-8111-111111111111')});

for(const lang of ['en','zh-HK'])test('changed draft after lost create response reconciles the original intent before rebinding '+lang,async({page})=>{await openFixture(page,lang);await finalStep(page,lang);const bodies:Record<string,unknown>[]=[];await page.route('**/api/onboarding/complete',route=>{const body=route.request().postDataJSON();bodies.push(body);if(bodies.length===1)return route.abort('failed');return route.fulfill({json:{clientId:'11111111-1111-4111-8111-111111111111',progress:{prompts:bodies.length===2?'failed':'ready'}}})});const submit=page.getByRole('button',{name:lang==='en'?'Go to my dashboard':'前往我的儀表板',exact:true});await submit.click();await expect(page.getByRole('alert')).toBeVisible();await page.locator('#onboarding-description').fill('Changed after unknown outcome');await page.reload();await expect(page.locator('#onboarding-description')).toHaveValue('Changed after unknown outcome');await submit.click();await expect(page.locator('html')).toHaveAttribute('data-navigation',/dashboard/);expect(bodies).toHaveLength(3);expect(bodies[1]).toEqual(bodies[0]);expect(bodies[2].intentKey).not.toBe(bodies[0].intentKey);expect(bodies[2].clientId).toBe('11111111-1111-4111-8111-111111111111');expect(bodies[2].description).toBe('Changed after unknown outcome')});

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
  await next.click();await expect(page.locator('#onboarding-language')).toHaveValue('zh-HK');await expect(page.locator('#onboarding-region')).toHaveValue('TW')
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
  await page.reload();await expect(page.locator('#onboarding-language')).toHaveValue('zh-HK');await expect(page.locator('#onboarding-region')).toHaveValue('TW')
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
  await expect(workspace).toBeVisible();expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0])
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
