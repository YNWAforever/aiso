import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import { outcome } from '../../__tests__/components/c9f-fixtures'
import type { VersionWorkspaceProps } from '../../components/change-sets/VersionWorkspace'
import type { DeliveryEvent, DeliveryPage } from '../../lib/delivery/types'
import type { HandoffView } from '../../lib/site-edit/handoff-service'
import { decodeHandoff, handoffTimestamp } from '../../lib/site-edit/handoff-read-view'
import {
  decodeDeliveryVerificationResult,
  decodeDeliveryVerificationView,
  type DeliveryVerificationView,
} from '../../lib/delivery/verification'

const LOCALES = ['en', 'zh-HK'] as const
const WIDTHS = [320, 390, 768, 1440] as const
const THEMES = ['light', 'dark'] as const
const FIXTURE_ORIGIN = 'https://delivery.fixture'
const CHECKED_AT = '2026-12-17T12:00:00.123456Z'
const NEXT_CHECK_AT = '2026-12-17T12:01:00.123Z'
const DELIVERED_AT = '2026-12-17T11:00:00.000Z'
const HANDOFF_COMPLETED_AT = '2026-12-17T11:45:00.123456Z'
const EVALUATED_AT = '2026-12-17T12:05:00.000Z'
const SERVER_DATE = new Date('2026-12-17T12:00:00.000Z').toUTCString()

const emptyHandoff = (): HandoffView => ({
  state: 'none',
  jobId: null,
  executorRef: null,
  lastEventAt: null,
  canSend: true,
  block: null,
  receipt: null,
  liveCheck: null,
  canCheck: false,
  checkBlock: 'not_open',
})

const sentHandoff = (): HandoffView => ({
  ...emptyHandoff(),
  state: 'sent',
  jobId: '123e4567-e89b-42d3-a456-426614174007',
  executorRef: 'Fixture executor acceptance',
  lastEventAt: '2026-12-17T11:30:00.123456Z',
  canSend: false,
  block: 'already_sent',
  canCheck: true,
  checkBlock: null,
})

const unknownHandoff = (): HandoffView => ({
  ...sentHandoff(),
  state: 'unknown',
  executorRef: null,
  lastEventAt: '2026-12-17T11:35:00.123456Z',
  canSend: true,
  block: null,
})

const completedHandoff = (): HandoffView => ({
  ...sentHandoff(),
  receipt: { status: 'completed', completedAt: HANDOFF_COMPLETED_AT },
})

function baseVerification(version: VersionWorkspaceProps['initialVersion']): DeliveryVerificationView {
  if (!version) throw Error('Verification fixture requires a selected version')
  return {
    versionId: version.id,
    contentHash: version.contentHash,
    block: null,
    canCheck: true,
    nextCheckAt: null,
    delivery: { state: 'none', at: null },
    check: null,
  }
}

function noDeliveryView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    block: 'no_delivery',
    canCheck: false,
    delivery: { state: 'none', at: null },
  }
}

function exportedView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'exported', at: DELIVERED_AT },
  }
}

function confirmedTooSoonView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    block: 'too_soon',
    canCheck: false,
    nextCheckAt: NEXT_CHECK_AT,
    delivery: { state: 'verified_live', at: CHECKED_AT },
    check: { outcome: 'found', checkedAt: CHECKED_AT, state: 'confirmed', structuredData: 'pass' },
  }
}

function selfReportedConfirmedView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'self_reported', at: DELIVERED_AT },
    check: { outcome: 'found', checkedAt: CHECKED_AT, state: 'confirmed', structuredData: 'pass' },
  }
}

function selfReportedNotMatchedView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'self_reported', at: DELIVERED_AT },
    check: { outcome: 'missing', checkedAt: CHECKED_AT, state: 'not_matched', structuredData: 'fail' },
  }
}

function handoffUnknownView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'handoff_unknown', at: null },
  }
}

function handoffCompletedView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'handoff_completed', at: HANDOFF_COMPLETED_AT },
  }
}

function blockedView(
  version: NonNullable<VersionWorkspaceProps['initialVersion']>,
  block: 'domain_unverified' | 'superseded',
): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    block,
    canCheck: false,
    delivery: { state: 'exported', at: DELIVERED_AT },
  }
}

function handoffSentFetchFailedView(version: NonNullable<VersionWorkspaceProps['initialVersion']>): DeliveryVerificationView {
  return {
    ...baseVerification(version),
    delivery: { state: 'handoff_sent', at: null },
    check: { outcome: 'fetch_failed', checkedAt: CHECKED_AT, state: 'unavailable', structuredData: null },
  }
}

type FixtureContext = {
  variant: string
  verification: DeliveryVerificationView
  handoff: HandoffView
  verificationRequests: string[]
  verificationPosts: string[]
  verificationReads: number
  deliveryReads: number
  outcomeReads: number
  handoffReads: number
  handoffCheckPosts: number
  writeRequests: string[]
  unexpectedApiRequests: string[]
  blockedRequests: string[]
  postHook: ((route: Route) => Promise<void> | void) | null
}

type AttestationEvent = Extract<DeliveryEvent, { kind: 'attest' }>

const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
}))

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

async function expectAxeClean(page: Page, state: string) {
  await settle(page)
  const axe = await new AxeBuilder({ page }).analyze()
  const blocking = axe.violations
    .filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
    .map(violation => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }))
  expect(blocking, `serious or critical axe findings in ${state}`).toEqual([])
}

async function expectTargetSize(target: Locator) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
}

async function tabToFocus(page: Page, target: Locator) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  let reached = false
  for (let step = 0; step < 250 && !reached; step += 1) {
    await page.keyboard.press('Tab')
    reached = await target.evaluate(element => document.activeElement === element)
  }
  expect(reached).toBe(true)
  await expect(target).toBeFocused()
  const outline = await target.evaluate(element => {
    const style = window.getComputedStyle(element)
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThan(0)
}

async function openPath(page: Page, lang: string, pathText: string) {
  const summary = page.locator('summary').filter({ hasText: pathText })
  if (!(await summary.evaluate(element => element.parentElement?.hasAttribute('open')))) {
    await summary.focus()
    await page.keyboard.press('Enter')
  }
}

async function openDeveloperPath(page: Page, lang: string) {
  const copy = lang === 'en' ? en : zh
  await openPath(page, lang, copy.changeSets.sme.developerPath)
  const handoff = page.getByRole('region', { name: copy.siteEditHandoff.title, exact: true })
  await expect(handoff).toBeVisible()
  await expect(handoff).toHaveAttribute('aria-busy', 'false')
  return handoff
}

async function openManualPath(page: Page, lang: string) {
  const copy = lang === 'en' ? en : zh
  await openPath(page, lang, copy.changeSets.sme.manualPath)
  const delivery = page.getByRole('region', { name: copy.delivery.sme.title, exact: true })
  await expect(delivery).toBeVisible()
  await expect(delivery).toHaveAttribute('aria-busy', 'false')
  return delivery
}

function copyPattern(template: string): RegExp {
  const escaped = template.split('{time}').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.join('.+'))
}

for (const lang of LOCALES) for (const width of WIDTHS) for (const theme of THEMES) {
  test(`delivery verification ${lang} ${width} ${theme}`, async ({ page }) => {
    const dir = process.env.C9E_HTML_DIR
    const cssPath = process.env.C9E_CSS_PATH
    if (!dir || !cssPath) throw Error('C9E fixtures required')

    const props = JSON.parse(readFileSync(join(dir, `${lang}-smeVerification-data.json`), 'utf8')) as VersionWorkspaceProps
    const saved = props.initialVersion
    if (!saved || props.deliveryVerificationEnabled !== true || saved.decision?.decision !== 'approved' || !saved.editSpec) {
      throw Error('Invalid smeVerification fixture')
    }
    const version = saved
    const expected = { versionId: version.id, contentHash: version.contentHash }
    const copy = lang === 'en' ? en : zh
    const dv = copy.deliveryVerification
    const handoffCopy = copy.siteEditHandoff
    const base = `/api/clients/${encodeURIComponent(props.clientId)}/work-items/${encodeURIComponent(version.workItemId)}/versions/${encodeURIComponent(version.id)}`
    const verificationPath = `${base}/delivery/verification`
    const deliveryPath = `${base}/delivery`
    const handoffPath = `${base}/handoff`
    const outcomesPath = `${base}/outcomes`
    const fixtureUrl = `${FIXTURE_ORIGIN}/${lang}`
    const css = readFileSync(cssPath, 'utf8')
    const fixtureJs = readFileSync(join(dir, 'fixture.js'), 'utf8')
    const pageErrors: string[] = []
    page.on('pageerror', error => { pageErrors.push(error.message) })

    const context: FixtureContext = {
      variant: 'smeVerification',
      verification: noDeliveryView(version),
      handoff: emptyHandoff(),
      verificationRequests: [],
      verificationPosts: [],
      verificationReads: 0,
      deliveryReads: 0,
      outcomeReads: 0,
      handoffReads: 0,
      handoffCheckPosts: 0,
      writeRequests: [],
      unexpectedApiRequests: [],
      blockedRequests: [],
      postHook: null,
    }

    const activeEvent = (view: DeliveryVerificationView): AttestationEvent | null => {
      const provenance = view.delivery.state === 'self_reported' || view.delivery.state === 'verified_live'
        ? view.delivery.state : null
      if (!provenance || !view.delivery.at) return null
      return {
        schemaVersion: 1,
        eventId: provenance === 'verified_live'
          ? '123e4567-e89b-42d3-a456-426614174021'
          : '123e4567-e89b-42d3-a456-426614174022',
        versionId: version.id,
        contentHash: version.contentHash,
        actor: { profileId: '123e4567-e89b-42d3-a456-426614174001', displayName: null, role: 'account_member' },
        recordedAt: view.delivery.at,
        kind: 'attest',
        destination: provenance === 'verified_live' ? 'https://example.com/' : 'Fixture website',
        deliveredAt: view.delivery.at,
        note: provenance === 'verified_live' ? 'Fixture live check' : 'Fixture self-reported delivery',
        provenance,
      }
    }

    const deliveryPage = (view: DeliveryVerificationView): DeliveryPage => {
      const event = activeEvent(view)
      return {
        events: event ? [event] : [],
        activeAttestationId: event?.eventId ?? null,
        nextCursor: null,
        capabilities: event ? {
          canExport: true,
          canAttest: false,
          canWithdraw: true,
          attestReason: 'active_attestation',
          withdrawReason: null,
        } : {
          canExport: true,
          canAttest: true,
          canWithdraw: false,
          attestReason: null,
          withdrawReason: 'no_active_attestation',
        },
      }
    }

    const outcomeResponse = (view: DeliveryVerificationView) => {
      const event = activeEvent(view)
      const response = event
        ? outcome({
            anchorState: 'active',
            anchor: { id: event.eventId, deliveredAt: event.deliveredAt, recordedAt: event.recordedAt },
            evaluatedAt: EVALUATED_AT,
          })
        : outcome({ anchorState: 'no-delivery', anchor: null, evaluatedAt: EVALUATED_AT })
      return {
        ...response,
        clientId: props.clientId,
        itemId: version.workItemId,
        versionId: version.id,
        contentHash: version.contentHash,
      }
    }

    await page.setViewportSize({ width, height: 1000 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.route('**/*', route => {
      context.blockedRequests.push(`${route.request().method()} ${route.request().url()}`)
      return route.abort()
    })
    await page.route('**/api/funnel-events', route => route.fulfill({ status: 204 }))
    await page.route('**/api/clients/**', async route => {
      const request = route.request()
      const method = request.method()
      const path = new URL(request.url()).pathname
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) context.writeRequests.push(`${method} ${path}`)

      if (path === verificationPath) {
        context.verificationRequests.push(`${method} ${path}`)
        if (method === 'GET') {
          context.verificationReads += 1
          const verification = decodeDeliveryVerificationView(context.verification, expected)
          return route.fulfill({ json: { verification }, headers: { Date: SERVER_DATE } })
        }
        if (method === 'POST') {
          context.verificationPosts.push(request.postData() ?? '')
          if (context.postHook) return context.postHook(route)
          return route.fulfill({ status: 500, json: { error: 'UNEXPECTED_VERIFICATION_POST' } })
        }
        return route.fulfill({ status: 405, json: { error: 'UNEXPECTED_VERIFICATION_METHOD' } })
      }

      if (path === deliveryPath) {
        if (method !== 'GET') return route.fulfill({ status: 500, json: { error: 'UNEXPECTED_DELIVERY_WRITE' } })
        context.deliveryReads += 1
        return route.fulfill({ json: deliveryPage(context.verification) })
      }

      if (path === outcomesPath) {
        if (method !== 'GET') return route.fulfill({ status: 500, json: { error: 'UNEXPECTED_OUTCOME_WRITE' } })
        context.outcomeReads += 1
        return route.fulfill({ json: outcomeResponse(context.verification) })
      }

      if (path === `${handoffPath}/live-check`) {
        context.handoffCheckPosts += 1
        return route.fulfill({ status: 409, json: { error: 'LIVE_CHECK_NOT_OPEN' } })
      }

      if (path === handoffPath) {
        if (method !== 'GET') return route.fulfill({ status: 500, json: { error: 'UNEXPECTED_HANDOFF_WRITE' } })
        context.handoffReads += 1
        const handoff = decodeHandoff({ handoff: context.handoff })
        return route.fulfill({ json: { handoff } })
      }

      context.unexpectedApiRequests.push(`${method} ${path}`)
      return route.fulfill({ status: 404, json: { error: 'UNEXPECTED_FIXTURE_REQUEST' } })
    })
    await page.route(fixtureUrl, route => {
      const html = readFileSync(join(dir, `${lang}-${context.variant}.html`), 'utf8')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><title>Delivery verification fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>${css}@layer base{section[hidden]{display:block!important}main>section:nth-of-type(1),main>section:nth-of-type(2),main>section:nth-of-type(3),main>section:nth-of-type(4){display:none!important}}</style></head><body>${html}<script>${fixtureJs}</script></body></html>`,
      })
    })

    const load = async (variant: string, view: DeliveryVerificationView) => {
      context.variant = variant
      context.verification = decodeDeliveryVerificationView(view, expected)
      await page.goto(fixtureUrl)
      await page.waitForFunction(() => Boolean((window as Window & { c9cFixtureReady?: boolean }).c9cFixtureReady))
    }

    const panel = page.getByRole('region', { name: dv.title, exact: true })
    const checkButton = panel.getByRole('button', { name: dv.check, exact: true })
    const refreshButton = panel.getByRole('button', { name: dv.refresh, exact: true })
    const confirmedCopy = dv.checkState.confirmed.replace('{time}', handoffTimestamp(CHECKED_AT))
    const notMatchedCopy = dv.checkState.not_matched.replace('{time}', handoffTimestamp(CHECKED_AT))
    const unavailableCopy = dv.checkState.unavailable.replace('{time}', handoffTimestamp(CHECKED_AT))
    const tooSoonCopy = dv.block.too_soon.replace('{time}', handoffTimestamp(NEXT_CHECK_AT))
    const completedReceiptCopy = handoffCopy.sme.receipt.completed.replace('{date}', handoffTimestamp(HANDOFF_COMPLETED_AT))
    const deliveredTimeCopy = handoffTimestamp(DELIVERED_AT)

    await load('smeVerification', noDeliveryView(version))
    await expect(panel).toBeVisible()
    await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
    const progress = panel.getByRole('list', { name: dv.progressLabel, exact: true })
    const deliveryStep = progress.getByRole('listitem').nth(1)
    const liveStep = progress.getByRole('listitem').nth(2)
    await expect(progress).toBeVisible()
    await expect(progress.getByRole('listitem')).toHaveCount(3)
    await expect(progress.getByRole('listitem').nth(0)).toContainText(dv.steps.approved)
    await expect(deliveryStep).toContainText(dv.steps.delivery)
    await expect(deliveryStep).toContainText(dv.deliveryState.none)
    await expect(deliveryStep.locator('time')).toHaveCount(0)
    await expect(liveStep).toContainText(dv.steps.live)
    await expect(liveStep).toContainText(dv.checkState.unchecked)
    await expect(panel.getByText(dv.block.no_delivery, { exact: true })).toBeVisible()
    await expect(checkButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    expect(context.verificationPosts).toEqual([])
    expect(context.writeRequests).toEqual([])
    await expectNoOverflow(page)
    await expectAxeClean(page, 'no-route')

    await expectTargetSize(refreshButton)
    const readsBeforeRefresh = context.verificationReads
    await tabToFocus(page, refreshButton)
    context.verification = decodeDeliveryVerificationView(exportedView(version), expected)
    await page.keyboard.press('Enter')
    await expect.poll(() => context.verificationReads).toBe(readsBeforeRefresh + 1)
    await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
    await expect(deliveryStep).toContainText(dv.deliveryState.exported)
    await expect(deliveryStep).not.toContainText(dv.deliveryState.none)
    await expect(checkButton).toBeEnabled()
    await expect(refreshButton).toBeEnabled()
    await expect(deliveryStep.locator('time')).toHaveCount(1)
    await expect(deliveryStep.locator('time')).toHaveAttribute('dateTime', DELIVERED_AT)
    await expect(deliveryStep.locator('time')).toHaveText(deliveredTimeCopy)
    await expectAxeClean(page, 'ready')

    await expectTargetSize(checkButton)
    await tabToFocus(page, checkButton)
    const deliveryBeforeCheck = context.deliveryReads
    const outcomeBeforeCheck = context.outcomeReads
    const verificationBeforeCheck = context.verificationReads
    let releasePost!: () => void
    const postGate = new Promise<void>(resolve => { releasePost = resolve })
    context.postHook = async route => {
      await postGate
      const result = {
        verification: confirmedTooSoonView(version),
        check: { outcome: 'found' as const, verified: true, createdDelivery: true },
      }
      const validated = decodeDeliveryVerificationResult(result, expected)
      context.verification = decodeDeliveryVerificationView(validated.verification, expected)
      await route.fulfill({ status: 201, json: validated })
    }
    await page.keyboard.press('Enter')
    await expect.poll(() => context.verificationPosts.length).toBe(1)
    const rawPost = context.verificationPosts[0]
    if (rawPost === undefined) throw Error('Missing verification POST body')
    expect(rawPost).toBe(JSON.stringify({ contentHash: version.contentHash }))
    expect(JSON.parse(rawPost)).toEqual({ contentHash: version.contentHash })
    const busyButton = panel.getByRole('button', { name: dv.checking, exact: true })
    await expect(busyButton).toBeVisible()
    await expect(busyButton).toBeDisabled()
    const busyStatus = panel.getByRole('status').filter({ hasText: dv.checking })
    await expect(busyStatus).toHaveCount(1)
    expect(context.writeRequests).toEqual([`POST ${verificationPath}`])
    await expectAxeClean(page, 'checking')
    releasePost()
    await expect(panel.getByRole('status').filter({ hasText: confirmedCopy })).toBeVisible()
    await expect.poll(() => context.deliveryReads).toBe(deliveryBeforeCheck + 1)
    await expect.poll(() => context.outcomeReads).toBe(outcomeBeforeCheck + 1)
    await settle(page)
    await expect(deliveryStep).toContainText(dv.deliveryState.verified_live)
    await expect(deliveryStep.locator('time')).toHaveAttribute('dateTime', CHECKED_AT)
    await expect(panel.getByText(tooSoonCopy, { exact: true })).toBeVisible()
    await expect(checkButton).toBeDisabled()
    expect(context.verificationPosts).toHaveLength(1)
    expect(context.verificationReads).toBe(verificationBeforeCheck)
    expect(context.handoffCheckPosts).toBe(0)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'confirmed')
    const verifiedManual = await openManualPath(page, lang)
    const verifiedHistory = verifiedManual.getByRole('region', { name: copy.delivery.history, exact: true })
    await expect(verifiedHistory.getByRole('listitem')).toHaveCount(1)
    await expect(verifiedHistory.getByText(copy.delivery.verifiedLive, { exact: true })).toBeVisible()
    await expect(verifiedHistory.getByText(copy.delivery.selfReported, { exact: true })).toHaveCount(0)
    await expectNoOverflow(page)

    const evidenceCases: Array<{
      name: string
      view: DeliveryVerificationView
      handoff: HandoffView
      deliveryLabel: string
      forbiddenDeliveryLabel?: string
      checkCopy: string
      forbiddenCheckTemplates: string[]
      refreshUsable?: boolean
      handoffEvidence?: string
      history?: { present: string; absent: string }
      noResend?: boolean
    }> = [
      {
        name: 'manual self-reported + confirmed',
        view: selfReportedConfirmedView(version),
        handoff: emptyHandoff(),
        deliveryLabel: dv.deliveryState.self_reported,
        forbiddenDeliveryLabel: dv.deliveryState.verified_live,
        checkCopy: confirmedCopy,
        forbiddenCheckTemplates: [dv.checkState.not_matched, dv.checkState.unavailable],
        history: { present: copy.delivery.selfReported, absent: copy.delivery.verifiedLive },
      },
      {
        name: 'manual self-reported + not matched',
        view: selfReportedNotMatchedView(version),
        handoff: emptyHandoff(),
        deliveryLabel: dv.deliveryState.self_reported,
        forbiddenDeliveryLabel: dv.deliveryState.verified_live,
        checkCopy: notMatchedCopy,
        forbiddenCheckTemplates: [dv.checkState.confirmed, dv.checkState.unavailable],
        refreshUsable: true,
      },
      {
        name: 'handoff sent + fetch failed',
        view: handoffSentFetchFailedView(version),
        handoff: sentHandoff(),
        deliveryLabel: dv.deliveryState.handoff_sent,
        checkCopy: unavailableCopy,
        forbiddenCheckTemplates: [dv.checkState.confirmed, dv.checkState.not_matched],
        refreshUsable: true,
        handoffEvidence: handoffCopy.sme.state.sent,
      },
      {
        name: 'handoff unknown',
        view: handoffUnknownView(version),
        handoff: unknownHandoff(),
        deliveryLabel: dv.deliveryState.handoff_unknown,
        checkCopy: dv.checkState.unchecked,
        forbiddenCheckTemplates: [dv.checkState.confirmed, dv.checkState.not_matched, dv.checkState.unavailable],
        handoffEvidence: handoffCopy.sme.state.unknown,
        noResend: true,
      },
      {
        name: 'handoff completed',
        view: handoffCompletedView(version),
        handoff: completedHandoff(),
        deliveryLabel: dv.deliveryState.handoff_completed,
        checkCopy: dv.checkState.unchecked,
        forbiddenCheckTemplates: [dv.checkState.confirmed, dv.checkState.not_matched, dv.checkState.unavailable],
        handoffEvidence: completedReceiptCopy,
      },
    ]
    for (const evidence of evidenceCases) {
      const writesBefore = context.writeRequests.length
      context.handoff = evidence.handoff
      await load('smeVerification', evidence.view)
      await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
      await expect(deliveryStep, evidence.name).toContainText(evidence.deliveryLabel)
      if (evidence.forbiddenDeliveryLabel) {
        await expect(deliveryStep, evidence.name).not.toContainText(evidence.forbiddenDeliveryLabel)
      }
      if (evidence.view.delivery.at) {
        await expect(deliveryStep.locator('time')).toHaveCount(1)
        await expect(deliveryStep.locator('time')).toHaveAttribute('dateTime', evidence.view.delivery.at)
        await expect(deliveryStep.locator('time')).toHaveText(handoffTimestamp(evidence.view.delivery.at))
      } else {
        await expect(deliveryStep.locator('time')).toHaveCount(0)
      }
      await expect(liveStep, evidence.name).toContainText(evidence.checkCopy)
      if (evidence.view.delivery.at && evidence.view.check) {
        expect(evidence.view.delivery.at).not.toBe(evidence.view.check.checkedAt)
        await expect(deliveryStep).not.toContainText(handoffTimestamp(evidence.view.check.checkedAt))
      }
      await expect(panel.getByRole('status').filter({ hasText: evidence.checkCopy })).toBeVisible()
      const evidenceText = await panel.innerText()
      for (const template of evidence.forbiddenCheckTemplates) expect(evidenceText).not.toMatch(copyPattern(template))
      await expect(checkButton).toBeEnabled()
      await expect(refreshButton).toBeEnabled()
      if (evidence.handoffEvidence) {
        const handoff = await openDeveloperPath(page, lang)
        await expect(handoff.getByText(evidence.handoffEvidence, { exact: true })).toBeVisible()
        await expect(handoff.getByRole('button', { name: handoffCopy.live.check, exact: true })).toHaveCount(0)
        await expect(page.getByRole('button', { name: dv.check, exact: true })).toHaveCount(1)
        expect(context.handoffCheckPosts).toBe(0)
        if (evidence.noResend) {
          await expect(handoff.getByRole('button', { name: handoffCopy.send, exact: true })).toHaveCount(0)
          await expect(handoff.getByRole('button', { name: handoffCopy.resend, exact: true })).toHaveCount(0)
          await expect(handoff.getByRole('button', { name: handoffCopy.sme.retrySend, exact: true })).toHaveCount(0)
        }
      }
      if (evidence.history) {
        const manual = await openManualPath(page, lang)
        const history = manual.getByRole('region', { name: copy.delivery.history, exact: true })
        await expect(history.getByRole('listitem')).toHaveCount(1)
        await expect(history.getByText(evidence.history.present, { exact: true })).toBeVisible()
        await expect(history.getByText(evidence.history.absent, { exact: true })).toHaveCount(0)
      }
      if (evidence.refreshUsable) {
        await settle(page)
        const readsBefore = context.verificationReads
        await refreshButton.click()
        await expect.poll(() => context.verificationReads).toBeGreaterThan(readsBefore)
        await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
        await expect(panel.getByRole('status').filter({ hasText: evidence.checkCopy })).toBeVisible()
      }
      await expectNoOverflow(page)
      expect(context.writeRequests).toHaveLength(writesBefore)
      await expectAxeClean(page, evidence.name)
    }

    const blockedCases = [
      { block: 'domain_unverified' as const, copy: dv.block.domain_unverified },
      { block: 'superseded' as const, copy: dv.block.superseded },
    ]
    for (const blocked of blockedCases) {
      context.handoff = emptyHandoff()
      const postsBefore = context.verificationPosts.length
      await load('smeVerification', blockedView(version, blocked.block))
      await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
      await expect(deliveryStep).toContainText(dv.deliveryState.exported)
      await expect(deliveryStep.locator('time')).toHaveAttribute('dateTime', DELIVERED_AT)
      await expect(panel.getByRole('status').filter({ hasText: blocked.copy })).toBeVisible()
      await expect(panel.getByText(blocked.copy, { exact: true })).toBeVisible()
      await expect(checkButton).toBeDisabled()
      await expect(refreshButton).toBeEnabled()
      expect(context.verificationPosts).toHaveLength(postsBefore)
      await checkButton.evaluate(button => (button as HTMLButtonElement).click())
      await settle(page)
      expect(context.verificationPosts).toHaveLength(postsBefore)
      await expectNoOverflow(page)
      await expectAxeClean(page, blocked.block)
    }

    context.handoff = sentHandoff()
    await load('smeVerification', confirmedTooSoonView(version))
    await expect(panel.getByText(dv.loading, { exact: true })).toHaveCount(0)
    await expect(deliveryStep).toContainText(dv.deliveryState.verified_live)
    await expect(deliveryStep.locator('time')).toHaveAttribute('dateTime', CHECKED_AT)
    await expect(panel.getByRole('status').filter({ hasText: confirmedCopy })).toBeVisible()
    await expect(panel.getByRole('status').filter({ hasText: tooSoonCopy })).toBeVisible()
    await expect(panel.getByText(tooSoonCopy, { exact: true })).toBeVisible()
    await expect(checkButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    expect(context.verificationPosts).toHaveLength(1)
    await checkButton.evaluate(button => (button as HTMLButtonElement).click())
    await settle(page)
    expect(context.verificationPosts).toHaveLength(1)
    const finalHandoff = await openDeveloperPath(page, lang)
    await expect(finalHandoff.getByText(handoffCopy.sme.state.sent, { exact: true })).toBeVisible()
    await expect(finalHandoff.getByRole('button', { name: handoffCopy.live.check, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: dv.check, exact: true })).toHaveCount(1)
    expect(context.handoffCheckPosts).toBe(0)
    await settle(page)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'terminal-cooldown')

    const representative = (test.info().project.name === 'chromium' && lang === 'en' && width === 1440 && theme === 'light')
      || (test.info().project.name === 'mobile' && lang === 'zh-HK' && width === 390 && theme === 'dark')
    if (representative) {
      mkdirSync('artifacts/ux', { recursive: true })
      await panel.screenshot({ path: `artifacts/ux/delivery-verification-${lang}-${width}-${theme}.png` })
    }

    for (const variant of ['smeWebsite'] as const) {
      context.handoff = emptyHandoff()
      const before = {
        delivery: context.deliveryReads,
        outcome: context.outcomeReads,
        handoff: context.handoffReads,
        verification: context.verificationRequests.length,
      }
      context.variant = variant
      await page.goto(fixtureUrl)
      await page.waitForFunction(() => Boolean((window as Window & { c9cFixtureReady?: boolean }).c9cFixtureReady))
      await expect.poll(() => context.deliveryReads).toBe(before.delivery + 1)
      await expect.poll(() => context.outcomeReads).toBe(before.outcome + 1)
      await expect.poll(() => context.handoffReads).toBe(before.handoff + 1)
      await settle(page)
      expect(context.verificationRequests).toHaveLength(before.verification)
      await expect(page.getByRole('region', { name: dv.title, exact: true, includeHidden: true })).toHaveCount(0)
      await expectNoOverflow(page)
    }

    expect(pageErrors).toEqual([])
    expect(context.unexpectedApiRequests).toEqual([])
    expect(context.blockedRequests).toEqual([])
    expect(context.handoffCheckPosts).toBe(0)
    expect(context.writeRequests).toEqual([`POST ${verificationPath}`])
    expect(context.verificationPosts).toEqual([JSON.stringify({ contentHash: version.contentHash })])
  })
}
