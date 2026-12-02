import { listCompetitors } from '@/lib/competitors/store'
import { NextRequest, NextResponse } from 'next/server'

import { db } from '@/lib/db'
import { callOpenRouter, type JsonSchemaFormat } from '@/lib/openrouter'
import { isPromptCategory, PROMPT_CATEGORIES } from '@/lib/prompts/categories'
import { authorizePromptBank } from '@/lib/prompts/guard'
import { parsePromptContext } from '@/lib/prompts/context'

export const dynamic = 'force-dynamic'

const MAX_SUGGESTIONS = 10
const EXISTING_SAMPLE = 50

// Object root because strict schemas require one; the array extraction below
// still finds the inner array.
const SUGGESTIONS_FORMAT: JsonSchemaFormat = {
  name: 'question_suggestions',
  schema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            category: { type: 'string', enum: [...PROMPT_CATEGORIES] },
          },
          required: ['question', 'category'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  },
}

/**
 * Suggests new questions for a brand's bank, deduped against what it already has.
 *
 * Not redundant with onboarding/complete, which seeds the bank once at brand
 * creation and skips generation entirely on a resumed onboarding. This is the
 * incremental generator: it feeds the existing questions back into the prompt as
 * "do NOT repeat these", is bounded to 1-10, and returns candidates for review
 * rather than writing them.
 *
 * Gated on `edit_prompts` — which it never was. Pre-fence this was auth-only, so
 * any signed-in free user could spend OpenRouter budget on it, and a suggestion
 * is worthless without the write endpoint, which requires the same flag. The
 * gate runs before the ownership lookup so an unentitled caller cannot probe
 * which client ids exist, and before any LLM call so a refusal is free.
 */
export async function POST(req: NextRequest) {
  const access = await authorizePromptBank('write')
  if (!access.ok) return access.response

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const clientId = (body as { clientId?: unknown }).clientId
  if (typeof clientId !== 'string' || !clientId) {
    return NextResponse.json({ error: 'clientId required' }, { status: 400 })
  }

  const rawCount = Number((body as { count?: unknown }).count)
  const count = Number.isFinite(rawCount)
    ? Math.min(Math.max(1, Math.trunc(rawCount)), MAX_SUGGESTIONS)
    : 5

  const sql = db()
  let brandName = ''
  let industry: string | null = null
  let existingList = ''
  let aliases: string[] = []
  let competitors: string[] = []
  let context: ReturnType<typeof parsePromptContext>
  try {
    const rows = await sql`
      select c.brand_name, c.industry, op.draft->>'language' as prompt_language,
        case when op.draft ? 'market' then op.draft->>'market' else c.region end as prompt_market
      from clients c left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
      where c.id = ${clientId} and c.account_id = ${access.accountId}
      limit 1
    `
    const client = rows[0] as { brand_name: string; industry: string | null; prompt_market?: unknown; prompt_language?: unknown } | undefined
    // 404, not 403 — the id came from the caller, so confirming it exists would
    // tell them it belongs to somebody.
    if (!client) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    brandName = client.brand_name
    industry = client.industry
    try { context = parsePromptContext(body, { language: client.prompt_language, market: client.prompt_market }) }
    catch { return NextResponse.json({ error: 'Invalid prompt context' }, { status: 400 }) }

    const existing = await sql`
      select p.question from prompt_bank p join clients c on c.id = p.client_id
      where p.client_id = ${clientId} and c.account_id = ${access.accountId}
      order by p.created_at, p.id
      limit ${EXISTING_SAMPLE}
    `
    existingList = (existing as unknown as Array<{ question: string }>)
      .map(p => `- ${p.question}`).join('\n')

    // The brand's own name variants and its recorded competitors, so suggestions
    // cover how people actually ask: by brand, by market, and against rivals.
    // Both reads are account-scoped like the rest of this route.
    const entity = await sql`
      select display_name, aliases from client_entities
      where client_id = ${clientId} and account_id = ${access.accountId}
      limit 1
    `
    const identity = entity[0] as { display_name: string; aliases: unknown } | undefined
    brandName = identity?.display_name ?? brandName
    const rawAliases = identity?.aliases
    aliases = (Array.isArray(rawAliases) ? rawAliases : [])
      .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      .map(a => a.trim()).slice(0, 10)
    // The effective live list (archived rows excluded, legacy clients.competitors
    // names merged), the same one Pulse uses, then capped for the prompt.
    competitors = ((await listCompetitors(sql, access.accountId, clientId)) ?? [])
      .map(row => row.name.trim())
      .filter(Boolean)
      .slice(0, 10)
  } catch {
    // Never let a failed lookup read as "not yours". The pre-fence version
    // caught this and returned false, so a database incident became a 404.
    return NextResponse.json({ error: 'Client lookup failed' }, { status: 503 })
  }

  const raw = await callOpenRouter({
    label: 'pulse.suggest_questions',
    model: 'openai/gpt-4o-mini',
    maxTokens: 800,
    responseFormat: SUGGESTIONS_FORMAT,
    messages: [{
      role: 'user',
      content: `Brand: ${brandName}\nIndustry: ${industry ?? 'general'}\n\n`
        + `Language: ${context.language}\nMarket: ${context.market ?? 'unspecified'}\nWrite questions only in this confirmed language and market.\n`
        + `Existing questions, which the new ones must not repeat:\n${existingList || '(none yet)'}\n\n`
        + (aliases.length ? `Other names customers use for the brand: ${aliases.join(', ')}\n` : '')
        + (competitors.length ? `Known competitors: ${competitors.join(', ')}\n` : '')
        + `\nGenerate ${count} NEW, realistic questions a customer would ask an AI assistant, for tracking this brand's AI visibility. `
        + `Cover three angles: (1) questions that name the brand (or one of its other names) directly; `
        + `(2) market questions that do not name any brand but where this brand should appear in a good answer; `
        + (competitors.length
          ? `(3) questions that name a listed competitor, such as comparisons with the brand or requests for alternatives. `
          : `(3) questions asking for the best options or alternatives in this market. `)
        + `Name only the brand and the listed competitors; never invent other company names. `
        + `Mix categories: ${PROMPT_CATEGORIES.join(', ')}.`,
    }],
  }).catch(() => '[]')

  let parsed: unknown = []
  try {
    const match = raw.match(/\[[\s\S]*\]/)
    parsed = JSON.parse(match?.[0] ?? raw)
  } catch { /* an unparseable reply is an empty list, not a 500 */ }

  // Filtered against the vocabulary here, not only at write time, so a model
  // that invents a category yields fewer suggestions rather than one the user
  // can accept and then be 400'd on.
  const suggestions = (Array.isArray(parsed) ? parsed : [])
    .filter((s): s is { question: string; category: string } =>
      Boolean(s) && typeof s === 'object'
      && typeof (s as { question?: unknown }).question === 'string'
      && (s as { question: string }).question.trim().length > 0
      && isPromptCategory((s as { category?: unknown }).category))
    .map(s => ({ question: s.question.trim(), category: s.category, ...context }))
    .slice(0, count)

  return NextResponse.json({ suggestions })
}
