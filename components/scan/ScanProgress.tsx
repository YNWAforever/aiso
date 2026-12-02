'use client'

import { useTranslations } from 'next-intl'
import { SCAN_CHECK_GROUPS } from '@/lib/result/scan-progress'

export default function ScanProgress() {
  const t = useTranslations('visuals')
  const names = useTranslations('checks')
  return (
    <details className="rounded-xl border border-border bg-neutral-1 px-4 text-sm" data-testid="scan-scope">
      <summary className="cursor-pointer py-3 font-medium">{t('scanTimeline.scope')}</summary>
      <ul className="grid gap-4 pb-4 sm:grid-cols-3">
        {SCAN_CHECK_GROUPS.map(({ bucket, checks }) => (
          <li key={bucket}>
            <p className="font-semibold">{t(`pillars.${bucket}`)} ({checks.length})</p>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {checks.map(check => <li key={check.key}>{names(check.key)}</li>)}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  )
}
