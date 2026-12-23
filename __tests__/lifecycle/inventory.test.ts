import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LIFECYCLE_GAPS,
  LIFECYCLE_INVENTORY,
  formatLifecycleInventory,
  lifecycleInventorySnapshot,
} from '@/lib/lifecycle/inventory'

const EXPECTED_INVENTORY_IDS = [
  'auth_sign_in', 'member_invitation', 'sov_alert_email', 'sov_alert_in_app',
  'outcome_regression_in_app', 'trial_email', 'enterprise_report_email', 'monthly_review_link',
]
const EXPECTED_GAP_IDS = [
  'no_lifecycle_sender', 'no_unified_preferences', 'no_lifecycle_ledger', 'mixed_locale_support',
  'no_quiet_hours_or_suppression', 'no_lifecycle_measurement', 'pulse_paused', 'manual_monthly_review',
]

describe('Phase 10 lifecycle inventory', () => {
  it('catalogues every existing channel and gap exactly once', () => {
    expect(LIFECYCLE_INVENTORY.map(entry => entry.id)).toEqual(EXPECTED_INVENTORY_IDS)
    expect(new Set(LIFECYCLE_INVENTORY.map(entry => entry.id)).size).toBe(EXPECTED_INVENTORY_IDS.length)
    expect(LIFECYCLE_GAPS.map(gap => gap.id)).toEqual(EXPECTED_GAP_IDS)
    expect(LIFECYCLE_INVENTORY.some(entry => entry.localeSupport === 'bilingual')).toBe(true)
    expect(LIFECYCLE_INVENTORY.some(entry => entry.localeSupport === 'english_only')).toBe(true)
    for (const entry of LIFECYCLE_INVENTORY) {
      for (const file of entry.files) expect(existsSync(resolve(process.cwd(), file)), `${entry.id}: ${file}`).toBe(true)
    }
  })

  it('snapshots default-off production state and never reports a sender', () => {
    const snapshot = lifecycleInventorySnapshot({})
    expect(snapshot).toMatchObject({
      schemaVersion: 1,
      phase: 10,
      stage: '10.0',
      ruleVersion: '2026-12-23.v1',
      readOnly: true,
      emailFlag: 'FEATURE_LIFECYCLE_EMAIL',
      emailMasterEnabled: false,
      senderImplemented: false,
      touchpoints: ['weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge'],
      copyLocales: ['en', 'zh-HK'],
      sendWindow: { timeZone: 'Asia/Hong_Kong', start: '08:00', end: '20:00' },
      preferencesHref: { en: '/en/dashboard/settings', 'zh-HK': '/zh-HK/dashboard/settings' },
    })
    expect(snapshot.defaultPreferences).toEqual({
      emailEnabled: false, weeklyNextMove: false, monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: null,
    })
    expect(snapshot.inventory).toHaveLength(8)
    expect(snapshot.gaps).toHaveLength(8)
    expect(lifecycleInventorySnapshot({ FEATURE_LIFECYCLE_EMAIL: '1' })).toMatchObject({
      emailMasterEnabled: true, senderImplemented: false,
    })
    expect(formatLifecycleInventory(snapshot)).toContain('disabled (default)')
    expect(formatLifecycleInventory(snapshot)).toContain('Lifecycle sender implemented: no')
  })

  it('contains no sender, provider, database or network import in pure lifecycle code', () => {
    const files = [
      'lib/lifecycle/contract.ts',
      'lib/lifecycle/copy.ts',
      'lib/lifecycle/inventory.ts',
      'lib/lifecycle/in-app.ts',
      'lib/lifecycle/weekly-selection.ts',
      'lib/lifecycle/weekly-dry-run.ts',
      'lib/lifecycle/habit-state.ts',
      'scripts/lifecycle/phase10-inventory.ts',
      'scripts/lifecycle/phase11-weekly-dry-run.ts',
    ]
    expect(files.length).toBeGreaterThanOrEqual(9)
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).not.toMatch(/from\s+['"]resend['"]|from\s+['"]@\/lib\/resend['"]|require\(['"]resend['"]\)/)
      expect(source, file).not.toMatch(/from\s+['"]@\/lib\/db['"]|\.fetch\(|(^|[^.\w])fetch\s*\(|navigator\.sendBeacon/i)
    }
  })
})
