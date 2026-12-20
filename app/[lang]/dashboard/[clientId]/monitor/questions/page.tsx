import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LockKeyhole } from 'lucide-react'

import { WhatAiSaysPage } from '@/components/dashboard/sme/WhatAiSaysPage'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { QuestionBankSection } from '@/components/pulse/QuestionBankSection'
import { StarterQuestionForm } from '@/components/onboarding/StarterQuestionForm'
import { finishStarterQuestions } from '../../prompts/actions'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted, isSmeCopilotUiEnabled } from '@/lib/flags'
import { db } from '@/lib/db'
import { MAX_PROMPTS } from '@/lib/pulse/limits'
import { resolveCommercialEntitlement } from '@/lib/tier'
import type { PromptBankItem } from '@/lib/types'

export const dynamic = 'force-dynamic'

export default async function MonitorQuestionsPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{ starter?: string | string[] }>
}) {
  const { lang, clientId } = await params
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const t = await getTranslations('pulse')
  const profile = await requireAuth(locale)
  const entitlement = resolveCommercialEntitlement(profile.accounts)

  const sql = db()
  const clientRows = await sql`
    select coalesce(e.display_name, c.brand_name) as brand_name, op.draft->>'language' as prompt_language,
      case when op.draft ? 'market' then op.draft->>'market' else c.region end as prompt_market,
      coalesce(op.draft->>'intentKey', op.intent_key) as request_key, op.prompt_status,
      (op.prompt_status = 'running' and op.lease_until > now()) as generating
    from clients c left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
    left join client_entities e on e.client_id = c.id and e.account_id = c.account_id
    where c.id = ${clientId} and c.account_id = ${profile.account_id}
    limit 1
  `
  const client = clientRows[0] as { brand_name: string; prompt_market: string | null; prompt_language: string | null;
    prompt_status: 'pending' | 'failed' | 'running' | 'ready' | null; request_key: string | null; generating: boolean } | undefined
  if (!client) notFound()

  const { starter } = await searchParams
  const guidedMode = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (isGuidedRolloutRestricted() && !guidedMode) {
    const kept = typeof starter === 'string' ? `?starter=${encodeURIComponent(starter)}` : ''
    redirect(`/${locale}/dashboard/${encodeURIComponent(clientId)}/prompts${kept}`)
  }
  const href = `/${locale}/dashboard/${clientId}/monitor/questions`
  const defaults = { language: client.prompt_language, market: client.prompt_market }
  const setupKey = client.prompt_status && client.prompt_status !== 'ready' ? client.request_key : null
  const returned = typeof starter === 'string' && ['ready', 'running', 'failed', 'changed', 'context', 'unavailable', 'status'].includes(starter)
  let notice: 'ready' | 'running' | 'failed' | 'changed' | 'context' | 'unavailable' | null = null
  if (client.prompt_status === 'ready' && returned) notice = 'ready'
  else if (client.generating) notice = 'running'
  else if (setupKey && (starter === 'changed' || starter === 'context' || starter === 'unavailable')) notice = starter
  else if (client.prompt_status === 'failed') notice = 'failed'
  const starterSetup = <>
    {notice && <p role="status" className="mb-4 text-sm text-foreground">{t(`starter.${notice}`)}
      {(notice === 'running' || notice === 'unavailable') && <a href={`${href}?starter=status`} className="ml-2 inline-flex min-h-11 items-center underline">{t('starter.refresh')}</a>}
    </p>}
    {setupKey && !client.generating && <StarterQuestionForm key={setupKey} brand={client.brand_name} defaults={defaults}
      action={finishStarterQuestions.bind(null, locale, clientId, setupKey)} />}
  </>

  if (!entitlement.features.edit_prompts) {
    return (
      <WhatAiSaysPage title={t('qb_title')}>
        {starterSetup}
        {setupKey || notice === 'ready' ? (
          <Link className="inline-flex min-h-11 items-center underline" href={`/${locale}/dashboard/${clientId}/monitor`}>{t('starter.back')}</Link>
        ) : <Card>
          <CardContent className="p-8 text-center">
            <LockKeyhole className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-muted-foreground">
              {t('qb_locked_body')}
            </p>
            <Button asChild className="mt-6 min-h-11">
              <Link href={`/${locale}/pricing`}>{t('qb_see_plans')}</Link>
            </Button>
          </CardContent>
        </Card>}
      </WhatAiSaysPage>
    )
  }

  const promptRows = await sql`
    select p.id, p.client_id, p.category, p.question, p.language, p.market, p.is_active, p.source, p.purpose, p.outreach_shape, p.created_at
    from prompt_bank p join clients c on c.id = p.client_id
    where p.client_id = ${clientId} and c.account_id = ${profile.account_id}
    order by p.category, p.created_at, p.id
    limit ${MAX_PROMPTS}
  `
  const prompts = promptRows as unknown as PromptBankItem[]
  const guided = isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id }) ? await getTranslations('runProgress.sme') : null

  return (
    <WhatAiSaysPage
      title={t('qb_title')}
      actions={guided ? (
        <Link className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-medium" href={`/${locale}/dashboard/${encodeURIComponent(clientId)}/monitor`}>{guided('backToMonitoring')}</Link>
      ) : undefined}
    >
      {starterSetup}
      <QuestionBankSection clientId={clientId} initialPrompts={prompts} isFirstTime={false} contextDefaults={defaults}
        citationOutreach={Boolean(entitlement.features.citation_outreach) && isFeatureEnabled('citation_outreach')} />
    </WhatAiSaysPage>
  )
}
