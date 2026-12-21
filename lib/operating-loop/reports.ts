import { isMonthKey, isOpaqueId, isUuid } from './links'

export type ReportType = 'scan' | 'monthly' | 'combined' | 'executive'
export const REPORT_TYPES: readonly ReportType[] = ['scan', 'monthly', 'combined', 'executive']

export interface ReportDraftInput {
  type: ReportType
  brandId: string
  period?: string
  scanId?: string
  title?: string
  sectionIds?: readonly string[]
}

export type ReportSectionKind =
  | 'summary' | 'visibility' | 'competitors' | 'observations'
  | 'actions' | 'delivery' | 'outcomes' | 'methodology' | 'custom'

export interface ReportSection {
  id: string
  kind: ReportSectionKind
  title: string
  /** Structured data from an authorised loader; never raw HTML from a client. */
  data?: unknown
  emptyState?: { title: string; body?: string }
}

export type ReportDocumentState = 'draft' | 'ready' | 'published' | 'shared' | 'approved' | 'revoked'

export interface ReportSectionOption {
  id: string
  kind: ReportSectionKind
  labelKey: string
}

export const REPORT_SECTION_OPTIONS: readonly ReportSectionOption[] = [
  { id: 'summary', kind: 'summary', labelKey: 'reports.sections.summary' },
  { id: 'visibility', kind: 'visibility', labelKey: 'reports.sections.visibility' },
  { id: 'competitors', kind: 'competitors', labelKey: 'reports.sections.competitors' },
  { id: 'actions', kind: 'actions', labelKey: 'reports.sections.actions' },
  { id: 'delivery', kind: 'delivery', labelKey: 'reports.sections.delivery' },
  { id: 'outcomes', kind: 'outcomes', labelKey: 'reports.sections.outcomes' },
  { id: 'methodology', kind: 'methodology', labelKey: 'reports.sections.methodology' },
]

export function defaultSectionIds(type: ReportType): string[] {
  switch (type) {
    case 'scan': return ['summary', 'actions', 'methodology']
    case 'monthly': return ['summary', 'visibility', 'delivery', 'outcomes', 'methodology']
    case 'combined': return ['summary', 'visibility', 'competitors', 'actions', 'methodology']
    case 'executive': return ['summary', 'visibility', 'actions', 'delivery', 'outcomes', 'methodology']
  }
}

export function readReportType(value: unknown): ReportType | undefined {
  return typeof value === 'string' && (REPORT_TYPES as readonly string[]).includes(value) ? value as ReportType : undefined
}

export type ReportDraftValidation =
  | { ok: true; value: ReportDraftInput }
  | { ok: false; error: 'type' | 'brand' | 'scan' | 'period' }

export function validateReportDraftInput(input: ReportDraftInput): ReportDraftValidation {
  if (!REPORT_TYPES.includes(input.type)) return { ok: false, error: 'type' }
  if (!isUuid(input.brandId)) return { ok: false, error: 'brand' }
  if (input.type === 'monthly' && input.period !== undefined && !isMonthKey(input.period)) return { ok: false, error: 'period' }
  if (input.type === 'scan' && input.scanId !== undefined && !isOpaqueId(input.scanId)) return { ok: false, error: 'scan' }
  if (input.period !== undefined && !isMonthKey(input.period)) return { ok: false, error: 'period' }
  const sectionIds = input.sectionIds?.filter(id => REPORT_SECTION_OPTIONS.some(option => option.id === id))
  return {
    ok: true,
    value: {
      type: input.type,
      brandId: input.brandId,
      ...(input.period ? { period: input.period } : {}),
      ...(input.scanId ? { scanId: input.scanId } : {}),
      ...(input.title?.trim() ? { title: input.title.trim().slice(0, 160) } : {}),
      sectionIds: sectionIds?.length ? sectionIds : defaultSectionIds(input.type),
    },
  }
}

export interface ReportLibraryRow {
  id: string
  kind: 'scan' | 'monthly'
  title: string
  brandId: string
  brandName: string
  period?: string
  state: 'draft' | 'published' | 'revoked' | 'ready'
  href: string
}
