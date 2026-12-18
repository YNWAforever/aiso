'use client'

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { studioTaskHref } from '@/lib/conversation-studio/task-handoff'
import type { StudioHomeTemplate } from '@/lib/conversation-studio/home'

/**
 * The Today composer: one question, one button. It never writes by itself — it
 * opens Chat with the question filled in, so the save/quota behaviour stays the
 * conversation's existing one.
 */
export function TodayAsk({ lang, clientId, label, placeholder, cta, hint, task = null }: {
  lang: string
  clientId: string
  label: string
  placeholder: string
  cta: string
  hint: string
  task?: StudioHomeTemplate | null
}) {
  const [value, setValue] = useState('')
  const router = useRouter()
  const hintId = useId()
  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        const question = value.trim()
        if (!question) return
        router.push(studioTaskHref({ lang, clientId, task, ask: question }))
      }}
      className="rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6"
    >
      <label htmlFor="today-ask" className="block text-sm font-semibold text-foreground">{label}</label>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <textarea
          id="today-ask"
          name="ask"
          rows={2}
          maxLength={1000}
          value={value}
          onChange={event => setValue(event.target.value)}
          placeholder={placeholder}
          aria-describedby={hintId}
          className="min-h-11 w-full flex-1 resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        />
        <button
          type="submit"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card px-5 text-sm font-semibold text-foreground shadow-e1 transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
          disabled={value.trim().length === 0}
        >
          {cta}
        </button>
      </div>
      <p id={hintId} className="sr-only">{hint}</p>
    </form>
  )
}
