/**
 * Phase 11.0 read-only weekly in-app selection dry run.
 *
 *   node scripts/lifecycle/phase11-weekly-dry-run.ts --input <snapshot.json> [--json] [--now <ISO>]
 *
 * Reads one explicit local JSON snapshot and prints candidates. No database,
 * network, notification write, email send or file write occurs.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { formatWeeklyDryRun, runWeeklyDryRun } from '../../lib/lifecycle/weekly-dry-run.ts'

const USAGE = `Usage: node scripts/lifecycle/phase11-weekly-dry-run.ts --input <snapshot.json> [--json] [--now <ISO>]

Read-only Phase 11.0 weekly in-app candidate selection.
No database, network, notification write, email or file write occurs.`

type Args = { help?: boolean; input?: string; json: boolean; now?: string; error?: string }

function parseArgs(argv: string[]): Args {
  const args: Args = { json: false }
  if (argv.includes('--help') || argv.includes('-h')) return { ...args, help: true }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--json') args.json = true
    else if (arg === '--input') {
      const value = argv[++index]
      if (!value) return { ...args, error: 'missing --input value' }
      args.input = value
    } else if (arg === '--now') {
      const value = argv[++index]
      if (!value) return { ...args, error: 'missing --now value' }
      args.now = value
    } else return { ...args, error: `unexpected argument: ${arg}` }
  }
  if (!args.input) return { ...args, error: '--input is required' }
  return args
}

function main(argv: string[]): number {
  const args = parseArgs(argv)
  if (args.help) { console.log(USAGE); return 0 }
  if (args.error || !args.input) {
    console.error(`${args.error ?? '--input is required'}\n${USAGE}`)
    return 1
  }
  let input: unknown
  try {
    input = JSON.parse(readFileSync(resolve(args.input), 'utf8'))
  } catch {
    console.error('phase11 weekly dry-run failed: input file could not be read as JSON')
    return 1
  }
  try {
    const snapshot = runWeeklyDryRun(input, args.now ? { now: args.now } : {})
    console.log(args.json ? JSON.stringify(snapshot, null, 2) : formatWeeklyDryRun(snapshot))
    return 0
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'INVALID_WEEKLY_DRY_RUN'
    console.error(`phase11 weekly dry-run failed: ${code}`)
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
