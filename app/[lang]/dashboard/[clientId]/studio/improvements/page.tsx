import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { UUID } from '@/lib/outcome-integrations/input'
import { normalizeBrandDomain } from '@/lib/integrations/search-console/binding'
import { observationsHref } from '@/lib/observations/links'
import { requireStudioBrand, loadStudioOutputs } from '@/lib/conversation-studio/secondary'
import { plainWorkTitle } from '@/lib/conversation-studio/plain-title'
import {
  HISTORY_PAGE_SIZE,
  listImprovements,
  loadPublishingCohort,
  readImprovement,
} from '@/lib/conversation-studio/page-improvements'
import { handoff } from '@/lib/conversation-studio/page-inspection'
import { insertionPlacementChanged } from '@/lib/conversation-studio/buyer-section'
import { compareOfferTerms } from '@/lib/conversation-studio/offer-term-diff'
import { loadPageQueries, loadPageResults } from '@/lib/conversation-studio/page-results'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'
import { studioTaskHref } from '@/lib/conversation-studio/task-handoff'
import {
  StudioFindingReview,
  StudioHandoff,
  StudioImprovementForm,
} from '@/components/dashboard/StudioImprovementForm'
import {
  BuyingQuestionField,
  BuyerSectionEditor,
  BuyerSectionHandoff,
} from '@/components/dashboard/StudioBuyerSection'
import { ImprovementSource } from '@/components/dashboard/StudioImprovementStart'
import { StudioSearchResults } from '@/components/dashboard/StudioSearchResults'
import { loadImprovementStarts, resolvePulseImprovement } from '@/lib/conversation-studio/improvement-starts'
import { changeImprovement } from './actions'
import '@/components/dashboard/conversation-studio.css'

const field = 'mt-1 block w-full rounded-lg border border-border bg-background p-3 text-foreground'
const panel = 'space-y-4 rounded-xl border border-border bg-background p-4 sm:p-6'
export default async function StudioImprovementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{
    id?: string
    reviewUpdated?: string
    from?: string
    observation?: string
    history?: string
    new?: string
  }>
}) {
  const { lang, clientId } = await params,
    { id, reviewUpdated, from, observation, history: historyPage } = await searchParams
  const gate = await requireStudioBrand(lang, clientId, { activeOnly: true })
  await serveGuidedMigration(lang === 'zh-HK' ? 'zh-HK' : 'en', clientId, 'studio', ['improvements'], {}, { accountId: gate.accountId })
  if (gate.staff || (id && !UUID.test(id)) || (observation !== undefined && (typeof observation !== 'string' || !UUID.test(observation)))) notFound()
  const t = await getTranslations({ locale: lang, namespace: 'studioImprovements' })
  const scope = { accountId: gate.accountId, clientId },
    base = `/${lang}/dashboard/${clientId}/studio/improvements`
  const action = changeImprovement.bind(null, lang, clientId)
  const fmt = (date: Date) =>
    new Intl.DateTimeFormat(lang, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Hong_Kong',
    }).format(new Date(date))
  const shell = (content: React.ReactNode) => (
    <main className="as-page mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <Link className="underline" href={id ? base : `/${lang}/dashboard/${clientId}/studio`}>
        {t(id ? 'back' : 'studio')}
      </Link>
      {content}
    </main>
  )
  if (!id) {
    const source = observation ? await resolvePulseImprovement(scope, observation).catch(() => ({ kind: 'unavailable' as const })) : null
    if (source?.kind === 'resume') redirect(`${base}?id=${source.id}`)
    if (observation && source?.kind !== 'start') return shell(<>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p role="alert">{t(source?.kind === 'unavailable' ? 'error.unavailable' : 'error.demandChanged')}</p>
      <Link className="underline" href={`${base}#start`}>{t('start.other')}</Link>
    </>)
    const pageNumber = historyPage && /^\d{1,7}$/.test(historyPage) ? Number(historyPage) : 0
    const [{ candidates, partial }, items, cohort, questions] = await Promise.all([
      loadImprovementStarts(
        scope,
        gate.brand.domain,
        isFeatureEnabled('search_console') &&
          resolveCommercialEntitlement(gate.profile.accounts).features.search_console,
      ),
      listImprovements(scope, pageNumber * HISTORY_PAGE_SIZE, HISTORY_PAGE_SIZE + 1).catch(() => null),
      loadPublishingCohort(scope.accountId).catch(() => null),
      db()`select distinct p.question from prompt_bank p join clients c on c.id=p.client_id where c.account_id=${scope.accountId} and c.id=${clientId} and p.is_active and p.purpose='monitor' order by p.question limit 10`.catch(
        () => [],
      ),
    ])
    const hasNext = items !== null && items.length > HISTORY_PAGE_SIZE
    const picked = source?.kind === 'start' ? source.origin : candidates.find((candidate) => candidate.key === from)
    const hostname = normalizeBrandDomain(gate.brand.domain)
    const site = hostname
      ? `https://${new URL(/^[a-z]+:\/\//i.test(gate.brand.domain.trim()) ? gate.brand.domain.trim() : `https://${gate.brand.domain.trim()}`).hostname}`
      : ''
    return shell(
      <>
        <header>
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="as-muted">{t('intro')}</p>
        </header>
        {items && items.length > 0 && (
          <section className={panel}>
            <h2 className="font-semibold">{t('resume')}</h2>
            <ul className="space-y-2">
              {items.slice(0, HISTORY_PAGE_SIZE).map((row) => (
                <li key={row.id}>
                  <Link className="block underline" href={`${base}?id=${row.id}`}>
                    {row.question}
                  </Link>
                  <small>
                    {t(`goals.${row.goal}`)} · {row.replaces_id && <>{t('offerReview.replacement')} · </>}
                    {row.replacement_id
                      ? t('offerReview.superseded')
                      : row.section_check === 'oldAnswerPresent'
                        ? t('section.checks.oldAnswerPresent')
                        : t(`status.${row.check_status ?? (row.approved_at ? 'ready' : 'draft')}`)}
                    {!row.replacement_id && row.offer_state && row.offer_state !== 'current' && (
                      <strong className="mt-1 block">{t(`offerReview.states.${row.offer_state}`)}</strong>
                    )}
                  </small>
                </li>
              ))}
            </ul>
          </section>
        )}
        {(pageNumber > 0 || hasNext) && (
          <nav className="flex flex-wrap gap-4">
            {pageNumber > 0 && (
              <Link className="underline" href={`${base}?history=${pageNumber - 1}`}>
                {t('start.previous')}
              </Link>
            )}
            {hasNext && (
              <Link className="underline" href={`${base}?history=${pageNumber + 1}`}>
                {t('start.next')}
              </Link>
            )}
          </nav>
        )}
        <section id="start" className={panel}>
          <h2 className="font-semibold">{t('start.new')}</h2>
          {from && !picked && <p role="alert">{t('error.demandChanged')}</p>}
          {!picked && candidates.length > 0 && (
            <ul className="space-y-3">
              {candidates.map((candidate) => (
                <li key={candidate.key} className="space-y-1">
                  <Link className="font-medium underline" href={`${base}?from=${candidate.key}#start`}>
                    {candidate.question}
                  </Link>
                  <ImprovementSource origin={candidate} lang={lang} clientId={clientId} />
                </li>
              ))}
            </ul>
          )}
          {partial && <p className="as-muted text-sm">{t('start.partial')}</p>}
          {picked && (
            <div className="space-y-1 rounded-lg border border-border p-3">
              <h3 className="font-medium">{t('start.original')}</h3>
              <p>{picked.question}</p>
              <ImprovementSource origin={picked} lang={lang} clientId={clientId} />
              <Link className="underline" href={`${base}#start`}>
                {t('start.other')}
              </Link>
            </div>
          )}
          <StudioImprovementForm key={picked?.key ?? 'manual'} action={action} submit={t('inspect')}>
            {picked && <input type="hidden" name="from" value={picked.key} />}
            {observation && <input type="hidden" name="observation" value={observation} />}
            <input type="hidden" name="action" value="inspect" />
            {/* Two tabs starting the same Pulse source share the existing idempotent insert. */}
            <input type="hidden" name="id" value={picked?.kind === 'pulse' ? picked.observation : randomUUID()} />
            <label className="block">
              {t('goal')}
              <select className={field} name="goal" defaultValue="enquiries">
                {(['enquiries', 'orders', 'trials'] as const).map((key) => (
                  <option key={key} value={key}>
                    {t(`goals.${key}`)}
                  </option>
                ))}
              </select>
            </label>
            {observation && picked ? <input type="hidden" name="question" value={picked.question} /> :
              <BuyingQuestionField initial={picked?.question} questions={picked ? [] : questions.map((row) => String(row.question))} />}
            <label className="block">
              {t('target')}
              <input
                className={field}
                type="url"
                name="target"
                defaultValue={picked?.kind === 'search' ? picked.page : picked ? '' : site}
                required
              />
            </label>
            <label className="block">
              {t('source')}
              <input
                className={field}
                type="url"
                name="source"
                placeholder={site ? `${site}/…` : 'https://'}
              />
              <small>{t('sourceHint')}</small>
            </label>
          </StudioImprovementForm>
        </section>
        {cohort && cohort.eligible > 0 && <p className="as-small">{t('cohort', cohort)}</p>}
        {items === null && <p role="alert">{t('error.unavailable')}</p>}
      </>,
    )
  }
  let item
  try {
    item = await readImprovement(scope, id)
  } catch {
    return shell(<p role="alert">{t('error.unavailable')}</p>)
  }
  if (!item) notFound()
  const { inspection, selection, approved_text: value } = item,
    selected = selection === null || item.approved_section ? null : inspection.findings[selection]
  const approved = Boolean(selected || item.approved_section)
  const review = item.offer_review
  const handoffAvailable =
    !item.approved_section ||
    (!item.replacement_id &&
      !insertionPlacementChanged(inspection.section, item.section_check) &&
      item.section_check !== 'linkConflict' &&
      (review?.state === 'current' || (!review && !item.checked_at)))
  const hasPlacement =
    item.section_check &&
    item.section_check !== 'placementMissing' &&
    item.section_check !== 'unavailable' &&
    item.section_check !== 'linkConflict'
  const previousAnswer = item.replaces_id ? inspection.replaces?.answer : undefined
  const previousTerms = inspection.section?.passages ?? []
  const latestTerms = review?.state === 'changed' ? review.passages : []
  const markChangedTerms = (terms: string[], other: string[], previous: boolean) => {
    const remaining = [...other]
    const unmatched = terms.map((line) => {
      const match = remaining.indexOf(line)
      if (match < 0) return true
      remaining.splice(match, 1)
      return false
    })
    const Mark = previous ? 'del' : 'ins'
    return terms.map((line, index) => {
      if (!unmatched[index]) return <li key={index}>{line}</li>
      const parts =
        unmatched.filter(Boolean).length === 1 && remaining.length === 1
          ? compareOfferTerms(line, remaining[0])[0]
          : { before: '', changed: line, after: '' }
      return (
        <li key={index}>
          {parts.before}
          {parts.changed && <Mark className="font-semibold">{parts.changed}</Mark>}
          {parts.after}
        </li>
      )
    })
  }
  const entitlement = resolveCommercialEntitlement(gate.profile.accounts)
  const features = entitlement.features
  const search = isFeatureEnabled('search_console') && features.search_console
  const analytics = isFeatureEnabled('outcome_integrations') && features.outcome_integrations
  const [queries, results, outputs] = await Promise.all([
    search && !approved ? loadPageQueries(scope, inspection.target).catch(() => null) : [],
    item.first_verified_at ? loadPageResults(scope, item, { search, analytics }).catch(() => null) : null,
    approved && handoffAvailable ? loadStudioOutputs(clientId) : null,
  ])
  const inputs = (verb: string) => (
    <>
      <input name="action" type="hidden" value={verb} />
      <input name="id" type="hidden" value={id} />
      <input name="revision" type="hidden" value={item.revision} />
    </>
  )
  const handoffText =
    selected && value
      ? [
          inspection.target,
          `${t('current')} · ${selected.before || t('missingElement')}`,
          handoff(selected, value, inspection.source),
          `${t('offer')} · ${inspection.source}`,
          t(`test.${selected.kind}`),
        ].join('\n\n')
      : ''
  const liveLink = (url: string) => (
    <a className="break-all underline" href={url} target="_blank" rel="noreferrer">
      {url}
    </a>
  )
  const observedQuestion = inspection.origin?.kind === 'pulse' ? inspection.origin.question : item.question
  const history = observationsHref(lang, clientId, { question: observedQuestion })
  return shell(
    <>
      <header className="space-y-2">
        <p className="as-muted">{t(`goals.${item.goal}`)}</p>
        <h1 className="text-2xl font-semibold">{item.question}</h1>
        <p>{liveLink(inspection.target)}</p>
        {inspection.origin && (
          <details>
            <summary className="cursor-pointer">{t('start.original')}</summary>
            <p>{inspection.origin.question}</p>
            <ImprovementSource origin={inspection.origin} lang={lang} clientId={clientId} />
          </details>
        )}
        <small>{t('inspected', { date: fmt(item.created_at) })}</small>
      </header>
      {item.replaces_id && (
        <section className={`${panel} break-words`}>
          <h2 className="font-semibold">{t('offerReview.replacement')}</h2>
          <Link className="underline" href={`${base}?id=${item.replaces_id}`}>
            {t('offerReview.previousApproval')}
          </Link>
          {previousAnswer && (
            <div>
              <h3 className="font-medium">{t('offerReview.previousAnswer')}</h3>
              <blockquote className="mt-1 whitespace-pre-wrap border-l-2 pl-3">{previousAnswer}</blockquote>
            </div>
          )}
        </section>
      )}
      {approved && value ? (
        <section className={panel}>
          <h2 className="font-semibold">{selected ? t(`kind.${selected.kind}`) : t('section.approved')}</h2>
          {item.approved_section && inspection.section && (
            <section aria-labelledby="offer-review-heading" className="space-y-2 break-words">
              <h3 id="offer-review-heading" className="font-semibold">
                {t('offerReview.title')}
              </h3>
              {review && reviewUpdated === '1' && (
                <p role="status" className="as-note">
                  {t('offerReview.updated')}
                </p>
              )}
              <p role="status">{t(`offerReview.states.${review?.state ?? 'unchecked'}`)}</p>
              <p className="text-sm">
                {review && item.checked_at && (
                  <span className="block">{t('offerReview.checked', { date: fmt(item.checked_at) })}</span>
                )}
                {liveLink(inspection.source)}
              </p>
              {review?.state === 'changed' && (
                <dl className="grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      ['offerReview.previousTerms', markChangedTerms(previousTerms, latestTerms, true)],
                      ['offerReview.latestTerms', markChangedTerms(latestTerms, previousTerms, false)],
                    ] as const
                  ).map(([label, passages]) => (
                    <div className="min-w-0" key={label}>
                      <dt className="font-medium">{t(label)}</dt>
                      <dd>
                        <ul className="mt-2 list-disc space-y-2 pl-5">{passages}</ul>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {item.replacement_id ? (
                <Link
                  href={`${base}?id=${item.replacement_id}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {t('offerReview.openReplacement')}
                </Link>
              ) : (
                review?.state === 'changed' &&
                (hasPlacement ? (
                  <StudioImprovementForm action={action} submit={t('offerReview.prepare')}>
                    {inputs('prepareReplacement')}
                    <input type="hidden" name="childId" value={randomUUID()} />
                  </StudioImprovementForm>
                ) : (
                  <p>
                    {t(
                      item.section_check === 'linkConflict'
                        ? 'linkEdit.ambiguous'
                        : 'offerReview.restorePlacement',
                    )}
                  </p>
                ))
              )}
            </section>
          )}
          {handoffAvailable ? (
            <>
              <p>{t('publish')}</p>
              {item.approved_section && inspection.section ? (
                <BuyerSectionHandoff
                  proposal={inspection.section}
                  draft={item.approved_section}
                  source={inspection.source}
                  target={inspection.target}
                  replacement={Boolean(item.replaces_id)}
                />
              ) : (
                <StudioHandoff value={handoffText} />
              )}
            </>
          ) : (
            <details className="break-words">
              <summary className="cursor-pointer">{t('offerReview.historicalCopy')}</summary>
              <blockquote className="mt-2 whitespace-pre-wrap border-l-2 pl-3">{value}</blockquote>
              {(inspection.section?.linkEdit || inspection.section?.existingAnswer) && item.approved_section && (
                <p className="mt-2">
                  {t('section.linkText')} · {item.approved_section.linkLabel}
                </p>
              )}
            </details>
          )}
          <section
            aria-labelledby={item.approved_section ? 'page-check-heading' : undefined}
            className="space-y-2"
          >
            {item.approved_section && (
              <h3 id="page-check-heading" className="font-semibold">
                {t('offerReview.pageCheck')}
              </h3>
            )}
            {item.check_status && item.checked_at && (
              <p role="status">
                {item.section_check &&
                !handoffAvailable &&
                (item.section_check === 'answerOnly' ||
                  item.section_check === 'linkOnly' ||
                  item.section_check === 'missing')
                  ? t(`offerReview.pageChecks.${item.section_check}`)
                  : item.section_check === 'linkConflict'
                    ? t(inspection.section?.existingAnswer ? 'linkEdit.insertConflict' : 'linkEdit.conflict')
                    : item.section_check === 'answerOnly' && inspection.section?.linkEdit
                      ? t('linkEdit.stillGeneric')
                      : item.section_check
                        ? t(`section.checks.${item.section_check}`)
                        : t(`status.${item.check_status}`)}{' '}
                · {fmt(item.checked_at)}
              </p>
            )}
            <StudioImprovementForm action={action} submit={t('verify')}>
              {inputs(item.approved_section ? 'verifySection' : 'verify')}
            </StudioImprovementForm>
          </section>
          {outputs && outputs.items.length > 0 && (
            <details>
              <summary className="cursor-pointer">{t('workItem')}</summary>
              <div className="mt-3 space-y-3">
                {outputs.items.map((row) => (
                  <StudioImprovementForm
                    key={row.id}
                    action={action}
                    submit={t('attach', { title: plainWorkTitle(row.title, lang) })}
                  >
                    {inputs('attach')}
                    <input type="hidden" name="workItem" value={row.id} />
                    <input type="hidden" name="workRevision" value={row.revision} />
                  </StudioImprovementForm>
                ))}
              </div>
            </details>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {inspection.choices?.length ? (
            <div className={panel}>
              <h2 className="font-semibold">{t('section.chooseOffer')}</h2>
              {inspection.choices.map((c) => (
                <StudioImprovementForm
                  key={c.url}
                  action={action}
                  submit={t('section.useOffer', { label: c.label })}
                >
                  {inputs('chooseSource')}
                  <input type="hidden" name="source" value={c.url} />
                  {liveLink(c.url)}
                </StudioImprovementForm>
              ))}
            </div>
          ) : inspection.section ? (
            <>
              {inspection.offerLink && (
                <p className="as-note">
                  {t(inspection.offerLink.picked ? 'section.picked' : 'section.discovered', {
                    label: inspection.offerLink.label,
                  })}
                </p>
              )}
              <BuyerSectionEditor
                key={`${id}-${item.revision}`}
                action={action}
                id={id}
                revision={item.revision}
                source={inspection.source}
                proposal={inspection.section}
                saved={item.draft_section}
                locale={lang}
                canRewrite={entitlement.plan !== 'free'}
                requestId={randomUUID()}
                rewriteState={item.rewrite_state}
                replacement={Boolean(item.replaces_id)}
              />
            </>
          ) : inspection.sectionStatus ? (
            <p className="as-note">
              {t(
                inspection.sectionStatus === 'ambiguousLink'
                  ? 'linkEdit.ambiguous'
                  : `section.outcomes.${inspection.sectionStatus}`,
              )}
            </p>
          ) : (
            <h2 className="font-semibold">{t('proposals')}</h2>
          )}
          {!item.replaces_id && !inspection.choices?.length && (
            <StudioFindingReview
              technicalOnly={Boolean(inspection.discovery)}
              findings={inspection.findings}
              action={action}
              id={id}
              revision={item.revision}
            />
          )}
          {!inspection.discovery && !inspection.findings.length && <p className="as-note">{t('covered')}</p>}
          {item.replaces_id ? (
            <div className={panel}>
              <StudioImprovementForm action={action} submit={t('offerReview.reset')}>
                {inputs('refreshReplacement')}
                <p>{t('offerReview.resetHint')}</p>
              </StudioImprovementForm>
            </div>
          ) : (
            <details className={panel}>
              <summary className="cursor-pointer">{t('section.inspectAgain')}</summary>
              <StudioImprovementForm action={action} submit={t('inspect')}>
                <input type="hidden" name="id" value={randomUUID()} />
                <input type="hidden" name="action" value="inspect" />
                <input type="hidden" name="question" value={item.question} />
                <input type="hidden" name="goal" value={item.goal} />
                <input type="hidden" name="target" value={inspection.target} />
                <label className="block">
                  {t('source')}
                  <input
                    type="url"
                    className={field}
                    name="source"
                    defaultValue={inspection.source === inspection.target ? '' : inspection.source}
                  />
                </label>
              </StudioImprovementForm>
            </details>
          )}
        </section>
      )}
      <details className={panel} open={!approved && !inspection.section && !inspection.choices?.length}>
        <summary className="cursor-pointer font-semibold">{t('sources')}</summary>
        <p>
          {t('offer')} · {liveLink(inspection.source)}
        </p>
        <ul className="list-disc space-y-2 pl-5">
          {inspection.facts.map((fact) => (
            <li key={fact}>
              {fact} {inspection.covered.includes(fact) && <small className="as-muted">{t('onPage')}</small>}
            </li>
          ))}
        </ul>
        <p className="font-semibold">{t('existing')}</p>
        {inspection.existing.map((line) => (
          <blockquote key={line} className="border-l-2 pl-3">
            {line}
          </blockquote>
        ))}
        {queries?.length ? (
          <>
            <h3>{t('queries')}</h3>
            {queries.map((q) => (
              <p key={q.query}>
                {q.query} · {t('demand', { clicks: q.clicks, impressions: q.impressions })}
              </p>
            ))}
          </>
        ) : (
          !approved && <small>{t('noDemand')}</small>
        )}
      </details>
      {item.first_verified_at && (
        <section id="results" className={panel}>
          <h2 className="font-semibold">{t('results')}</h2>
          <p>{t('anchor', { date: fmt(item.first_verified_at) })}</p>
          {results ? (
            <>
              <h3 className="font-semibold">{t(`goalResults.${item.goal}`)}</h3>
              {results.change !== null ? (
                <p>
                  {t(
                    `goalResults.${results.change > 0 ? 'more' : results.change < 0 ? 'fewer' : 'same'}.${item.goal}`,
                    { count: Math.abs(results.change) },
                  )}
                </p>
              ) : !results.periods[1].elapsed ? (
                <p>{t('goalResults.eligible', { date: results.eligibleOn })}</p>
              ) : (
                <p>{t('goalResults.incomplete')}</p>
              )}
              {results.change === null && (
                <div className="flex flex-wrap gap-4">
                  <Link className="underline" href={`/${lang}/guides/outcomes#goals`}>
                    {t('goalResults.setup')}
                  </Link>
                  {analytics && (
                    <Link className="underline" href={`/${lang}/dashboard/${clientId}/outcomes`}>
                      {t('goalResults.manage')}
                    </Link>
                  )}
                </div>
              )}
              {results.overlap && <p>{t('goalResults.overlap')}</p>}
              {results.drift && <p>{t('goalResults.drift')}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                {results.periods.map((p, index) => (
                  <div className="as-note space-y-1" key={p.start}>
                    <strong>{t(index ? 'after' : 'before')}</strong>
                    <p>
                      {p.start} – {p.end}
                    </p>
                    {!p.elapsed && <small>{t('inProgress')}</small>}
                    <p>
                      {t(`goalResults.${item.goal}`)} · {p.analytics?.goal_count ?? t('unknown')}
                    </p>
                    {p.analytics?.goal_count != null && (!p.elapsed || p.analytics.goal_days < 14) && (
                      <small className="block">{t('goalResults.partial')}</small>
                    )}
                    <small className="block">
                      {t('goalResults.days', { days: p.analytics?.goal_days ?? t('unknown') })}
                    </small>
                    <p>
                      {t('sessions')} · {p.analytics?.sessions ?? t('unknown')}
                    </p>
                    <p>
                      {t('goalResults.allConversions')} · {p.analytics?.conversions ?? t('unknown')}
                    </p>
                    <small>
                      {t('coverage', { analytics: p.analytics?.days ?? t('unknown') })}
                    </small>
                  </div>
                ))}
              </div>
              {search && <StudioSearchResults results={results} />}
              <h3 className="font-semibold">{t('samples')}</h3>
              {results.samples === null ? (
                <p>{t('unknown')}</p>
              ) : results.samples.length === 0 ? (
                <p>{t('noPair')}</p>
              ) : (
                results.samples.map((pair) => (
                  <div className="as-note" key={pair.before.id}>
                    <strong>
                      {pair.before.platform} · {pair.before.market} · {pair.before.language} ·{' '}
                      {pair.before.model}
                    </strong>
                    {[pair.before, pair.after].map((s) => (
                      <p key={s.id}>
                        <Link
                          className="underline"
                          href={observationsHref(lang, clientId, {
                            week: s.week,
                            question: observedQuestion,
                            platform: s.platform,
                            observation: s.id,
                          })}
                        >
                          {s.week}
                        </Link>{' '}
                        · {t('mention')} {t(s.mention === null ? 'unknown' : s.mention ? 'yes' : 'no')} ·{' '}
                        {t('citation')} {t(s.cited === null ? 'unknown' : s.cited ? 'yes' : 'no')}
                      </p>
                    ))}
                  </div>
                ))
              )}
              <p className="as-small">{t('goalResults.interpretation')}</p>
              {item.results_reviewed_at ? (
                <p>{t('goalResults.reviewed', { date: fmt(item.results_reviewed_at) })}</p>
              ) : (
                results.periods[1].elapsed && (
                  <StudioImprovementForm action={action} submit={t('goalResults.review')}>
                    {inputs('reviewResults')}
                  </StudioImprovementForm>
                )
              )}
            </>
          ) : (
            <p role="alert">{t('error.unavailable')}</p>
          )}
        </section>
      )}
      <div className="flex flex-wrap gap-4">
        <Link href={history} className="underline">
          {t('observations')}
        </Link>
        <Link
          className="underline"
          href={studioTaskHref({
            lang,
            clientId,
            task: 'improve',
            ask: [item.question, inspection.target, value ?? inspection.findings[0]?.suggested]
              .filter(Boolean)
              .join('\n'),
          })}
        >
          {t('discuss')}
        </Link>
      </div>
    </>,
  )
}
