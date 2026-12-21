import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ROUTE_DISPOSITIONS, ROUTE_MANIFEST, routePatternOf, type RouteManifestEntry,
} from '@/lib/operating-loop/route-manifest'

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) walk(path, out)
    else if (entry.name === 'page.tsx') out.push(path)
  }
  return out
}

const pageFiles = [...walk('app/[lang]'), ...walk('app/admin')].sort()
const byFile = new Map(ROUTE_MANIFEST.map(entry => [entry.file, entry]))
const byRoute = new Map(ROUTE_MANIFEST.map(entry => [routePatternOf(entry.file), entry]))

function source(file: string): string {
  return readFileSync(join(process.cwd(), file), 'utf8')
}

describe('route inventory manifest', () => {
  it('publishes every route and direct destination in manifest order', () => {
    const rows = source('docs/ux/guided-route-map.md').split(/\r?\n/).filter(line => line.startsWith('| `/'))
    expect(rows).toEqual(ROUTE_MANIFEST.map(entry =>
      `| \`${routePatternOf(entry.file)}\` | ${entry.disposition} | ${entry.target ? `\`${entry.target}\`` : '—'} |`,
    ))
  })

  it('keeps presentation switches out of the server flags and example environment', () => {
    for (const file of ['lib/flags.ts', '.env.example']) {
      expect(source(file), file).not.toMatch(/guided_operating_loop|guided_rollout|sme_copilot_ui/i)
    }
  })

  it('classifies every page.tsx under app/[lang] and app/admin', () => {
    expect([...byFile.keys()].sort()).toEqual(pageFiles)
    const dispositions = new Set(ROUTE_DISPOSITIONS)
    for (const entry of ROUTE_MANIFEST) {
      expect(dispositions.has(entry.disposition), entry.file).toBe(true)
    }
  })

  it('has unique file paths and route patterns', () => {
    expect(new Set(ROUTE_MANIFEST.map(entry => entry.file)).size).toBe(ROUTE_MANIFEST.length)
    expect(new Set(ROUTE_MANIFEST.map(entry => routePatternOf(entry.file))).size).toBe(ROUTE_MANIFEST.length)
  })

  it('redirects to a canonical target in one hop, never to another redirect', () => {
    const redirects = ROUTE_MANIFEST.filter(entry => entry.disposition === 'redirect')
    expect(redirects.length).toBeGreaterThan(20)
    for (const entry of redirects) {
      expect(entry.target, `${entry.file} needs a target`).toBeTruthy()
      const target = byRoute.get(entry.target!)
      expect(target, `${entry.file} -> ${entry.target}`).toBeDefined()
      expect(target!.disposition, `${entry.file} -> ${entry.target}`).toBe('canonical')
      expect(target!.target, `${entry.file} must not chain through ${entry.target}`).toBeUndefined()
      expect(target!.file).not.toBe(entry.file)
    }
  })

  it('keeps every legacy adapter thin: only redirect helpers, no presentation imports or JSX', () => {
    const allowed = new Set([
      '@/lib/operating-loop/server-redirect',
      '@/lib/operating-loop/redirects',
    ])
    for (const entry of ROUTE_MANIFEST.filter(item => item.disposition === 'redirect')) {
      const text = source(entry.file)
      const specs = [...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]!)
      expect(specs.length, entry.file).toBeGreaterThan(0)
      for (const spec of specs) expect(allowed.has(spec), `${entry.file} imports ${spec}`).toBe(true)
      expect(text, entry.file).toMatch(/legacy(?:Brand|Step|Combined|Pulse|ThisMonth)Redirect\(/)
      expect(text, entry.file).not.toMatch(/return\s*</)
      expect(text, entry.file).not.toContain("'use client'")
      expect(text, entry.file).not.toContain("'use server'")
    }
  })

  it('never lets a canonical or public route import another page module', () => {
    const pageImport = /from\s+['"](?:@\/app\/|(?:\.\.?\/)+)[^'"]*page['"]/
    for (const entry of ROUTE_MANIFEST) {
      expect(source(entry.file), entry.file).not.toMatch(pageImport)
    }
  })

  it('keeps the brand root as a dispatcher with no ?step= rendering branches', () => {
    const root = source('app/[lang]/dashboard/[clientId]/page.tsx')
    expect(root).toContain('legacyStepRedirect')
    expect(root).not.toContain('step ===')
    expect(root).not.toContain('guidedStepRedirect')
  })

  it('requires the operator console to remain outside customer canonical routes', () => {
    const operator = ROUTE_MANIFEST.filter((entry: RouteManifestEntry) => entry.disposition === 'operator')
    expect(operator.map(entry => routePatternOf(entry.file)).sort()).toEqual([
      '/[lang]/admin/authority', '/admin', '/admin/accounts/[accountId]/approvers', '/admin/billing',
    ])
  })
})
