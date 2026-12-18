export const PLAN_IDS = ['free', 'basic', 'pro', 'enterprise', 'partner'] as const
export const CHECKOUT_PLAN_IDS = ['basic', 'pro', 'enterprise'] as const

export type PlanId = (typeof PLAN_IDS)[number]
export type CheckoutPlanId = (typeof CHECKOUT_PLAN_IDS)[number]
export type ReleaseState = 'available' | 'planned' | 'custom' | 'unavailable'
export type CompetitorMode = 'none' | 'summary' | 'full'
export type ReportBranding = 'none' | 'fimmick' | 'white-label'
export type SupportLevel = 'standard' | 'priority' | 'contractual'
export type MonitoringCadence = 'manual' | 'weekly'
export type ExportFormat = 'csv' | 'pdf' | 'api'
export type StripePriceMap = Record<CheckoutPlanId, string>

export interface PlanFeatures {
  plan: PlanId
  platform_access: string[]
  agent_recs: boolean
  agent_progress: boolean
  agent_competitors: boolean
  alerts: boolean
  csv_export: boolean
  max_brands: number
  history_weeks: number
  edit_prompts: boolean
  local_trust_roi: boolean
  local_trust_competitors: boolean
  local_trust_export: boolean
  client_reports_online: boolean
  /** Google Search Console connector (Phase 2). Runtime entitlement only. */
  search_console: boolean
  /** Site-edit hand-off to the developer (S8, Q6): sending an approved edit. Runtime entitlement only. */
  site_edit: boolean
  /** Citation outreach targets: buying questions, page checks and the targets tab. Runtime entitlement only. */
  citation_outreach: boolean
  outcome_integrations: boolean
  closed_loop_visibility: boolean
  white_label_portals: boolean
  scheduled_reports: boolean
  public_api: boolean
  webhooks: boolean
  enterprise_workflows: boolean
  multi_market_benchmarks: boolean
  custom_adapters: boolean
}

/**
 * Marketing release state — what the pricing page is allowed to claim.
 *
 * Read only by app/[lang]/(marketing)/pricing/page.tsx. **Never gate a route on this.**
 * Runtime entitlement is PlanFeatures via resolveCommercialEntitlement(); a
 * feature can be entitled on a plan and still be 'planned' here because it has
 * not shipped. `sovAlerts` is deliberately not named `alerts`, so it cannot be
 * mistaken for the `features.alerts` entitlement flag.
 */
export interface PlanReleaseState {
  monitoring: ReleaseState
  competitorSummary: ReleaseState
  clientReports: ReleaseState
  promptBank: ReleaseState
  sovAlerts: ReleaseState
  whiteLabelPdf: ReleaseState
  publicApi: ReleaseState
  customPlatforms: ReleaseState
  dedicatedSuccess: ReleaseState
}

export interface PlanDefinition {
  id: PlanId
  checkout: boolean
  monthlyPriceUsd: number
  maxBrands: number
  historyWeeks: number | null
  monthlyScanLimit: number | null
  monitoringCadence: MonitoringCadence
  competitorMode: CompetitorMode
  reportBranding: ReportBranding
  exportFormats: readonly ExportFormat[]
  supportLevel: SupportLevel
  release: PlanReleaseState
  features: PlanFeatures
}

const unavailableRelease: PlanReleaseState = {
  monitoring: 'unavailable',
  competitorSummary: 'unavailable',
  clientReports: 'unavailable',
  promptBank: 'unavailable',
  sovAlerts: 'unavailable',
  whiteLabelPdf: 'unavailable',
  publicApi: 'unavailable',
  customPlatforms: 'unavailable',
  dedicatedSuccess: 'unavailable',
}

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free', checkout: false, monthlyPriceUsd: 0,
    maxBrands: 1, historyWeeks: 0, monthlyScanLimit: 0,
    monitoringCadence: 'manual', competitorMode: 'none', reportBranding: 'none',
    exportFormats: [], supportLevel: 'standard', release: unavailableRelease,
    features: {
      plan: 'free', platform_access: [],
      agent_recs: false, agent_progress: false, agent_competitors: false,
      alerts: false, csv_export: false, max_brands: 1, history_weeks: 0,
      edit_prompts: false, local_trust_roi: false,
      local_trust_competitors: false, local_trust_export: false, client_reports_online: false,
      search_console: false,
      site_edit: false,
      citation_outreach: false,
      outcome_integrations: false,
      closed_loop_visibility: false,
      white_label_portals: false,
      scheduled_reports: false,
      public_api: false,
      webhooks: false,
      enterprise_workflows: false,
      multi_market_benchmarks: false,
      custom_adapters: false,
    },
  },
  basic: {
    id: 'basic', checkout: true, monthlyPriceUsd: 199,
    maxBrands: 1, historyWeeks: 4, monthlyScanLimit: 3,
    monitoringCadence: 'manual', competitorMode: 'none', reportBranding: 'none',
    exportFormats: [], supportLevel: 'standard', release: unavailableRelease,
    features: {
      plan: 'basic', platform_access: ['gemini'],
      agent_recs: true, agent_progress: false, agent_competitors: false,
      alerts: false, csv_export: false, max_brands: 1, history_weeks: 4,
      edit_prompts: false, local_trust_roi: false,
      local_trust_competitors: false, local_trust_export: false, client_reports_online: false,
      search_console: false,
      site_edit: false,
      citation_outreach: false,
      outcome_integrations: false,
      closed_loop_visibility: false,
      white_label_portals: false,
      scheduled_reports: false,
      public_api: false,
      webhooks: false,
      enterprise_workflows: false,
      multi_market_benchmarks: false,
      custom_adapters: false,
    },
  },
  pro: {
    id: 'pro', checkout: true, monthlyPriceUsd: 599,
    maxBrands: 3, historyWeeks: 26, monthlyScanLimit: null,
    monitoringCadence: 'weekly', competitorMode: 'summary', reportBranding: 'fimmick',
    exportFormats: [], supportLevel: 'standard',
    release: {
      ...unavailableRelease,
      monitoring: 'available', competitorSummary: 'available', clientReports: 'available',
      // promptBank shipped: the four routes are live and the editor is reachable
      // at /{lang}/dashboard/{clientId}/prompts. sovAlerts shipped once
      // evaluate-alerts got a GET handler and a weekly cron in vercel.json — a
      // test guards that pairing, so pulling the cron while this still says
      // available should turn it red.
      promptBank: 'available', sovAlerts: 'available',
    },
    features: {
      plan: 'pro',
      platform_access: ['gemini', 'gpt4o', 'claude', 'perplexity-s', 'google-aio'],
      agent_recs: true, agent_progress: true, agent_competitors: false,
      alerts: true, csv_export: false, max_brands: 3, history_weeks: 26,
      edit_prompts: true, local_trust_roi: true,
      local_trust_competitors: false, local_trust_export: false, client_reports_online: true,
      search_console: true,
      site_edit: true,
      citation_outreach: true,
      outcome_integrations: true,
      closed_loop_visibility: true,
      white_label_portals: false,
      scheduled_reports: false,
      public_api: false,
      webhooks: false,
      enterprise_workflows: false,
      multi_market_benchmarks: false,
      custom_adapters: false,
    },
  },
  enterprise: {
    id: 'enterprise', checkout: true, monthlyPriceUsd: 999,
    maxBrands: 10, historyWeeks: null, monthlyScanLimit: null,
    monitoringCadence: 'weekly', competitorMode: 'full', reportBranding: 'fimmick',
    exportFormats: ['csv'], supportLevel: 'priority',
    release: {
      monitoring: 'available', competitorSummary: 'available', clientReports: 'available',
      promptBank: 'available', sovAlerts: 'available',
      whiteLabelPdf: 'planned', publicApi: 'custom', customPlatforms: 'custom',
      dedicatedSuccess: 'custom',
    },
    features: {
      plan: 'enterprise',
      platform_access: ['gemini', 'gpt4o', 'claude', 'perplexity-s', 'google-aio'],
      agent_recs: true, agent_progress: true, agent_competitors: true,
      alerts: true, csv_export: true, max_brands: 10, history_weeks: 999,
      edit_prompts: true, local_trust_roi: true,
      local_trust_competitors: true, local_trust_export: true, client_reports_online: true,
      search_console: true,
      site_edit: true,
      citation_outreach: true,
      outcome_integrations: true,
      closed_loop_visibility: true,
      white_label_portals: true,
      scheduled_reports: true,
      public_api: true,
      webhooks: true,
      enterprise_workflows: true,
      multi_market_benchmarks: true,
      custom_adapters: true,
    },
  },
  /**
   * Companion/partner comp: every Enterprise capability at no charge, with a
   * 20-brand ceiling. `checkout: false` keeps it off the public pricing page —
   * it is granted as an admin override (`override_plan = 'partner'`), never
   * bought, so there is no Stripe price for it.
   */
  partner: {
    id: 'partner', checkout: false, monthlyPriceUsd: 0,
    maxBrands: 20, historyWeeks: null, monthlyScanLimit: null,
    monitoringCadence: 'weekly', competitorMode: 'full', reportBranding: 'fimmick',
    exportFormats: ['csv'], supportLevel: 'priority',
    release: {
      monitoring: 'available', competitorSummary: 'available', clientReports: 'available',
      promptBank: 'available', sovAlerts: 'available',
      whiteLabelPdf: 'planned', publicApi: 'custom', customPlatforms: 'custom',
      dedicatedSuccess: 'custom',
    },
    features: {
      plan: 'partner',
      platform_access: ['gemini', 'gpt4o', 'claude', 'perplexity-s', 'google-aio'],
      agent_recs: true, agent_progress: true, agent_competitors: true,
      alerts: true, csv_export: true, max_brands: 20, history_weeks: 999,
      edit_prompts: true, local_trust_roi: true,
      local_trust_competitors: true, local_trust_export: true, client_reports_online: true,
      search_console: true,
      site_edit: true,
      citation_outreach: true,
      outcome_integrations: true,
      closed_loop_visibility: true,
      white_label_portals: true,
      scheduled_reports: true,
      public_api: true,
      webhooks: true,
      enterprise_workflows: true,
      multi_market_benchmarks: true,
      custom_adapters: true,
    },
  },
}

export function getPlanDefinition(value: unknown): PlanDefinition {
  return typeof value === 'string' && PLAN_IDS.includes(value as PlanId)
    ? PLAN_CATALOG[value as PlanId]!
    : PLAN_CATALOG.free
}

export function getCheckoutPlanId(value: unknown): CheckoutPlanId | null {
  return typeof value === 'string' && CHECKOUT_PLAN_IDS.includes(value as CheckoutPlanId)
    ? value as CheckoutPlanId
    : null
}

export type PricingAllowanceMessageKey =
  | 'allowance_scans_monthly'
  | 'allowance_scans_fair_use'
  | 'allowance_brands'
  | 'allowance_history_weeks'
  | 'allowance_history_lifetime'

export type PricingAllowanceFormatter = (
  key: PricingAllowanceMessageKey,
  values?: Record<string, number>,
) => string

export interface PricingAllowanceProjection {
  scans: string
  brands: string
  history: string
}

export function buildPricingAllowanceProjection(
  plan: CheckoutPlanId,
  format: PricingAllowanceFormatter,
): PricingAllowanceProjection {
  const definition = PLAN_CATALOG[plan]
  return {
    scans: definition.monthlyScanLimit === null
      ? format('allowance_scans_fair_use')
      : format('allowance_scans_monthly', { count: definition.monthlyScanLimit }),
    brands: format('allowance_brands', { count: definition.maxBrands }),
    history: definition.historyWeeks === null
      ? format('allowance_history_lifetime')
      : format('allowance_history_weeks', { count: definition.historyWeeks }),
  }
}

export function getPlanFromStripePrice(
  priceId: string,
  prices: StripePriceMap,
): CheckoutPlanId | null {
  if (!priceId) return null
  const matches = CHECKOUT_PLAN_IDS.filter(plan => prices[plan] === priceId)
  return matches.length === 1 ? matches[0]! : null
}
