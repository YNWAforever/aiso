'use client'
import { useEffect, useRef, useState } from 'react'
import type en from '@/messages/en.json'
import { observationsHref } from '@/lib/observations/links'
import type { NameSuggestion } from '@/lib/entities/name-suggestions'
import { brandNameKey, MAX_BRAND_ALIASES } from '@/lib/entities/schema'
import { Button } from '@/components/ui/button'

export type MentionReviewCopy = typeof en.mentionReview & {relationships: Record<NameSuggestion['relationship'],string>}

type Suggestion = NameSuggestion & {
  matchingIds: string[]
  sourceUrl: string | null
  observation: string | null
  collision: boolean
}
type Preview = {
  runId: string | null
  runs: { id: string; week: string; purpose: string }[]
  affected: string[]
  revision: number
  mentioned: number
}
export function MentionReview({
  clientId,
  lang,
  copy,
  revision,
  dirty,
  editorLocked,
  displayName,
  aliases,
  onAdd,
}: {
  clientId: string
  lang: string
  copy: MentionReviewCopy
  revision: number
  dirty: boolean
  editorLocked: boolean
  displayName: string
  aliases: string[]
  onAdd: (names: string[]) => void
}) {
  const [preview, setPreview] = useState<Preview | null>(null),
    [suggestions, setSuggestions] = useState<Suggestion[] | null>(null),
    [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const endpoint = `/api/dashboard/clients/${clientId}/mention-review`
  async function execute(action: 'preview' | 'suggest' | 'recheck', runId = preview?.runId ?? null) {
    if (active.current || editorLocked) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setNotice('')
    async function request(body?: Record<string, unknown>) {
      const response = await fetch(endpoint + (runId ? '?run=' + encodeURIComponent(runId) : ''), {
        signal: controller.signal,
        cache: 'no-store',
        ...(body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...body, runId }),
            }
          : {}),
      })
      if (!response.ok)
        throw Error(
          response.status === 429 ? copy.limit : response.status === 409 ? copy.conflict : copy.error,
        )
      return response.json()
    }
    try {
      if (action === 'preview') {
        setSuggestions(null)
        setSelected([])
        setPreview(await request())
      }
      if (action === 'suggest') {
        if (!preview) {
          const latest: Preview = await request()
          runId = latest.runId
          setPreview(latest)
        }
        setSelected([])
        setSuggestions(null)
        setSuggestions((await request({ action: 'suggest', lang })).suggestions)
      }
      if (action === 'recheck' && preview && !dirty && preview.revision === revision) {
        let unresolved = 0
        for (const [index, observation] of preview.affected.entries()) {
          setNotice(`${copy.progress} ${index + 1} / ${preview.affected.length}`)
          const status = await request({ action: 'reassess', observation, revision })
          if (status.result === 'alreadyRequested' || status.result === 'uncertain') unresolved++
        }
        const next: Preview = await request()
        setPreview(next)
        setNotice(
          `${copy.confirmed} ${preview.mentioned} → ${next.mentioned}${unresolved ? ` · ${copy.unresolved} ${unresolved}` : ''}`,
        )
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : copy.error)
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const known = new Set([displayName, ...aliases].map(brandNameKey))
  const available = suggestions?.filter(s => !known.has(brandNameKey(s.name)))
  const picked = available?.filter(s => selected.includes(s.name)) ?? []
  const remaining = Math.max(0, MAX_BRAND_ALIASES - aliases.length)
  const locked = busy || editorLocked
  const button = { type: 'button' as const, variant: 'outline' as const, disabled: locked }
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-busy={busy}>
      <h3 className="font-semibold">{copy.title}</h3>
      <Button {...button} onClick={() => void execute('preview')}>
        {copy.preview}
      </Button>
      {!preview && (
        <Button {...button} onClick={() => void execute('suggest')}>
          {copy.suggest}
        </Button>
      )}
      {preview && (
        <>
          {!!preview.runs.length && (
            <label className="block text-sm">
              {copy.run}
              <select
                className="ml-2 rounded border p-2"
                disabled={locked}
                value={preview.runId ?? ''}
                onChange={(e) => void execute('preview', e.target.value)}
              >
                {preview.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.week} · {r.purpose === 'canonical' ? copy.canonical : copy.retest} ·{' '}
                    {r.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button {...button} onClick={() => void execute('suggest')}>
            {copy.suggest}
          </Button>
          {available?.length === 0 && !notice && <p role="status">{copy.empty}</p>}
          {!!available?.length && (
            <fieldset className="space-y-2" disabled={locked}>
              <legend>{copy.choose}</legend>
              {available.map((s) => (
                <div key={s.name} className="rounded border p-2">
                  <label>
                    <input
                      type="checkbox"
                      disabled={!selected.includes(s.name) && picked.length >= remaining}
                      checked={selected.includes(s.name)}
                      onChange={(e) =>
                        setSelected((previous) =>
                          e.target.checked
                            ? [...previous, s.name]
                            : previous.filter((n) => n !== s.name),
                        )
                      }
                    />{' '}
                    {s.name} · {copy.relationships[s.relationship]}
                  </label>
                  <p>{s.quote}</p>
                  <a
                    className="underline"
                    href={
                      s.sourceUrl ??
                      observationsHref(lang, clientId, {observation:s.observation??undefined,run:preview.runId??undefined,week:preview.runs.find(r=>r.id===preview.runId)?.week})
                    }
                  >
                    {copy.source}
                  </a>
                  <p>
                    {copy.matches} {s.matchingIds.length}
                  </p>
                  {s.collision && <p>{copy.collision}</p>}
                </div>
              ))}
              <p>
                {copy.combined} {new Set(picked.flatMap((s) => s.matchingIds)).size}
              </p>
              {available.length > remaining && picked.length >= remaining && (
                <p className="text-sm text-muted-foreground">{copy.aliasCapacity}</p>
              )}
              <Button
                {...button}
                disabled={locked || !picked.length || picked.length > remaining}
                onClick={() => {
                  onAdd(picked.map(s => s.name))
                  setSelected([])
                  setNotice(copy.added)
                }}
              >
                {copy.add}
              </Button>
            </fieldset>
          )}
          {preview.runId && (
            <div>
              <p>
                {copy.affected} {preview.affected.length}
              </p>
              {!!preview.affected.length && (
                <>
                  <p className="text-sm text-muted-foreground">{copy.cost}</p>
                  <Button
                    {...button}
                    disabled={locked || dirty || !revision || preview.revision !== revision}
                    onClick={() => void execute('recheck')}
                  >
                    {copy.recheck}
                  </Button>
                </>
              )}
            </div>
          )}
        </>
      )}
      <p role="status" aria-live="polite">
        {notice}
      </p>
    </section>
  )
}
