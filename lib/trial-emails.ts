import { getPlanDefinition } from '@/lib/plans/catalog'

export const EMAIL_DAY1 = 1
export const EMAIL_DAY5 = 2
export const EMAIL_DAY7 = 4
export const EMAIL_DAY10 = 8

export interface TrialEmail {
  bit: number
  subject: string
  text: string
}

export function daysSinceTrialStart(startedAt: string | Date): number {
  return Math.floor((Date.now() - new Date(startedAt).getTime()) / 86_400_000)
}

/** Select only the milestone that still applies at delivery time. */
export function pendingTrialEmails(days: number, sentMask: number, appUrl: string, remainingDays: number, packPath: string | null): TrialEmail[] {
  if (!Number.isFinite(remainingDays) || !Number.isFinite(days)) return []
  let email: TrialEmail
  if (remainingDays <= -3) {
    email = { bit: EMAIL_DAY10, subject: 'Your Fimmick AISO trial has ended',
      text: `Your trial has ended. You can review the available plans here.\n${appUrl}/en/pricing` }
  } else if (remainingDays <= 0) {
    return []
  } else if (remainingDays === 1) {
    email = { bit: EMAIL_DAY7, subject: 'Last day of your Fimmick AISO trial',
      text: `Your trial ends within 24 hours. Basic starts at $${getPlanDefinition('basic').monthlyPriceUsd}/month.\n${appUrl}/en/pricing` }
  } else if (remainingDays === 2) {
    email = { bit: EMAIL_DAY5, subject: 'Two days left in your Fimmick AISO trial',
      text: `Your trial ends within two days. Explore Pulse and compare plans here.\n${appUrl}/en/pricing` }
  } else if (days >= 1) {
    email = packPath
      ? { bit: EMAIL_DAY1, subject: 'Revisit your Fimmick AISO Fix Pack',
          text: `A Fix Pack was generated for this scan. Open its result to revisit the Fix Pack.\n${appUrl}${packPath}` }
      : { bit: EMAIL_DAY1, subject: 'Get started with your Fimmick AISO Fix Pack',
          text: `Run a site scan, then open the result to generate your Fix Pack.\n${appUrl}/en/dashboard` }
  } else {
    return []
  }
  return sentMask & email.bit ? [] : [email]
}
