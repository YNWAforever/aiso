import { clampOutputTokens } from '@/lib/agents/budget'
import { listCompetitors } from '@/lib/competitors/store'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { callOpenRouter } from '@/lib/openrouter'
import { OUTREACH_DRAFT_FORMAT, OUTREACH_DRAFT_MAX_ITEMS, parseOutreachDrafts } from '@/lib/outreach/drafts'
import { authorizePromptBank } from '@/lib/prompts/guard'
import { MAX_PROMPTS } from '@/lib/pulse/limits'

export const dynamic = 'force-dynamic'

/**
 * Drafts buying questions for review. Writes nothing: saving a draft is the
 * ordinary POST …/prompts with `purpose: 'outreach'`, which carries its own cap.
 *
 * Gate order is auth → entitlement (edit_prompts, then the citation_outreach
 * plan feature and flag) → ownership, all before any query or model call, so an
 * unentitled caller can neither spend budget nor probe client ids.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params
  const access = await authorizePromptBank('write')
  if (!access.ok) return access.response
  if (!(isFeatureEnabled('citation_outreach') && access.features?.citation_outreach)) {
    return Response.json({ error: 'CITATION_OUTREACH_UNAVAILABLE' }, { status: 403 })
  }

  let brandName: string, industry: string | null, language: string, market: string | null
  let existing: Array<{ question: string; purpose: string }>
  let competitors: string[]
  try {
    const sql = db()
    const rows = await sql`
      select c.brand_name, c.industry, op.draft->>'language' as prompt_language,
        case when op.draft ? 'market' then op.draft->>'market' else c.region end as prompt_market
      from clients c left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
      where c.id = ${clientId} and c.account_id = ${access.accountId}
      limit 1
    `
    const client = rows[0] as { brand_name: string; industry: string | null; prompt_language?: string | null; prompt_market?: string | null } | undefined
    // 404, not 403: the id came from the caller.
    if (!client) return Response.json({ error: 'Not found' }, { status: 404 })
    brandName = client.brand_name
    industry = client.industry
    language = client.prompt_language === 'zh-HK' ? 'zh-HK' : 'en'
    market = client.prompt_market ?? null

    existing = await sql`
      select p.question, p.purpose from prompt_bank p join clients c on c.id = p.client_id
      where p.client_id = ${clientId} and c.account_id = ${access.accountId}
      order by p.created_at, p.id
      limit ${MAX_PROMPTS}
    ` as unknown as Array<{ question: string; purpose: string }>
    competitors = ((await listCompetitors(sql, access.accountId, clientId)) ?? [])
      .map(row => row.name.trim()).filter(Boolean).slice(0, 10)
  } catch {
    // A failed lookup must not read as "not yours".
    return Response.json({ error: 'Client lookup failed' }, { status: 503 })
  }

  const doNotRepeat = existing.filter(p => p.purpose === 'outreach').map(p => `- ${p.question}`).join('\n')
  let raw: string
  try {
    raw = await callOpenRouter({
      label: 'outreach.draft_questions',
      model: 'openai/gpt-4o-mini',
      maxTokens: clampOutputTokens(900),
      responseFormat: OUTREACH_DRAFT_FORMAT,
      messages: [{
        role: 'user',
        content: `Brand: ${brandName}\nIndustry: ${industry ?? 'general'}\n`
          + `Language: ${language}\nMarket: ${market ?? 'unspecified'}\n`
          + (competitors.length ? `Known competitors: ${competitors.join(', ')}\n` : 'Known competitors: (none)\n')
          + `Buying questions already saved, which the new ones must not repeat:\n${doNotRepeat || '(none yet)'}\n\n`
          + `Write up to ${OUTREACH_DRAFT_MAX_ITEMS} questions a buyer would ask an AI search assistant when choosing a product or service in this market. `
          + `These find pages that already recommend options, so do NOT name the brand ${brandName}. Write only in the language above. `
          + `Each has a shape: best_for ("best X for Y"; competitor null), alternatives ("alternatives to <competitor>"; name a listed competitor), `
          + `versus ("<competitor> vs <another option>"; name a listed competitor). `
          + `Set competitor to a name from the known competitors list exactly, never invent one; for best_for set it to null.`,
      }],
    })
  } catch {
    return Response.json({ error: 'Draft generation failed' }, { status: 502 })
  }

  const drafts = parseOutreachDrafts(raw, { competitors, existing: existing.map(p => p.question) })
  return Response.json({ drafts })
}
