import { db } from '@/lib/db'
import { isPromptCategory } from '@/lib/prompts/categories'
import { authorizePromptBank } from '@/lib/prompts/guard'
import { MAX_PROMPTS } from '@/lib/pulse/limits'
import { isFeatureEnabled } from '@/lib/flags'
import { activeCapFor, parseOutreachFields } from '@/lib/outreach/caps'
import { parsePromptContext } from '@/lib/prompts/context'

export const dynamic = 'force-dynamic'

// `text` is unbounded, so without a cap an oversized body becomes a stored
// megabyte that every subsequent read and every weekly LLM prompt carries.
const MAX_QUESTION_LENGTH = 500

// Columns are named rather than `*` on every statement in this feature. See the
// note in [promptId]/route.ts — on a statement that joins clients it is not a
// style preference, it is a correctness requirement.

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params
  const access = await authorizePromptBank('read')
  if (!access.ok) return access.response

  const sql = db()
  try {
    const owned = await sql`
      select id from clients
      where id = ${clientId} and account_id = ${access.accountId}
      limit 1
    `
    if (owned.length === 0) return Response.json({ error: 'Not found' }, { status: 404 })

    // The `id` tiebreak is load-bearing: created_at is transaction time, so all
    // 24 rows an onboarding writes share one value and intra-category order
    // would otherwise vary between requests.
    const prompts = await sql`
      select p.id, p.client_id, p.category, p.question, p.language, p.market, p.is_active, p.source, p.purpose, p.outreach_shape, p.created_at
      from prompt_bank p join clients c on c.id = p.client_id
      where p.client_id = ${clientId} and c.account_id = ${access.accountId}
      order by p.category, p.created_at, p.id
    `
    return Response.json({ prompts })
  } catch {
    // Never let a failed lookup read as "not yours" — that would deny a
    // legitimate owner during a database incident.
    return Response.json({ error: 'Prompt lookup failed' }, { status: 503 })
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params
  const access = await authorizePromptBank('write')
  if (!access.ok) return access.response

  let body: Record<string, unknown>
  try {
    const parsed = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad body')
    body = parsed as Record<string, unknown>
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const fields = parseOutreachFields(body)
  if ('error' in fields) return Response.json({ error: fields.error }, { status: 400 })
  const { purpose, outreachShape } = fields
  // Buying questions are a paid, flagged capability. Refused before any query,
  // so an unentitled caller cannot probe which client ids exist.
  if (purpose === 'outreach' && !(isFeatureEnabled('citation_outreach') && access.features?.citation_outreach)) {
    return Response.json({ error: 'CITATION_OUTREACH_UNAVAILABLE' }, { status: 403 })
  }
  const activeCap = activeCapFor(purpose)

  // Validated against the vocabulary rather than accepted as free text. The
  // column has no CHECK, and the editor's own add-row used to send a display
  // label ('Brand Queries'), so without this the first thing POST writes in
  // production is a category nothing else matches.
  if (!isPromptCategory(body.category)) {
    return Response.json({ error: 'Invalid category' }, { status: 400 })
  }
  const question = typeof body.question === 'string' ? body.question.trim() : ''
  if (!question) return Response.json({ error: 'question required' }, { status: 400 })
  if (question.length > MAX_QUESTION_LENGTH) {
    return Response.json({ error: 'question too long' }, { status: 400 })
  }
  // Validate provided fields before a lookup. Missing language is resolved only
  // from an explicitly saved brand default, never from request/UI locale.
  try { parsePromptContext({ language: body.language === undefined ? 'en' : body.language, market: body.market }) }
  catch { return Response.json({ error: 'Invalid prompt context' }, { status: 400 }) }

  const sql = db()
  try {
    // Read confirmed defaults and reject an already-full bank early. The write
    // rechecks capacity after taking the same client lock as onboarding seed.
    const owned = await sql`
      select c.id, op.draft->>'language' as prompt_language,
             case when op.draft ? 'market' then op.draft->>'market' else c.region end as prompt_market,
             (select count(*)::int from prompt_bank b where b.client_id = c.id) as prompt_count
      from clients c left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
      where c.id = ${clientId} and c.account_id = ${access.accountId}
      limit 1
    `
    const row = owned[0] as { prompt_count: number; prompt_language?: unknown; prompt_market?: unknown } | undefined
    if (!row) return Response.json({ error: 'Not found' }, { status: 404 })
    let context
    try { context = parsePromptContext(body, { language: row.prompt_language, market: row.prompt_market }) }
    catch { return Response.json({ error: 'Prompt language must be confirmed' }, { status: 400 }) }
    if (row.prompt_count >= MAX_PROMPTS) {
      // Refused rather than accepted-and-ignored: past this the weekly run
      // silently scans an arbitrary subset, so a 201 here would be a lie.
      return Response.json(
        { error: 'PROMPT_LIMIT_REACHED', max: MAX_PROMPTS },
        { status: 409 },
      )
    }

    // The tenancy predicate is re-asserted inside the write, so the decision
    // that matters is never TOCTOU. client_id comes from the path, never the
    // body.
    const [locked,inserted] = await sql.transaction([
      sql`select c.id from clients c where c.id=${clientId} and c.account_id=${access.accountId} for no key update`,
      sql`
      insert into prompt_bank (client_id, category, question, language, market, purpose, outreach_shape, is_active)
      -- Q2 budget: a new question is active only while the brand runs fewer than the limit; otherwise it is
      -- saved paused (the response says so), never refused for budget alone and never silently dropped.
      select c.id, ${body.category}::text, ${question}::text, ${context.language}::text, ${context.market}::text,
        ${purpose}::text, ${outreachShape}::text,
        -- The active budget is per purpose; the total (MAX_PROMPTS) below stays purpose-blind.
        (select count(*) from prompt_bank p where p.client_id=c.id and p.is_active and p.purpose = ${purpose}) < ${activeCap}
      from clients c
      where c.id = ${clientId} and c.account_id = ${access.accountId}
        and (select count(*) from prompt_bank p where p.client_id=c.id)<${MAX_PROMPTS}
      returning id, client_id, category, question, language, market, purpose, outreach_shape, is_active, created_at
    `])
    if (!locked[0]) return Response.json({ error: 'Not found' }, { status: 404 })
    if (!inserted[0]) return Response.json({error:'PROMPT_LIMIT_REACHED',max:MAX_PROMPTS},{status:409})
    return Response.json({ prompt: inserted[0], ...(inserted[0].is_active ? {} : { activeLimitReached: true, activeLimit: activeCap }) }, { status: 201 })
  } catch {
    // A 2xx must mean the write happened.
    return Response.json({ error: 'Prompt create failed' }, { status: 500 })
  }
}
