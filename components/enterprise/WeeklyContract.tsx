'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { contractBytes, inspectContract, template } from '@/lib/integrations/weekly-review/contract'
import { exampleReplay, replayTranscript } from '@/lib/integrations/weekly-review/replay'

function FileCheck({ replay }: { replay: boolean }) {
  const t = useTranslations('weeklyReview')
  const [result, setResult] = useState<ReturnType<typeof inspectContract> | ReturnType<typeof replayTranscript>>()
  const selection = useRef(0)
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(replay ? exampleReplay : template, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = replay ? 'weekly-review-offline-replay.json' : 'weekly-review-offline-contract.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <details className="w-full border-t border-border text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t(replay ? 'replayTitle' : 'contractReview')}</summary>
    <p className="text-muted-foreground">{t(replay ? 'replayInfo' : 'contractInfo')}</p>
    <div className="flex flex-wrap gap-3 py-2">
      <button type="button" onClick={download} className="min-h-11 font-semibold text-primary-accessible underline">{t(replay ? 'replayDownload' : 'contractDownload')}</button>
      <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3 font-semibold focus-within:ring-2">
        {t(replay ? 'replayPick' : 'contractPick')}
        <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" accept="application/json,.json"
          onChange={async event => {
            const id = ++selection.current
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setResult(undefined)
            if (!file) return
            if (file.size > contractBytes) return setResult('size')
            try {
              const code = (replay ? replayTranscript : inspectContract)(await file.text())
              if (selection.current === id) setResult(code)
            } catch { if (selection.current === id) setResult('invalid') }
          }} />
      </label>
    </div>
    {result && <p role="status" className={result === 'matched' ? 'text-tone-success-fg' : 'text-tone-warning-fg'}>
      {t((replay ? 'replayResult.' : 'contractResult.') + result)}
    </p>}
  </details>
}

export function WeeklyContract() {
  return <><FileCheck replay={false} /><FileCheck replay /></>
}
