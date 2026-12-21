'use client'

import Link from 'next/link'
import { DataTable, type DataTableColumn } from '@/components/ui/data-table'
import { guidedMonthlyReportHref } from '@/lib/operating-loop/links'
import { needsAttention, type MonthCloseState, type QueueRow } from '@/lib/brand-month/queue-rules'

export type MonthQueueCopy = {
  title: string; brand: string; approvals: string; editsUnverified: string; sends: string; pulse: string; searchConsole: string; monthRecord: string
  overdue: string; notEnabled: string; notConnected: string; stale: string; recorded: string; notRecorded: string; none: string; allClear: string
  empty: string
  monthlyClose: string
  states: Record<MonthCloseState, string>
  actions: Record<MonthCloseState, string>
  /** Template with `{action}` and `{brand}` so a repeated action stays distinguishable to assistive tech. */
  actionLabel: string
}

/**
 * The cross-brand monthly close queue: brands with an operator move first, in
 * the order the store returned them; then the rest. Each row names the month's
 * close state and one next action that opens that brand's report, never a
 * chooser. The month record stays one link away on the brand name.
 */
export function MonthQueue({ lang, rows, copy, sendCap }: {
  lang: 'en' | 'zh-HK'; rows: QueueRow[]; copy: MonthQueueCopy; sendCap: number
}) {
  const number = new Intl.NumberFormat(lang)
  const day = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'Asia/Hong_Kong' })
  const ordered = [...rows.filter(needsAttention), ...rows.filter(row => !needsAttention(row))]
  const flag = (on: boolean, text: string) => <span className={on ? 'font-medium text-tone-warning-fg' : 'text-muted-foreground'}>{text}</span>
  // An empty account would otherwise show a table header above nothing at all.
  if (rows.length === 0) return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight">{copy.title}</h1>
      <p className="text-sm text-muted-foreground">{copy.empty}</p>
    </main>
  )
  const columns: DataTableColumn<QueueRow>[] = [
    { key: 'brand', header: copy.brand, value: row => row.brandName, cell: row => (
      <Link href={guidedMonthlyReportHref(lang, row.clientId, row.reportMonth)} className="font-medium underline-offset-2 hover:underline">
        {row.brandName}
      </Link>
    ) },
    { key: 'close', header: copy.monthlyClose, cell: row => {
      const action = copy.actions[row.monthlyClose]
      return <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{copy.states[row.monthlyClose]}</p>
        <Link
          href={guidedMonthlyReportHref(lang, row.clientId, row.reportMonth, { view: 'report' })}
          aria-label={copy.actionLabel.replace('{action}', action).replace('{brand}', row.brandName)}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4"
        >{action}</Link>
      </div>
    } },
    { key: 'approvals', header: copy.approvals, align: 'right', value: row => row.approvalsWaiting,
      cell: row => flag(row.approvalsWaiting > 0, number.format(row.approvalsWaiting)) },
    { key: 'edits', header: copy.editsUnverified, align: 'right', value: row => row.editsUnverified,
      cell: row => flag(row.editsUnverified > 0, number.format(row.editsUnverified)) },
    { key: 'sends', header: copy.sends, align: 'right', value: row => row.monthSends,
      cell: row => flag(row.nearCap, `${number.format(row.monthSends)} / ${number.format(sendCap)}`) },
    { key: 'pulse', header: copy.pulse, cell: row => row.activeQuestions === 0 ? flag(false, copy.notEnabled)
      : row.pulseOverdue ? flag(true, copy.overdue)
      : flag(false, row.lastPulseWeek ? day.format(new Date(`${row.lastPulseWeek}T00:00:00+08:00`)) : copy.none) },
    { key: 'searchConsole', header: copy.searchConsole, cell: row => row.searchConsole === 'not_connected' ? flag(false, copy.notConnected)
      : row.searchConsole === 'stale' ? flag(true, copy.stale)
      : flag(false, row.lastSync ? day.format(new Date(row.lastSync)) : copy.none) },
    { key: 'monthRecord', header: copy.monthRecord, cell: row => flag(row.snapshotsPending, row.snapshotsPending ? copy.notRecorded : copy.recorded) },
  ]
  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight">{copy.title}</h1>
      {!rows.some(needsAttention) ? <p role="status" className="text-sm text-muted-foreground">{copy.allClear}</p> : null}
      <DataTable singleTable caption={copy.title} rows={ordered} getRowId={row => row.clientId} columns={columns} />
    </main>
  )
}
