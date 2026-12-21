import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import { formatDisplayDate } from '../../lib/format/date'

const clientId = '11111111-1111-4111-8111-111111111111'
const secondBrandId = '22222222-2222-4222-8222-222222222222'
// Bound Studio asks Search Console on submit only (AC-Q); that on-demand call is expected.
const unexpectedRequests = (requests: string[]) => requests.filter(url => !url.includes('/studio/search-console'))
function assistantView(view: string) {
  if (!view || view.startsWith('?')) return view
  const queryAt = view.indexOf('?')
  const path = queryAt >= 0 ? view.slice(0, queryAt) : view
  const query = queryAt >= 0 ? view.slice(queryAt + 1) : ''
  const suffix = query ? `&${query}` : ''
  if (path === '/threads') return `?panel=history${suffix}`
  if (path === '/weekly') return `?panel=weekly${suffix}`
  if (path === '/documents') return `?panel=documents${suffix}`
  if (path === '/tools') return `?panel=tools${suffix}`
  if (path === '/connections') return `/connections${query ? `?${query}` : ''}`
  if (path === '/overview') return `?fixtureView=overview${suffix}`
  return view
}
async function fixture(page: Page, lang: string, view = '', dark = false) {
  const directory = process.env.STUDIO_HTML_DIR ?? '.next/component-fixtures/STUDIO'
  const js = readFileSync(`${directory}/shell-fixture.js`, 'utf8')
  const css = readFileSync(`${directory}/build.css`, 'utf8')
  const requests: string[] = []
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort() })
  await page.route('https://studio.fixture/**', route => {
    if (!route.request().isNavigationRequest()) { requests.push(route.request().url()); return route.abort() }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${lang}" class="${dark ? 'dark' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Studio shell fixture</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>` })
  })
  await page.goto(`https://studio.fixture/${lang}/dashboard/${clientId}/assistant${assistantView(view)}`)
  await expect(page.locator('#aiso-studio')).toBeVisible()
  return { copy: (lang === 'en' ? en : zh).conversationStudio, requests }
}
async function navigate(page: Page, label: string, copy: typeof en.conversationStudio) {
  const lang = await page.locator('html').getAttribute('lang') === 'zh-HK' ? 'zh-HK' : 'en'
  const assistant = (lang === 'en' ? en : zh).operatingLoop.assistantDock
  const key = label === copy.threadsTitle ? 'history'
    : label === copy.nav.weekly ? 'weekly'
      : label === copy.nav.documents ? 'documents'
        : label === copy.nav.connections ? 'connections'
          : label === copy.nav.tools ? 'tools'
            : null
  if (!key) throw new Error(`Unknown Assistant panel label: ${label}`)
  const sections = page.getByRole('navigation', { name: assistant.panelNavLabel, exact: true })
  const link = sections.getByRole('link', { name: assistant.panels[key], exact: true })
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'page')
}
async function openChatHistory(page: Page, copy: typeof en.conversationStudio) {
  const history = page.locator('.as-recent')
  const toggle = history.getByRole('button', { name: copy.recentThreadsTitle, exact: true })
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  return history
}
async function chooseSkill(page: Page, key: 'opportunity' | 'improve' | 'brief' | 'competitors' | 'pulse' | 'report') {
  const visible = page.locator(`#studio-home button[name="skill"][value="${key}"]:visible`)
  if (await visible.count() === 0) await page.locator('#studio-home details.as-disclosure details.as-disclosure > summary').click()
  await visible.click()
}
async function openDashboardSidebar(page: Page, lang: string) {
  const dashboard = (lang === 'zh-HK' ? zh : en).dashboard
  const toggle = page.getByRole('button', { name: dashboard.toggle_navigation, exact: true })
  if (await toggle.isVisible()) await toggle.click()
  return page.locator('#dashboard-sidebar')
}
async function goToDashboardContents(page: Page, lang: string) {
  const dashboard = (lang === 'zh-HK' ? zh : en).dashboard
  const sidebar = await openDashboardSidebar(page, lang)
  await sidebar.getByRole('link', { name: dashboard.operating.home, exact: true }).click()
  await expect(page.getByTestId('dashboard-content')).toBeVisible()
}
async function switchBrand(page: Page, lang: string, currentName: string, nextName: string) {
  const dashboard = (lang === 'zh-HK' ? zh : en).dashboard
  await page.getByRole('button', { name: dashboard.shell.brand_menu.replace('{name}', currentName), exact: true }).click()
  await page.getByRole('link', { name: nextName, exact: true }).click()
}

test('the first screen offers the composer before buying questions and reveals more questions on demand', async ({ page, isMobile }, testInfo) => {
  if (isMobile) await page.setViewportSize({width: 390, height: 844})
  await fixture(page, 'zh-HK', '?buying=1&dashboardChat=1')
  await expect(page.getByRole('banner')).toBeVisible()
  const composer = page.getByRole('textbox', {name: zh.conversationStudio.composerLabel})
  const heading = page.getByRole('heading', {name: zh.studioImprovements.start.new})
  // Measure from the top, even when desktop autofocus has scrolled the dashboard.
  await composer.evaluate(element => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) parent.scrollTop = 0
  })
  await expect(composer).toBeInViewport({ratio: 1})
  expect((await composer.boundingBox())!.y).toBeLessThan((await heading.boundingBox())!.y)
  const screenshot = testInfo.outputPath('studio-home.png')
  await page.screenshot({path: screenshot})
  await testInfo.attach('studio-home', {path: screenshot, contentType: 'image/png'})
  await expect(page.getByText('What fees apply?', {exact: true})).toBeVisible()
  const extra = page.getByRole('link', {name: 'Which documents do I need?', includeHidden: true})
  await expect(extra).toBeHidden()
  await page.getByText('更多問題', {exact: true}).click()
  await expect(extra).toBeVisible()
  await expect(extra).toHaveAttribute('href', /improvements\?from=question-1#start$/)
})

test('sharing and revoking a conversation updates teammate history, open tabs and direct links', { tag: '@studio-sharing' }, async ({ page: owner, context }) => {
  const { copy } = await fixture(owner, 'en')
  const title = 'QA brand sharing regression'
  await owner.locator('#studio-composer').fill(title)
  await owner.locator('button[type="submit"]').click()
  await expect(owner).toHaveURL(/[?&]thread=[a-f0-9-]{36}/)
  await expect(owner.locator('.as-answer')).toBeVisible()
  const directLink = owner.url()
  const teammate = await context.newPage()
  await teammate.addInitScript(() => sessionStorage.setItem('studio-fixture-member', 'teammate'))
  await fixture(teammate, 'en', '/threads')
  const historyLink = teammate.url()
  const search = teammate.getByRole('searchbox')
  const result = teammate.locator('main .as-thread').filter({ hasText: title })
  const noMatch = teammate.getByText(`No discussion matches “${title}”.`, { exact: true })

  async function changeSharing(action: 'share' | 'unshare') {
    const header = owner.locator('#studio-discussion > header')
    await header.getByLabel(copy.threadActions.label, { exact: true }).first().click()
    await header.getByRole('button', { name: copy.threadActions[action], exact: true }).click()
  }
  async function expectUnavailable() {
    await expect(teammate.getByRole('alert').filter({ hasText: 'This conversation is unavailable' }))
      .toHaveText('This conversation is unavailable', { timeout: 20_000 })
    await expect(teammate.getByRole('heading', { name: title, exact: true })).toHaveCount(0)
    await expect(teammate.locator('.as-question, .as-answer')).toHaveCount(0)
    await expect(teammate.getByText(/reload|retry|try again/i)).toHaveCount(0)
    await expect(teammate.getByRole('button', { name: /reload|retry|try again/i })).toHaveCount(0)
  }

  await search.fill(title)
  await expect(noMatch).toBeVisible()
  await changeSharing('share')
  await teammate.goto(historyLink)
  await search.fill(title)
  await expect(result).toContainText(copy.sharedLabel)
  await teammate.goto(directLink)
  await expect(teammate.locator('.as-answer')).toBeVisible()
  await expect(teammate.getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(teammate.getByText(copy.sharedReadOnlyBody, { exact: true })).toBeVisible()
  await expect(teammate.locator('#studio-composer')).toHaveCount(0)
  await expect(teammate.getByLabel(copy.threadActions.label, { exact: true })).toHaveCount(0)

  const navigations: string[] = []
  teammate.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === teammate.mainFrame()) navigations.push(request.url())
  })
  await changeSharing('unshare')
  await expectUnavailable()
  expect(navigations).toEqual([])
  await teammate.goto(historyLink)
  await search.fill(title)
  await expect(noMatch).toBeVisible()
  await expect(result).toHaveCount(0)
  await teammate.goto(directLink)
  await expectUnavailable()
})

for (const lang of ['en', 'zh-HK']) {
  test(`a multiline draft survives leaving Studio and browser Back in ${lang}`, async ({ page }) => {
    await fixture(page, lang, '?buying=1')
    const composer = page.locator('#studio-composer')
    const leaveAndReturn = async () => {
      await goToDashboardContents(page, lang)
      await page.goBack()
    }
    const homeDraft = 'Line one\n草稿第二行'
    const threadDraft = 'Follow up\n跟進問題'
    await composer.fill(homeDraft)
    await page.getByRole('link', { name: (lang === 'en' ? en : zh).studioImprovements.start.observation, exact: true }).first().click()
    await expect(page).toHaveURL(/\/observations\?/)
    await page.goBack()
    await expect(composer).toHaveValue(homeDraft)
    await page.reload()
    await expect(composer).toHaveValue(homeDraft)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('.as-answer')).toBeVisible()
    await composer.fill(threadDraft)
    await leaveAndReturn()
    await expect(composer).toHaveValue(threadDraft)
    await page.reload()
    await expect(composer).toHaveValue(threadDraft)
    await composer.fill('')
    await page.reload()
    await expect(page.locator('.as-answer')).toBeVisible()
    await expect(composer).toHaveValue('')
    await page.goto(`https://studio.fixture/${lang}/dashboard/${clientId}/assistant`)
    await expect(composer).toHaveValue('')
  })

  test(`Assistant panel tabs show the current section and return to Chat in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang, '/weekly?sme=1')
    const assistant = (lang === 'en' ? en : zh).operatingLoop.assistantDock
    const sections = page.getByRole('navigation', { name: assistant.panelNavLabel, exact: true })
    await expect(sections.getByRole('link')).toHaveCount(6)
    await expect(sections.getByRole('link', { name: assistant.panels.weekly, exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('main h1')).toHaveText(copy.nav.weekly)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.getByRole('link', { name: copy.sections.backToStudioHome }).click()
    await expect(page).toHaveURL(new RegExp(`/${lang}/dashboard/${clientId}/assistant$`))
    await expect(page.locator('#studio-home')).toBeVisible()
  })

  test(`recent discussions reopen from other Studio views and survive reload in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const title = 'Persisted sidebar question'
    await page.locator('#studio-composer').fill(title)
    await page.locator('button[type="submit"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toMatch(/^[a-f0-9-]{36}$/)
    const threadId = new URL(page.url()).searchParams.get('thread')
    for (const destination of [copy.nav.documents, copy.nav.connections]) {
      await navigate(page, destination, copy)
      await navigate(page, copy.threadsTitle, copy)
      await page.locator('main .as-thread').filter({ hasText: title }).first().click()
      await expect(page.locator('#studio-discussion > header').getByRole('heading', { level: 1 })).toHaveText(title)
      await expect(page.locator('.as-question').getByText(title, { exact: true })).toBeVisible()
      expect(new URL(page.url()).searchParams.get('thread')).toBe(threadId)
    }
    await page.reload()
    await expect(page.locator('#studio-discussion > header').getByRole('heading', { level: 1 })).toHaveText(title)
    await expect(page.locator('.as-question').getByText(title, { exact: true })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('thread')).toBe(threadId)
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`a renamed discussion is searchable and reopens with its original question in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    const question = 'QA｜Which fees are shown?'
    const title = 'QA｜Fee evidence review'
    const composer = page.locator('#studio-composer')
    await composer.fill('   ')
    await expect(page.locator('button[type="submit"]')).toBeDisabled()
    await composer.fill(question)
    await composer.press('Enter')
    const header = page.locator('#studio-discussion > header')
    const menu = header.getByLabel(copy.threadActions.label, { exact: true }).first()
    await menu.click()
    await header.getByRole('button', { name: copy.threadActions.rename, exact: true }).click()
    const name = header.getByRole('textbox', { name: copy.threadActions.renameLabel })
    // An empty name is refused with a message, not ignored.
    await name.fill('   ')
    await header.getByRole('button', { name: copy.threadActions.save, exact: true }).click()
    await expect(name).toHaveAccessibleDescription(copy.threadActions.renameEmpty)
    await expect(name).toBeFocused()
    await name.fill(title)
    await header.getByRole('button', { name: copy.threadActions.save, exact: true }).click()
    await expect(header.getByRole('heading', {level: 1})).toHaveText(title)
    // Saving confirms the new name and returns focus to the menu it came from.
    await expect(header.getByRole('status').filter({ hasText: copy.threadActions.renamed.replace('{title}', title) })).toBeVisible()
    await expect(menu).toBeFocused()
    await navigate(page, copy.threadsTitle, copy)
    const search = page.getByRole('searchbox')
    await search.fill('QA-absent-8604')
    await expect(page.getByRole('status').filter({hasText: 'QA-absent-8604'})).toBeVisible()
    await search.fill('Fee evidence review')
    await page.locator('main .as-thread').filter({hasText: title}).click()
    await expect(header.getByRole('heading', {level: 1})).toHaveText(title)
    await expect(page.locator('.as-question')).toContainText(question)
  })

  test(`history actions preserve focus after pinning and sharing in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    const title = 'QA history actions'
    await page.locator('#studio-composer').fill(title)
    await page.locator('button[type="submit"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toBeTruthy()
    await navigate(page, copy.threadsTitle, copy)
    const menu = page.getByLabel(copy.threadActions.menu.replace('{title}', title), { exact: true })
    await menu.click()
    const rename = page.getByRole('button', { name: copy.threadActions.rename, exact: true })
    await rename.press('Escape')
    await expect(rename).toBeHidden()
    await expect(menu).toBeFocused()
    for (const action of ['pin', 'share', 'unpin', 'unshare'] as const) {
      await menu.click()
      await page.getByRole('button', { name: copy.threadActions[action], exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: {
        pin: copy.pinnedLabel, share: copy.sharedLabel,
        unpin: copy.threadActions.unpinnedNotice, unshare: copy.threadActions.privateNotice,
      }[action] })).toBeVisible()
      await expect(menu).toBeFocused()
    }
  })

  test(`archive happens at once and can be undone, with no second confirmation, in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const title = 'Discussion to archive'
    await page.locator('#studio-composer').fill(title)
    await page.locator('button[type="submit"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toMatch(/^[a-f0-9-]{36}$/)
    const header = page.locator('#studio-discussion > header')
    await header.getByLabel(copy.threadActions.label, { exact: true }).first().click()
    await header.getByRole('button', { name: copy.threadActions.archive, exact: true }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    const undo = page.getByRole('status').filter({ hasText: copy.threadActions.archivedNotice.replace('{title}', title) })
    await expect(undo).toBeVisible()
    await expect(page.locator('#studio-discussion')).toHaveCount(0)
    await undo.getByRole('button', { name: copy.threadActions.undoLabel.replace('{title}', title), exact: true }).click()
    // The restore is announced in place and focus moves to Open, not the top of the page.
    const restored = page.getByRole('status').filter({ hasText: copy.threadActions.restored.replace('{title}', title) })
    await expect(restored).toBeVisible()
    await expect(restored.getByRole('button', { name: copy.threadActions.openRestored, exact: true })).toBeFocused()
    await restored.getByRole('button', { name: copy.threadActions.dismissLabel.replace('{title}', title), exact: true }).click()
    await expect(restored).toHaveCount(0)
    await page.reload()
    await navigate(page, copy.threadsTitle, copy)
    await expect(page.getByRole('main').getByText(title, { exact: true }).first()).toBeVisible()
    // From the Discussions list too, archive is one step and focus lands on Undo.
    const menu = page.getByLabel(copy.threadActions.menu.replace('{title}', title), { exact: true })
    await menu.click()
    await page.getByRole('button', { name: copy.threadActions.archive, exact: true }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: copy.threadActions.undoLabel.replace('{title}', title), exact: true })).toBeFocused()
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`an archived discussion can be restored later from Archived discussions in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const title = 'Discussion to restore later'
    await page.locator('#studio-composer').fill(title)
    await page.locator('button[type="submit"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toMatch(/^[a-f0-9-]{36}$/)
    const header = page.locator('#studio-discussion > header')
    await header.getByLabel(copy.threadActions.label, { exact: true }).first().click()
    await header.getByRole('button', { name: copy.threadActions.archive, exact: true }).click()
    await expect(page.locator('#studio-discussion')).toHaveCount(0)
    // Past the Undo window: a reload drops the notice; the discussion is only under Archived.
    await page.reload()
    await navigate(page, copy.threadsTitle, copy)
    const main = page.getByRole('main')
    await expect(main.locator('.as-thread').filter({ hasText: title })).toHaveCount(0)
    await main.getByText(copy.threadActions.archivedTitle, { exact: true }).click()
    const restore = main.getByRole('button', { name: copy.threadActions.restoreLabel.replace('{title}', title), exact: true })
    await expect(restore).toBeVisible()
    expect((await new AxeBuilder({ page }).include('.as-disclosure').analyze()).violations).toEqual([])
    await restore.click()
    await expect(main.getByText(copy.threadActions.restored.replace('{title}', title), { exact: true })).toBeVisible()
    await expect(main.locator('.as-thread').filter({ hasText: title })).toHaveCount(1)
    await expect(main.locator('.as-thread').filter({ hasText: title })).toBeFocused()
    await expect(main.getByText(copy.threadActions.archivedEmpty, { exact: true })).toBeVisible()
    await page.reload()
    await navigate(page, copy.threadsTitle, copy)
    await expect(page.getByRole('main').locator('.as-thread').filter({ hasText: title })).toHaveCount(1)
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`a refused message returns to the box; an unconfirmed one is read back, never resent blind, in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await page.locator('#studio-composer').fill('First saved question')
    await page.locator('button[type="submit"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toMatch(/^[a-f0-9-]{36}$/)
    const composer = page.locator('#studio-composer')
    // Definite refusal (409): nothing was saved, so the question comes back to resend.
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'refused'))
    await composer.fill('Refused follow-up')
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText(copy.messageNotSent, { exact: true })).toBeVisible()
    await expect(composer).toHaveValue('Refused follow-up')
    // An unknown append is read back. Its draft retains the append key across reload.
    await composer.fill('Unconfirmed follow-up')
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'network'))
    await page.locator('button[type="submit"]').click()
    await expect(page.getByText(copy.messageUnconfirmed, { exact: true }).first()).toBeVisible()
    await expect(composer).toHaveValue('Unconfirmed follow-up')
    await page.reload()
    await expect(composer).toHaveValue('Unconfirmed follow-up')
    await page.locator('button[type="submit"]').click()
    await expect(composer).toHaveValue('')
    await expect(page.locator('.as-question').filter({ hasText: 'Unconfirmed follow-up' })).toHaveCount(1)
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`native account navigation wins over an older saved-thread URL effect in ${lang}`, async ({ page }) => {
    const { requests } = await fixture(page, lang, '?switchAtCommit=1')
    await expect(page.locator('html')).toHaveAttribute('data-scope-probe', 'armed')
    await page.locator('#studio-composer').fill('Original account saved question')
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('html')).toHaveAttribute('data-scope-probe', 'fired')
    await expect.poll(() => new URL(page.url()).searchParams.get('account')).toBe('account-b')
    await expect(page.locator('#studio-home')).toBeVisible()
    await expect(page.locator('#studio-composer')).toHaveValue('')
    await expect(page.locator('.as-recent li')).toHaveCount(0)
    await expect(page.getByRole('log')).toHaveCount(0)
    expect(new URL(page.url()).searchParams.get('thread')).toBeNull()
    await expect(page.locator('html')).toHaveAttribute('data-scope-probe-misses', '0')
    const storage = await page.evaluate(client => ({
      original: JSON.parse(localStorage.getItem(`studio-threads:account-a:${client}`) ?? '[]').map((row: { goal: string }) => row.goal),
      next: JSON.parse(localStorage.getItem(`studio-threads:account-b:${client}`) ?? '[]'),
    }), clientId)
    expect(storage.original).toEqual(['Original account saved question'])
    expect(storage.next).toEqual([])
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`follow-up drafts and feedback stay in their thread and clear across brands, accounts and exits in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    const toast = page.locator('.as-toast')
    const openRecent = async (title: string, empty = false) => {
      const history = await openChatHistory(page, copy)
      await history.getByRole('button').filter({ has: page.getByText(title, { exact: true }) }).click()
      await expect(empty ? composer : page.locator('.as-answer').last()).toBeFocused()
    }
    const changeBrand = async (from: string, to: string) => {
      await switchBrand(page, lang, from, to)
      await expect(composer).toHaveValue('')
      await expect(toast).toBeEmpty()
    }
    await composer.fill('First thread goal')
    await page.locator('button[type="submit"]').click()
    await composer.fill('First thread unsent')
    await page.locator('.as-turn-details > summary').first().click()
    await page.getByRole('button', { name: copy.branchBrief, exact: true }).click()
    const branchTitle = copy.branchTitle.replace('{title}', 'First thread goal')
    await expect(composer).not.toHaveValue('First thread unsent')
    await composer.fill('Second thread unsent')
    await openRecent('First thread goal')
    await expect(composer).toHaveValue('First thread unsent')
    await expect(toast).toBeEmpty()
    await openRecent(branchTitle, true)
    await expect(page.getByRole('button', { name: copy.branchedFrom.replace('{title}', 'First thread goal'), exact: true })).toBeVisible()
    await expect(composer).toHaveValue('Second thread unsent')
    await expect(toast).toBeEmpty() // Do not revive the old brief-success message.
    await page.locator('button[type="submit"]').click()
    await expect(toast).toHaveText(copy.followUpSent)
    await openRecent('First thread goal')
    await expect(toast).toBeEmpty()
    await expect(composer).toHaveValue('First thread unsent')
    await page.locator('.as-turn-details > summary').first().click()
    await page.getByRole('button', { name: copy.evidence.open, exact: true }).first().click()
    await page.keyboard.press('Escape')
    await openRecent(branchTitle)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await composer.fill('First brand private draft')
    await changeBrand('Example Brand', 'Second Brand')
    await composer.fill('Second brand goal')
    await page.locator('button[type="submit"]').click()
    await composer.fill('Second brand private draft')
    await changeBrand('Second Brand', 'Example Brand')
    await composer.fill('Account A goal')
    await page.locator('button[type="submit"]').click()
    await composer.fill('Account A private draft')
    // Synthetic session-account change uses the same account:brand key as the
    // guarded layout. This is UI memory evidence, not hosted authentication.
    for (const account of ['account-b', 'account-a']) {
      await page.evaluate(account => {
        history.pushState({}, '', `${location.pathname}?account=${account}`)
        window.dispatchEvent(new PopStateEvent('popstate'))
      }, account)
      await expect(composer).toHaveValue('')
      await expect(page.locator('.as-recent li')).toHaveCount(account === 'account-b' ? 0 : 3)
      await expect(toast).toBeEmpty()
      await composer.fill(`${account} goal`)
      await page.locator('button[type="submit"]').click()
      await composer.fill(`${account} unsent`)
    }
    await goToDashboardContents(page, lang)
    const dashboard = (lang === 'en' ? en : zh).dashboard
    await page.getByTestId('dashboard-content').getByRole('link', { name: dashboard.operating.assistant, exact: true }).click()
    await expect(composer).toHaveValue('')
    await expect(page.locator('.as-recent li')).toHaveCount(4)
    await expect(toast).toBeEmpty()
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`the brand switcher preserves the Assistant destination in ${lang}`, async ({ page }) => {
    await fixture(page, lang)
    const dashboard = (lang === 'en' ? en : zh).dashboard
    await page.getByRole('button', { name: dashboard.shell.brand_menu.replace('{name}', 'Example Brand'), exact: true }).click()
    await expect(page.getByRole('link', { name: 'Second Brand', exact: true }))
      .toHaveAttribute('href', `/${lang}/dashboard/${secondBrandId}/assistant`)
  })

  test(`historical weekly report restores the draft and carries its date into a new discussion in ${lang}`, async ({ page }) => {
    const week = '2026-10-19'
    const { copy } = await fixture(page, lang, `/weekly?week=${week}`)
    const report = page.getByRole('region', { name: copy.weekly.selectedLabel.replace('{week}', formatDisplayDate(week, lang)) })
    await expect(report.locator('.as-metric')).toHaveText('30%')
    await expect(report).not.toContainText(formatDisplayDate('2026-10-26', lang))
    await report.getByRole('button', { name: copy.weekly.openThread }).click()
    const composer = page.locator('#studio-composer')
    await expect(composer).toHaveValue(copy.weekly.openThreadPrompt.replace('{week}', week))
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    const answer = page.locator('.as-answer .as-conclusion').last()
    await expect(answer).toContainText('30%')
    await expect(answer).toContainText('22.5%')
    await expect(answer).toContainText('Which bakery delivers in Central?')
    const brandPath = `/${lang}/dashboard/${clientId}`
    await expect(answer.locator('.as-primary')).toHaveCount(1)
    await expect(answer.getByRole('link', { name: copy.pulseAnswer.startImprovement })).toHaveAttribute('href', `${brandPath}/assistant/improvements?observation=10000000-0000-4000-8000-000000000012#start`)
    const details = page.locator('.as-answer .as-turn-details').last()
    await details.locator('summary').first().click()
    await expect(details.getByRole('link', { name: /2026/ }).first()).toBeVisible()
    for (const [date, suffix] of [['2026-10-12', '11'], [week, '12']]) {
      const link = details.locator(`a[href*="observation=10000000-0000-4000-8000-0000000000${suffix}"]`)
      await expect(link).toHaveAttribute('href', `${brandPath}/observations?week=${date}&observation=10000000-0000-4000-8000-0000000000${suffix}`)
    }
    await expect(details.getByText('Example Bakery delivers in Central.')).toBeVisible()
    await expect(details.getByText('Harbour Bakery offers local delivery.')).toBeVisible()
    await composer.fill('My unsent follow-up')
    const original = page.url()
    await answer.getByRole('link', { name: copy.pulseAnswer.weekly }).click()
    await expect(report.locator('.as-metric')).toHaveText('30%')
    await expect(page.getByRole('link', { name: copy.sections.backToCurrentThread })).toHaveAttribute('href', `${new URL(original).pathname}${new URL(original).search}`)
    await page.goBack()
    await expect(page).toHaveURL(original)
    await expect(composer).toHaveValue('My unsent follow-up')
    await composer.fill(lang === 'en' ? 'Which question was that?' : '是哪條問題？')
    await page.getByRole('button', { name: copy.followUpSend, exact: true }).click()
    await expect(page.locator('.as-answer')).toHaveCount(2)
    await expect(answer).toContainText('Which bakery delivers in Central?')
    await expect(answer).not.toContainText('22.5%')
    await expect(answer.getByRole('link', { name: copy.pulseAnswer.weekly })).toHaveAttribute('href', `${brandPath}/assistant?panel=weekly&week=${week}`)
    await composer.fill(lang === 'en' ? 'What should we do next?' : '下一步呢？')
    await page.getByRole('button', { name: copy.followUpSend, exact: true }).click()
    await expect(page.locator('.as-answer')).toHaveCount(3)
    await expect(answer).toContainText(copy.pulseAnswer.nextStart.replace('{question}', 'Which bakery delivers in Central?').replace('{platform}', 'Perplexity'))
    await expect(answer.getByRole('link', { name: copy.pulseAnswer.startImprovement })).toHaveAttribute('href', `${brandPath}/assistant/improvements?observation=10000000-0000-4000-8000-000000000012#start`)
    await expect(answer).not.toContainText('22.5%')
  })

  test(`saved Pulse suggestions preserve drafts and skip live answers even with two platforms selected in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    const suggestions = page.getByRole('group', { name: copy.savedFollowups.label })
    const dated = lang === 'en' ? 'Compare Pulse for the week of 2026-10-19' : '比較 2026-10-19 這週的 Pulse 變化'
    await expect(suggestions).toHaveCount(0)
    await composer.fill(dated)
    await page.locator('button[type="submit"]').click()
    await expect(suggestions.getByRole('button')).toHaveCount(2)
    const url = new URL(page.url())
    url.searchParams.set('liveChat', '1')
    await page.goto(url.toString())
    await page.locator('.as-platform-picker summary').click()
    const platforms = page.locator('.as-platform-picker input[type="checkbox"]')
    await expect(platforms.first()).toBeChecked()
    await platforms.nth(1).check()
    let paid = 0
    await page.route('**/studio/answer', route => { paid++; return route.fulfill({ status: 503, json: { error: 'STUDIO_UNAVAILABLE' } }) })
    await composer.fill('Keep this unsent question')
    await expect(suggestions).toHaveCount(0)
    await expect(composer).toHaveValue('Keep this unsent question')
    await composer.fill('')
    await suggestions.getByRole('button', { name: copy.savedFollowups.changes }).click()
    await expect(composer).toBeFocused()
    await expect(composer).toHaveValue(copy.savedFollowups.changes)
    await expect(page.locator('.as-question')).toHaveCount(1)
    await expect(page.getByText(copy.savedFollowups.hint)).toBeVisible()
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'after-commit'))
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('.as-answer').last()).toContainText('Which bakery delivers in Central?')
    await expect(suggestions).toBeVisible()
    await expect(page.locator('.as-question')).toHaveCount(2)
    await suggestions.getByRole('button', { name: copy.savedFollowups.action }).click()
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('.as-answer').last()).toContainText(copy.pulseAnswer.nextStart.replace('{question}', 'Which bakery delivers in Central?').replace('{platform}', 'Perplexity'))
    expect(paid).toBe(0)
    await suggestions.getByRole('button', { name: copy.savedFollowups.changes }).click()
    await composer.fill('Compare nearby bakeries for a different menu.')
    await page.locator('button[type="submit"]').click()
    await expect(page.getByRole('group', { name: copy.live.confirmTitle })).toBeVisible()
    await page.getByRole('button', { name: copy.live.confirmSend.replace('{count}', '2') }).click()
    await expect.poll(() => paid).toBe(1)
  })

  test(`scoped follow-ups cite a saved observation when weekly figures are missing in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    await composer.fill(copy.templates.pulse.prompt)
    await composer.press('Enter')
    const ask = page.getByRole('button', { name: new RegExp(copy.savedFollowups.askAbout) }).first()
    await expect(ask).toBeVisible()
    await ask.click()
    const suggestions = page.getByRole('group', { name: copy.savedFollowups.label })
    await expect(suggestions.getByRole('button', { name: copy.savedFollowups.figures })).toBeVisible()
    // The original reply has a genuine observation even if its aggregate failed to load.
    await page.evaluate(brand => {
      const key = `studio-threads:account-a:${brand}`
      const threads = JSON.parse(localStorage.getItem(key)!)
      threads[0].turns[0].reply.weeklyPulse = { status: 'unavailable', selectedWeek: '2026-10-26' }
      localStorage.setItem(key, JSON.stringify(threads))
    }, clientId)
    await page.reload()
    await ask.click()
    await expect(suggestions.getByRole('button')).toHaveCount(1)
    await suggestions.getByRole('button', { name: copy.savedFollowups.example }).click()
    await expect(composer).toBeFocused()
    const prompt = lang === 'en' ? 'For the previous answer, please cite one saved observation as an example.' : '針對上一個回答，請引用一條已保存的觀察作例子。'
    await composer.fill(prompt)
    await composer.press('Enter')
    const answer = page.locator('.as-answer .as-conclusion').last()
    await expect(answer).toContainText('Example Brand offers sourdough.')
    await expect(answer.getByRole('link')).toHaveAttribute('href', /observations\?week=2026-10-26&observation=30000000-0000-4000-8000-000000000001$/)
    await composer.fill(copy.savedFollowups.figures)
    await composer.press('Enter')
    await expect(page.locator('.as-question')).toHaveCount(2)
    await page.getByRole('button', { name: copy.savedFollowups.useGeneral }).press('Enter')
    await expect(composer).toBeFocused()
    await expect(composer).toHaveValue(copy.savedFollowups.figures)
    await expect(page.getByRole('button', { name: copy.followUpSend })).toBeEnabled()
    await expect(page.locator('.as-question')).toHaveCount(2)
    await composer.press('Enter')
    await expect(page.locator('.as-question')).toHaveCount(3)
    await expect(page.locator('.as-answer').last()).toHaveAttribute('id', /studio-answer-/)
    await page.evaluate(brand => {
      const key = `studio-threads:account-a:${brand}`
      const threads = JSON.parse(localStorage.getItem(key)!)
      threads[0].turns[0].reply.observations = []
      localStorage.setItem(key, JSON.stringify(threads))
    }, clientId)
    await page.reload()
    await expect(page.locator('.as-answer')).toHaveCount(3)
    await expect(page.locator('.as-answer').first().getByRole('button', { name: new RegExp(copy.savedFollowups.askAbout) })).toHaveCount(0)
  })

  test(`a selected historical answer keeps the draft and uses its saved week across a race and partial acknowledgment in ${lang}`, async ({ page, context }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    const send = page.locator('button[type="submit"]')
    const askAbout = page.getByRole('button', { name: new RegExp(copy.savedFollowups.askAbout) })
    const returns = page.getByRole('button', { name: copy.savedFollowups.useGeneral })
    const dated = (date: string) => lang === 'en' ? `Compare Pulse for the week of ${date}` : `比較 ${date} 這週的 Pulse 變化`
    for (const [index, week] of ['2026-10-19', '2026-10-26'].entries()) {
      await composer.fill(dated(week))
      await send.click()
      await expect(askAbout).toHaveCount(index + 1)
    }
    const url = new URL(page.url())
    url.searchParams.set('liveChat', '1')
    await page.goto(url.href)
    const question = lang === 'en' ? 'What was our mention rate that week?' : '當週提及率係幾多？'
    const unsupported = lang === 'en' ? 'Predict next month' : '預測下個月的表現'
    await composer.fill(unsupported)
    await askAbout.first().focus()
    await askAbout.first().press('Enter')
    await expect(composer).toBeFocused()
    await expect(composer).toHaveValue(unsupported)
    await expect(askAbout.first()).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(copy.savedFollowups.unsupported)).toBeVisible()
    await expect(send).toBeDisabled()
    await askAbout.nth(1).click()
    await expect(composer).toHaveValue(unsupported)
    await expect(askAbout.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await returns.click()
    await expect(composer).toHaveValue(unsupported)
    await expect(send).toBeEnabled()
    await askAbout.first().click()
    await composer.fill(question)
    await expect(send).toBeEnabled()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    const other = await context.newPage()
    await fixture(other, lang, `?thread=${url.searchParams.get('thread')}`)
    await other.locator('#studio-composer').fill('A third turn from another tab')
    await other.locator('button[type="submit"]').click()
    await expect(other.locator('.as-question')).toHaveCount(3)
    await expect(other.locator('.as-answer').last()).toHaveAttribute('id', /studio-answer-/)
    await other.close()
    await page.evaluate(() => {
      const original = window.fetch.bind(window)
      const calls: string[] = []
      window.fetch = (input, init) => {
        calls.push(String(input))
        document.documentElement.dataset.selectedCalls = JSON.stringify(calls)
        return original(input, init)
      }
    })
    await send.click()
    await expect(page.getByText(copy.threadChanged)).toBeVisible()
    await expect(composer).toHaveValue(question)
    await expect(askAbout.first()).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.as-question')).toHaveCount(3)
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'partial-ack'))
    await send.click()
    const answer = page.locator('.as-answer').last()
    await expect(answer).toContainText('22.5%')
    await expect(answer.getByRole('link', { name: copy.pulseAnswer.weekly })).toHaveAttribute('href', /week=2026-10-19$/)
    await expect(page.locator('.as-question')).toHaveCount(4)
    await expect(composer).toHaveValue('')
    await expect(askAbout.first()).toHaveAttribute('aria-pressed', 'true')
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'network'))
    await composer.fill(copy.savedFollowups.changes)
    await send.click()
    await expect(page.getByText(copy.messageUnconfirmed)).toBeVisible()
    await expect(composer).toHaveValue(copy.savedFollowups.changes)
    await send.click()
    await expect(answer).toContainText('Which bakery delivers in Central?')
    await expect(page.locator('.as-question')).toHaveCount(5)
    await expect(composer).toHaveValue('')
    await askAbout.nth(1).click()
    await composer.fill(lang === 'en' ? 'Which question was lost?' : '邊條問題失去品牌提及？')
    await send.click()
    await expect(answer.locator('.as-conclusion')).toContainText('Where can I buy a rye loaf?')
    await expect(answer.locator('.as-conclusion')).not.toContainText('Who delivers sourdough?')
    await composer.fill(copy.templates.pulse.prompt)
    await send.click()
    await expect(answer.locator('.as-conclusion')).toContainText('37.5%')
    const calls: string[] = JSON.parse(await page.locator('html').getAttribute('data-selected-calls') ?? '[]')
    expect(calls.filter(url => !url.includes('/studio/threads/'))).toEqual([])
    await page.reload()
    await expect(page.locator('.as-question')).toHaveCount(7)
    await expect(answer.getByRole('link', { name: copy.pulseAnswer.weekly })).toHaveAttribute('href', /week=2026-10-26$/)
  })

  test(`a partial saved report preserves ongoing typing and shared viewers cannot select an answer in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    const send = page.locator('button[type="submit"]')
    const ask = page.getByRole('button', { name: new RegExp(copy.savedFollowups.askAbout) })
    await composer.fill(lang === 'en' ? 'Compare Pulse for the week of 2026-10-12' : '比較 2026-10-12 這週的 Pulse 變化')
    await send.click()
    await ask.click()
    await composer.fill(copy.savedFollowups.changes)
    // Pause only the acknowledgement so another edit happens while the append is in flight.
    await page.evaluate(() => {
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (String(input).endsWith('/turns') && init?.method === 'POST') {
          document.documentElement.dataset.ack = 'waiting'
          await new Promise(resolve => window.addEventListener('release-ack', resolve, { once: true }))
        }
        return response
      }
    })
    await send.click()
    await expect(page.locator('html')).toHaveAttribute('data-ack', 'waiting')
    await composer.fill('Keep this newer draft')
    await page.evaluate(() => window.dispatchEvent(new Event('release-ack')))
    const latest = page.locator('.as-answer').last()
    await expect(latest).toContainText(copy.pulseAnswer.noPrevious)
    await expect(composer).toHaveValue('Keep this newer draft')
    await page.getByRole('button', { name: copy.savedFollowups.useGeneral }).click()
    await expect(composer).toHaveValue('Keep this newer draft')
    await page.evaluate(brand => {
      const key = `studio-threads:account-a:${brand}`
      const rows = JSON.parse(localStorage.getItem(key)!)
      rows[0].mine = false
      rows[0].visibility = 'shared'
      localStorage.setItem(key, JSON.stringify(rows))
    }, clientId)
    await page.reload()
    await expect(page.locator('.as-answer')).toHaveCount(2)
    await expect(ask).toHaveCount(0)
    await expect(composer).toHaveCount(0)
  })

  test(`a stale weekly follow-up refreshes the discussion and keeps its draft in ${lang}`, async ({ page, context }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    const dated = (date: string) => lang === 'en' ? `Compare Pulse for the week of ${date}` : `比較 ${date} 這週的 Pulse 變化`
    const first = dated('2026-10-19')
    const next = dated('2026-10-26')
    const question = copy.savedFollowups.changes
    // Lose the first acknowledgement while the local thread is still adopting its database ID.
    await page.evaluate(() => localStorage.setItem('studio-fail-next-append', 'after-commit'))
    await composer.fill(first)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('.as-answer .as-conclusion')).toContainText('22.5%')
    await page.reload()
    await expect(page.locator('.as-answer .as-conclusion')).toContainText('22.5%')
    await page.getByRole('button', { name: question, exact: true }).click()

    const other = await context.newPage()
    await fixture(other, lang, new URL(page.url()).search)
    await expect(other.locator('.as-answer .as-conclusion')).toContainText('22.5%')
    await other.locator('#studio-composer').fill(next)
    await other.locator('button[type="submit"]').click()
    await expect(other.locator('.as-answer .as-conclusion').last()).toContainText('37.5%')
    await other.close()

    await page.locator('button[type="submit"]').click()
    await expect(page.getByText(copy.threadChanged, { exact: true })).toBeVisible()
    await expect(page.locator('.as-question')).toHaveCount(2)
    await expect(page.locator('.as-question').last()).toContainText(next)
    await expect(composer).toHaveValue(question)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('.as-question')).toHaveCount(3)
    await expect(page.locator('.as-answer .as-conclusion').last().getByRole('link', { name: copy.pulseAnswer.weekly })).toHaveAttribute('href', /week=2026-10-26$/)
    await expect(composer).toHaveValue('')
  })

  test(`a saved suggestion stays unpaid when another tab replaces its weekly context in ${lang}`, async ({ page, context }) => {
    const { copy } = await fixture(page, lang)
    const composer = page.locator('#studio-composer')
    await composer.fill(lang === 'en' ? 'Compare Pulse for the week of 2026-10-12' : '比較 2026-10-12 這週的 Pulse 變化')
    await page.locator('button[type="submit"]').click()
    const suggestions = page.getByRole('group', { name: copy.savedFollowups.label })
    await expect(suggestions.getByRole('button')).toHaveCount(1)
    await suggestions.getByRole('button', { name: copy.savedFollowups.action }).click()
    const other = await context.newPage()
    await fixture(other, lang, new URL(page.url()).search)
    await other.locator('#studio-composer').fill('A different subject in another tab')
    await other.locator('button[type="submit"]').click()
    await expect(other.locator('.as-question')).toHaveCount(2)
    await expect(other.getByRole('status').filter({ hasText: copy.followUpSent })).toBeVisible()
    await other.close()
    await page.locator('button[type="submit"]').click()
    await expect(composer).toHaveValue(copy.savedFollowups.action)
    await expect(page.getByText(copy.savedFollowups.contextChanged)).toBeVisible()
    await expect(page.locator('button[type="submit"]')).toBeDisabled()
    await composer.fill('A new question about the latest answer')
    await expect(page.locator('button[type="submit"]')).toBeEnabled()
  })

  test(`zero matched questions still show frozen coverage for both weeks in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    await page.evaluate(() => localStorage.setItem('studio-unmatched-coverage', '1'))
    await page.locator('#studio-composer').fill(copy.templates.pulse.prompt)
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    const summary = copy.pulseAnswer.comparisonCoverage.replace('{matched}', '0').replace('{currentOnly}', '2').replace('{previousOnly}', '3')
    const answer = page.locator('.as-answer .as-conclusion').last()
    await expect(answer).toContainText(summary)
    await expect(answer).not.toContainText(copy.pulseAnswer.pairMissing)
    await page.evaluate(() => localStorage.removeItem('studio-unmatched-coverage'))
    await page.reload()
    await expect(answer).toContainText(summary)
    await expect(answer).not.toContainText(copy.pulseAnswer.pairUnavailable)
  })

  test(`missing historical report links directly to the latest saved week in ${lang}`, async ({ page }) => {
    const week = '2026-10-21'
    const { copy } = await fixture(page, lang, `/weekly?week=${week}`)
    await expect(page.getByRole('heading', { name: copy.weekly.missingWeek.replace('{week}', formatDisplayDate(week, lang)) })).toBeVisible()
    await expect(page.locator('.as-metric')).toHaveCount(0)
    await page.getByRole('link', { name: copy.weekly.viewLatest }).click()
    await expect(page.getByRole('region', { name: copy.weekly.latestLabel.replace('{week}', formatDisplayDate('2026-10-26', lang)) }).locator('.as-metric')).toHaveText('37.5%')
  })

  test(`a rising week's primary action opens the lost mention on the correct platform in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    await page.locator('#studio-composer').fill(copy.templates.pulse.prompt)
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    const answer = page.locator('.as-answer .as-conclusion').last()
    await expect(answer).toContainText('37.5%')
    await expect(answer).toContainText('Who delivers sourdough?')
    const question = 'Where can I buy a rye loaf?'
    const action = answer.getByRole('link', { name: copy.pulseAnswer.startExampleImprovement.replace('{question}', question).replace('{platform}', 'Perplexity'), exact: true })
    await expect(answer.locator('.as-primary')).toHaveCount(1)
    await action.click()
    await expect(page).toHaveURL(`https://studio.fixture/${lang}/dashboard/${clientId}/assistant/improvements?observation=10000000-0000-4000-8000-000000000024#start`)
  })

  test(`weekly answers open the same brand’s weekly report and client reports in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    // Use the second brand as well, so a hardcoded first-brand link cannot pass.
    for (const brand of [clientId, '22222222-2222-4222-8222-222222222222']) {
      if (brand !== clientId) {
        await switchBrand(page, lang, 'Example Brand', 'Second Brand')
      }
      await page.locator('#studio-composer').fill(copy.templates.pulse.prompt)
      await page.getByRole('button', { name: copy.send, exact: true }).click()
      const answer = page.locator('.as-answer .as-conclusion').last()
      await expect(answer).toContainText('37.5%')
      await expect(answer).toContainText('30%')
      await expect(answer).toContainText(copy.pulseAnswer.comparisonCoverage.replace('{matched}', '8').replace('{currentOnly}', '3').replace('{previousOnly}', '1'))
      const savedHeadline = await answer.innerText()
      await page.reload()
      await expect(answer).toHaveText(savedHeadline, { useInnerText: true })
      await expect(answer.locator('.as-primary')).toHaveCount(1)
      const details = page.locator('.as-turn-details').last()
      await details.locator('summary').first().click()
      await expect(details).toContainText('Who delivers sourdough?')
      await expect(details).toContainText('Where can I buy a rye loaf?')
      expect((await new AxeBuilder({ page }).include('.as-answer').analyze()).violations).toEqual([])
      for (const [suffix, date] of [['21','2026-10-19'], ['22','2026-10-26'], ['23','2026-10-19'], ['24','2026-10-26']]) {
        await expect(details.locator(`a[href="/${lang}/dashboard/${brand}/observations?week=${date}&observation=10000000-0000-4000-8000-0000000000${suffix}"]`)).toBeVisible()
      }
      const weekly = answer.getByRole('link', { name: copy.pulseAnswer.weekly })
      await expect(weekly).toHaveAttribute('href', `/${lang}/dashboard/${brand}/assistant?panel=weekly&week=2026-10-26`)
      await weekly.click()
      await expect(page.getByRole('heading', { name: copy.weekly.title, exact: true })).toBeVisible()
      const report = page.getByRole('region', { name: copy.weekly.selectedLabel.replace('{week}', formatDisplayDate('2026-10-26', lang)) })
      await expect(report.getByRole('listitem').filter({ hasText: formatDisplayDate('2026-10-26', lang) })).toContainText('37.5%')
      await expect(report.getByRole('listitem').filter({ hasText: formatDisplayDate('2026-10-19', lang) })).toContainText('30%')
      await page.getByRole('link', { name: copy.weekly.clientReports, exact: true }).click()
      await expect(page).toHaveURL(`https://studio.fixture/${lang}/dashboard/reports?brand=${brand}`)
      await expect(page.getByRole('banner')).toBeVisible()
      if ((page.viewportSize()?.width ?? 0) < 768) {
        await expect(page.locator('#dashboard-sidebar')).toBeHidden()
      } else {
        await expect(page.getByRole('complementary')).toBeVisible()
      }
      await page.getByTestId('dashboard-content').getByRole('link', { name: (lang === 'en' ? en : zh).dashboard.operating.assistant, exact: true }).click()
      await expect(page.locator('#studio-home')).toBeVisible()
    }
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`single shell navigation, temporary discussions, READ pages and dashboard escape in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await expect(page.getByRole('banner')).toBeVisible()
    await page.locator('#studio-composer').fill('Session goal')
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    await page.locator('#studio-composer').fill('Isolated follow-up draft')
    await navigate(page, copy.threadsTitle, copy)
    await expect(page.getByRole('heading', { name: copy.threadsTitle, exact: true })).toBeVisible()
    await page.locator('main').getByRole('link', { name: /Session goal/ }).click()
    await expect(page.locator('#studio-composer')).toHaveValue('Isolated follow-up draft')
    await page.locator('.as-turn-details > summary').first().click()
    const evidence = page.getByRole('button', { name: copy.evidence.open, exact: true }).first()
    await evidence.click()
    await expect(page.getByRole('dialog', { name: copy.evidence.panelTitle })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(evidence).toBeFocused()
    await navigate(page, copy.nav.documents, copy)
    await expect(page.getByText('Approved brand facts', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /Existing work output/ })).toHaveAttribute('href', new RegExp('/actions/fixture-output\\?view=review$'))
    await expect(page.locator('main form, main button')).toHaveCount(0)
    await navigate(page, copy.nav.connections, copy)
    await expect(page.getByText(copy.connections.settingsUnavailable, { exact: true })).toHaveCount(2)
    await expect(page.getByText(copy.connections.readScopeNote, { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: copy.connections.viewScope })).toHaveAttribute('href', `/${lang}/dashboard/${clientId}/assets#search-console`)
    await expect(page.locator('main form, main button')).toHaveCount(0)
    await navigate(page, copy.nav.tools, copy)
    await expect(page.locator('main a[href*="/admin"], main a[href*="step=monitor"]')).toHaveCount(0)
    const scan = page.locator('main a[href$="/actions/scan"]')
    await scan.click()
    await expect(page.getByRole('banner')).toBeVisible()
    await expect(page.locator('#aiso-studio')).toHaveCount(0)
    await page.getByTestId('dashboard-content').getByRole('link', { name: (lang === 'en' ? en : zh).dashboard.operating.assistant, exact: true }).click()
    await navigate(page, copy.threadsTitle, copy)
    await expect(page.getByRole('heading', { name: copy.threadsTitle, exact: true })).toBeVisible()
    await expect(page.locator('main').getByText('Session goal', { exact: true }).first()).toBeVisible()
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`redesign R1: skill chip, evidence trace, and thread search with skill tags in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    await chooseSkill(page, 'competitors')
    const chip = copy.skillChip.label.replace('{skill}', copy.templates.competitors.label)
    await expect(page.locator('.as-composer').getByText(chip, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    // R2: the answer leads with its conclusion; a comparison is never claimed as verified.
    await expect(page.locator('.as-conclusion').first()).toContainText(copy.conclusion.title)
    await expect(page.locator('.as-conclusion').first()).toContainText(copy.conclusion.competitorsUnverified)
    const trace = page.locator('.as-trace').first()
    await expect(trace).toBeHidden()
    await page.locator('.as-turn-details > summary').first().click()
    await expect(trace.locator('li').first()).toBeVisible()
    await expect(trace.locator('li').first()).toContainText(copy.savedDataLabel)
    const history = await openChatHistory(page, copy)
    await history.locator('.as-history-new').click()
    await page.locator('#studio-composer').fill('Bakery opening hours')
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    await navigate(page, copy.threadsTitle, copy)
    const list = page.locator('main .as-record-list')
    await expect(list.locator('li')).toHaveCount(2)
    await expect(page.locator('main').getByText(copy.templates.competitors.label, { exact: true })).toHaveCount(1) // title only, no repeated tag
    const menus = page.locator('main .as-record-list details')
    await expect(menus).toHaveCount(2)
    await menus.first().locator('summary').click()
    await expect(menus.first().getByRole('button', { name: copy.threadActions.pin, exact: true })).toBeVisible()
    await expect(menus.first().getByRole('button', { name: copy.threadActions.rename, exact: true })).toBeVisible()
    await menus.first().locator('summary').click()
    await expect(menus.first()).not.toHaveAttribute('open', '')
    const search = page.getByRole('searchbox', { name: copy.threadSearch.label })
    await search.fill('bakery')
    await expect(list.locator('li')).toHaveCount(1)
    await search.fill(copy.templates.competitors.label)
    await expect(list.locator('li')).toHaveCount(1)
    await search.fill('zzz-no-match')
    await expect(page.getByRole('status').filter({ hasText: 'zzz-no-match' })).toBeVisible()
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`redesign R1b: overview cards and weekly report from saved data in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, '/overview')
    for (const title of [copy.overview.visibility, copy.overview.scan, copy.overview.searchConsole, copy.overview.opportunities]) {
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    }
    await expect(page.locator('main')).toContainText('37.5%')
    await expect(page.locator('main')).toContainText('72 · B')
    await expect(page.locator('main')).toContainText(copy.overview.unbound) // Search Console card, honestly
    await expect(page.locator('main')).toContainText(copy.overview.empty) // opportunities card
    // A card opens a fresh thread seeded with its skill.
    await page.getByRole('region', { name: copy.overview.visibility }).getByRole('button', { name: copy.overview.openThread }).click()
    await expect(page.locator('#studio-composer')).toHaveValue(copy.templates.pulse.prompt)
    await expect(page.locator('.as-composer').getByText(copy.skillChip.label.replace('{skill}', copy.templates.pulse.label), { exact: true })).toBeVisible()
    await navigate(page, copy.nav.weekly, copy)
    await expect(page.getByRole('heading', { name: copy.weekly.title, exact: true })).toBeVisible()
    await expect(page.locator('main section ol > li')).toHaveCount(3)
    await expect(page.locator('main')).toContainText('37.5%')
    await expect(page.locator('main')).toContainText(copy.weekly.deltaUp.replace('{points}', '7.5'))
    await expect(page.getByRole('link', { name: copy.weekly.clientReports })).toHaveAttribute('href', `/${lang}/dashboard/reports?brand=${clientId}`)
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`R3 staff view: unified shell, restricted panels, nothing read from providers in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang, '?staff=1')
    const dashboard = (lang === 'en' ? en : zh).dashboard
    const assistant = (lang === 'en' ? en : zh).operatingLoop.assistantDock
    await expect(page.getByRole('note').filter({ hasText: copy.staff.banner })).toBeVisible()
    await expect(page.getByRole('banner')).toBeVisible()
    await expect(page.locator('#studio-sidebar')).toHaveCount(0)
    const panelNav = page.getByRole('navigation', { name: assistant.panelNavLabel, exact: true })
    for (const hidden of [assistant.panels.documents, assistant.panels.connections, assistant.panels.tools]) await expect(panelNav.getByRole('link', { name: hidden, exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: dashboard.nav_account_menu, exact: true }).click()
    await expect(page.getByRole('link', { name: dashboard.admin, exact: true })).toHaveAttribute('href', `/admin?lang=${lang}`)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: copy.chooseDocuments })).toHaveCount(0) // no attach
    await page.locator('#studio-composer').fill('Explain saved observations')
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    // The trace proves which reads ran: saved evidence only, no Search Console or provider call.
    const trace = page.locator('.as-trace').first()
    await page.locator('.as-turn-details > summary').first().click()
    await expect(trace.locator('li')).toHaveCount(1)
    await expect(trace.locator('li').first()).toContainText(copy.savedDataLabel)
    // The offline fixture runs tab-only (saving is proven in staff-threads-sql.test.ts); nothing left the page.
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('studio-threads:')).map(key => localStorage.getItem(key)).filter(value => value && value !== '[]'))).toEqual([])
    expect(requests).toEqual([])
  })

  test(`full history searches older titles, goals and localized skills and pages all matches in ${lang}`, async ({ page }) => {
    await page.addInitScript(brand => {
      const rows = Array.from({ length: 57 }, (_, index) => {
        const updatedAt = new Date(Date.UTC(2026, 10, 15) - index * 3600000).toISOString()
        return { id: crypto.randomUUID(), title: `Discussion ${index}`, goal: index === 56 ? 'ＡＢＣ 100%_complete' : 'Goal',
          skill: index === 55 ? 'compare_competitors' : null, week: null, kind: 'research', updatedAt, createdAt: updatedAt, turns: [] }
      })
      localStorage.setItem(`studio-threads:account-a:${brand}`, JSON.stringify(rows))
    }, clientId)
    const { copy, requests } = await fixture(page, lang)
    const history = await openChatHistory(page, copy)
    await expect(history.locator('li')).toHaveCount(8)
    await history.getByRole('link', { name: copy.searchAllThreads, exact: true }).click()
    const search = page.getByRole('searchbox')
    const rows = page.locator('main .as-record-list .as-thread')
    const more = page.getByRole('button', { name: copy.threadSearch.loadMore })
    await expect(search).toBeFocused()
    await expect(rows).toHaveCount(50)
    await expect(rows.filter({ hasText: 'Discussion 56' })).toHaveCount(0)
    await search.fill('abc 100%_')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Discussion 56')
    await search.fill(copy.templates.competitors.label)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Discussion 55')
    await search.fill('discussion')
    await expect(rows).toHaveCount(50)
    // Fail the first continuation and keep its already-loaded matches. The retry
    // must request the same search and cursor and append each row once.
    await page.evaluate(() => {
      const fetchPage = window.fetch.bind(window)
      window.fetch = (input, init) => {
        if (String(input).includes('cursor=')) {
          window.fetch = fetchPage
          return Promise.resolve(Response.json({ error: 'STUDIO_THREADS_UNAVAILABLE' }, { status: 503 }))
        }
        return fetchPage(input, init)
      }
    })
    await more.click()
    await expect(page.getByRole('alert')).toContainText(copy.readUnavailable)
    await expect(rows).toHaveCount(50)
    await page.getByRole('button', { name: copy.retry, exact: true }).click()
    await expect(rows).toHaveCount(57)
    await expect(more).toHaveCount(0)
    // Hold a successful response until a later query has settled, independent of abort support.
    await page.evaluate(() => {
      const fetchPage = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const data = await fetchPage(input, init)
        if (new URL(String(input), location.href).searchParams.get('q') === 'Discussion 53') {
          document.documentElement.dataset.historyWaiting = 'true'
          await new Promise<void>(resolve => window.addEventListener('release-old-search', () => resolve(), { once: true }))
          document.documentElement.dataset.historyWaiting = 'false'
        }
        return data
      }
    })
    await search.fill('Discussion 53')
    await expect(page.locator('html')).toHaveAttribute('data-history-waiting', 'true')
    await search.fill('Discussion 56')
    await expect(rows).toContainText('Discussion 56')
    await page.evaluate(() => window.dispatchEvent(new Event('release-old-search')))
    await expect(page.locator('html')).toHaveAttribute('data-history-waiting', 'false')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Discussion 56')
    await rows.click()
    await expect(page.locator('#studio-discussion h1')).toHaveText('Discussion 56')
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`saved question search opens the exact answer and restores paged results on Back in ${lang}`, async ({ page }) => {
    const title = 'Discussion 51'
    const prompt = lang === 'en' ? 'Which delivery area changed?' : '哪個送貨地區有變？'
    const query = lang === 'en' ? 'delivery' : '送貨'
    const turnId = '22000000-0000-4000-8000-000000000001'
    await page.addInitScript(({ clientId, prompt, query, turnId }) => {
      const key = `studio-threads:account-a:${clientId}`
      if (!localStorage.getItem(key)) {
        const reply = { status: 'insufficient', template: null, observations: [], scan: null, researchSteps: [], coverage: { pulse: 'missing', citations: 'missing', scan: 'missing', live: 'missing' } }
        const rows = Array.from({ length: 53 }, (_, index) => {
          const at = new Date(Date.UTC(2026,10,19) - index * 3600000).toISOString()
          const turn = (position: number, text: string, id = crypto.randomUUID() as string) => ({ position, prompt: text, id, task: null, reply, createdAt: at })
          return { id: crypto.randomUUID(), kind: 'research', title: `Discussion ${index}`, goal: 'Goal', createdAt: at, updatedAt: at,
            turns: index === 52 ? [] : index === 51 ? [turn(0, `${query} before`),turn(1,prompt,turnId),turn(2,'Unrelated final question')] : [turn(0,`${query} ${index}`)] }
        })
        localStorage.setItem(key, JSON.stringify(rows))
      }
      document.addEventListener('focusin', event => {
        if ((event.target as Element)?.id === `studio-answer-${turnId}`) document.documentElement.dataset.targetFocuses = String(Number(document.documentElement.dataset.targetFocuses ?? 0) + 1)
      })
    }, { clientId, prompt, query, turnId })
    const { copy, requests } = await fixture(page, lang, '/threads')
    const search = page.getByRole('searchbox', { name: copy.threadSearch.label })
    await search.fill(query)
    const rows = page.locator('main .as-record-list .as-thread')
    await expect(rows).toHaveCount(50)
    await page.getByRole('button', { name: copy.threadSearch.loadMore }).click()
    await expect(rows).toHaveCount(52)
    const match = page.getByRole('link', { name: new RegExp(title) })
    await expect(match).toContainText(prompt)
    await expect(match).not.toContainText('before')
    const href = await match.getAttribute('href')
    expect(href).toContain(`&turn=${turnId}`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([])
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window)
      window.fetch = (input, init) => {
        if (/\/studio\/threads\/[a-f0-9-]{36}$/.test(String(input))) {
          document.documentElement.dataset.detailReads = String(Number(document.documentElement.dataset.detailReads ?? 0) + 1)
        }
        return originalFetch(input, init)
      }
    })
    await match.focus()
    await page.keyboard.press('Enter')
    const answer = page.getByRole('group', { name: copy.threadSearch.matchedAnswer.replace('{question}', prompt), exact: true })
    await expect(answer).toBeFocused()
    await expect(page.locator('.as-answer').last()).not.toBeFocused()
    await expect(page.locator('html')).toHaveAttribute('data-target-focuses', '1')
    await expect(page.locator('html')).toHaveAttribute('data-detail-reads', '1')
    const draft = page.locator('#studio-composer')
    await draft.fill('Keep reading')
    await expect(draft).toBeFocused()
    await expect(page.locator('html')).toHaveAttribute('data-target-focuses', '1')
    await page.goBack()
    await expect(search).toHaveValue(query)
    await expect(rows).toHaveCount(52)
    await expect(match).toBeFocused()
    await page.goForward()
    await expect(answer).toBeFocused()
    await expect(page.locator('html')).toHaveAttribute('data-detail-reads', '2')
    await page.goBack()
    await expect(match).toBeFocused()
    // The authorized detail read can omit a match that is still in the tab's cache.
    await page.evaluate(turnId => {
      const fetchDetail = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await fetchDetail(input, init)
        if (!/\/studio\/threads\/[a-f0-9-]{36}$/.test(String(input))) return response
        window.fetch = fetchDetail
        const detail = await response.json()
        return Response.json({ ...detail, turns: detail.turns.filter((turn: { id: string }) => turn.id !== turnId) })
      }
    }, turnId)
    await page.goForward()
    await expect(page.getByText(copy.threadSearch.missingQuestion)).toBeFocused()
    await page.reload()
    await expect(answer).toBeFocused()
    await expect(page.locator('html')).toHaveAttribute('data-target-focuses', '1')
    const missing = new URL(page.url())
    await page.goBack()
    await expect(search).toHaveValue(query)
    await expect(rows).toHaveCount(52)
    await expect(match).toBeFocused()
    await search.fill(title)
    await expect(rows).toHaveCount(1)
    await page.reload()
    await expect(search).toHaveValue(title)
    await expect(rows).toHaveCount(1)
    for (const unavailable of ['22000000-0000-4000-8000-000000000099', 'bad', '']) {
      missing.searchParams.set('turn', unavailable)
      await page.goto(missing.href)
      await expect(page.getByText(copy.threadSearch.missingQuestion)).toBeFocused()
      await expect(page.locator('#studio-discussion h1')).toHaveText(title)
    }
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`full history keeps a failed local conversation searchable and retries the initial read in ${lang}`, async ({ page }) => {
    const { copy } = await fixture(page, lang)
    await page.evaluate(() => {
      const transport = window.fetch.bind(window)
      let failList = true
      window.fetch = (input, init) => {
        const url = new URL(String(input), location.href)
        if (url.pathname.endsWith('/studio/threads')) {
          if (init?.method === 'POST') return Promise.resolve(Response.json({ error: 'UNAVAILABLE' }, { status: 503 }))
          if (failList && url.searchParams.has('locale')) {
            failList = false
            return Promise.resolve(Response.json({ error: 'UNAVAILABLE' }, { status: 503 }))
          }
        }
        return transport(input, init)
      }
    })
    const title = 'Local bakery question'
    await page.locator('#studio-composer').fill(title)
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    await expect(page.locator('#studio-discussion h1')).toHaveText(title)
    await page.locator('#studio-composer').fill('Keep my follow-up draft')
    await navigate(page, copy.threadsTitle, copy)
    const rows = page.locator('main .as-record-list .as-thread')
    await expect(page.getByRole('alert')).toContainText(copy.readUnavailable)
    await expect(rows).toContainText(copy.saveFailed)
    await page.getByRole('button', { name: copy.retry, exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(rows).toHaveCount(1)
    const search = page.getByRole('searchbox')
    await search.fill('absent')
    await expect(page.getByRole('status').filter({ hasText: 'absent' })).toBeVisible()
    await search.fill('ＢＡＫＥＲＹ')
    await expect(rows).toHaveCount(1)
    await rows.click()
    await expect(page.locator('#studio-discussion h1')).toHaveText(title)
    await expect(page.locator('#studio-composer')).toHaveValue('Keep my follow-up draft')
    expect(new URL(page.url()).searchParams.get('thread')).toBeNull()
  })

  test(`brand switch, reload persistence, recent cap and command palette in ${lang}`, async ({ page }) => {
    const { copy, requests } = await fixture(page, lang)
    const dashboard = (lang === 'en' ? en : zh).dashboard
    // One more than the sidebar shows, so the cap and the full-list link are both exercised.
    for (let i = 0; i < 9; i++) {
      if (i) {
        const history = await openChatHistory(page, copy)
        await history.locator('.as-history-new').click()
      }
      await page.locator('#studio-composer').fill(`Temporary goal ${i}`)
      await page.getByRole('button', { name: copy.send, exact: true }).click()
      if (!i) await page.locator('#studio-composer').fill('Draft on the oldest thread')
    }
    const history = await openChatHistory(page, copy)
    await expect(history.locator('li')).toHaveCount(8)
    // History is available from the first saved thread as well as after the eight-row limit.
    await expect(page.locator('#studio-recent-title')).toHaveText(copy.recentThreadsTitle)
    await expect(history).not.toContainText('Temporary goal 0')
    await expect(history.getByRole('link', { name: copy.searchAllThreads, exact: true })).toHaveAttribute('href', /\/assistant\?panel=history#studio-thread-search$/)
    await history.getByRole('link', { name: copy.searchAllThreads, exact: true }).click()
    const search = page.getByRole('searchbox', { name: copy.threadSearch.label, exact: true })
    await expect(search).toBeFocused()
    await search.fill('Temporary goal 0')
    await expect(page.locator('main .as-record-list .as-thread')).toHaveCount(1)
    await page.locator('main .as-record-list .as-thread').click()
    await expect(page.locator('#studio-composer')).toHaveValue('Draft on the oldest thread')
    await switchBrand(page, lang, 'Example Brand', 'Second Brand')
    await expect(page.locator('.as-recent li')).toHaveCount(0)
    await expect(page.locator('#studio-composer')).toHaveValue('')
    await page.locator('#studio-composer').fill('Second brand temporary')
    await page.getByRole('button', { name: copy.send, exact: true }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('thread')).toMatch(/^[0-9a-f-]{36}$/)
    const selectedThread = new URL(page.url()).searchParams.get('thread')
    await page.reload()
    await expect(page.locator('#studio-discussion > header').getByRole('heading', { level: 1 })).toHaveText('Second brand temporary')
    await expect(page.locator('.as-question').getByText('Second brand temporary', { exact: true })).toBeVisible()
    expect(new URL(page.url()).searchParams.get('thread')).toBe(selectedThread)
    const persistedHistory = await openChatHistory(page, copy)
    await expect(persistedHistory.locator('li')).toHaveCount(1)
    await expect(persistedHistory).toContainText('Second brand temporary')
    await expect(persistedHistory.getByRole('link', { name: copy.searchAllThreads, exact: true })).toHaveAttribute('href', /\/assistant\?panel=history#studio-thread-search$/)
    const sidebarToggle = page.getByRole('button', { name: dashboard.toggle_navigation, exact: true })
    const openedForLanguage = await sidebarToggle.isVisible()
    if (openedForLanguage) await sidebarToggle.click()
    await expect(page.locator('#dashboard-sidebar').getByRole('link', { name: copy.otherLanguage, exact: true }))
      .toHaveAttribute('href', `/${lang === 'en' ? 'zh-HK' : 'en'}/dashboard/${new URL(page.url()).pathname.split('/')[3]}/assistant?thread=${selectedThread}`)
    if (openedForLanguage) await page.keyboard.press('Escape')
    await page.locator('#studio-composer').focus()
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('combobox')).toBeVisible()
    await page.getByRole('combobox').fill(dashboard.shell.action_scan)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`https://studio.fixture/${lang}/dashboard/${secondBrandId}/actions/scan`)
    expect(unexpectedRequests(requests)).toEqual([])
  })

  test(`mobile menu breakpoint, keyboard and 44px targets in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 620, height: 900 })
    await fixture(page, lang)
    const dashboard = (lang === 'en' ? en : zh).dashboard
    const toggle = page.getByRole('button', { name: dashboard.toggle_navigation, exact: true })
    await expect(page.locator('#dashboard-sidebar')).toBeHidden()
    const box = await toggle.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await toggle.click()
    await expect(page.locator('#dashboard-sidebar')).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
    await expect(page.locator('#dashboard-sidebar')).toBeHidden()
    await page.setViewportSize({ width: 768, height: 900 })
    await expect(page.locator('#dashboard-sidebar')).toBeVisible()
    await expect(toggle).toBeHidden()
  })

  for (const width of [1440, 900, 390]) for (const theme of ['light', 'dark'] as const) {
    test(`Studio R1b views ${lang} ${width} ${theme}: reflow and axe`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 })
      const { copy, requests } = await fixture(page, lang, '', theme === 'dark')
      for (const view of ['overview', 'weekly'] as const) {
        if (view === 'overview') {
          await page.goto(`https://studio.fixture/${lang}/dashboard/${clientId}/assistant?fixtureView=overview`)
        } else {
          await navigate(page, copy.nav.weekly, copy)
        }
        const result = await new AxeBuilder({ page }).analyze()
        expect(result.violations, view).toEqual([])
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), view).toBe(true)
        const targets = await page.locator('#aiso-studio').evaluate(root => [...root.querySelectorAll('a,button,input,textarea,summary')].filter(el => el.getBoundingClientRect().width && el.getBoundingClientRect().height).filter(el => { const box = el.getBoundingClientRect(); return box.width < 44 || box.height < 44 }).map(el => el.textContent))
        expect(targets, view).toEqual([])
      }
      expect(unexpectedRequests(requests)).toEqual([])
    })
  }
  for (const width of [1440, 900, 390]) for (const theme of ['light', 'dark']) {
    test(`Studio screens ${lang} ${width} ${theme}: reflow and axe`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 })
      const { copy, requests } = await fixture(page, lang, '', theme === 'dark')
      expect(await page.getByRole('banner').evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(72)
      const shots = process.env.STUDIO_STAGE5_SHOTS_DIR
      if (shots) mkdirSync(shots, { recursive: true })
      for (const view of ['home', 'discussion', 'threads', 'documents', 'connections', 'tools']) {
        if (view === 'discussion') {
          await page.locator('#studio-composer').fill('Explain saved observations')
          await page.getByRole('button', { name: copy.send, exact: true }).click()
        } else if (view !== 'home') {
          await navigate(page, view === 'threads' ? copy.threadsTitle : copy.nav[view as 'documents' | 'connections' | 'tools'], copy)
        }
        const result = await new AxeBuilder({ page }).analyze()
        expect(result.violations, view).toEqual([])
        // Post–Stage 6 vendor opacity: no evidence-vendor names on any Studio screen.
        if (view === 'connections') await expect(page.locator('#aiso-studio')).not.toContainText(/DataForSEO|Firecrawl/)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), view).toBe(true)
        const targets = await page.locator('#aiso-studio').evaluate(root => [...root.querySelectorAll('a,button,input,textarea,summary')].filter(el => el.getBoundingClientRect().width && el.getBoundingClientRect().height).filter(el => { const box = el.getBoundingClientRect(); return box.width < 44 || box.height < 44 }).map(el => el.textContent))
        expect(targets, view).toEqual([])
        const smallText = await page.locator('#aiso-studio').evaluate(root => [...root.querySelectorAll('*')].filter(el => el.getClientRects().length && [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) && parseFloat(getComputedStyle(el).fontSize) < 12).map(el => el.textContent))
        expect(smallText, view).toEqual([])
        // Numeric, content-free evidence for the durable KD3 matrix. Keep raw
        // axe nodes, selectors, URLs and screenshots out of the committed receipt.
        await testInfo.attach('studio-a11y-cell', {
          contentType: 'application/json',
          body: Buffer.from(JSON.stringify({
            locale: lang, width, theme, view,
            axeViolations: result.violations.length,
            axeSerious: result.violations.filter(rule => rule.impact === 'serious').length,
            axeCritical: result.violations.filter(rule => rule.impact === 'critical').length,
            horizontalOverflowPx: await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)),
            textBelow12px: smallText.length,
            controlsBelow44px: targets.length,
            unexpectedRequests: requests.length,
          })),
        })
        if (shots && testInfo.project.name === 'chromium') {
          // Composer focus can scroll the full-bleed shell. Compare the same
          // top-of-view framing as the concept, without a leftover hover state.
          await page.locator('#aiso-studio').evaluate(root => root.parentElement?.scrollTo(0, 0))
          await page.mouse.move(0, 0)
          await page.screenshot({ path: `${shots}/${lang}-${theme}-${width}-${view}.png`, fullPage: true })
          if (view === 'discussion') {
            await page.locator('.as-turn-details > summary').first().click()
            await page.getByRole('button', { name: copy.branchBrief, exact: true }).click()
            await expect(page.locator('#studio-composer')).toBeFocused()
            await expect(page.locator('.as-toast')).toHaveText(copy.branchOpened)
            expect((await new AxeBuilder({ page }).analyze()).violations, 'brief').toEqual([])
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'brief').toBe(true)
            await page.locator('#aiso-studio').evaluate(root => root.parentElement?.scrollTo(0, 0))
            await page.mouse.move(0, 0)
            await page.screenshot({ path: `${shots}/${lang}-${theme}-${width}-brief.png`, fullPage: true })
            await page.locator('.as-composer').screenshot({ path: `${shots}/${lang}-${theme}-${width}-brief-draft.png` })
          }
        }
      }
      expect(unexpectedRequests(requests)).toEqual([])
    })
  }
}
