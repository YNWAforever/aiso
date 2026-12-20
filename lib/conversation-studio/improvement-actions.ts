'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { getTranslations } from 'next-intl/server'
import { canonicalOutcomeUrl, OutcomeError, text, uuid } from '@/lib/outcome-integrations/input'
import { requireStudioBrand } from '@/lib/conversation-studio/secondary'
import {
  approveImprovement,
  chooseSectionSource,
  readImprovement,
  recordCheck,
  startImprovement,
} from '@/lib/conversation-studio/page-improvements'
import { inspectBrandPage, matchesChange, handoff } from '@/lib/conversation-studio/page-inspection'
import {
  editAuthenticatedDraft,
  readAuthenticatedDraft,
  WorkItemServiceError,
} from '@/lib/work-items/service'
import { isFeatureEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { loadImprovementStarts, resolvePulseImprovement } from '@/lib/conversation-studio/improvement-starts'
import { parseEditSpec } from '@/lib/site-edit/edit-spec'
import {
  changeBuyerSection,
  inspectJourney,
  prepareSectionReplacement,
  requestedSource,
} from '@/lib/conversation-studio/section-actions'
import { insertionPlacementChanged, publishedAnswer, sectionHtml, sectionLocationKey } from '@/lib/conversation-studio/buyer-section'
import { reviewPageResults } from '@/lib/conversation-studio/page-results'

export async function changeImprovement(
  lang: string,
  clientId: string,
  _previous: string,
  form: FormData,
): Promise<string> {
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const gate = await requireStudioBrand(locale, clientId, { activeOnly: true })
  if (gate.staff || !gate.brand.domain) return 'domainError'
  const scope = { accountId: gate.accountId, clientId },
    domain = gate.brand.domain
  const base = `/${locale}/dashboard/${clientId}`
  let next: string
  try {
    const id = uuid(form.get('id')),
      action = form.get('action')
    next = `${base}/assistant/improvements?id=${id}`
    if (action === 'inspect') {
      const goal = form.get('goal'),
        question = text(form.get('question'), 500)
      if (goal !== 'trials' && goal !== 'orders' && goal !== 'enquiries') return 'invalid'
      const target = canonicalOutcomeUrl(form.get('target'), domain),
        source = requestedSource(form, domain)
      const from = form.get('from')
      if (from !== null && (typeof from !== 'string' || !/^[a-f0-9]{64}$/.test(from))) return 'invalid'
      const observation = form.has('observation') ? uuid(form.get('observation')) : null
      if (observation && !from) return 'invalid'
      const existing = await readImprovement(scope, id)
      if (existing) {
        if (
          (existing.inspection.origin?.key ?? null) !== from ||
          existing.goal !== goal ||
          existing.question !== question ||
          existing.inspection.target !== target ||
          (source
            ? existing.inspection.discovery === 'automatic' || existing.inspection.source !== source
            : existing.inspection.discovery === 'manual' ||
              (!existing.inspection.discovery && existing.inspection.source !== target))
        )
          return 'conflict'
      } else {
        const sourceAction = observation ? await resolvePulseImprovement(scope, observation) : null
        if (sourceAction?.kind === 'resume') {
          next = `${base}/assistant/improvements?id=${sourceAction.id}`
        } else {
          const origin = observation ? sourceAction?.origin : from ? (await loadImprovementStarts(scope, domain,
            isFeatureEnabled('search_console') && resolveCommercialEntitlement(gate.profile.accounts).features.search_console,
          )).candidates.find(candidate => candidate.key === from) : undefined
          if (from && (!origin || origin.key !== from || (observation && origin.question.trim().normalize('NFC') !== question))) return 'demandChanged'
          const inspection = await inspectJourney(target, source, domain, question, goal, locale)
          if (origin) inspection.origin = origin
          await startImprovement(scope, id, goal, question, inspection)
        }
      }
    } else {
      const item = await readImprovement(scope, id)
      if (!item) return 'conflict'
      const data = item.inspection
      const rewriteReplay =
        action === 'rewriteSection' && item.rewrite_id && form.get('requestId') === item.rewrite_id
      if (action === 'reviewResults') {
        await reviewPageResults(scope, id, Number(form.get('revision')))
        next = `${base}/assistant/improvements?new=1#start`
      } else if (action === 'prepareReplacement' && item.replacement_id) {
        next = `${base}/assistant/improvements?id=${item.replacement_id}`
      } else if (!rewriteReplay && Number(form.get('revision')) !== item.revision) {
        return 'conflict'
      } else if (action === 'prepareReplacement') {
        const destination = await prepareSectionReplacement(scope, item, domain, uuid(form.get('childId')))
        next = `${base}/assistant/improvements?id=${destination}${destination === item.id ? '&reviewUpdated=1' : ''}`
      } else if (action === 'chooseSource') {
        const source = requestedSource(form, domain)
        const picked = data.choices?.find((c) => c.url === source)
        if (!source || !picked) return 'invalid'
        const inspection = await inspectJourney(data.target, source, domain, item.question, item.goal, locale)
        inspection.discovery = 'automatic'
        inspection.offerLink = { label: picked.label, picked: true }
        await chooseSectionSource(scope, item, inspection)
      } else if (
        ['saveSection', 'approveSection', 'verifySection', 'rewriteSection', 'refreshReplacement'].includes(
          String(action),
        )
      ) {
        if (!rewriteReplay) {
          const error = await changeBuyerSection(scope, item, form, domain, gate.profile.id)
          if (error) return error
        }
      } else if (action === 'approve') {
        const index = Number(form.get('selection')),
          finding = data.findings[index]
        if (
          !finding ||
          item.replaces_id ||
          item.selection !== null ||
          !form.has('selection') ||
          data.choices?.length ||
          (data.discovery && ['content', 'link'].includes(finding.kind))
        )
          return 'invalid'
        const raw = form.get('value')
        const value = text(
          typeof raw === 'string' ? raw.replace(/\s+/g, ' ') : raw,
          finding.kind === 'title' ? 200 : 1200,
        )
        if (
          finding.kind === 'counter' &&
          (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\+?$/.test(value) || !/[1-9]/.test(value))
        )
          return 'invalid'
        const [page, offer] = await Promise.all([
          inspectBrandPage(data.target, domain, item.question),
          finding.kind === 'content' ? inspectBrandPage(data.source, domain, item.question) : null,
        ])
        if (offer && !offer.body.includes(finding.suggested)) return 'changed'
        if (matchesChange(page, finding, value, data.source)) return 'alreadyLive'
        if (
          finding.kind === 'counter' &&
          !page.counters.some(
            (c) => c.id === finding.elementId && c.label === finding.label && c.value === finding.before,
          )
        )
          return 'changed'
        if (finding.kind === 'title' && page.title) return 'changed'
        await approveImprovement(scope, item, index, value, gate.profile.id)
      } else if (
        action === 'verify' &&
        !item.approved_section &&
        item.selection !== null &&
        item.approved_text
      ) {
        let status: 'unavailable' | 'found' | 'missing' = 'unavailable'
        try {
          const page = await inspectBrandPage(data.target, domain, item.question)
          status = matchesChange(page, data.findings[item.selection], item.approved_text, data.source)
            ? 'found'
            : 'missing'
        } catch (err) {
          if (!(err instanceof OutcomeError && err.code === 'PAGE_UNAVAILABLE')) throw err
        }
        await recordCheck(scope, item, status)
      } else if (action === 'attach' && item.selection !== null && item.approved_text) {
        if (insertionPlacementChanged(data.section, item.section_check)) return 'placementChanged'
        if (
          item.approved_section &&
          (item.replacement_id || item.section_check === 'linkConflict' || (item.checked_at && item.offer_review?.state !== 'current'))
        )
          return 'staleHandoff'
        const workId = uuid(form.get('workItem')),
          draft = (await readAuthenticatedDraft(clientId, workId)).item
        const expectedRevision = Number(form.get('workRevision'))
        const marker = `[Studio ${id}]`
        if (!draft.notes.includes(marker)) {
          if (draft.revision !== expectedRevision) return 'conflict'
          const finding = data.findings[item.selection]
          const editSpec =
            !item.approved_section && finding?.kind === 'title' && !draft.editSpec
              ? parseEditSpec({
                  schemaVersion: 1,
                  kind: 'meta',
                  targetUrl: data.target,
                  title: item.approved_text,
                  description: null,
                })
              : undefined
          let instructions: string
          if (item.approved_section && data.section) {
            const t = await getTranslations({ locale, namespace: 'studioImprovements' })
            const { heading, elementId } = data.section.placement
            instructions = [
              ...(data.replaces ? [`${t('offerReview.previousAnswer')}\n${data.replaces.answer}`] : []),
              t(sectionLocationKey(data.section, Boolean(data.replaces)), { heading }) +
                (elementId ? ` (#${elementId})` : ''),
              data.section.linkEdit
                ? t('linkEdit.rename', { oldLabel: data.section.linkEdit.oldLabel, newLabel: item.approved_section.linkLabel })
                : t(data.section.reuseLink ? 'section.reuse' : 'section.addLink', { label: item.approved_section.linkLabel }),
              ...(publishedAnswer(data.section) ? [t('linkEdit.keepAnswer'), ...(data.replaces ? [t('linkEdit.removePrevious')] : [])] : []),
              sectionHtml(data.section, item.approved_section, data.source),
            ].filter(Boolean).join('\n')
          } else instructions = handoff(finding, item.approved_text, data.source)
          const notes = [
            draft.notes,
            `${marker}\n${data.target}\n${item.question}\n${instructions}\n${data.source}`,
          ]
            .filter(Boolean)
            .join('\n\n')
          await editAuthenticatedDraft(
            clientId,
            workId,
            new Request('https://studio.invalid', {
              method: 'PATCH',
              body: JSON.stringify({
                title: draft.title,
                action: draft.action,
                notes,
                expectedRevision,
                editSpec,
              }),
            }),
          )
        }
        next = `${base}/actions/${workId}?view=review`
      } else return 'invalid'
    }
  } catch (err) {
    if (err instanceof OutcomeError)
      return err.code === 'PAGE_UNAVAILABLE' ? 'pageError' : err.code === 'CONFLICT' ? 'conflict' : 'invalid'
    if (err instanceof WorkItemServiceError)
      return err.code === 'WORK_ITEM_CONFLICT' ? 'conflict' : 'draftError'
    return 'unavailable'
  }
  revalidatePath(`${base}/assistant`)
  revalidatePath(`${base}/assistant/improvements`)
  redirect(next)
}
