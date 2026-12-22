#!/usr/bin/env node
/**
 * Phase 6 hosted acceptance kit.
 *
 * Validates and summarises the six-row hosted acceptance register
 * (`docs/ux/phase6-hosted-acceptance.json`). It never calls a network service,
 * never reads a mailbox and never prints or stores secrets. A row is upgraded
 * only by a dated `hosted-test` attempt recorded in the register.
 *
 *   node scripts/acceptance/hosted-kit.mjs validate [--file <path>]
 *   node scripts/acceptance/hosted-kit.mjs status [--file <path>] [--json]
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_REGISTER = join(ROOT, 'docs', 'ux', 'phase6-hosted-acceptance.json')

export const ROW_IDS = [
  'scan_creation', 'onboarding_to_home', 'independent_approval',
  'delivery_and_outcome', 'email_delivery', 'payment_test_mode',
]
export const PREREQUISITE_IDS = [
  'isolated_test_owner', 'distinct_approver', 'designated_mailbox',
  'stripe_test_mode', 'controlled_scan_target',
]
export const ROW_STATUSES = ['unobserved', 'blocked', 'observed-pass', 'observed-fail']
export const PREREQUISITE_STATES = ['met', 'missing', 'unconfirmed']
const LOCALES = ['en', 'zh-HK']
const VIEWPORTS = ['desktop', 'mobile']
const ACTORS = ['owner', 'approver', 'client']
const RESULTS = ['pass', 'fail']
const COVERAGE_CELLS = LOCALES.flatMap(locale => VIEWPORTS.map(viewport => `${locale}/${viewport}`))

const ROOT_KEYS = ['schemaVersion', 'phase', 'baselineBuild', 'cutoff', 'prerequisites', 'rows']
const PREREQUISITE_KEYS = ['id', 'state', 'note']
const ROW_KEYS = ['id', 'title', 'status', 'blocker', 'attempts']
const ATTEMPT_KEYS = ['row', 'utc', 'buildSha', 'locale', 'viewport', 'actor', 'result', 'evidenceRef']
const SHA = /^[a-f0-9]{40}$/
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const SAFE_REF = /^[A-Za-z0-9._/-]{1,240}$/
/** Case-insensitive field names that must never appear anywhere in the register. */
const FORBIDDEN_KEYS = new Set(['token', 'totp', 'secret', 'password', 'cookie', 'cookies', 'magiclink', 'magic_link', 'email', 'authorization', 'session'])

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\r\n]/.test(value)
const exactKeys = (value, keys) => Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key))

function secretFields(value, path, errors) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => secretFields(item, `${path}[${index}]`, errors))
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) errors.push(`${path}.${key}: secret-looking field`)
    secretFields(child, `${path}.${key}`, errors)
  }
}

/**
 * Structural, vocabulary and consistency validation of a hosted register.
 * Returns `{ ok, errors }`; errors name only field paths and rules, never values.
 */
export function validateRegister(value) {
  const errors = []
  if (!isRecord(value)) return { ok: false, errors: ['register: expected an object'] }
  secretFields(value, 'register', errors)
  if (!exactKeys(value, ROOT_KEYS)) errors.push('register: expected keys schemaVersion, phase, baselineBuild, cutoff, prerequisites, rows')
  if (value.schemaVersion !== 1) errors.push('schemaVersion: expected 1')
  if (value.phase !== 6) errors.push('phase: expected 6')
  if (typeof value.baselineBuild !== 'string' || !SHA.test(value.baselineBuild)) errors.push('baselineBuild: expected a 40-character lowercase hex commit')
  if (typeof value.cutoff !== 'string' || !UTC.test(value.cutoff) || !Number.isFinite(Date.parse(value.cutoff))) errors.push('cutoff: expected an ISO UTC timestamp')

  const prerequisites = Array.isArray(value.prerequisites) ? value.prerequisites : []
  if (!Array.isArray(value.prerequisites)) errors.push('prerequisites: expected an array')
  else {
    if (prerequisites.length !== PREREQUISITE_IDS.length) errors.push(`prerequisites: expected exactly ${PREREQUISITE_IDS.length} entries`)
    const seen = new Set()
    prerequisites.forEach((item, index) => {
      const path = `prerequisites[${index}]`
      if (!isRecord(item)) { errors.push(`${path}: expected an object`); return }
      if (!exactKeys(item, PREREQUISITE_KEYS)) errors.push(`${path}: unexpected or missing fields`)
      if (!PREREQUISITE_IDS.includes(item.id)) errors.push(`${path}.id: unknown prerequisite`)
      else if (seen.has(item.id)) errors.push(`${path}.id: duplicate prerequisite`)
      seen.add(item.id)
      if (!PREREQUISITE_STATES.includes(item.state)) errors.push(`${path}.state: expected met, missing or unconfirmed`)
      if (!text(item.note, 400)) errors.push(`${path}.note: expected a non-empty single-line note`)
    })
    for (const id of PREREQUISITE_IDS) if (!seen.has(id)) errors.push(`prerequisites: missing ${id}`)
  }

  const rows = Array.isArray(value.rows) ? value.rows : []
  if (!Array.isArray(value.rows)) errors.push('rows: expected an array')
  else {
    if (rows.length !== ROW_IDS.length) errors.push(`rows: expected exactly ${ROW_IDS.length} rows`)
    const seen = new Set()
    rows.forEach((row, index) => {
      const path = `rows[${index}]`
      if (!isRecord(row)) { errors.push(`${path}: expected an object`); return }
      if (!exactKeys(row, ROW_KEYS)) errors.push(`${path}: unexpected or missing fields`)
      if (!ROW_IDS.includes(row.id)) errors.push(`${path}.id: unknown row`)
      else if (seen.has(row.id)) errors.push(`${path}.id: duplicate row`)
      seen.add(row.id)
      if (!text(row.title, 80)) errors.push(`${path}.title: expected a short title`)
      if (!ROW_STATUSES.includes(row.status)) errors.push(`${path}.status: expected ${ROW_STATUSES.join(', ')}`)
      if (row.blocker !== null && !text(row.blocker, 240)) errors.push(`${path}.blocker: expected null or a single-line reason`)
      if (!Array.isArray(row.attempts)) { errors.push(`${path}.attempts: expected an array`); return }
      const observed = typeof row.status === 'string' && row.status.startsWith('observed-')
      if (observed) {
        if (row.blocker !== null) errors.push(`${path}.blocker: an observed row cannot be blocked`)
        if (row.attempts.length === 0) errors.push(`${path}.attempts: an observed row needs at least one dated attempt`)
      } else if (typeof row.status === 'string' && ROW_STATUSES.includes(row.status)) {
        if (!text(row.blocker, 240)) errors.push(`${path}.blocker: an unobserved row needs a named blocker`)
        if (row.attempts.length > 0) errors.push(`${path}.attempts: attempts belong to an observed row`)
      }
      let latest = null
      row.attempts.forEach((attempt, attemptIndex) => {
        const attemptPath = `${path}.attempts[${attemptIndex}]`
        if (!isRecord(attempt)) { errors.push(`${attemptPath}: expected an object`); return }
        if (!exactKeys(attempt, ATTEMPT_KEYS)) errors.push(`${attemptPath}: unexpected or missing fields`)
        if (attempt.row !== row.id) errors.push(`${attemptPath}.row: expected ${row.id}`)
        if (typeof attempt.utc !== 'string' || !UTC.test(attempt.utc) || !Number.isFinite(Date.parse(attempt.utc))) errors.push(`${attemptPath}.utc: expected an ISO UTC timestamp`)
        if (typeof attempt.buildSha !== 'string' || !SHA.test(attempt.buildSha)) errors.push(`${attemptPath}.buildSha: expected a 40-character lowercase hex commit`)
        if (!LOCALES.includes(attempt.locale)) errors.push(`${attemptPath}.locale: expected ${LOCALES.join(' or ')}`)
        if (!VIEWPORTS.includes(attempt.viewport)) errors.push(`${attemptPath}.viewport: expected desktop or mobile`)
        if (!ACTORS.includes(attempt.actor)) errors.push(`${attemptPath}.actor: expected ${ACTORS.join(', ')}`)
        if (!RESULTS.includes(attempt.result)) errors.push(`${attemptPath}.result: expected pass or fail`)
        if (typeof attempt.evidenceRef !== 'string' || !SAFE_REF.test(attempt.evidenceRef) || attempt.evidenceRef.includes('..'))
          errors.push(`${attemptPath}.evidenceRef: expected a relative private evidence path (letters, digits, . _ / -)`)
        const at = typeof attempt.utc === 'string' ? Date.parse(attempt.utc) : NaN
        if (Number.isFinite(at) && (!latest || at >= latest.at)) latest = { at, result: attempt.result }
      })
      if (observed && latest && (row.status === 'observed-pass') !== (latest.result === 'pass')) {
        errors.push(`${path}.status: must match the latest attempt result`)
      }
    })
    for (const id of ROW_IDS) if (!seen.has(id)) errors.push(`rows: missing ${id}`)
  }
  return { ok: errors.length === 0, errors }
}

/**
 * Locale × viewport coverage from the latest attempt in each cell. A row with
 * several attempts in one cell still covers one cell; a later failure in a
 * previously passing cell removes that cell from passing coverage.
 */
function rowCoverage(attempts) {
  const latest = new Map()
  for (const attempt of attempts ?? []) {
    const cell = `${attempt.locale}/${attempt.viewport}`
    const at = Date.parse(attempt.utc)
    const previous = latest.get(cell)
    if (!previous || at >= previous.at) latest.set(cell, { at, result: attempt.result })
  }
  const passed = COVERAGE_CELLS.filter(cell => latest.get(cell)?.result === 'pass').length
  const failed = COVERAGE_CELLS.filter(cell => latest.get(cell)?.result === 'fail').length
  return { expected: COVERAGE_CELLS.length, passed, failed, complete: passed === COVERAGE_CELLS.length }
}

/** Summarise a validated register for the operator and for tests. */
export function registerStatus(register) {
  const rows = register.rows.map(row => ({
    id: row.id, title: row.title, status: row.status, blocker: row.blocker,
    attempts: row.attempts?.length ?? 0, coverage: rowCoverage(row.attempts),
  }))
  return {
    baselineBuild: register.baselineBuild,
    cutoff: register.cutoff,
    total: rows.length,
    observed: rows.filter(row => typeof row.status === 'string' && row.status.startsWith('observed-')).length,
    fullyCovered: rows.filter(row => row.coverage.complete).length,
    rows,
    prerequisites: register.prerequisites,
  }
}

export function formatStatus(status) {
  const lines = [
    `Phase 6 hosted acceptance — baseline ${status.baselineBuild.slice(0, 8)} · cutoff ${status.cutoff}`,
    `Observed ${status.observed}/${status.total} rows · fully passing locale × viewport coverage ${status.fullyCovered}/${status.total}`,
  ]
  for (const row of status.rows) {
    const failing = row.coverage.failed > 0 ? `, ${row.coverage.failed} failing` : ''
    const detail = row.blocker
      ?? `${row.coverage.passed}/${row.coverage.expected} cells passing${failing} (${row.attempts} attempt(s))`
    lines.push(`  ${row.status.padEnd(13)} ${row.id} — ${detail}`)
  }
  lines.push(`Prerequisites: ${status.prerequisites.map(item => `${item.id}=${item.state}`).join(', ')}`)
  return lines.join('\n')
}

/**
 * Executable readiness gate for the hosted acceptance rows. A valid register
 * with unmet prerequisites is NOT READY (exit 2); an observed row recorded
 * while prerequisites are unmet is REFUSED. Only a register with all five
 * prerequisites in `met` is READY. This function never mutates its input.
 */
export function preflightRegister(register) {
  const validation = validateRegister(register)
  if (!validation.ok) {
    return { valid: false, ok: false, ready: false, errors: validation.errors, blockers: [], prematureRows: [] }
  }
  const blockers = register.prerequisites
    .filter(item => item.state !== 'met')
    .map(({ id, state, note }) => ({ id, state, note }))
  const observedRows = register.rows
    .filter(row => typeof row.status === 'string' && row.status.startsWith('observed-'))
    .map(row => row.id)
  const prematureRows = blockers.length > 0 ? observedRows : []
  const ok = prematureRows.length === 0
  return { valid: true, ok, ready: ok && blockers.length === 0, errors: [], blockers, prematureRows }
}

export function formatPreflight(result) {
  if (!result.valid) {
    return ['hosted acceptance preflight: INVALID', ...result.errors.map(error => `  - ${error}`)].join('\n')
  }
  if (!result.ok) {
    const lines = [
      'hosted acceptance preflight: REFUSED',
      `  observed rows recorded while prerequisites are unmet: ${result.prematureRows.join(', ')}`,
    ]
    for (const blocker of result.blockers) lines.push(`  - ${blocker.id}: ${blocker.state} — ${blocker.note}`)
    return lines.join('\n')
  }
  if (!result.ready) {
    const lines = ['hosted acceptance preflight: NOT READY']
    for (const blocker of result.blockers) lines.push(`  - ${blocker.id}: ${blocker.state} — ${blocker.note}`)
    return lines.join('\n')
  }
  return 'hosted acceptance preflight: READY'
}

function parseArgs(argv) {
  const command = argv[0]
  let file = DEFAULT_REGISTER
  let json = false
  for (let index = 1; index < argv.length; index++) {
    if (argv[index] === '--json') json = true
    else if (argv[index] === '--file' && typeof argv[index + 1] === 'string') { file = resolve(argv[++index]) }
    else return { error: `unexpected argument: ${argv[index]}` }
  }
  if (command !== 'validate' && command !== 'status' && command !== 'preflight') {
    return { error: 'usage: hosted-kit.mjs <validate|status|preflight> [--file <path>] [--json]' }
  }
  return { command, file, json }
}

function load(file) {
  try {
    return { value: JSON.parse(readFileSync(file, 'utf8')) }
  } catch (error) {
    return { error: error instanceof Error && error.message.includes('ENOENT') ? `register not found: ${file}` : 'register could not be read as JSON' }
  }
}

function main(argv) {
  const args = parseArgs(argv)
  if (args.error) { console.error(args.error); return 2 }
  const loaded = load(args.file)
  if (loaded.error) { console.error(loaded.error); return 1 }
  if (args.command === 'preflight') {
    const result = preflightRegister(loaded.value)
    console.log(args.json ? JSON.stringify(result, null, 2) : formatPreflight(result))
    return !result.valid ? 1 : result.ready ? 0 : 2
  }
  const result = validateRegister(loaded.value)
  if (!result.ok) {
    console.error('invalid hosted acceptance register:')
    for (const error of result.errors) console.error(`  - ${error}`)
    return 1
  }
  if (args.command === 'validate') { console.log('hosted acceptance register: valid'); return 0 }
  const status = registerStatus(loaded.value)
  console.log(args.json ? JSON.stringify(status, null, 2) : formatStatus(status))
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
