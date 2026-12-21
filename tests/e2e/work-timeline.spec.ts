import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '../../messages/en.json'
import zh from '../../messages/zh-HK.json'
import { outcomes } from '../../__tests__/components/c9f-fixtures'
import type { VersionWorkspaceProps } from '../../components/change-sets/VersionWorkspace'
import type { DeliveryEvent, DeliveryPage } from '../../lib/delivery/types'
import type { DeliveryVerificationView } from '../../lib/delivery/verification'

for (const lang of ['en', 'zh-HK'] as const) {
  test(`unified Work timeline includes delivery, verification and outcome records in ${lang}`, async ({ page }) => {
    const dir = process.env.C9E_HTML_DIR
    const cssPath = process.env.C9E_CSS_PATH
    if (!dir || !cssPath) throw Error('C9E fixtures required')
    const props = JSON.parse(readFileSync(join(dir, `${lang}-smeVerification-data.json`), 'utf8')) as VersionWorkspaceProps
    const version = props.initialVersion
    if (!version || !props.deliveryVerificationEnabled || version.decision?.decision !== 'approved' || !version.editSpec) {
      throw Error('Invalid smeVerification fixture')
    }
    const copy = (lang === 'en' ? en : zh).operatingLoop
    const actor = { profileId: '123e4567-e89b-42d3-a456-426614174001', displayName: 'Owner', role: 'account_member' as const }
    const deliveredAt = '2026-09-07T00:00:00.123456Z'
    const attest: DeliveryEvent = {
      schemaVersion: 1, eventId: '123e4567-e89b-42d3-a456-426614174021', versionId: version.id, contentHash: version.contentHash,
      actor, recordedAt: '2026-09-07T01:00:00.123456Z', kind: 'attest', destination: 'Website',
      deliveredAt, note: 'Fixture delivery', provenance: 'self_reported',
    }
    const withdraw: DeliveryEvent = {
      schemaVersion: 1, eventId: '123e4567-e89b-42d3-a456-426614174022', versionId: version.id, contentHash: version.contentHash,
      actor, recordedAt: '2026-09-09T01:00:00.000Z', kind: 'withdraw', targetAttestationId: attest.eventId, reason: 'Wrong page',
    }
    let scenario: 'active' | 'withdrawn' = 'active'
    const delivery = (): DeliveryPage => scenario === 'active'
      ? { events: [attest], activeAttestationId: attest.eventId, nextCursor: null, capabilities: { canExport: true, canAttest: false, canWithdraw: true, attestReason: 'active_attestation', withdrawReason: null } }
      : { events: [withdraw, attest], activeAttestationId: null, nextCursor: null, capabilities: { canExport: true, canAttest: true, canWithdraw: false, attestReason: null, withdrawReason: 'no_active_attestation' } }
    const verification = (): DeliveryVerificationView => scenario === 'active'
      ? { versionId: version.id, contentHash: version.contentHash, block: null, canCheck: true, nextCheckAt: null,
          delivery: { state: 'self_reported', at: deliveredAt },
          check: { outcome: 'found', checkedAt: '2026-09-08T00:00:00.000Z', state: 'confirmed', structuredData: null } }
      : { versionId: version.id, contentHash: version.contentHash, block: 'no_delivery', canCheck: false, nextCheckAt: null,
          delivery: { state: 'none', at: null }, check: null }
    const handoff = { state: 'none', jobId: null, executorRef: null, lastEventAt: null, canSend: true, block: null, receipt: null, liveCheck: null, canCheck: false, checkBlock: 'not_open' }
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))

    await page.route('**/*', route => route.abort())
    await page.route('**/api/funnel-events', route => route.fulfill({ status: 204 }))
    await page.route('**/api/clients/**', route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/outcomes')) {
        const base = scenario === 'active' ? outcomes.scan : outcomes.withdrawn
        return route.fulfill({ json: {
          ...base, clientId: props.clientId, itemId: version.workItemId, versionId: version.id, contentHash: version.contentHash,
          anchor: base.anchor ? { ...base.anchor, id: attest.eventId } : null,
        } })
      }
      if (path.endsWith('/delivery/verification')) return route.fulfill({ json: { verification: verification() } })
      if (path.endsWith('/delivery')) return route.fulfill({ json: delivery() })
      if (path.endsWith('/handoff/live-check')) return route.fulfill({ status: 409, json: { error: 'LIVE_CHECK_NOT_OPEN' } })
      if (path.endsWith('/handoff')) return route.fulfill({ json: { handoff } })
      return route.fulfill({ status: 404, json: { error: 'UNEXPECTED_FIXTURE_REQUEST' } })
    })
    await page.route(`https://work-timeline.fixture/${lang}`, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Work timeline fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${readFileSync(cssPath, 'utf8')}</style></head><body>${readFileSync(join(dir, `${lang}-smeVerification.html`), 'utf8')}<script>${readFileSync(join(dir, 'fixture.js'), 'utf8')}</script></body></html>`,
    }))
    const load = async () => {
      await page.goto(`https://work-timeline.fixture/${lang}`)
      await page.waitForFunction(() => Boolean((window as Window & { c9cFixtureReady?: boolean }).c9cFixtureReady))
      await expect(page.locator('header [data-work-state]')).toBeVisible()
    }
    await load()
    const timeline = page.getByRole('region', { name: copy.timeline.label, exact: true })
    const state = page.locator('header [data-work-state]')
    const day7 = copy.timeline.outcomeObservedLimited.replace('{day}', '7')
    await expect(timeline).toContainText(copy.timeline.deliverySelfReported)
    await expect(timeline).toContainText(copy.timeline.verificationConfirmed)
    await expect(timeline).toContainText(day7)
    await expect(timeline).not.toContainText(copy.timeline.outcomeNotDue.replace('{day}', '28'))
    await expect(state).toHaveAttribute('data-work-state', 'outcome_recorded')
    await expect(timeline.locator('ol > li').first()).toContainText(day7)

    scenario = 'withdrawn'
    await page.getByRole('button', { name: copy.work.views.delivery, exact: true }).click()
    await page.getByText((lang === 'en' ? en : zh).changeSets.sme.manualPath, { exact: true }).click()
    await page.getByRole('button', { name: (lang === 'en' ? en : zh).delivery.refresh, exact: true }).click()
    await page.getByRole('button', { name: copy.work.views.overview, exact: true }).click()
    await expect(timeline).toContainText(copy.timeline.deliveryWithdrawn)
    await expect(timeline).toContainText(copy.timeline.deliverySelfReported)
    await expect(timeline).not.toContainText(day7)
    await expect(state).toHaveAttribute('data-work-state', 'approved')
    expect(errors).toEqual([])
  })
}
