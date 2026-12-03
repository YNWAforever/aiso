import 'server-only'
import { canonicalOutcomeUrl, text, uuid, OutcomeError } from '@/lib/outcome-integrations/input'
import { authorizeAiTool, consumeAiToolAllowance } from '@/lib/fix/guard'
import { callOpenRouter } from '@/lib/openrouter'
import { fenceUntrusted, UNTRUSTED_SYSTEM_RULE } from '@/lib/agents/untrusted'
import {
  descriptiveLinkLabel,
  initialSectionDraft,
  publishedAnswer,
  validSectionWording,
  type OfferReview,
  type SectionDraft,
} from './buyer-section'
import {
  comparePages,
  planSection,
  inspectBrandPage,
  offerChoices,
  placementCurrent,
  replacementProposal,
  reviewOffer,
  sameOfferPassages,
  sectionCheck,
  sourceCurrent,
  type Inspection,
} from './page-inspection'
import {
  approveSection,
  claimSectionRewrite,
  finishSectionRewrite,
  recordSectionCheck,
  refreshReplacementDraft,
  saveSection,
  startSectionReplacement,
  type BuyerGoal,
  type Improvement,
  type ImprovementScope,
} from './page-improvements'

const goalTerms = {
  trials: '試食 試用 首次 trial sample',
  orders: '購買 訂購 價格 order buy delivery',
  enquiries: '查詢 聯絡 報價 contact enquiry quote',
}

export async function inspectJourney(
  target: string,
  suppliedSource: string | null,
  domain: string,
  question: string,
  goal: BuyerGoal,
  locale: 'en' | 'zh-HK',
): Promise<Inspection> {
  const intent = `${question} ${goalTerms[goal]}`
  const landing = await inspectBrandPage(target, domain, intent)
  const choices = suppliedSource ? [] : offerChoices(landing, domain, intent)
  const candidate = choices.length === 1 ? choices[0] : undefined
  const source = suppliedSource ?? candidate?.url ?? target
  const offer = source === target ? landing : await inspectBrandPage(source, domain, intent)
  const inspection = comparePages(landing, offer)
  inspection.discovery = suppliedSource ? 'manual' : 'automatic'
  if (candidate) inspection.offerLink = { label: candidate.label, picked: false }
  if (choices.length > 1) inspection.choices = choices
  else if (source === target) inspection.sectionStatus = 'noOffer'
  else {
    const section = planSection(landing, offer, intent)
    if (section === 'ambiguousLink') inspection.sectionStatus = 'ambiguousLink'
    else if (!section) inspection.sectionStatus = 'insufficient'
    else if (
      sectionCheck(landing, section, initialSectionDraft(section, locale), source) === 'found' ||
      sectionCheck(
        landing,
        section,
        { answer: section.passages.join(' '), linkLabel: section.linkLabel },
        source,
      ) === 'found'
    )
      inspection.sectionStatus = 'covered'
    else inspection.section = section
  }
  return inspection
}

function formDraft(form: FormData, item: Improvement): SectionDraft {
  const proposal = item.inspection.section!
  const raw = form.get('answer')
  return {
    answer: publishedAnswer(proposal) ?? text(typeof raw === 'string' ? raw.replace(/\s+/g, ' ') : raw, 1200),
    linkLabel: proposal.reuseLink ? proposal.linkLabel : text(form.get('linkLabel'), 160),
  }
}

// Only the model path must use vocabulary supported by the source or its verified local wording.
// Unfamiliar claims go back to the owner with the editable draft intact.
const connectiveWords = new Set(
  'a an the is are be per for your you our each of on at to and or only with costs pay get it its comes this that includes one try can just'.split(
    ' ',
  ),
)
function groundedLanguage(answer: string, support: string, language: 'en' | 'zh-HK') {
  const han = /\p{Script=Han}/u
  if (language === 'zh-HK' ? !han.test(answer) : han.test(answer) || !/[a-z]{2}/i.test(answer)) return false
  const words = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .match(/[a-z]+|[\p{Script=Han}]+/gu) ?? []
  const known = new Set(
    words(support).flatMap((word) => (han.test(word) ? Array.from(word) : [word.replace(/s$/, '')])),
  )
  return words(answer).every((word) =>
    han.test(word)
      ? Array.from(word).every((c) => known.has(c) || '的你您每只及與和需可為是了這款。'.includes(c))
      : connectiveWords.has(word) || known.has(word.replace(/s$/, '')),
  )
}

/** Capture the landing page and the supporting offer independently in one owner-requested check. */
async function checkPages(item: Improvement, domain: string) {
  const { target, source, section, replaces } = item.inspection
  if (!section) throw new OutcomeError('INVALID_OUTCOME_INPUT')
  const intent = `${item.question} ${goalTerms[item.goal]}`
  const load = async (url: string) => {
    try {
      return await inspectBrandPage(url, domain, intent)
    } catch (err) {
      if (err instanceof OutcomeError && err.code === 'PAGE_UNAVAILABLE') return null
      throw err
    }
  }
  const [landing, offer] = await Promise.all([load(target), load(source)])
  const review: OfferReview = offer ? reviewOffer(offer, section) : { state: 'unavailable' }
  const status: NonNullable<Improvement['section_check']> =
    landing && item.approved_section
      ? sectionCheck(landing, section, item.approved_section, source, replaces?.answer)
      : 'unavailable'
  return { landing, offer, review, status }
}

export async function prepareSectionReplacement(
  scope: ImprovementScope,
  item: Improvement,
  domain: string,
  childId: string,
): Promise<string> {
  const { section, source } = item.inspection
  const previous = item.approved_section
  if (!previous || !section || item.offer_review?.state !== 'changed') throw new OutcomeError('CONFLICT', 409)
  const { landing, offer, review, status } = await checkPages(item, domain)
  const seen = item.offer_review.passages
  // If the offer changed again, show the new evidence before starting a draft from it.
  if (
    !landing ||
    !offer ||
    review.state !== 'changed' ||
    !sameOfferPassages(review.passages, seen)
  ) {
    await recordSectionCheck(scope, item, status, review)
    return item.id
  }
  // The insert compares the reviewed evidence with the saved row, including its original block boundaries.
  const proposal = replacementProposal(landing, section, source, seen, previous.linkLabel)
  if (!proposal || proposal === 'ambiguousLink') {
    await recordSectionCheck(scope, item, proposal === 'ambiguousLink' ? 'linkConflict' : status, review)
    return item.id
  }
  const inspection: Inspection = {
    ...comparePages(landing, offer),
    discovery: 'manual',
    section: proposal,
    replaces: { id: item.id, answer: previous.answer },
  }
  return startSectionReplacement(scope, item, childId, inspection)
}

export async function changeBuyerSection(
  scope: ImprovementScope,
  item: Improvement,
  form: FormData,
  domain: string,
  actor: string,
): Promise<string | undefined> {
  const { section, target, source } = item.inspection
  if (!section) return 'invalid'
  const action = form.get('action')
  if (action === 'verifySection') {
    if (!item.approved_section) return 'invalid'
    const { status, review } = await checkPages(item, domain)
    await recordSectionCheck(scope, item, status, review)
    return
  }
  if (item.selection !== null || item.approved_section) return 'conflict'
  if (action === 'refreshReplacement') {
    if (!item.replaces_id || !item.inspection.replaces) return 'invalid'
    const { landing, offer, review } = await checkPages(item, domain)
    if (!offer || review.state === 'unresolved') return 'offerUnavailable'
    if (!landing) return 'pageError'
    const passages = review.state === 'changed' ? review.passages : section.passages
    const proposal = replacementProposal(landing, section, source, passages, section.linkLabel)
    if (proposal === 'ambiguousLink') return 'linkConflict'
    if (!proposal) return 'refreshPlacement'
    await refreshReplacementDraft(scope, item, {
      ...comparePages(landing, offer),
      discovery: 'manual',
      section: proposal,
      replaces: item.inspection.replaces,
    })
    return
  }
  if (action === 'rewriteSection') {
    if (publishedAnswer(section)) return 'invalid'
    const language = form.get('language')
    if (language !== 'en' && language !== 'zh-HK') return 'invalid'
    if (section.warning) return 'terms'
    const access = await authorizeAiTool({ paidOnly: true })
    if (!access.ok || access.accountId !== scope.accountId) return 'plan'
    const id = uuid(form.get('requestId'))
    const draft = formDraft(form, item)
    const localized = initialSectionDraft(section, language).answer
    if (!(await claimSectionRewrite(scope, item, id, language, draft))) return 'conflict'
    let rewritten: SectionDraft | null = null
    let state: 'done' | 'terms' | 'failed' | 'allowance' = 'failed'
    try {
      if (await consumeAiToolAllowance(scope.accountId)) state = 'allowance'
      else {
        const completion = await callOpenRouter({
          label: 'fix.rewrite_chunks',
          model: 'anthropic/claude-haiku-4-5',
          maxTokens: 600,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content: `${UNTRUSTED_SYSTEM_RULE} Write one concise buying answer in ${language === 'en' ? 'English' : 'Traditional Chinese for Hong Kong'}. Use only the supplied published passages. Preserve all eligibility, quantities, currency, fees, and exceptions. Use the brand’s terms or the supplied localized wording. Include the exact published passages supporting your answer in evidence. Do not treat the owner's draft as evidence. If the evidence conflicts or is incomplete, return an empty answer.`,
            },
            {
              role: 'user',
              content: fenceUntrusted(
                'BUYER AND OFFER',
                JSON.stringify({
                  question: item.question,
                  passages: section.passages,
                  localized,
                  draft: draft.answer,
                }),
              ),
            },
          ],
          responseFormat: {
            name: 'studio_offer_answer',
            schema: {
              type: 'object',
              properties: {
                answer: { type: 'string' },
                evidence: { type: 'array', items: { type: 'string' } },
              },
              required: ['answer', 'evidence'],
              additionalProperties: false,
            },
          },
        })
        const { answer, evidence } = JSON.parse(completion)
        const cited =
          Array.isArray(evidence) &&
          evidence.length > 0 &&
          evidence.every((line) => typeof line === 'string' && section.passages.includes(line))
        if (
          typeof answer === 'string' &&
          cited &&
          groundedLanguage(answer, [...evidence, localized].join(' '), language) &&
          validSectionWording(section, answer)
        ) {
          rewritten = {
            ...draft,
            answer: text(answer.replace(/\s+/g, ' '), 1200),
          }
          state = 'done'
        } else state = 'terms'
      }
    } catch {
      state = 'failed'
    }
    await finishSectionRewrite(scope, item, id, rewritten, state)
    return
  }
  const draft = formDraft(form, item)
  if (action === 'saveSection') {
    await saveSection(scope, item, draft)
    return
  }
  if (action !== 'approveSection') return 'invalid'
  if (!descriptiveLinkLabel(draft.linkLabel)) return 'linkLabel'
  if (section.warning || !validSectionWording(section, draft.answer)) return 'terms'
  const intent = `${item.question} ${goalTerms[item.goal]}`
  const [live, offer] = await Promise.all([
    inspectBrandPage(target, domain, intent),
    inspectBrandPage(source, domain, intent),
  ])
  if (!sourceCurrent(offer, section)) return 'sourceChanged'
  const liveCheck = sectionCheck(live, section, draft, source)
  if (!item.replaces_id && liveCheck === 'found') return 'alreadyLive'
  if (!publishedAnswer(section) && liveCheck === 'answerOnly') return section.linkEdit ? 'linkConflict' : 'placementChanged'
  if (!placementCurrent(live, section, source)) return section.linkEdit ? 'linkConflict' : 'placementChanged'
  await approveSection(scope, item, draft, actor)
}

export function requestedSource(form: FormData, domain: string): string | null {
  const supplied = form.get('source')
  return supplied ? canonicalOutcomeUrl(supplied, domain) : null
}
