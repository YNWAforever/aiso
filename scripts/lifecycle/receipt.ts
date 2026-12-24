/**
 * Phase 12.0 read-only lifecycle proof receipt.
 *
 *   node scripts/lifecycle/receipt.ts --since <time> --until <time>
 *     [--account <uuid>]... [--json] [--out <path>]
 *
 * Reads only aggregates from the existing in-app reminder ledger. No flag,
 * schedule, reminder or preference is written and no email is sent.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { neon } from '@neondatabase/serverless'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { deriveLifecycleProofWindow, evaluateLifecycleProof, formatLifecycleProof, normalizeLifecycleProofAccounts } from '../../lib/lifecycle/proof.ts'
import type { LifecycleProofLoadedFacts, LifecycleProofUnavailableReason } from '../../lib/lifecycle/proof.ts'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { loadLifecycleProofFacts } from '../../lib/lifecycle/proof-db.ts'
import type { LifecycleProofSql } from '../../lib/lifecycle/proof-db.ts'

const USAGE = `Usage:
  node scripts/lifecycle/receipt.ts --since <time> --until <time> [--account <uuid>]... [--json] [--out <path>]

Read-only Phase 12.0 lifecycle receipt over the in-app reminder ledger.
The evidence window is UTC [since, until); pass YYYY-MM-DD or ISO-8601 with an offset.
A window still open (until > now) always holds. Thresholds are fixed by rule 2026-12-24.v1.

Options:
  --since <time>   UTC window start, inclusive
  --until <time>   UTC window end, exclusive; must not be in the future for a decision
  --account <uuid> restrict aggregates to this account (repeatable)
  --json           print the machine-readable snapshot
  --out <path>     also write the JSON snapshot to this explicit file
  --help           show this help`

type ParsedArgs = {
  help?: boolean
  since?: string
  until?: string
  accounts: string[]
  json: boolean
  out: string | null
  error?: string
}

function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = { accounts: [], json: false, out: null }
  if (argv.includes('--help') || argv.includes('-h')) return { ...args, help: true }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--json') args.json = true
    else if (arg === '--since' || arg === '--until' || arg === '--account' || arg === '--out') {
      const value = argv[++index]
      if (!value) return { ...args, error: `missing ${arg} value` }
      if (arg === '--since') args.since = value
      else if (arg === '--until') args.until = value
      else if (arg === '--account') args.accounts.push(value)
      else args.out = resolve(value)
    } else return { ...args, error: `unexpected argument: ${arg}` }
  }
  if (!args.since) return { ...args, error: '--since is required' }
  if (!args.until) return { ...args, error: '--until is required' }
  return args
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv)
  if (args.help) {
    console.log(USAGE)
    return 0
  }
  if (args.error || !args.since || !args.until) {
    console.error(`${args.error ?? 'missing required arguments'}\n${USAGE}`)
    return 1
  }
  const now = Date.now()
  const window = deriveLifecycleProofWindow({ since: args.since, until: args.until, now })
  if (window.state === 'invalid') {
    console.error('invalid --since/--until: provide valid UTC times with since < until and a window of at most 180 days.\n' + USAGE)
    return 1
  }
  const accounts = normalizeLifecycleProofAccounts(args.accounts)
  if (accounts === 'invalid') {
    console.error('invalid --account: provide a UUID.\n' + USAGE)
    return 1
  }

  let facts: LifecycleProofLoadedFacts | null = null
  let unavailableReason: LifecycleProofUnavailableReason | null = null
  const url = (process.env.DATABASE_URL ?? '').trim()
  if (!url) {
    unavailableReason = 'database_url_missing'
  } else {
    try {
      const sql = neon(url) as unknown as LifecycleProofSql
      facts = await loadLifecycleProofFacts(sql, {
        since: window.since!, until: window.until!, nowMs: now, accountIds: accounts,
      })
    } catch {
      facts = null
      unavailableReason = 'query_failed'
    }
  }

  const snapshot = evaluateLifecycleProof({
    now, window: { since: window.since!, until: window.until! },
    accounts, facts, factsUnavailableReason: unavailableReason,
  })
  if (args.out) {
    try {
      mkdirSync(dirname(args.out), { recursive: true })
      writeFileSync(args.out, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
    } catch {
      console.error('phase12 lifecycle receipt failed: output could not be written')
      return 1
    }
  }
  console.log(args.json ? JSON.stringify(snapshot, null, 2) : formatLifecycleProof(snapshot))
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(() => {
    console.error('phase12 lifecycle receipt failed')
    process.exitCode = 1
  })
}
