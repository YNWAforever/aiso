'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Connection } from '@/lib/integrations/weekly-review/types'
import { contractBytes, inspectContract, template } from '@/lib/integrations/weekly-review/contract'
import { exampleReplay, exampleSuite, inspectSuite, replayTranscript, suiteBytes } from '@/lib/integrations/weekly-review/replay'

function downloadJson(value: object, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ReadinessReceipt({ check }: { check: NonNullable<Connection['diagnostic']> }) {
  const t = useTranslations('weeklyReview')
  if (!check.matches || check.recoveryPassed === null) return null
  const receipt = {
    format:'weekly-readiness.v1', mode:'offline', liveVerified:false, externalSpend:0,
    protocol:check.protocol, checkedAt:check.checkedAt, status:check.status,
    actions:{ passed:check.passed, total:check.total }, guards:{ passed:check.guards,total:3 },
    recovery:{ passed:check.recoveryPassed,total:check.recoveryTotal },
  }
  return <button type="button" className="min-h-11 text-sm font-semibold text-primary-accessible underline"
    onClick={() => downloadJson(receipt,'weekly-readiness.json')}>{t('readinessReceipt')}</button>
}

function OfflineSuite() {
  const t = useTranslations('weeklyReview')
  const [report, setReport] = useState<ReturnType<typeof inspectSuite>>()
  const selection = useRef(0)
  return <details data-testid="weekly-suite" className="w-full border-t border-border text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('suiteTitle')}</summary>
    <p className="text-muted-foreground">{t('suiteHelp')}</p>
    <div className="flex flex-wrap items-center gap-3 py-2">
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={() => downloadJson(exampleSuite, 'weekly-offline-suite.json')}>{t('suiteExample')}</button>
      <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3 font-semibold focus-within:ring-2">
        {t('suiteFile')}
        <input type="file" accept="application/json,.json" className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={async event => {
            const id = ++selection.current
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setReport(undefined)
            if (!file) return
            if (file.size > suiteBytes) return setReport(null)
            try {
              const result = inspectSuite(await file.text())
              if (selection.current === id) setReport(result)
            } catch { if (selection.current === id) setReport(null) }
          }} />
      </label>
    </div>
    {report === null && <p role="alert" className="text-tone-warning-fg">{t('suiteInvalid')}</p>}
    {report && <div className="rounded-xl bg-muted/60 p-4">
      <p role="status" className="font-semibold">{t(report.passed ? 'suitePass' : 'suiteFail')}</p>
      <ul className="my-2 divide-y divide-border">
        {report.checks.map(check => <li key={check.name} className="flex flex-wrap justify-between gap-2 py-2">
          <span>{t('workAction.' + check.name)}</span>
          <strong className={check.verdict === 'matched' ? 'text-tone-success-fg' : 'text-tone-warning-fg'}>
            {check.verdict === 'matched' ? t('suiteMatched') : t('replayResult.' + check.verdict)}
          </strong>
        </li>)}
      </ul>
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={() => downloadJson(report, 'weekly-offline-receipt.json')}>{t('suiteReceipt')}</button>
    </div>}
  </details>
}

function FileCheck({ replay }: { replay: boolean }) {
  const t = useTranslations('weeklyReview')
  const [result, setResult] = useState<ReturnType<typeof inspectContract> | ReturnType<typeof replayTranscript>>()
  const selection = useRef(0)
  function download() {
    downloadJson(replay ? exampleReplay : template, replay ? 'weekly-review-offline-replay.json' : 'weekly-review-offline-contract.json')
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
  return <><FileCheck replay={false} /><FileCheck replay /><OfflineSuite /></>
}
