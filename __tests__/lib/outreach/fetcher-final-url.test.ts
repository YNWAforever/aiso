import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The default public-URL fetcher reports an empty response.url on purpose (scan checks rely
// on it). The outreach readers must opt in, or a redirected page's relative contact links
// resolve against the address that was cited instead of the one that answered.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('outreach fetchers report the final URL', () => {
  for (const file of ['lib/outreach/page-checks.ts', 'lib/outreach/pitch-draft.ts']) {
    it(`${file} builds every page fetcher with reportFinalUrl`, () => {
      const calls = read(file).match(/createPublicUrlFetcher\(\{[^}]*\}\)/g) ?? []
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) expect(call).toContain('reportFinalUrl: true')
    })
  }
})
