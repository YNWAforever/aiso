import 'server-only'
import { db } from '@/lib/db'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import type { Inspection } from './page-inspection'
import type { NextImprovement } from './improvement-starts'
import type { OfferReview, SectionCheck as PageSectionCheck, SectionDraft } from './buyer-section'

type SectionCheck = PageSectionCheck | 'unavailable'
type RewriteResult = 'done' | 'terms' | 'failed' | 'allowance'

export type BuyerGoal = 'trials' | 'orders' | 'enquiries'
export type ImprovementScope = { accountId: string; clientId: string }
export type Improvement = {
  id: string
  goal: BuyerGoal
  question: string
  inspection: Inspection
  revision: number
  selection: number | null
  approved_text: string | null
  draft_section: SectionDraft | null
  approved_section: SectionDraft | null
  section_check: SectionCheck | null
  offer_review: OfferReview | null
  replaces_id: string | null
  replacement_id: string | null
  rewrite_id: string | null
  rewrite_state: 'claimed' | RewriteResult | null
  check_status: 'found' | 'missing' | 'unavailable' | null
  checked_at: Date | null
  first_verified_at: Date | null
  results_reviewed_at: Date | null
  created_at: Date
}
export const HISTORY_PAGE_SIZE = 20
export async function listImprovements({ accountId, clientId }: ImprovementScope, offset = 0, limit = HISTORY_PAGE_SIZE) {
  const rows = await db()`with items as (
    select p.id,p.goal,p.question,p.check_status,p.approved_at,p.created_at,p.section_check,p.replaces_id,p.results_reviewed_at,
      p.offer_review->>'state' as offer_state, child.id as replacement_id,
      case when child.id is not null then null
        when p.offer_review->>'state'='changed' then 'correct'
        when p.offer_review->>'state' in ('unavailable','unresolved') or p.check_status in ('missing','unavailable') then 'recheck'
        when p.approved_at is null and (p.inspection ? 'section' or p.inspection ? 'choices' or exists (
          select 1 from jsonb_array_elements(p.inspection->'findings') f where f->>'kind' in ('title','counter') or not p.inspection ? 'discovery'
        )) then 'draft'
        when p.approved_at is not null and p.first_verified_at is null then 'verify'
        when p.results_reviewed_at is null and (p.first_verified_at at time zone 'UTC')::date + 14 < (now() at time zone 'UTC')::date then 'results' end as action
      from studio_page_improvements p left join studio_page_improvements child
        on child.replaces_id=p.id and child.account_id=p.account_id and child.client_id=p.client_id
      where p.account_id=${accountId} and p.client_id=${clientId})
    select * from items order by case action when 'correct' then 0 when 'recheck' then 1 when 'draft' then 2
      when 'verify' then 3 when 'results' then 4 else case when replacement_id is null then 5 else 6 end end,
      created_at desc,id desc limit ${limit} offset ${offset}`
  return rows as {
    id: string
    goal: BuyerGoal
    question: string
    action: NextImprovement['action'] | null
    results_reviewed_at: Date | null
    check_status: Improvement['check_status']
    section_check: SectionCheck | null
    offer_state: OfferReview['state'] | null
    replaces_id: string | null
    replacement_id: string | null
    approved_at: Date | null
    created_at: Date
  }[]
}
// Each brand enters the cohort on its first inspection. Only complete 30-day windows enter the denominator.
export async function loadPublishingCohort(accountId: string) {
  const [row] = await db()`with starts as (
    select client_id,min(created_at) as started,min(first_verified_at) as verified
    from studio_page_improvements where account_id=${accountId} group by client_id
  ) select count(*)::int as eligible,count(*) filter(where verified<=started+interval '30 days')::int as published
    from starts where started<=now()-interval '30 days'`
  return row as { eligible: number; published: number }
}
export async function readImprovement({ accountId, clientId }: ImprovementScope, id: string) {
  const [row] = await db()`select id, goal, question, inspection, revision, selection, approved_text,
      draft_section, approved_section, section_check, rewrite_id, rewrite_state, offer_review, replaces_id,
      (select c.id from studio_page_improvements c where c.replaces_id=p.id and c.account_id=p.account_id and c.client_id=p.client_id) as replacement_id,
      check_status, checked_at, first_verified_at, results_reviewed_at, created_at from studio_page_improvements p
      where p.account_id=${accountId} and p.client_id=${clientId} and p.id=${id}`
  return row as Improvement | undefined
}
export async function startImprovement(
  { accountId, clientId }: ImprovementScope,
  id: string,
  goal: BuyerGoal,
  question: string,
  inspection: Inspection,
) {
  await db()`insert into studio_page_improvements(id,account_id,client_id,goal,question,inspection)
    select ${id},c.account_id,c.id,${goal},${question},${JSON.stringify(inspection)}::jsonb from clients c where c.account_id=${accountId} and c.id=${clientId} and c.status='active' on conflict (id) do nothing`
  const row = await readImprovement({ accountId, clientId }, id)
  if (
    !row ||
    row.replaces_id !== null ||
    row.goal !== goal ||
    row.question !== question ||
    row.inspection.target !== inspection.target ||
    row.inspection.origin?.key !== inspection.origin?.key ||
    (row.inspection.discovery === 'automatic') !== (inspection.discovery === 'automatic') ||
    (inspection.discovery !== 'automatic' && row.inspection.source !== inspection.source)
  )
    throw new OutcomeError('CONFLICT', 409)
}
export async function approveImprovement(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  index: number,
  value: string,
  actor: string,
) {
  const rows =
    await db()`update studio_page_improvements set selection=${index},approved_text=${value},approved_by=${actor},approved_at=now(),revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision} and selection is null returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}
export async function recordCheck(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  status: NonNullable<Improvement['check_status']>,
) {
  const rows =
    await db()`update studio_page_improvements set check_status=${status},checked_at=now(),revision=revision+1,
    first_verified_at=case when ${status}='found' then coalesce(first_verified_at,now()) else first_verified_at end
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is not null and approved_section is null returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

/** Replace an ambiguous discovery once, using only a URL in the stored list. */
export async function chooseSectionSource(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  inspection: Inspection,
): Promise<void> {
  if (inspection.discovery !== 'automatic' || inspection.choices?.length)
    throw new OutcomeError('CONFLICT', 409)
  const rows =
    await db()`update studio_page_improvements set inspection=${JSON.stringify({ ...inspection, origin: item.inspection.origin })}::jsonb, revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is null and inspection->>'discovery'='automatic' and inspection->>'target'=${inspection.target}
      and inspection->'choices' @> jsonb_build_array(jsonb_build_object('url', ${inspection.source}::text)) returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

export async function saveSection(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  draft: SectionDraft,
): Promise<void> {
  const rows = await db()`update studio_page_improvements set draft_section=${JSON.stringify(draft)}::jsonb,
    rewrite_state=case when rewrite_state='claimed' then rewrite_state else null end,
    rewrite_id=case when rewrite_state='claimed' then rewrite_id else null end, revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is null and inspection ? 'section' returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

export async function approveSection(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  draft: SectionDraft,
  actor: string,
): Promise<void> {
  const section = JSON.stringify(draft)
  const rows =
    await db()`update studio_page_improvements set draft_section=${section}::jsonb, approved_section=${section}::jsonb,
    selection=0, approved_text=${draft.answer}, approved_by=${actor}, approved_at=now(), revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is null and inspection ? 'section' returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

export async function recordSectionCheck(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  status: SectionCheck,
  review: OfferReview,
): Promise<void> {
  const summary = status === 'found' || status === 'unavailable' ? status : 'missing'
  const verified = status === 'found' && review.state === 'current'
  const rows =
    await db()`with checked as (update studio_page_improvements set section_check=${status}, check_status=${summary}, checked_at=now(),
    offer_review=${JSON.stringify(review)}::jsonb, revision=revision+1,
    first_verified_at=case when ${verified} then coalesce(first_verified_at,now()) else first_verified_at end
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and approved_section is not null returning id,client_id,account_id,checked_at),
    drift as (insert into studio_offer_drift_days(improvement_id,client_id,account_id,observed_on)
      select id,client_id,account_id,(checked_at at time zone 'UTC')::date from checked where ${review.state}='changed'
      on conflict (improvement_id,observed_on) do nothing)
    select id from checked`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

/** The scoped parent is locked until the insert and revision change both commit. */
export async function startSectionReplacement(
  { accountId, clientId }: ImprovementScope,
  parent: Improvement,
  id: string,
  inspection: Inspection,
): Promise<string> {
  const section = inspection.section
  if (!section?.passages.length || id === parent.id || inspection.choices?.length)
    throw new OutcomeError('CONFLICT', 409)
  const sql = db()
  const [created] = await sql`with eligible as (
    select p.id, p.client_id, p.account_id, p.goal, p.question from studio_page_improvements p
    join clients c on c.id=p.client_id and c.account_id=p.account_id and c.status='active'
    where p.id=${parent.id} and p.account_id=${accountId} and p.client_id=${clientId} and p.revision=${parent.revision}
      and p.approved_section is not null and p.offer_review->>'state'='changed'
      and p.offer_review->'passages'=${JSON.stringify(section.passages)}::jsonb
      and p.inspection->>'target'=${inspection.target} and p.inspection->>'source'=${inspection.source}
      and p.id::text=${inspection.replaces?.id ?? null} and p.approved_section->>'answer'=${inspection.replaces?.answer ?? null}
    for update of p
  ), child as (
    insert into studio_page_improvements (id, client_id, account_id, goal, question, inspection, replaces_id)
    select ${id}, client_id, account_id, goal, question, ${JSON.stringify({ ...inspection, origin: parent.inspection.origin })}::jsonb, id from eligible
    on conflict do nothing returning id, replaces_id
  ) update studio_page_improvements p set revision=p.revision+1 from child
    where p.id=child.replaces_id and p.account_id=${accountId} and p.client_id=${clientId} returning child.id`
  if (created) return String(created.id)
  // A concurrent winner may have committed after the previous statement's snapshot.
  const [existing] =
    await sql`select id from studio_page_improvements where account_id=${accountId} and client_id=${clientId} and replaces_id=${parent.id}`
  if (existing) return String(existing.id)
  throw new OutcomeError('CONFLICT', 409)
}

/** A fresh source inspection supersedes pending rewrite output and the owner's previous draft. */
export async function refreshReplacementDraft(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  inspection: Inspection,
): Promise<void> {
  if (!inspection.replaces || !inspection.section?.passages.length || inspection.choices?.length)
    throw new OutcomeError('CONFLICT', 409)
  const rows = await db()`update studio_page_improvements set inspection=${JSON.stringify({ ...inspection, origin: item.inspection.origin })}::jsonb,
    draft_section=null, rewrite_id=null, rewrite_state=null, revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is null and replaces_id::text=${inspection.replaces.id}
      and inspection->>'target'=${inspection.target} and inspection->>'source'=${inspection.source}
      and inspection#>>'{replaces,answer}'=${inspection.replaces.answer} returning id`
  if (!rows.length) throw new OutcomeError('CONFLICT', 409)
}

/** Reserve once before allowance or provider work. Old ids and concurrent requests never spend again. */
export async function claimSectionRewrite(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  requestId: string,
  language: 'en' | 'zh-HK',
  draft?: SectionDraft,
): Promise<boolean> {
  const rows = await db()`with eligible as (
    select id, client_id, account_id from studio_page_improvements
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and revision=${item.revision}
      and selection is null and inspection ? 'section' and rewrite_state is distinct from 'claimed'
    for update
  ), receipt as (
    insert into studio_section_rewrite_requests(improvement_id, client_id, account_id, request_id, language)
    select id, client_id, account_id, ${requestId}::uuid, ${language} from eligible
    on conflict (improvement_id, request_id) do nothing returning improvement_id, request_id
  ) update studio_page_improvements as p set rewrite_id=r.request_id, rewrite_state='claimed', revision=revision+1,
    draft_section=coalesce(${draft ? JSON.stringify(draft) : null}::jsonb, draft_section)
    from receipt r where p.id=r.improvement_id and p.account_id=${accountId} and p.client_id=${clientId} returning p.id`
  return rows.length === 1
}

/** Pass the item from before the claim. A later owner edit wins over a late provider result. */
export async function finishSectionRewrite(
  { accountId, clientId }: ImprovementScope,
  item: Improvement,
  requestId: string,
  draft: SectionDraft | null,
  state: RewriteResult,
): Promise<void> {
  if ((state === 'done') !== (draft !== null)) throw new OutcomeError('INVALID_OUTCOME_INPUT')
  const claimRevision = item.revision + 1
  await db()`update studio_page_improvements set
    draft_section=case when revision=${claimRevision} and selection is null then coalesce(${draft ? JSON.stringify(draft) : null}::jsonb, draft_section) else draft_section end,
    rewrite_state=case when revision=${claimRevision} and selection is null then ${state} else null end,
    rewrite_id=case when revision=${claimRevision} and selection is null then rewrite_id else null end,
    revision=revision+1
    where id=${item.id} and account_id=${accountId} and client_id=${clientId} and rewrite_id=${requestId} and rewrite_state='claimed'`
}
