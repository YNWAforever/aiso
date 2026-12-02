'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { UUID } from '@/lib/onboarding/schema'
import { resumeOnboardingQuestions } from '@/lib/onboarding/service'
import { isPromptLanguage, isPromptMarket } from '@/lib/prompts/context'

export async function finishStarterQuestions(locale: 'en' | 'zh-HK', clientId: string, requestKey: string, form: FormData) {
  const lang = locale === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  if (!UUID.test(clientId)) notFound()
  const href = `/${lang}/dashboard/${clientId}/prompts`
  const language = form.get('language'), market = form.get('market')
  if (!isPromptLanguage(language) || !isPromptMarket(market)) redirect(`${href}?starter=context`)

  let status
  try {
    status = await resumeOnboardingQuestions({ accountId:profile.account_id }, clientId, requestKey, { language, market })
  } catch {
    redirect(`${href}?starter=unavailable`)
  }
  if (!status) notFound()
  revalidatePath(`/${lang}/dashboard/${clientId}`)
  revalidatePath(href)
  redirect(`${href}?starter=${status}`)
}
