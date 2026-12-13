import { db } from '@/lib/db'
import { authorizePromptBank } from '@/lib/prompts/guard'
import { parsePromptContext } from '@/lib/prompts/context'
import { activeCapFor } from '@/lib/outreach/caps'
import { isFeatureEnabled } from '@/lib/flags'
import { OUTREACH_SHAPES, type OutreachShape } from '@/lib/outreach/vocabulary'

export const dynamic = 'force-dynamic'

const MAX_QUESTION_LENGTH = 500

/**
 * Both handlers put tenancy inside the write statement rather than checking it
 * first. `prompt_bank` has no `account_id`, so ownership has to traverse
 * `prompt_bank.client_id → clients.account_id`; doing that as a separate query
 * would leave a window between the check and the write. Here there is none.
 *
 * `p.client_id = ${clientId}` **and** `c.id = p.client_id` together are what make
 * the URL's clientId load-bearing — a prompt is only addressable under its own
 * client's path. Zero rows covers all three misses (prompt absent, prompt under
 * a different client, client under a different account) without distinguishing
 * them, which is the contract: the id came from the caller, so 404, never 403.
 *
 * **Never `returning *` on these.** `prompt_bank` and `clients` both have `id`
 * and `created_at`. The Neon HTTP driver builds each row with
 * `Object.fromEntries(...)`, so duplicate column names silently overwrite —
 * last wins — and the joined relation's columns come after the target's. A bare
 * `returning *` would hand the client back `prompt.id = <clientId>`, and the
 * next PATCH or DELETE would then 404 against an id that never existed. It
 * typechecks, it looks right in review, and it is wrong.
 */

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ clientId: string; promptId: string }> },
) {
  const { clientId, promptId } = await params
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

  // Content, active state, confirmed context and a buying question's shape are patchable. category, purpose,
  // client_id and id are not — a prompt cannot be moved between brands, purposes or categories through this route.
  const question = typeof body.question === 'string' ? body.question.trim() : null
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : null
  const hasShape = Object.hasOwn(body, 'outreachShape')
  // A buying question always has a shape (migration 121), so null is not "clear it".
  if (hasShape && !OUTREACH_SHAPES.includes(body.outreachShape as OutreachShape)) {
    return Response.json({ error: 'INVALID_OUTREACH_SHAPE' }, { status: 400 })
  }
  const outreachShape = hasShape ? body.outreachShape as OutreachShape : null
  const hasLanguage = Object.hasOwn(body, 'language'), hasMarket = Object.hasOwn(body, 'market')
  let context
  try { context = parsePromptContext({ language: hasLanguage ? body.language : 'en', market: hasMarket ? body.market : null }) }
  catch { return Response.json({ error: 'Invalid prompt context' }, { status: 400 }) }

  if (question === null && isActive === null && !hasLanguage && !hasMarket && !hasShape) {
    // Checked here rather than in SQL: `where $1 is not null` is exactly the
    // shape that produces "could not determine data type of parameter", and it
    // would turn a bad request into a 404.
    return Response.json({ error: 'No fields to update' }, { status: 400 })
  }
  if (question !== null && !question) {
    return Response.json({ error: 'question cannot be blank' }, { status: 400 })
  }
  if (question !== null && question.length > MAX_QUESTION_LENGTH) {
    return Response.json({ error: 'question too long' }, { status: 400 })
  }

  // Activating a buying question needs the plan feature and the flag; pausing never does. Enforced inside the
  // write below (so a refusal is never a partial write) and re-read after a miss to pick the 403.
  const outreachAllowed = isFeatureEnabled('citation_outreach') && access.features?.citation_outreach === true

  const sql = db()
  try {
    // The casts are not strictly required — coalesce infers each parameter's
    // type from its typed sibling — but they match the repo's idiom, they make
    // the inference error structurally impossible under later edits, and they
    // document that null means "absent" rather than "set to null".
    const [,updated] = await sql.transaction([sql`select id from clients where id=${clientId} and account_id=${access.accountId} for no key update`,sql`
      update prompt_bank p
         set question  = coalesce(${question}::text, p.question),
             is_active = coalesce(${isActive}::boolean, p.is_active),
             language = case when ${hasLanguage}::boolean then ${context.language}::text else p.language end,
             market = case when ${hasMarket}::boolean then ${context.market}::text else p.market end,
             outreach_shape = coalesce(${outreachShape}::text, p.outreach_shape)
        from clients c
       where p.id = ${promptId}
         and p.client_id = ${clientId}
         and c.id = p.client_id
         and c.account_id = ${access.accountId}
         -- Only a buying question has a shape; a monitor row is never given one.
         and (${outreachShape}::text is null or p.purpose = 'outreach')
         and (${isActive}::boolean is not true or p.is_active or p.purpose <> 'outreach' or ${outreachAllowed}::boolean)
         -- Q2 budget: switching a paused question on is refused at the limit; edits and pausing always pass.
         -- The budget is per purpose: a question counts only against its own purpose's active questions.
         and (${isActive}::boolean is not true or p.is_active
              or (select count(*) from prompt_bank b where b.client_id = c.id and b.is_active and b.purpose = p.purpose)
                 < case when p.purpose = 'outreach' then ${activeCapFor('outreach')}::int else ${activeCapFor('monitor')}::int end)
      returning p.id, p.client_id, p.category, p.question,
                p.language, p.market, p.purpose, p.outreach_shape, p.is_active, p.created_at
    `])
    if (!updated[0]) {
      if (outreachShape !== null) {
        const [exists] = await sql`select p.purpose from prompt_bank p join clients c on c.id = p.client_id
          where p.id = ${promptId} and p.client_id = ${clientId} and c.account_id = ${access.accountId}`
        if (exists && exists.purpose !== 'outreach') return Response.json({ error: 'SHAPE_NOT_ALLOWED' }, { status: 400 })
      }
      if (isActive === true) {
        const [exists] = await sql`select p.id, p.purpose from prompt_bank p join clients c on c.id = p.client_id
          where p.id = ${promptId} and p.client_id = ${clientId} and c.account_id = ${access.accountId}`
        if (exists?.purpose === 'outreach' && !outreachAllowed) return Response.json({ error: 'CITATION_OUTREACH_UNAVAILABLE' }, { status: 403 })
        if (exists) return Response.json({ error: 'ACTIVE_LIMIT_REACHED', max: activeCapFor(exists.purpose === 'outreach' ? 'outreach' : 'monitor') }, { status: 409 })
      }
      return Response.json({ error: 'Not found' }, { status: 404 })
    }
    return Response.json({ prompt: updated[0] })
  } catch {
    return Response.json({ error: 'Prompt update failed' }, { status: 500 })
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ clientId: string; promptId: string }> },
) {
  const { clientId, promptId } = await params
  const access = await authorizePromptBank('write')
  if (!access.ok) return access.response

  const sql = db()
  try {
    const [,deleted] = await sql.transaction([sql`select id from clients where id=${clientId} and account_id=${access.accountId} for no key update`,sql`
      delete from prompt_bank p
       using clients c
       where p.id = ${promptId}
         and p.client_id = ${clientId}
         and c.id = p.client_id
         and c.account_id = ${access.accountId}
      returning p.id
    `])
    if (!deleted[0]) return Response.json({ error: 'Not found' }, { status: 404 })
    return new Response(null, { status: 204 })
  } catch {
    return Response.json({ error: 'Prompt delete failed' }, { status: 500 })
  }
}
