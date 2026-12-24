import 'server-only'
import type { ProfileWithAccount } from '@/lib/types'
import { isFeatureEnabled } from '@/lib/flags'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { buildWorkspaceHome, type WorkspaceHome } from '@/lib/view-models/workspace-home'
import { buildTodayView } from '@/lib/view-models/today'
import { guidedTaskHref, toGuidedHref } from '@/lib/operating-loop/links'
import { isWeeklyDigestActionKind, type LifecycleLocale } from './contract'
import { isWeeklyHref } from './weekly-focus'
import { selectWeeklyNextMove, type WeeklyBrandAction, type WeeklyNextMoveCandidate } from './weekly-selection'
import type { LifecyclePreferencesView } from './habit-state'

export function weeklyHomeAction(home: WorkspaceHome, locale: LifecycleLocale): WeeklyBrandAction | null {
  const { action } = buildTodayView(home, { lang: locale })
  const brand = home.client.id
  if (action.kind === 'saved_work') {
    const task = home.savedWork?.data.find(item => item.status !== 'delivered')
    if (!task) return null
    const href = guidedTaskHref(locale, brand, task)
    return isWeeklyHref(href, locale, brand) ? { kind: 'review_work', href } : null
  }
  if (action.kind !== 'next' || !isWeeklyDigestActionKind(home.nextStep?.kind)) return null
  const href = toGuidedHref(locale, brand, action.href)
  return isWeeklyHref(href, locale, brand) ? { kind: home.nextStep.kind, href } : null
}

export async function currentWeeklyCandidate(
  profile: ProfileWithAccount, preferences: LifecyclePreferencesView, nowMs: number, selectedBrand?: string,
): Promise<WeeklyNextMoveCandidate | null> {
  if (!preferences.locale) return null
  const brands = await listOwnedBrands(profile.account_id)
  for (const [portfolioOrder, brand] of brands.entries()) {
    if (selectedBrand && brand.id !== selectedBrand) continue
    const owned = await loadOwnedWorkspace({
      profile, clientId: brand.id, withSavedWork: true, withActivation: isFeatureEnabled('pulse_first_answer'),
    })
    if (!owned || owned.client.status !== 'active' || owned.client.id !== brand.id) continue
    const home = buildWorkspaceHome(owned)
    if (home.dailyWork?.partialReads || home.activationGuidance?.status === 'unavailable'
      || [owned.scan, owned.setup, owned.maintenance, owned.monitoring, owned.savedWork].some(read => read?.status !== 'ok')) {
      throw new Error('WEEKLY_HOME_UNAVAILABLE')
    }
    const nextStep = weeklyHomeAction(home, preferences.locale)
    if (!nextStep) continue
    const { candidate } = selectWeeklyNextMove({
      nowMs,
      recipient: {
        accountId: profile.account_id, recipientProfileId: profile.id,
        active: true, suppressed: preferences.suppressed, preferences,
      },
      brands: [{ brandId: brand.id, brandName: brand.name, portfolioOrder, nextStep }],
    })
    if (candidate) return candidate
  }
  return null
}
