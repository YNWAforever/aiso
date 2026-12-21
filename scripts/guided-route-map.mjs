import { readFileSync, writeFileSync } from 'node:fs'
import { ROUTE_MANIFEST, routePatternOf } from '../lib/operating-loop/route-manifest.ts'

const file = new URL('../docs/ux/guided-route-map.md', import.meta.url)
const marker = '## Page inventory'
const introduction = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const offset = introduction.lastIndexOf(`\n${marker}\n`)
if (offset < 0) throw new Error('Missing page inventory heading')
const rows = ROUTE_MANIFEST.map(entry => {
  const target = entry.target ? `\`${entry.target}\`` : '—'
  return `| \`${routePatternOf(entry.file)}\` | ${entry.disposition} | ${target} |`
})
writeFileSync(file, [
  introduction.slice(0, offset), marker, '',
  '| URL pattern | Disposition | Canonical destination |', '| --- | --- | --- |', ...rows, '',
].join('\n'))
