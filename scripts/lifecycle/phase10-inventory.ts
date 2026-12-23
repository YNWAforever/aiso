/**
 * Phase 10.0 read-only lifecycle inventory.
 *
 *   node scripts/lifecycle/phase10-inventory.ts [--json]
 *
 * Prints the lifecycle contract and existing email/notification inventory.
 * No database, network, email send, notification write or repository write.
 * `FEATURE_LIFECYCLE_EMAIL` is reported as-is; `senderImplemented` is always
 * false in 10.0.
 */
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { formatLifecycleInventory, lifecycleInventorySnapshot } from '../../lib/lifecycle/inventory.ts'

const USAGE = `Usage: node scripts/lifecycle/phase10-inventory.ts [--json]

Read-only Phase 10.0 lifecycle contract and channel inventory.
No email is sent, no database is read and no files are written.`

function main(argv: string[]): number {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return 0 }
  const unknown = argv.filter(arg => arg !== '--json')
  if (unknown.length) { console.error(`Unexpected argument: ${unknown[0]}\n${USAGE}`); return 1 }
  const snapshot = lifecycleInventorySnapshot(process.env)
  console.log(argv.includes('--json') ? JSON.stringify(snapshot, null, 2) : formatLifecycleInventory(snapshot))
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
