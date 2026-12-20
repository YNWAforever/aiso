/**
 * Committed inventory of every customer, public, internal and operator
 * `page.tsx` under `app/[lang]` and `app/admin`.
 *
 * - public:     unauthenticated or acquisition routes kept on their own URL
 * - canonical:  customer-facing destination that renders directly and never
 *               redirects to another page
 * - redirect:   permanent thin legacy adapter (see `server-redirect.ts`); its
 *               `target` must resolve to a `canonical` entry in one hop
 * - internal:   development or QA surfaces outside customer navigation
 * - operator:   separate admin console, not part of customer navigation
 *
 * The route-map document published in Phase 4.4 is generated from this data.
 */
export type RouteDisposition = 'canonical' | 'redirect' | 'public' | 'internal' | 'operator'

export interface RouteManifestEntry {
  /** POSIX path relative to the repository root. */
  file: string
  disposition: RouteDisposition
  /** Route pattern of the canonical destination (required for `redirect`). */
  target?: string
  note?: string
}

export const ROUTE_DISPOSITIONS: readonly RouteDisposition[] = [
  'canonical', 'redirect', 'public', 'internal', 'operator',
]

export const ROUTE_MANIFEST: readonly RouteManifestEntry[] = [
  // Marketing and acquisition
  { file: 'app/[lang]/(marketing)/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/scan/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/pricing/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/sample-report/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/how-it-works/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/resources/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/contact/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/security/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/trust/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/integrations/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/methodology/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/site-health/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/search-intelligence/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/demand-intelligence/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/brand-product-discovery/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/ai-visibility/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/action-studio/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/governed-agents/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/platform/proof/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/solutions/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/solutions/sme/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/solutions/agencies/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/solutions/enterprise/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/(marketing)/solutions/regulated-industries/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/guides/outcomes/page.tsx', disposition: 'public' },

  // Authentication, setup and shared public surfaces
  { file: 'app/[lang]/auth/login/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/auth/complete/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/auth/google/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/auth/logout/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/onboarding/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/result/[id]/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/r/[slug]/page.tsx', disposition: 'public' },
  { file: 'app/[lang]/portal/[slug]/page.tsx', disposition: 'public' },

  // Account and canonical brand workspace
  { file: 'app/[lang]/dashboard/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/settings/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/billing/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/page.tsx', disposition: 'canonical', note: 'Brand Home and ?view=roi; legacy ?step= redirects' },
  { file: 'app/[lang]/dashboard/[clientId]/entities/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/sources/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/assets/page.tsx', disposition: 'canonical' },

  // Monitor destination
  { file: 'app/[lang]/dashboard/[clientId]/monitor/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/monitor/answers/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/monitor/competitors/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/monitor/questions/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/monitor/citations/page.tsx', disposition: 'canonical' },

  // Actions destination
  { file: 'app/[lang]/dashboard/[clientId]/actions/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/actions/[workItemId]/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/actions/scan/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/actions/scans/[scanId]/page.tsx', disposition: 'canonical' },

  // Assistant destination
  { file: 'app/[lang]/dashboard/[clientId]/assistant/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/assistant/connections/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/[clientId]/assistant/improvements/page.tsx', disposition: 'canonical' },

  // Account-level Reports destination
  { file: 'app/[lang]/dashboard/reports/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/reports/new/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/reports/[reportId]/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/reports/combined/[clientId]/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/reports/executive/[clientId]/page.tsx', disposition: 'canonical' },
  { file: 'app/[lang]/dashboard/reports/monthly/[clientId]/page.tsx', disposition: 'canonical' },

  // Redirect-only legacy brand destinations
  { file: 'app/[lang]/dashboard/[clientId]/observations/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/monitor/answers' },
  { file: 'app/[lang]/dashboard/[clientId]/competitors/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/monitor/competitors' },
  { file: 'app/[lang]/dashboard/[clientId]/prompts/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/monitor/questions' },
  { file: 'app/[lang]/dashboard/[clientId]/citations/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/monitor/citations' },
  { file: 'app/[lang]/dashboard/[clientId]/opportunities/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions' },
  { file: 'app/[lang]/dashboard/[clientId]/tasks/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions' },
  { file: 'app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions/[workItemId]' },
  { file: 'app/[lang]/dashboard/[clientId]/result/[scanId]/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions/scans/[scanId]' },
  { file: 'app/[lang]/dashboard/[clientId]/visibility/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions' },
  { file: 'app/[lang]/dashboard/[clientId]/outcomes/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/actions' },
  { file: 'app/[lang]/dashboard/[clientId]/reports/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports' },
  { file: 'app/[lang]/dashboard/[clientId]/reports/new/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/new' },
  { file: 'app/[lang]/dashboard/[clientId]/reports/[reportId]/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/[reportId]' },
  { file: 'app/[lang]/dashboard/[clientId]/month/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/monthly/[clientId]' },
  { file: 'app/[lang]/dashboard/[clientId]/month/report/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/monthly/[clientId]' },
  { file: 'app/[lang]/dashboard/[clientId]/enterprise/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/executive/[clientId]' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/overview/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/threads/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/weekly/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/documents/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/tools/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/connections/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant/connections' },
  { file: 'app/[lang]/dashboard/[clientId]/studio/improvements/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/assistant/improvements' },
  { file: 'app/[lang]/dashboard/this-month/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports' },
  { file: 'app/[lang]/pulse/[clientId]/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/[clientId]/monitor' },
  { file: 'app/[lang]/report/[clientId]/combined/page.tsx', disposition: 'redirect', target: '/[lang]/dashboard/reports/combined/[clientId]' },

  // Development, QA and operator console
  { file: 'app/[lang]/dev/design-system/page.tsx', disposition: 'internal' },
  { file: 'app/[lang]/audit-fixture-error/page.tsx', disposition: 'internal' },
  { file: 'app/[lang]/admin/authority/page.tsx', disposition: 'operator' },
  { file: 'app/admin/page.tsx', disposition: 'operator' },
  { file: 'app/admin/accounts/[accountId]/approvers/page.tsx', disposition: 'operator' },
  { file: 'app/admin/billing/page.tsx', disposition: 'operator' },
]

/** Converts a manifest file path into its Next.js route pattern. */
export function routePatternOf(file: string): string {
  const withoutApp = file.replace(/^app/, '').replace(/\/page\.tsx$/, '')
  const withoutGroups = withoutApp.replace(/\/\([^/]+\)/g, '')
  return withoutGroups || '/'
}

export function routeEntryOf(file: string): RouteManifestEntry | undefined {
  return ROUTE_MANIFEST.find(entry => entry.file === file)
}
