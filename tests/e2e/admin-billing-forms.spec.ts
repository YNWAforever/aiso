import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { AccessPageDTO } from '../../lib/approvals/access-store'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'

let bundle: string
const ids = ['account-a', 'account-b']
const overview = { month: '2026-05', accounts: ids.map(accountId => ({ accountId, plan: 'free', effectivePlan: 'free', status: 'active',
  usage: { reported: 0, pending: 0, failed: 0 }, failedEvents: [] })) }

test.beforeAll(async () => {
  const { build } = await import('vite')
  const result = await build({ configFile: false, envDir: false, logLevel: 'error',
    resolve: { alias: { '@': resolve('.'), 'next/link': resolve('tests/fixtures/admin-link.tsx') } }, oxc: { jsx: { development: false } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: resolve('tests/fixtures/admin-billing-forms.tsx'), name: 'AdminForms', formats: ['iife'] } } })
  const output = Array.isArray(result) ? result[0] : result
  if (!('output' in output) || output.output[0].type !== 'chunk') throw new Error('Missing browser bundle')
  bundle = output.output[0].code
})

async function mount(page: Page, roster: AccessPageDTO | null = null, getOverview: () => unknown = () => overview, lang?: string) {
  const styles = readFileSync(resolve(process.env.AISO_ADMIN_HTML_DIR ?? '.next/component-fixtures/AISO_ADMIN', 'build.css'), 'utf8')
  await page.route('https://admin.fixture/forms', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="${lang ?? 'en'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin</title><style>${styles}</style></head><body ${lang ? 'data-accounts="yes"' : ''}><main id="app"></main><script type="application/json" id="roster">${JSON.stringify(roster)}</script></body></html>` }))
  await page.route('**/api/admin/billing/per-fix', route => route.fulfill({ json: getOverview() }))
  await page.goto('https://admin.fixture/forms')
  await page.addScriptTag({ content: bundle })
  expect(await page.pageErrors()).toEqual([])
}

for (const lang of ['en', 'zh-HK']) {
  test(`billing mode confirmation keeps the selected account and plan in ${lang}`, async ({ page }) => {
    const { adminBilling: copy, ui } = lang === 'en' ? en : zh
    const changes: unknown[] = []
    await page.route('**/api/admin/clients', route => route.fulfill({ json: [] }))
    await page.route('**/api/admin/billing/accounts', route => {
      changes.push(route.request().postDataJSON())
      return route.fulfill({ json: { ok: true } })
    })
    await mount(page, null, () => overview, lang)
    const row = page.getByRole('row').filter({ hasText: ids[1] })
    await row.getByRole('combobox').selectOption('pro')
    const start = row.getByRole('button', { name: copy.startMetered })
    await start.click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(`${ids[1]} · ${copy.startMetered} · pro`)
    await dialog.getByRole('button', { name: ui.cancel }).click()
    await expect(start).toBeFocused()
    expect(changes).toHaveLength(0)
    await start.click()
    await dialog.getByRole('button', { name: ui.confirm, exact: true }).click()
    await expect(page.getByRole('status')).toContainText(ids[1])
    expect(changes).toEqual([{ accountId: ids[1], mode: 'metered', plan: 'pro', createSubscription: true }])
  })

  test(`operator reviews a scoped override and retains a failed reason in ${lang}`, async ({ page }) => {
    const copy = (lang === 'en' ? en : zh).adminBilling
    const changes: unknown[] = []
    const account = { id: '11111111-1111-4111-8111-111111111111', display_name: 'Example Workspace',
      plan: 'basic', status: 'active', hasSubscription: true, clients: [], override_plan: null,
      entitlement: { plan: 'basic', source: 'stripe', features: { max_brands: 1, history_weeks: 4 } } }
    await page.route('**/api/admin/clients', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: [account] })
      changes.push(route.request().postDataJSON())
      return route.fulfill({ status: changes.length === 1 ? 503 : 200, json: {} })
    })
    await mount(page, null, () => overview, lang)
    const trigger = page.getByRole('button', { name: copy.manage })
    await expect(trigger).toBeVisible()
    await expect(page.getByRole('link', { name: copy.approvers })).toHaveAttribute('href', `/admin/accounts/${account.id}/approvers?lang=${lang}`)
    for (const width of [1440, 768, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(account.id)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(changes).toHaveLength(0)
    await trigger.click()
    const grant = dialog.getByRole('button', { name: copy.grant })
    await expect(grant).toBeDisabled()
    const reason = dialog.getByLabel(copy.reason)
    await reason.fill('  Fixture only  ')
    await grant.click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(reason).toHaveValue('  Fixture only  ')
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await grant.click()
    await expect(dialog).toBeHidden()
    expect(changes).toEqual(Array(2).fill({ accountId: account.id, action: 'grant', plan: 'pro', reason: 'Fixture only', expiresAt: null }))
    await page.evaluate(() => { document.documentElement.style.fontSize = '100%' })
    expect((await new AxeBuilder({ page }).analyze()).violations.filter(issue => ['serious', 'critical'].includes(issue.impact ?? ''))).toEqual([])
  })
}

test('a replayed grant refreshes the current roster and shows the subsequent revocation first', async ({ page }) => {
  const copy = en.approverAccess
  const member = { profileId: 'sam', displayName: 'Sam', active: false, removed: false, revision: 0 }
  const roster = { members: [member], events: [], nextMemberCursor: null, nextEventCursor: null }
  const administrator = { profileId: 'admin', displayName: 'Admin', role: 'platform_admin' }
  const grant = { id: 'a', profileId: 'sam', action: 'grant', previousRevision: 0, newRevision: 1, administrator, reason: 'Grant coverage', createdAt: '2026-12-01T00:00:00Z' }
  const revoke = { ...grant, id: 'b', action: 'revoke', previousRevision: 1, newRevision: 2, reason: 'Reassigned', createdAt: '2026-12-02T00:00:00Z' }
  const requests: string[] = []
  await page.route('**/api/admin/accounts/fixture/approvers*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...roster, members: [{ ...member, revision: 2 }], events: [revoke, grant] } })
    requests.push(route.request().postDataJSON().requestId)
    return requests.length === 1 ? route.abort() : route.fulfill({ json: grant })
  })
  await mount(page, roster)
  await page.locator('textarea').fill(grant.reason)
  const save = page.getByRole('button', { name: copy.saveAccess })
  await save.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await save.click()
  await expect(page.locator('form').getByText(copy.revision.replace('{revision}', '2'))).toBeVisible()
  const history = page.locator('section').filter({ has: page.getByRole('heading', { name: copy.history, exact: true }) }).getByRole('listitem')
  await expect(history).toHaveCount(2)
  await expect(history.first()).toContainText(revoke.reason)
  await expect(page.getByRole('status')).toHaveText(copy.accessRecorded)
  await expect(page.getByLabel(copy.action, { exact: true })).toHaveValue('grant')
  await expect(page.getByText('Reassigned', { exact: true })).toBeVisible()
  expect(requests).toEqual([requests[0], requests[0]])
})

test('completing a mirror repair releases the matching invoice intent', async ({ page }) => {
  const intents: string[] = []
  await page.route('**/api/admin/billing/invoices', route => {
    const body = route.request().postDataJSON()
    if (body.stripeInvoiceId) return route.fulfill({ json: { ok: true } })
    intents.push(body.requestId)
    return intents.length === 1 ? route.fulfill({ status: 503, json: { stripeInvoiceId: 'in_first' } })
      : route.fulfill({ json: { invoice: { stripeInvoiceId: 'in_second' } } })
  })
  await mount(page)
  const form = page.locator('section').filter({ has: page.getByRole('heading', { name: en.adminBilling.issueTitle }) })
  await form.locator('fieldset select').first().selectOption(ids[0])
  await form.getByLabel(en.adminBilling.description).fill('Monthly service')
  await form.getByLabel(en.adminBilling.amount).fill('50')
  const issue = form.getByRole('button', { name: en.adminBilling.issue, exact: true })
  await issue.click()
  await expect(form.getByLabel(en.adminBilling.invoiceId)).toHaveValue('in_first')
  await form.getByRole('button', { name: en.adminBilling.repair, exact: true }).click()
  await expect(page.getByText(en.adminBilling.mirrored.replace('{id}', 'in_first'))).toBeVisible()
  await issue.click()
  await expect.poll(() => intents.length).toBe(2)
  expect(intents[1]).not.toEqual(intents[0])
})

test('invoice validation and a verified manual repair release only the confirmed submission', async ({ page }) => {
  const copy = en.adminBilling
  const requests: string[] = []
  const invoice = { accountId: ids[0], amountCents: 2500, description: 'IT support', currency: 'usd', stripeInvoiceId: 'in_manual' }
  await page.route('**/api/admin/billing/invoices', route => {
    const body = route.request().postDataJSON()
    if (body.stripeInvoiceId) return route.fulfill({ json: body.confirmedSent
      ? { invoice, reconciledRequestId: requests[0] } : { invoice, needsSendConfirmation: true } })
    requests.push(body.requestId)
    if (requests.length === 1) return route.fulfill({ status: 502, json: {} })
    if (requests.length === 2) return route.fulfill({ status: 409, json: { error: 'INVOICE_RECONCILIATION_REQUIRED' } })
    return route.fulfill({ json: { invoice: { ...invoice, stripeInvoiceId: 'in_new' } } })
  })
  await mount(page)
  const form = page.locator('section').filter({ has: page.getByRole('heading', { name: copy.issueTitle }) })
  await form.locator('fieldset select').first().selectOption(ids[0])
  await form.getByLabel(copy.amount).fill('25')
  await form.getByLabel(copy.description).fill(' IT ')
  const issue = form.getByRole('button', { name: copy.issue, exact: true })
  await issue.click()
  await expect(page.getByText(copy.descriptionLength)).toBeVisible()
  expect(requests).toHaveLength(0)
  await form.getByLabel(copy.description).fill(invoice.description)
  await issue.click()
  await expect(page.getByText(copy.invoiceFailed)).toBeVisible()
  await issue.click()
  await expect(page.getByText(copy.reconcile.replace('{id}', requests[0]))).toBeVisible()
  await form.getByLabel(copy.invoiceId).fill(invoice.stripeInvoiceId)
  const repair = form.getByRole('button', { name: copy.repair, exact: true })
  await repair.click()
  await expect(page.getByText(copy.mirrorOnly)).toBeVisible()
  await expect(repair).toBeDisabled()
  await form.getByRole('checkbox').check()
  await repair.click()
  await expect(page.getByText(copy.mirrored.replace('{id}', invoice.stripeInvoiceId))).toBeVisible()
  await issue.click()
  await expect(page.getByText(copy.invoiceIssued.replace('{id}', 'in_new'))).toBeVisible()
  expect(requests[1]).toBe(requests[0])
  expect(requests[2]).not.toBe(requests[0])
})
