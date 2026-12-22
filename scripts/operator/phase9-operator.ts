/**
 * Phase 9 read-only operator console.
 *
 *   node scripts/operator/phase9-operator.ts status [--json] [--hosted <path>]
 *   node scripts/operator/phase9-operator.ts closeout [--json] [--out <path>]
 *
 * Exit 0: report produced for paused / pending / hold / widen (status always).
 * Exit 10: closeout outcome is stop (hard guard/failure; actionable alert).
 * Exit 1: invalid usage or the operator command could not run.
 *
 * This command never writes the database, hosted register, environment or
 * schedules. It never prints provider keys, connection strings, prompt text,
 * answers or raw database errors. With no configured evidence window it does
 * not contact the database at all.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { neon } from '@neondatabase/serverless'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { deriveEvidenceWindow, evaluatePhase9, formatPhase9Snapshot } from '../../lib/operator/phase9.ts'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { loadPhase9Facts, type Phase9Sql } from '../../lib/operator/phase9-db.ts'
import { preflightRegister, registerStatus, validateRegister } from '../acceptance/hosted-kit.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_HOSTED = resolve(ROOT, 'docs/ux/phase6-hosted-acceptance.json')
const USAGE = `Usage:
  node scripts/operator/phase9-operator.ts status [--json] [--hosted <path>]
  node scripts/operator/phase9-operator.ts closeout [--json] [--out <path>]

Options:
  --json          print the machine-readable snapshot
  --hosted <path> hosted acceptance register (default: docs/ux/phase6-hosted-acceptance.json)
  --out <path>    write the JSON snapshot to this explicit file
  --help          show this help`

type Command = 'status' | 'closeout'
type Args = { help?: boolean; command?: Command; json: boolean; hosted: string; out: string | null; error?: string }
type HostedRowStatus = { id: string; status: string; coverage: { failed: number } }
type HostedStatus = { rows: HostedRowStatus[]; observed: number; total: number; fullyCovered: number }
type HostedPreflight = { ready: boolean; blockers: Array<{ id: string }>; prematureRows: string[] }

function parseArgs(argv: string[]): Args {
  const args: Args = { json: false, hosted: DEFAULT_HOSTED, out: null }
  if (argv.includes('--help') || argv.includes('-h')) return { ...args, help: true }
  const [command, ...rest] = argv
  if (command !== 'status' && command !== 'closeout') return { ...args, error: 'expected command: status or closeout' }
  args.command = command
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]
    if (arg === '--json') args.json = true
    else if (arg === '--hosted') {
      const value = rest[++index]
      if (!value) return { ...args, error: 'missing --hosted value' }
      args.hosted = resolve(value)
    } else if (arg === '--out') {
      const value = rest[++index]
      if (!value) return { ...args, error: 'missing --out value' }
      args.out = resolve(value)
    } else return { ...args, error: `unexpected argument: ${arg}` }
  }
  return args
}

function invalidHosted(): import('../../lib/operator/phase9.ts').Phase9HostedEvidence {
  return { valid: false, ready: false, observed: 0, total: 6, fullyCovered: 0, failedRows: [], blockers: [], prematureRows: [] }
}

function loadHosted(path: string): import('../../lib/operator/phase9.ts').Phase9HostedEvidence {
  try {
    const register = JSON.parse(readFileSync(path, 'utf8')) as unknown
    const validation = validateRegister(register)
    if (!validation.ok) return invalidHosted()
    const preflight = preflightRegister(register) as HostedPreflight
    const status = registerStatus(register) as HostedStatus
    const failedRows = status.rows
      .filter(row => row.status === 'observed-fail' || row.coverage.failed > 0)
      .map(row => row.id)
    return {
      valid: true,
      ready: preflight.ready,
      observed: status.observed,
      total: status.total,
      fullyCovered: status.fullyCovered,
      failedRows,
      blockers: preflight.blockers.map(blocker => blocker.id),
      prematureRows: preflight.prematureRows,
    }
  } catch {
    return invalidHosted()
  }
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv)
  if (args.help) { console.log(USAGE); return 0 }
  if (args.error || !args.command) { console.error(`${args.error ?? 'missing command'}\n${USAGE}`); return 1 }

  const now = Date.now()
  const window = deriveEvidenceWindow(process.env, now)
  let facts = null as Awaited<ReturnType<typeof loadPhase9Facts>>['facts'] | null
  let friction = null as Awaited<ReturnType<typeof loadPhase9Facts>>['friction'] | null
  let factsUnavailableReason: 'database_url_missing' | 'database_error' | null = null

  if (window.state !== 'not_configured' && window.clientIds && window.startMs !== null && window.endMs !== null && window.startAt) {
    const url = (process.env.DATABASE_URL ?? '').trim()
    if (!url) {
      factsUnavailableReason = 'database_url_missing'
    } else {
      try {
        const sql = neon(url) as unknown as Phase9Sql
        const loaded = await loadPhase9Facts(sql, {
          clientIds: window.clientIds, startAt: window.startAt, startMs: window.startMs, endMs: window.endMs,
        })
        facts = loaded.facts
        friction = loaded.friction
      } catch {
        factsUnavailableReason = 'database_error'
        friction = { available: false, totalHits: null, rows: null, unavailableReason: 'database_error' }
      }
    }
  }

  const hosted = loadHosted(args.hosted)
  const snapshot = evaluatePhase9({ env: process.env, now, hosted, facts, friction, factsUnavailableReason })
  const serialized = JSON.stringify(snapshot, null, 2)

  if (args.out) {
    mkdirSync(dirname(args.out), { recursive: true })
    writeFileSync(args.out, `${serialized}\n`, 'utf8')
  }
  console.log(args.json ? serialized : formatPhase9Snapshot(snapshot))
  return args.command === 'closeout' && snapshot.outcome === 'stop' ? 10 : 0
}

main(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(() => {
  console.error('phase9 operator command failed')
  process.exitCode = 1
})
