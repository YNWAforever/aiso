'use client'

import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  checkCompetitorWebsite, mergeCompetitor, removeCompetitor, saveCompetitor, splitList,
  type CompetitorErrorKey, type CompetitorView,
} from '@/lib/competitors/client'
import { previewCompetitorMerge } from '@/lib/competitors/merge'

type Row = { key: string; id: string | null; legacyName: string | null; name: string; aliases: string; domains: string }
type Notice = { kind: 'status' | 'alert'; text: string } | null
/** A website check is a read: it never saves, so it has its own per-row state. */
type SiteCheck = { site: string; state: 'checking' } | { site: string; state: 'live'; title: string | null } | { site: string; state: 'unreachable' } | { site: string; state: 'error'; key: CompetitorErrorKey }

const toRow = (c: CompetitorView, index: number): Row => ({
  key: c.id ?? `legacy-${index}-${c.name}`,
  id: c.id,
  legacyName: c.id ? null : c.name,
  name: c.name,
  aliases: c.aliases.join(', '),
  domains: c.domains.join(', '),
})

/**
 * Edits a brand's competitors: name, other spellings and websites. Names
 * added during onboarding arrive without a row (`id: null`) and are saved on
 * first edit; lib/competitors/client.ts handles that.
 */
export function CompetitorsEditor({
  clientId, initialCompetitors, max,
}: { clientId: string; initialCompetitors: CompetitorView[]; max: number }) {
  const t = useTranslations('competitors')
  const formId = useId()
  const [rows, setRows] = useState<Row[]>(() => initialCompetitors.map(toRow))
  const [draft, setDraft] = useState({ name: '', aliases: '', domains: '' })
  const [busy, setBusy] = useState<string | null>(null)
  // Which busy row is being removed, so its card does not claim to be saving.
  const [removing, setRemoving] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [siteChecks, setSiteChecks] = useState<Record<string, SiteCheck>>({})
  const [mergeTargets, setMergeTargets] = useState<Record<string, string>>({})
  const [mergeReview, setMergeReview] = useState<string | null>(null)

  const fail = (error: CompetitorErrorKey) => setNotice({ kind: 'alert', text: t(error, { max }) })
  const update = (key: string, patch: Partial<Row>) => setRows(current => current.map(r => r.key === key ? { ...r, ...patch } : r))

  /**
   * Live-checks the first website in the row's field. The stored value is what
   * citation attribution depends on, so a typo here silently credits nobody —
   * this is the one place the member can see that before saving.
   */
  async function checkSite(row: Row) {
    const site = splitList(row.domains)[0]
    if (!site) return
    setSiteChecks(current => ({ ...current, [row.key]: { site, state: 'checking' } }))
    const result = await checkCompetitorWebsite(fetch, site)
    setSiteChecks(current => {
      // A stale answer for a previously typed site must not label the new one.
      if (current[row.key]?.site !== site) return current
      return { ...current, [row.key]: result.ok
        ? result.status === 'live' ? { site, state: 'live', title: result.pageTitle } : { site, state: 'unreachable' }
        : { site, state: 'error', key: result.error } }
    })
  }

  function editDomains(row: Row, domains: string) {
    update(row.key, { domains })
    // Editing invalidates the previous answer.
    setSiteChecks(current => { const next = { ...current }; delete next[row.key]; return next })
  }

  async function save(row: Row) {
    setBusy(row.key); setNotice(null)
    const result = await saveCompetitor(fetch, clientId, row.id,
      { name: row.name, aliases: splitList(row.aliases), domains: splitList(row.domains) },
      row.legacyName ? { legacyName: row.legacyName } : {})
    setBusy(null)
    if (!result.ok) return fail(result.error)
    update(row.key, { ...toRow(result.competitor, 0), key: row.key })
    setNotice({ kind: 'status', text: t('saved') })
  }

  async function remove(row: Row) {
    setBusy(row.key); setRemoving(row.key); setNotice(null)
    const result = await removeCompetitor(fetch, clientId, row.id, row.legacyName ?? undefined)
    setBusy(null); setRemoving(null)
    if (!result.ok) return fail(result.error)
    setRows(current => current.filter(r => r.key !== row.key))
    setNotice({ kind: 'status', text: t('removed') })
  }

  async function confirmMerge(source: Row, intoId: string) {
    if (!source.id) return
    setBusy(source.key); setNotice(null)
    const result = await mergeCompetitor(fetch, clientId, source.id, intoId)
    setBusy(null); setMergeReview(null)
    if (!result.ok) return fail(result.error)
    setRows(current => current
      .filter(row => row.key !== source.key)
      .map(row => row.id === intoId ? { ...toRow(result.competitor, 0), key: row.key } : row))
    setMergeTargets(current => {
      const next: Record<string, string> = {}
      for (const [key, value] of Object.entries(current)) {
        if (key !== source.key && value !== source.id) next[key] = value
      }
      return next
    })
    setNotice({ kind: 'status', text: t('merged') })
  }

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setBusy('new'); setNotice(null)
    const result = await saveCompetitor(fetch, clientId, null,
      { name: draft.name, aliases: splitList(draft.aliases), domains: splitList(draft.domains) })
    setBusy(null)
    if (!result.ok) return fail(result.error)
    setRows(current => [...current, toRow(result.competitor, current.length)])
    setDraft({ name: '', aliases: '', domains: '' })
    setNotice({ kind: 'status', text: t('added') })
  }

  const atLimit = rows.length >= max
  const savedRows = rows.filter((row): row is Row & { id: string } => row.id !== null)

  return (
    <div className="space-y-4">
      <p className="text-xs font-medium text-muted-foreground">{t('count', { count: rows.length, max })}</p>

      <div aria-live="polite">
        {notice?.kind === 'status' && <p role="status" className="text-sm text-primary-accessible">{notice.text}</p>}
        {notice?.kind === 'alert' && <p role="alert" className="text-sm text-destructive">{notice.text}</p>}
      </div>

      {rows.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}

      {rows.map(row => {
        const id = `${formId}-${row.key}`
        const label = row.name || row.legacyName || ''
        const mergeTargetRow = savedRows.find(candidate => candidate.id === mergeTargets[row.key])
        const mergePreview = mergeTargetRow
          ? previewCompetitorMerge(
              { name: mergeTargetRow.name, aliases: splitList(mergeTargetRow.aliases), domains: splitList(mergeTargetRow.domains) },
              { name: row.name, aliases: splitList(row.aliases), domains: splitList(row.domains) },
            )
          : null
        return (
          <Card key={row.key}>
            <CardContent className="p-4">
              <fieldset className="grid gap-4" disabled={busy === row.key}>
                <legend className="mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {label}
                  {row.legacyName && <Badge variant="secondary" className="font-normal">{t('legacy_badge')}</Badge>}
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-name`}>{t('name_label')}</Label>
                    <Input id={`${id}-name`} value={row.name} maxLength={120} className="min-h-11"
                      onChange={e => update(row.key, { name: e.target.value })} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-aliases`}>{t('aliases_label')}</Label>
                    <Input id={`${id}-aliases`} value={row.aliases} aria-describedby={`${id}-aliases-hint`} className="min-h-11"
                      onChange={e => update(row.key, { aliases: e.target.value })} />
                    <p id={`${id}-aliases-hint`} className="text-xs text-muted-foreground">{t('aliases_hint')}</p>
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${id}-domains`}>{t('domains_label')}</Label>
                  <Input id={`${id}-domains`} value={row.domains} aria-describedby={`${id}-domains-hint`} className="min-h-11"
                    inputMode="url" autoCapitalize="none" spellCheck={false}
                    onChange={e => editDomains(row, e.target.value)} />
                  <p id={`${id}-domains-hint`} className="text-xs text-muted-foreground">{t('domains_hint')}</p>
                  {splitList(row.domains).length > 0 ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="button" variant="outline" className="min-h-11" disabled={busy === row.key}
                        aria-label={t('check_website_label', { name: label })} onClick={() => checkSite(row)}>
                        {siteChecks[row.key]?.state === 'checking' ? t('checking_website') : t('check_website')}
                      </Button>
                      {(() => {
                        const check = siteChecks[row.key]
                        if (!check) return null
                        if (check.state === 'checking') return <p role="status" className="text-xs text-muted-foreground">{t('checking_website')}</p>
                        if (check.state === 'live') return <p role="status" className="text-xs font-semibold text-emerald-600">
                          {check.title ? t('website_live_title', { title: check.title }) : t('website_live')}
                        </p>
                        if (check.state === 'unreachable') return <p role="alert" className="text-xs text-destructive">{t('website_unreachable')}</p>
                        return <p role="alert" className="text-xs text-destructive">{t(check.key)}</p>
                      })()}
                    </div>
                  ) : !row.legacyName ? <p className="text-xs text-muted-foreground">{t('website_missing')}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" aria-label={t('save_label', { name: label })} onClick={() => save(row)}>
                    {busy === row.key && removing !== row.key ? t('saving') : t('save')}
                  </Button>
                  <Button type="button" variant="outline" className="min-h-11" aria-label={t('remove_label', { name: label })} onClick={() => remove(row)}>
                    {removing === row.key ? t('removing') : t('remove')}
                  </Button>
                </div>
              </fieldset>
              {row.id && savedRows.length > 1 && (
                <div className="mt-3 grid gap-2 border-t pt-3">
                  <Label htmlFor={`${id}-merge`}>{t('merge_label', { name: label })}</Label>
                  <select
                    id={`${id}-merge`}
                    className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                    value={mergeTargets[row.key] ?? ''}
                    disabled={busy !== null}
                    onChange={event => {
                      setMergeTargets(current => ({ ...current, [row.key]: event.target.value }))
                      setMergeReview(null)
                    }}
                  >
                    <option value="">{t('merge_choose')}</option>
                    {savedRows.filter(target => target.key !== row.key).map(target => (
                      <option key={target.id} value={target.id}>{target.name}</option>
                    ))}
                  </select>
                  {mergeTargetRow && mergePreview && mergeReview === row.key ? (
                      <div className="grid gap-2" role="group" aria-label={t('merge_label', { name: label })}>
                        <p className="text-sm text-muted-foreground">
                          {t('merge_preview', {
                            aliases: mergePreview.aliases.join(', ') || '—',
                            target: mergeTargetRow.name,
                            source: label,
                          })}
                        </p>
                        {(mergePreview.overAliasLimit || mergePreview.overDomainLimit) && (
                          <p role="alert" className="text-sm text-destructive">
                            {t(mergePreview.overAliasLimit ? 'err_too_many_aliases' : 'err_too_many_domains')}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" className="min-h-11"
                            disabled={busy !== null || mergePreview.overAliasLimit || mergePreview.overDomainLimit}
                            aria-label={t('merge_confirm_label', { name: label })}
                            onClick={() => confirmMerge(row, mergeTargetRow.id)}>
                            {busy === row.key ? t('saving') : t('merge_confirm')}
                          </Button>
                          <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null}
                            onClick={() => {
                              setMergeReview(null)
                              setMergeTargets(current => ({ ...current, [row.key]: '' }))
                            }}>
                            {t('merge_cancel')}
                          </Button>
                        </div>
                      </div>
                  ) : (
                    <div>
                      <Button type="button" variant="outline" className="min-h-11"
                        disabled={busy !== null || !mergeTargetRow}
                        aria-label={t('merge_review_label', { name: label })}
                        onClick={() => { if (mergeTargetRow) setMergeReview(row.key) }}>
                        {t('merge_review')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}

      <Card>
        <CardContent className="p-4">
          <form onSubmit={add} aria-labelledby={`${formId}-add-title`}>
            <fieldset className="grid gap-4" disabled={busy === 'new' || atLimit}>
              <legend id={`${formId}-add-title`} className="mb-1 text-sm font-semibold">{t('add_title')}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`${formId}-new-name`}>{t('name_label')}</Label>
                  <Input id={`${formId}-new-name`} value={draft.name} maxLength={120} required className="min-h-11"
                    onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${formId}-new-aliases`}>{t('aliases_label')}</Label>
                  <Input id={`${formId}-new-aliases`} value={draft.aliases} aria-describedby={`${formId}-new-aliases-hint`} className="min-h-11"
                    onChange={e => setDraft(d => ({ ...d, aliases: e.target.value }))} />
                  <p id={`${formId}-new-aliases-hint`} className="text-xs text-muted-foreground">{t('aliases_hint')}</p>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${formId}-new-domains`}>{t('domains_label')}</Label>
                <Input id={`${formId}-new-domains`} value={draft.domains} aria-describedby={`${formId}-new-domains-hint`} className="min-h-11"
                  inputMode="url" autoCapitalize="none" spellCheck={false}
                  onChange={e => setDraft(d => ({ ...d, domains: e.target.value }))} />
                <p id={`${formId}-new-domains-hint`} className="text-xs text-muted-foreground">{t('domains_hint')}</p>
              </div>
              {atLimit && <p className="text-xs text-muted-foreground">{t('err_limit', { max })}</p>}
              <div><Button type="submit" className="min-h-11">{busy === 'new' ? t('saving') : t('add')}</Button></div>
            </fieldset>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
