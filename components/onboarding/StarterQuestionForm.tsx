'use client'

import { useState } from 'react'
import { useFormStatus } from 'react-dom'
import { useTranslations } from 'next-intl'
import { PromptContextFields } from '@/components/pulse/PromptBankEditor'
import { Button } from '@/components/ui/button'
import { isPromptMarket, readPromptLanguage, type PromptContextDefaults } from '@/lib/prompts/context'

function QuestionFields({ defaults }: { defaults: PromptContextDefaults }) {
  const t = useTranslations('pulse.starter')
  const { pending } = useFormStatus()
  const [context, setContext] = useState<{ language: string; market: string | null }>({
    language: readPromptLanguage(defaults.language) ?? '', market: isPromptMarket(defaults.market) ? defaults.market : null,
  })
  return <fieldset disabled={pending} className="space-y-4">
    <PromptContextFields {...context} onChange={setContext} required />
    <Button type="submit" className="min-h-11">{pending ? t('starting') : t('start')}</Button>
  </fieldset>
}

export function StarterQuestionForm({ brand, defaults, action }: {
  brand: string; defaults: PromptContextDefaults; action: (form: FormData) => Promise<void>
}) {
  const t = useTranslations('pulse.starter')
  return <form action={action} className="mb-5 space-y-4 rounded-xl border border-border bg-card p-5">
    <h2 className="text-base font-semibold">{t('title', { brand })}</h2>
    <QuestionFields defaults={defaults} />
  </form>
}
