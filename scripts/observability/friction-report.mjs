#!/usr/bin/env node
/**
 * Read-only operator view of the sealed funnel step-friction aggregates
 * (Phase 6.1, table `public.funnel_daily_aggregates`).
 *
 *   node scripts/observability/friction-report.mjs --from 2026-12-22 --to 2026-12-29 [--json]
 *
 * Uses DATABASE_URL (the read-only application role is enough). Coverage is
 * accepted `/api/funnel-events` beacons; server-emitted legacy redirects stay
 * in runtime logs and are not counted here. Counts are directional only:
 * beacons can drop, are rate-limited and carry no cross-session identity. No
 * identifier, URL, email or free text exists in the table, so none can be
 * printed here.
 */
import { neon } from '@neondatabase/serverless'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function isUtcDay(value) {
  if (typeof value !== 'string' || !DAY.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function parseArgs(argv) {
  let from = ''
  let to = ''
  let json = false
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--from' || arg === '--to') {
      const value = argv[index + 1]
      if (typeof value !== 'string' || value.startsWith('--')) {
        return { error: 'usage: friction-report.mjs --from YYYY-MM-DD --to YYYY-MM-DD [--json]' }
      }
      if (arg === '--from') from = value
      else to = value
      index += 1
    } else if (arg === '--json') json = true
    else return { error: `unexpected argument: ${arg}` }
  }
  if (!isUtcDay(from) || !isUtcDay(to) || from > to) {
    return { error: 'usage: friction-report.mjs --from YYYY-MM-DD --to YYYY-MM-DD [--json]' }
  }
  return { from, to, json }
}

export function formatReport(report) {
  const lines = [`Funnel daily aggregates ${report.from}..${report.to} (UTC days; directional only)`]
  if (report.rows.length === 0) {
    lines.push('no funnel aggregates in this range')
    return lines.join('\n')
  }
  lines.push(['day'.padEnd(10), 'event'.padEnd(30), 'locale'.padEnd(6), 'variant'.padEnd(48), 'hits'].join('  '))
  for (const row of report.rows) {
    lines.push([
      row.day.padEnd(10), row.name.padEnd(30), row.locale.padEnd(6), (row.variant || '-').padEnd(48), String(row.hits),
    ].join('  '))
  }
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.error) {
    console.error(args.error)
    return 2
  }
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL is required (read-only application connection)')
    return 2
  }
  const sql = neon(url)
  let rows
  try {
    rows = await sql`
      select day::text as day, name, locale, variant, hits
      from public.funnel_daily_aggregates
      where day >= ${args.from}::date and day <= ${args.to}::date
      order by day, name, locale, variant`
  } catch {
    console.error('could not read funnel_daily_aggregates; check the connection and migration 127')
    return 1
  }
  const report = {
    from: args.from,
    to: args.to,
    rows: rows.map(row => ({
      day: String(row.day), name: String(row.name), locale: String(row.locale), variant: String(row.variant), hits: Number(row.hits),
    })),
  }
  console.log(args.json ? JSON.stringify(report, null, 2) : formatReport(report))
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code }, () => { console.error('friction report failed'); process.exitCode = 1 })
}
