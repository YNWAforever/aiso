import type { ReportStatus } from './types'

export type ReportDisplayStatus = ReportStatus | 'published_with_changes'

export function reportDisplayStatus(report: {
  status: ReportStatus
  latestVersionNumber: number | null
  publishedVersionNumber: number | null
}): ReportDisplayStatus {
  if (report.status === 'published' && report.latestVersionNumber !== report.publishedVersionNumber) {
    return 'published_with_changes'
  }
  return report.status
}
