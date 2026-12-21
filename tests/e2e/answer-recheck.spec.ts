import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'

import { outcome } from '../../__tests__/components/c9f-fixtures'
import type { VersionWorkspaceProps } from '../../components/change-sets/VersionWorkspace'
import type { HandoffView } from '../../lib/site-edit/handoff-service'
import { decodeHandoff, handoffTimestamp } from '../../lib/site-edit/handoff-read-view'
import {
  decodeAnswerRecheckView,
  summarizeRecheckSubjects,
  type AnswerRecheckView,
  type RecheckSubjectView,
} from '../../lib/pulse/recheck/contract'

const LOCALES = ['en', 'zh-HK'] as const
const WIDTHS = [320, 390, 768, 1440] as const
const THEMES = ['light', 'dark'] as const
const FIXTURE_ORIGIN = 'https://delivery.fixture'
const LIVE_CHECK_ID = '123e4567-e89b-42d3-a456-426614174022'
const RECHECK_ID = '123e4567-e89b-42d3-a456-426614174030'
const RECHECK_RUN_ID = '123e4567-e89b-42d3-a456-426614174031'
const BASELINE_RUN_ID = '123e4567-e89b-42d3-a456-426614174006'
const PLAN_FINGERPRINT = 'a'.repeat(64)
const CHECKED_AT = '2026-12-17T12:00:00.123456Z'
const BASELINE_RECORDED_AT = '2026-12-15T01:02:03.456Z'
const BASELINE_WEEK = '2026-12-14'
const RECORDED_AT = '2026-12-17T12:05:00.654321Z'
const RECHECK_CREATED_AT = '2026-12-17T12:01:00.000Z'
const RECHECK_UPDATED_AT = '2026-12-17T12:06:00.000Z'
const EVALUATED_AT = '2026-12-17T12:05:00.000Z'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const RAW_ANSWER_SENTINEL = 'RAW-PROVIDER-ANSWER-MUST-NOT-RENDER'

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

type RecheckCopy = (typeof en)['answerRecheck']

type FixtureContext = {
  variant: string
  view: AnswerRecheckView | null
  readError: { status: number; code: string } | null
  readGate: Promise<void> | null
  postView: AnswerRecheckView | null
  postHook: ((route: Route) => Promise<void> | void) | null
  answerRecheckRequests: string[]
  answerRecheckReads: number
  answerRecheckPosts: string[]
  answerRecheckPayloads: string[]
  verificationRequests: string[]
  deliveryReads: number
  outcomeReads: number
  handoffReads: number
  handoffCheckPosts: number
  writeRequests: string[]
  unexpectedApiRequests: string[]
  blockedRequests: string[]
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
}))

function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) => (
    Object.hasOwn(values, key) ? String(values[key]) : match
  ))
}

function summaryText(copy: RecheckCopy, view: AnswerRecheckView): string {
  return fillTemplate(copy.summary, view.counts)
}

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

async function expectPanelTargets(panel: Locator) {
  const buttons = panel.getByRole('button')
  const count = await buttons.count()
  expect(count).toBeGreaterThan(0)
  for (let index = 0; index < count; index += 1) {
    const target = buttons.nth(index)
    await expect(target).toBeVisible()
    await expectTargetSize(target)
  }
}

async function expectVisibleFocus(target: Locator) {
  await expect(target).toBeFocused()
  const outline = await target.evaluate(element => {
    const style = window.getComputedStyle(element)
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThan(0)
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
  await expectVisibleFocus(target)
}

function makeSubject(ordinal: number, options: {
  platform?: string
  state?: RecheckSubjectView['state']
  reason?: RecheckSubjectView['reason']
  baselineMentioned?: boolean
  followUp?: RecheckSubjectView['followUp']
} = {}): RecheckSubjectView {
  return {
    ordinal,
    question: `Saved baseline question ${ordinal}?`,
    platform: options.platform ?? 'gemini-flash',
    state: options.state ?? 'awaiting',
    reason: options.reason ?? null,
    baseline: {
      observationId: `123e4567-e89b-42d3-a456-42661417410${ordinal}`,
      runId: BASELINE_RUN_ID,
      week: BASELINE_WEEK,
      recordedAt: BASELINE_RECORDED_AT,
      mentioned: options.baselineMentioned ?? false,
    },
    followUp: options.followUp ?? null,
  }
}

async function expectSubjectList(panel: Locator, copy: RecheckCopy, subjects: readonly RecheckSubjectView[]) {
  const list = panel.getByRole('list', { name: copy.progressLabel, exact: true })
  await expect(list).toBeVisible()
  const items = list.getByRole('listitem')
  await expect(items).toHaveCount(subjects.length)
  for (let index = 0; index < subjects.length; index += 1) {
    const subject = subjects[index]
    if (!subject) throw Error('Missing subject fixture')
    const item = items.nth(index)
    await expect(item.getByText(subject.question, { exact: true })).toBeVisible()
    await expect(item.getByText(subject.platform, { exact: true })).toBeVisible()
    await expect(item.getByText(copy.state[subject.state], { exact: true })).toBeVisible()
    if (subject.reason) {
      await expect(item.getByText(copy.reason[subject.reason], { exact: true })).toBeVisible()
    }
    for (const [state, label] of Object.entries(copy.state)) {
      if (state !== subject.state) await expect(item.getByText(label, { exact: true })).toHaveCount(0)
    }
    const times = item.locator('time')
    const baselineTime = subject.baseline.recordedAt ?? subject.baseline.week
    const followUpTime = subject.followUp?.recordedAt ?? null
    const expectedTimes = [baselineTime, followUpTime].filter((value): value is string => Boolean(value))
    await expect(times).toHaveCount(expectedTimes.length)
    for (let timeIndex = 0; timeIndex < expectedTimes.length; timeIndex += 1) {
      const expectedTime = expectedTimes[timeIndex]
      if (!expectedTime) throw Error('Missing expected time fixture')
      await expect(times.nth(timeIndex)).toHaveAttribute('dateTime', expectedTime)
      await expect(times.nth(timeIndex)).toHaveText(handoffTimestamp(expectedTime))
    }
  }
}

for (const lang of LOCALES) for (const width of WIDTHS) for (const theme of THEMES) {
  test(`answer recheck ${lang} ${width} ${theme}`, async ({ page }) => {
    const dir = process.env.C9E_HTML_DIR
    const cssPath = process.env.C9E_CSS_PATH
    if (!dir || !cssPath) throw Error('C9E fixtures required')

    const props = JSON.parse(readFileSync(join(dir, `${lang}-smeAnswerRecheck-data.json`), 'utf8')) as VersionWorkspaceProps
    const saved = props.initialVersion
    if (!saved || props.answerRecheckEnabled !== true || saved.decision?.decision !== 'approved' || !saved.editSpec) {
      throw Error('Invalid smeAnswerRecheck fixture')
    }
    const expected = { versionId: saved.id, contentHash: saved.contentHash }
    const copy = lang === 'en' ? en : zh
    const ar = copy.answerRecheck
    const base = `/api/clients/${encodeURIComponent(props.clientId)}/work-items/${encodeURIComponent(saved.workItemId)}/versions/${encodeURIComponent(saved.id)}`
    const answerRecheckPath = `${base}/answer-recheck`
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
      variant: 'smeAnswerRecheck',
      view: null,
      readError: null,
      readGate: null,
      postView: null,
      postHook: null,
      answerRecheckRequests: [],
      answerRecheckReads: 0,
      answerRecheckPosts: [],
      answerRecheckPayloads: [],
      verificationRequests: [],
      deliveryReads: 0,
      outcomeReads: 0,
      handoffReads: 0,
      handoffCheckPosts: 0,
      writeRequests: [],
      unexpectedApiRequests: [],
      blockedRequests: [],
    }

    const recheckFixture = (
      input: Partial<AnswerRecheckView> & { subjects: RecheckSubjectView[] },
    ): AnswerRecheckView => {
      const { subjects, ...overrides } = input
      const platforms = Array.from(new Set(subjects.map(subject => subject.platform))).sort()
      return {
        versionId: saved.id,
        contentHash: saved.contentHash,
        planFingerprint: PLAN_FINGERPRINT,
        block: null,
        canStart: true,
        status: 'none',
        expectedAnswers: subjects.length,
        platforms,
        confirmed: { liveCheckId: LIVE_CHECK_ID, checkedAt: CHECKED_AT },
        recheck: null,
        counts: summarizeRecheckSubjects(subjects),
        subjects,
        ...overrides,
      }
    }
    const recheck = {
      id: RECHECK_ID,
      runId: RECHECK_RUN_ID,
      createdAt: RECHECK_CREATED_AT,
      updatedAt: RECHECK_UPDATED_AT,
    }
    const previewSubjects = [
      makeSubject(1, { platform: 'gemini-flash' }),
      makeSubject(2, { platform: 'gpt-4o' }),
    ]
    const readyView = recheckFixture({ subjects: previewSubjects })
    const queuedView = recheckFixture({
      subjects: previewSubjects,
      canStart: false,
      planFingerprint: null,
      status: 'queued',
      recheck,
    })
    const runningView: AnswerRecheckView = { ...queuedView, status: 'running' }
    const completedView = recheckFixture({
      subjects: [
        makeSubject(1, {
          platform: 'gemini-flash',
          state: 'matched',
          baselineMentioned: true,
          followUp: { mentioned: true, recordedAt: RECORDED_AT },
        }),
        makeSubject(2, {
          platform: 'gpt-4o',
          state: 'changed',
          baselineMentioned: false,
          followUp: { mentioned: true, recordedAt: RECORDED_AT },
        }),
      ],
      canStart: false,
      planFingerprint: null,
      status: 'completed',
      recheck,
    })
    const incompleteView = recheckFixture({
      subjects: [
        makeSubject(1, {
          platform: 'gemini-flash',
          state: 'incomplete',
          reason: 'collection_failed',
          followUp: { mentioned: null, recordedAt: null },
        }),
        makeSubject(2, {
          platform: 'gpt-4o',
          state: 'incomplete',
          reason: 'no_overview',
          followUp: { mentioned: null, recordedAt: null },
        }),
        makeSubject(3, {
          platform: 'gemini-flash',
          state: 'incomplete',
          reason: 'classification_unknown',
          followUp: { mentioned: null, recordedAt: RECORDED_AT },
        }),
      ],
      canStart: false,
      planFingerprint: null,
      status: 'partial',
      recheck,
    })
    const notComparableView = recheckFixture({
      subjects: [
        makeSubject(1, {
          platform: 'gemini-flash',
          state: 'not_comparable',
          reason: 'actual_model_changed',
          followUp: { mentioned: false, recordedAt: RECORDED_AT },
        }),
      ],
      canStart: false,
      planFingerprint: null,
      status: 'completed',
      recheck,
    })
    const blockedView = (block: 'not_live_confirmed' | 'no_pulse_baseline'): AnswerRecheckView => ({
      versionId: saved.id,
      contentHash: saved.contentHash,
      planFingerprint: null,
      block,
      canStart: false,
      status: 'none',
      expectedAnswers: 0,
      platforms: [],
      confirmed: null,
      recheck: null,
      counts: { matched: 0, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 },
      subjects: [],
    })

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

      if (path === answerRecheckPath) {
        context.answerRecheckRequests.push(`${method} ${path}`)
        if (method === 'GET') {
          context.answerRecheckReads += 1
          const hold = context.readGate
          if (hold) {
            context.readGate = null
            await hold
          }
          if (context.readError) {
            const payload = { error: context.readError.code }
            context.answerRecheckPayloads.push(JSON.stringify(payload))
            return route.fulfill({ status: context.readError.status, json: payload })
          }
          if (!context.view) return route.fulfill({ status: 503, json: { error: 'ANSWER_RECHECK_UNAVAILABLE' } })
          const view = decodeAnswerRecheckView(context.view, expected)
          const payload = { answerRecheck: view }
          context.answerRecheckPayloads.push(JSON.stringify(payload))
          return route.fulfill({ json: payload })
        }
        if (method === 'POST') {
          context.answerRecheckPosts.push(request.postData() ?? '')
          if (context.postHook) return context.postHook(route)
          return route.fulfill({ status: 500, json: { error: 'UNEXPECTED_ANSWER_RECHECK_POST' } })
        }
        return route.fulfill({ status: 405, json: { error: 'UNEXPECTED_ANSWER_RECHECK_METHOD' } })
      }

      if (path === verificationPath) {
        context.verificationRequests.push(`${method} ${path}`)
        return route.fulfill({ status: 404, json: { error: 'UNEXPECTED_VERIFICATION_REQUEST' } })
      }

      if (path === deliveryPath) {
        if (method !== 'GET') return route.fulfill({ status: 405, json: { error: 'UNEXPECTED_DELIVERY_WRITE' } })
        context.deliveryReads += 1
        return route.fulfill({
          json: {
            events: [],
            activeAttestationId: null,
            nextCursor: null,
            capabilities: {
              canExport: true,
              canAttest: true,
              canWithdraw: false,
              attestReason: null,
              withdrawReason: 'no_active_attestation',
            },
          },
        })
      }

      if (path === `${handoffPath}/live-check`) {
        context.handoffCheckPosts += 1
        return route.fulfill({ status: 409, json: { error: 'LIVE_CHECK_NOT_OPEN' } })
      }

      if (path === handoffPath) {
        if (method !== 'GET') return route.fulfill({ status: 405, json: { error: 'UNEXPECTED_HANDOFF_WRITE' } })
        context.handoffReads += 1
        const handoff = decodeHandoff({ handoff: emptyHandoff() })
        return route.fulfill({ json: { handoff } })
      }

      if (path === outcomesPath) {
        if (method !== 'GET') return route.fulfill({ status: 405, json: { error: 'UNEXPECTED_OUTCOME_WRITE' } })
        context.outcomeReads += 1
        return route.fulfill({
          json: {
            ...outcome({ anchorState: 'no-delivery', anchor: null, evaluatedAt: EVALUATED_AT }),
            clientId: props.clientId,
            itemId: saved.workItemId,
            versionId: saved.id,
            contentHash: saved.contentHash,
          },
        })
      }

      context.unexpectedApiRequests.push(`${method} ${path}`)
      return route.fulfill({ status: 404, json: { error: 'UNEXPECTED_FIXTURE_REQUEST' } })
    })
    await page.route(fixtureUrl, route => {
      const html = readFileSync(join(dir, `${lang}-${context.variant}.html`), 'utf8')
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'Cache-Control': 'no-store' },
        body: `<!doctype html><html lang="${lang}" class="${theme}"><head><meta charset="utf-8"><title>Answer recheck fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>${css}@layer base{section[hidden]{display:block!important}main>section:nth-of-type(1),main>section:nth-of-type(2),main>section:nth-of-type(3),main>section:nth-of-type(4),main>section:nth-of-type(5){display:none!important}}</style></head><body>${html}<script>${fixtureJs}</script></body></html>`,
      })
    })

    const navigate = async (variant: string) => {
      context.variant = variant
      await page.goto('about:blank')
      await page.goto(fixtureUrl)
      await page.waitForFunction(() => Boolean((window as Window & { c9cFixtureReady?: boolean }).c9cFixtureReady))
    }

    const loadGate = deferred()
    context.readGate = loadGate.promise
    context.readError = { status: 503, code: 'ANSWER_RECHECK_UNAVAILABLE' }
    await navigate('smeAnswerRecheck')
    const panel = page.getByRole('region', { name: ar.title, exact: true })
    await expect(panel).toBeVisible()
    await expect.poll(() => context.answerRecheckReads).toBe(1)
    await expect(panel).toHaveAttribute('aria-busy', 'true')
    await expect(panel.getByRole('status')).toHaveText(ar.loading)
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'loading')
    loadGate.resolve()
    await expect(panel).toHaveAttribute('aria-busy', 'false')
    await expect(panel.getByRole('alert')).toHaveText(ar.errors.unavailable)
    const startButton = panel.getByRole('button', { name: ar.start, exact: true })
    const refreshButton = panel.getByRole('button', { name: ar.refresh, exact: true })
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expect(panel.getByText(ar.confirmTitle, { exact: true })).toHaveCount(0)
    expect(context.answerRecheckPosts).toEqual([])
    expect(context.writeRequests).toEqual([])
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'error')

    const refresh = async () => {
      const readsBefore = context.answerRecheckReads
      await refreshButton.click()
      await expect.poll(() => context.answerRecheckReads).toBe(readsBefore + 1)
      await expect(panel).toHaveAttribute('aria-busy', 'false')
    }

    context.readError = null
    const expectBlocked = async (block: 'not_live_confirmed' | 'no_pulse_baseline') => {
      context.view = blockedView(block)
      await refresh()
      await expect(panel.getByRole('status')).toHaveText(ar.block[block])
      await expect(panel.getByText(ar.block[block], { exact: true })).toBeVisible()
      await expect(startButton).toBeDisabled()
      await expect(refreshButton).toBeEnabled()
      await expect(panel.getByRole('group', { name: ar.confirmTitle, exact: true })).toHaveCount(0)
      await expect(panel.getByRole('list', { name: ar.progressLabel, exact: true })).toHaveCount(0)
      expect(context.answerRecheckPosts).toEqual([])
      expect(context.verificationRequests).toEqual([])
      await expectPanelTargets(panel)
      await expectNoOverflow(page)
      await expectAxeClean(page, `blocked-${block}`)
    }
    await expectBlocked('not_live_confirmed')
    await expectBlocked('no_pulse_baseline')

    context.view = readyView
    await refresh()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(panel.getByRole('heading', { name: ar.title, exact: true })).toBeVisible()
    await expect(panel.getByText(ar.intro, { exact: true })).toBeVisible()
    await expect(panel.getByText(ar.limitations, { exact: true })).toBeVisible()
    await expect(panel.getByText(
      fillTemplate(ar.liveConfirmedAt, { time: handoffTimestamp(CHECKED_AT) }),
      { exact: true },
    )).toBeVisible()
    await expect(panel.getByText(
      fillTemplate(ar.expected, { count: readyView.expectedAnswers }),
      { exact: true },
    )).toBeVisible()
    await expect(panel.locator('ul').getByRole('listitem')).toHaveText(readyView.platforms)
    await expectSubjectList(panel, ar, readyView.subjects)
    await expect(startButton).toBeEnabled()
    await expect(refreshButton).toBeEnabled()
    await expect(panel.getByRole('group', { name: ar.confirmTitle, exact: true })).toHaveCount(0)
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'ready-preview')
    await settle(page)
    expect(context.answerRecheckPosts).toEqual([])

    await tabToFocus(page, refreshButton)
    const readsBeforeRefresh = context.answerRecheckReads
    await page.keyboard.press('Enter')
    await expect.poll(() => context.answerRecheckReads).toBe(readsBeforeRefresh + 1)
    await expect(panel).toHaveAttribute('aria-busy', 'false')
    await expect(panel.getByText(
      fillTemplate(ar.expected, { count: readyView.expectedAnswers }),
      { exact: true },
    )).toBeVisible()
    expect(context.answerRecheckPosts).toEqual([])

    await tabToFocus(page, startButton)
    await page.keyboard.press('Enter')
    const confirmation = panel.getByRole('group', { name: ar.confirmTitle, exact: true })
    const confirmButton = panel.getByRole('button', { name: ar.confirm, exact: true })
    const cancelButton = panel.getByRole('button', { name: ar.cancel, exact: true })
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toBeFocused()
    await expect(panel.getByRole('heading', { level: 3, name: ar.confirmTitle, exact: true })).toBeVisible()
    await expect(panel.getByText(
      fillTemplate(ar.confirmWorkload, { count: readyView.expectedAnswers }),
      { exact: true },
    )).toBeVisible()
    await expect(confirmation.locator('ul').getByRole('listitem')).toHaveText(readyView.platforms)
    await expect(panel.getByText(ar.confirmNotice, { exact: true })).toBeVisible()
    await expect(panel.getByText(ar.changed, { exact: true })).toHaveCount(0)
    await expect(confirmButton).toBeEnabled()
    await expect(cancelButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'confirmation')

    await page.keyboard.press('Tab')
    await expect(confirmButton).toBeFocused()
    await expectVisibleFocus(confirmButton)
    await page.keyboard.press('Tab')
    await expect(cancelButton).toBeFocused()
    await expectVisibleFocus(cancelButton)
    await page.keyboard.press('Enter')
    await expect(confirmation).toHaveCount(0)
    await expect(startButton).toBeFocused()
    expect(context.answerRecheckPosts).toEqual([])

    await page.keyboard.press('Enter')
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirmation).toHaveCount(0)
    await expect(startButton).toBeFocused()
    expect(context.answerRecheckPosts).toEqual([])

    await page.keyboard.press('Enter')
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirmButton).toBeFocused()
    await expectVisibleFocus(confirmButton)

    const postGate = deferred()
    context.postView = queuedView
    context.postHook = async route => {
      await postGate.promise
      if (!context.postView) throw Error('Missing answer recheck POST fixture')
      const view = decodeAnswerRecheckView(context.postView, expected)
      const payload = { answerRecheck: view }
      context.answerRecheckPayloads.push(JSON.stringify(payload))
      await route.fulfill({ json: payload })
    }
    const readsBeforeConfirm = context.answerRecheckReads
    await page.keyboard.press('Enter')
    await expect.poll(() => context.answerRecheckPosts.length).toBe(1)
    const rawPost = context.answerRecheckPosts[0]
    if (rawPost === undefined) throw Error('Missing answer recheck POST body')
    const submitted = JSON.parse(rawPost) as Record<string, unknown>
    expect(Object.keys(submitted).sort()).toEqual(['contentHash', 'liveCheckId', 'planFingerprint', 'requestId'])
    expect(submitted.contentHash).toBe(saved.contentHash)
    expect(submitted.liveCheckId).toBe(readyView.confirmed?.liveCheckId)
    expect(submitted.planFingerprint).toBe(readyView.planFingerprint)
    expect(typeof submitted.requestId).toBe('string')
    expect(submitted.requestId).toMatch(UUID_PATTERN)
    expect(context.writeRequests).toEqual([`POST ${answerRecheckPath}`])
    expect(context.answerRecheckReads).toBe(readsBeforeConfirm)

    await expect(panel).toHaveAttribute('aria-busy', 'true')
    await expect(panel.getByRole('status')).toHaveText(ar.starting)
    await expect(panel.getByRole('button', { name: ar.starting, exact: true })).toBeDisabled()
    await expect(cancelButton).toBeDisabled()
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeDisabled()
    await expect(confirmation).toBeVisible()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'starting')
    postGate.resolve()

    await expect(panel).toHaveAttribute('aria-busy', 'false')
    await expect(confirmation).toHaveCount(0)
    await expect(panel.getByRole('status')).toHaveText(ar.status.queued)
    await expect(panel.getByText(summaryText(ar, queuedView), { exact: true })).toBeVisible()
    await expectSubjectList(panel, ar, queuedView.subjects)
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'queued')

    context.view = runningView
    const readsBeforeRunning = context.answerRecheckReads
    await tabToFocus(page, refreshButton)
    await page.keyboard.press('Enter')
    await expect.poll(() => context.answerRecheckReads).toBe(readsBeforeRunning + 1)
    await expect(panel).toHaveAttribute('aria-busy', 'false')
    await expect(panel.getByRole('status')).toHaveText(ar.status.running)
    await expect(panel.getByText(summaryText(ar, runningView), { exact: true })).toBeVisible()
    await expectSubjectList(panel, ar, runningView.subjects)
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'running')

    context.view = completedView
    await refresh()
    await expect(panel.getByRole('status')).toHaveText(ar.status.completed)
    await expect(panel.getByText(summaryText(ar, completedView), { exact: true })).toBeVisible()
    await expectSubjectList(panel, ar, completedView.subjects)
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'completed-matched-changed')

    context.view = incompleteView
    await refresh()
    await expect(panel.getByRole('status')).toHaveText(ar.status.partial)
    await expect(panel.getByText(summaryText(ar, incompleteView), { exact: true })).toBeVisible()
    await expectSubjectList(panel, ar, incompleteView.subjects)
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'incomplete')

    context.view = notComparableView
    await refresh()
    await expect(panel.getByRole('status')).toHaveText(ar.status.completed)
    await expect(panel.getByText(summaryText(ar, notComparableView), { exact: true })).toBeVisible()
    await expectSubjectList(panel, ar, notComparableView.subjects)
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'not-comparable')

    context.readError = { status: 503, code: 'ANSWER_RECHECK_UNAVAILABLE' }
    await refresh()
    await expect(panel.getByRole('alert')).toHaveText(ar.errors.unavailable)
    await expect(panel.getByRole('status')).toHaveText(ar.status.completed)
    await expect(panel.getByText(summaryText(ar, notComparableView), { exact: true })).toBeVisible()
    await expect(startButton).toBeDisabled()
    await expect(refreshButton).toBeEnabled()
    await expectPanelTargets(panel)
    await expectNoOverflow(page)
    await expectAxeClean(page, 'error-retained')
    expect(context.answerRecheckPosts).toHaveLength(1)
    context.readError = null

    await settle(page)
    const bodyText = await page.locator('body').innerText()
    const pageHtml = await page.content()
    expect(bodyText).not.toContain(RAW_ANSWER_SENTINEL)
    expect(pageHtml).not.toContain(RAW_ANSWER_SENTINEL)
    for (const payload of context.answerRecheckPayloads) {
      expect(payload).not.toContain(RAW_ANSWER_SENTINEL)
      expect(payload).not.toContain('"rawAnswer"')
      expect(payload).not.toContain('"providerBody"')
    }

    for (const variant of ['smeWebsite'] as const) {
      const before = {
        delivery: context.deliveryReads,
        outcome: context.outcomeReads,
        handoff: context.handoffReads,
        verification: context.verificationRequests.length,
        answerRecheck: context.answerRecheckRequests.length,
      }
      await navigate(variant)
      await expect.poll(() => context.deliveryReads).toBe(before.delivery + 1)
      await expect.poll(() => context.outcomeReads).toBe(before.outcome + 1)
      await expect.poll(() => context.handoffReads).toBe(before.handoff + 1)
      await settle(page)
      expect(context.answerRecheckRequests).toHaveLength(before.answerRecheck)
      expect(context.verificationRequests).toHaveLength(before.verification)
      await expect(page.getByRole('region', { name: ar.title, exact: true, includeHidden: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: ar.title, exact: true, includeHidden: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: ar.start, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: ar.confirm, exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: ar.cancel, exact: true })).toHaveCount(0)
      await expectNoOverflow(page)
      await expectAxeClean(page, `flag-off-${variant}`)
    }

    expect(pageErrors).toEqual([])
    expect(context.unexpectedApiRequests).toEqual([])
    expect(context.blockedRequests).toEqual([])
    expect(context.verificationRequests).toEqual([])
    expect(context.handoffCheckPosts).toBe(0)
    expect(context.answerRecheckReads).toBe(10)
    expect(context.writeRequests).toEqual([`POST ${answerRecheckPath}`])
    expect(context.answerRecheckPosts).toHaveLength(1)
    expect(JSON.parse(context.answerRecheckPosts[0] ?? '')).toEqual(submitted)
  })
}
