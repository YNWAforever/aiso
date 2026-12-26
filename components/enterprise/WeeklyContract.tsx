'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { contractBytes, inspectContract, template } from '@/lib/integrations/weekly-review/contract'

export function WeeklyContract() {
  const t = useTranslations('weeklyReview')
  const [result, setResult] = useState<ReturnType<typeof inspectContract>>()
  const selection = useRef(0)
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'weekly-review-offline-contract.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <details className="w-full border-t border-border text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('contractReview')}</summary>
    <p className="text-muted-foreground">{t('contractInfo')}</p>
    <div className="flex flex-wrap gap-3 py-2">
      <button type="button" onClick={download} className="min-h-11 font-semibold text-primary-accessible underline">{t('contractDownload')}</button>
      <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3 font-semibold focus-within:ring-2">
        {t('contractPick')}
        <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" accept="application/json,.json"
          onChange={async event => {
            const id = ++selection.current
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setResult(undefined)
            if (!file) return
            if (file.size > contractBytes) return setResult('size')
            try {
              const code = inspectContract(await file.text())
              if (selection.current === id) setResult(code)
            } catch { if (selection.current === id) setResult('invalid') }
          }} />
      </label>
    </div>
    {result && <p role="status" className={result === 'matched' ? 'text-tone-success-fg' : 'text-tone-warning-fg'}>
      {t('contractResult.' + result)}
    </p>}
  </details>
}
