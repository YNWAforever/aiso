import { db } from '@/lib/db'
import { appOrigin } from '@/lib/app-origin'
import { startCronRun, finishCronRun } from '@/lib/cron/recordRun'
import { sendTrialEmail } from '@/lib/resend'
import { matchesCronSecret } from '@/lib/security/cron-secret'
import { daysSinceTrialStart, pendingTrialEmails } from '@/lib/trial-emails'

export const dynamic = 'force-dynamic'

type TrialAccountRow = {
  id: string
  trial_started_at: string | Date
  trial_ends_at: string | Date
  pack_path: string | null
  trial_emails_sent: number
  email: string | null
}

/**
 * Read the secret, or null when it is missing or too short to be one.
 *
 * Compared against a known-present value, so an unset var can never make an
 * absent header match — this route's pre-fence version compared against
 * `Bearer undefined` and would have accepted that literal string.
 */
function cronSecret(): string | null {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) return null
  return secret
}

/**
 * A bounded, de-identified provider error name for the run ledger.
 *
 * The run used to record only {sent, failed}, which is true but undiagnosable:
 * the first production `0 9` firing failed all 17 sends and the ledger could not
 * say why. The failure message may embed the recipient address, so only a
 * closed-vocabulary `name` survives (Resend uses e.g. `validation_error`,
 * `rate_limit_exceeded`); anything unrecognisable becomes `unknown`.
 */
function providerErrorCode(err: unknown): string {
  // Resend's constructor throws before any request when the key is missing. That is
  // a configuration fault rather than a provider reply, but it was the actual cause
  // of the first two production firings, so name it instead of the outer Error's
  // generic 'error'. The message is matched, never recorded, and embeds no recipient.
  if (err instanceof Error && /missing api key/i.test(err.message)) return 'missing_api_key'
  const cause = err instanceof Error ? err.cause : undefined
  const candidate =
    cause && typeof cause === 'object' && 'name' in cause && typeof (cause as { name?: unknown }).name === 'string'
      ? (cause as { name: string }).name
      : err instanceof Error ? err.name : 'unknown'
  return /^[a-z][a-z0-9_]{2,40}$/i.test(candidate) ? candidate.toLowerCase() : 'unknown'
}

export async function GET(req: Request) {
  const secret = cronSecret()
  if (!secret) {
    console.error('[cron/trial-emails] CRON_SECRET is unset or shorter than 16 characters')
    return Response.json({ error: 'Server misconfiguration' }, { status: 500 })
  }
  if (!matchesCronSecret(req.headers.get('authorization'), `Bearer ${secret}`)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const runId = await startCronRun('/api/cron/trial-emails')
  try {
    const sql = db()
    // Never select both accounts.id and profiles.id unaliased — the Neon HTTP
    // driver builds each row via Object.fromEntries, so two columns sharing an
    // output name silently collide, last one wins. profiles.id is only needed
    // to break ties deterministically in ORDER BY, not in the SELECT list.
    const recipients = async (accountId: string | null) => (await sql`
      SELECT DISTINCT ON (a.id)
        a.id, a.trial_started_at, a.trial_ends_at, a.trial_emails_sent, u.email,
        (select '/en/dashboard/' || c.id || '/result/' || s.id || '?pack=' || f.id
         from scans s join clients c on c.id = s.client_id and c.account_id = a.id
         join fix_packs f on f.scan_id = s.id
         where s.account_id = a.id and s.score is not null
           and f.llms_txt ~ '[^[:space:]]' and f.robots_patch ~ '[^[:space:]]' and f.faq_schema ~ '[^[:space:]]'
         order by f.created_at desc, f.id desc limit 1) as pack_path
      FROM accounts a
      JOIN profiles p ON p.account_id = a.id
      LEFT JOIN neon_auth."user" u ON u.id = p.id
      WHERE a.id = coalesce(${accountId}, a.id)
        AND a.trial_started_at IS NOT NULL AND a.trial_ends_at IS NOT NULL
        AND (a.stripe_subscription_id IS NULL OR a.stripe_subscription_id = '')
        AND (a.override_plan IS NULL OR a.override_expires_at <= now())
        -- A removed member is not a recipient (migration 049).
        AND p.deactivated_at IS NULL
      -- Oldest active member, not whoever has the lowest uuid.
      ORDER BY a.id ASC, p.created_at ASC, p.id ASC
    `) as TrialAccountRow[]

    const appUrl = appOrigin()
    let sent = 0
    let failed = 0
    const errorCodes = new Set<string>()

    function dueFor(row: TrialAccountRow) {
      const remainingDays = Math.ceil((new Date(row.trial_ends_at).getTime() - Date.now()) / 86_400_000)
      return pendingTrialEmails(daysSinceTrialStart(row.trial_started_at), Number(row.trial_emails_sent ?? 0), appUrl, remainingDays, row.pack_path)
    }
    for (const candidate of await recipients(null)) {
      if (!candidate.email || !dueFor(candidate).length) continue
      try {
        const [row] = await recipients(candidate.id)
        if (!row?.email) continue
        for (const email of dueFor(row)) {
          await sendTrialEmail({
            to: row.email, subject: email.subject, text: email.text,
            idempotencyKey: `trial-email:${row.id}:${email.bit}`,
          })
          await sql`UPDATE accounts SET trial_emails_sent = coalesce(trial_emails_sent, 0) | ${email.bit} WHERE id = ${row.id}`
          sent++
        }
      } catch (err) {
        console.error(`[cron/trial-emails] failed to send to account ${candidate.id}:`, err)
        failed++
        errorCodes.add(providerErrorCode(err))
      }
    }

    // The detail is a diagnosis aid, never a recipient list: only the bounded
    // provider error names, deduplicated and capped.
    const detail = failed > 0
      ? { sent, failed, errorCodes: [...errorCodes].slice(0, 5) }
      : { sent, failed }
    await finishCronRun(runId, failed > 0 ? 'error' : 'ok', detail)
    return Response.json({ sent, failed }, { status: failed > 0 ? 502 : 200 })
  } catch (err) {
    await finishCronRun(runId, 'error', undefined, err instanceof Error ? err.message : String(err))
    throw err
  }
}
