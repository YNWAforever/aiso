import { isValidElement, type ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ReportBuilder } from '@/components/reports/ReportBuilder'
import { sampleReportSnapshot } from '@/lib/reports/sample'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ report: vi.fn(), versions: vi.fn(), list: vi.fn() }))
const profile = { account_id: 'account-1', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub' } }
vi.mock('@/lib/auth', () => ({ requireAuth: async () => profile, getProfile: async () => profile }))
vi.mock('@/lib/reports/store', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/reports/store')>(),
  loadOwnedClientReport: h.report, listClientReportVersions: h.versions, listClientReports: h.list,
  loadOwnedReportClient: async () => ({ id: 'client-1', accountId: 'account-1' }),
}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key,
  getMessages: async ({ locale }: { locale: string }) => locale === 'en' ? en : zhHK,
}))
import { EditClientReportScreen as Page } from '@/components/workspace/EditClientReportScreen'

const report = { id: 'report-1', client_id: 'client-1', account_id: 'account-1', status: 'draft', latest_version_id: 'v1', published_version_id: null }
const snapshot = sampleReportSnapshot('zh-HK', { brand: 'Example', agency: 'Agency', summary: '保存的摘要', method: '掃描紀錄' })
const version = { id: 'v1', report_id: report.id, client_id: report.client_id, account_id: report.account_id,
  version_number: 1, source_scan_id: 'scan-1', snapshot, locale: snapshot.locale }
const params = Promise.resolve({ lang: 'en', clientId: report.client_id, reportId: report.id })
function builder(node: unknown): ReactElement<React.ComponentProps<typeof ReportBuilder>> | undefined {
  if (Array.isArray(node)) return node.map(builder).find(Boolean)
  if (!isValidElement<{ children?: unknown }>(node)) return
  return node.type === ReportBuilder ? node as ReactElement<React.ComponentProps<typeof ReportBuilder>> : builder(node.props.children)
}
beforeEach(() => {
  vi.clearAllMocks()
  h.report.mockResolvedValue(report)
  h.versions.mockResolvedValue([version])
  h.list.mockRejectedValue(new Error('Unrelated report listing unavailable'))
})
it('reopens the selected version and scan even when the brand-wide report list is unavailable', async () => {
  const editor = builder(await Page({ params }))
  expect(editor?.props).toMatchObject({ lang: 'en', scanId: 'scan-1', initialReport: { id: report.id, latestVersionNumber: 1 },
    initialReviewArtifact: { versionId: 'v1', versionNumber: 1, snapshot },
    previewMessages: { reports: zhHK.reports, checks: zhHK.checks, visuals: zhHK.visuals, reportPage: zhHK.reportPage },
  })
  expect(h.versions).toHaveBeenCalledTimes(1)
  expect(h.list).not.toHaveBeenCalled()
})
it('uses the exact version referenced by the report if another version arrives during the read', async () => {
  h.versions.mockResolvedValue([{ ...version, id: 'v2', version_number: 2, source_scan_id: 'scan-2' }, version])
  const editor = builder(await Page({ params }))
  expect(editor?.props.initialReport?.latestVersionNumber).toBe(1)
  expect(editor?.props.initialReviewArtifact?.versionId).toBe('v1')
  expect(editor?.props.scanId).toBe('scan-1')
})
it('rejects a saved snapshot whose language disagrees with its version', async () => {
  h.versions.mockResolvedValue([{ ...version, locale: 'en' }])
  await expect(Page({ params })).rejects.toThrow('NOT_FOUND')
})
