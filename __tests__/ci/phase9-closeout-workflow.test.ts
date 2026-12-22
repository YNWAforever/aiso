import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/phase9-closeout.yml'), 'utf8')

describe('Phase 9 automatic closeout workflow', () => {
  it('runs daily and by manual dispatch under a concurrency group', () => {
    expect(workflow).toContain('name: Phase 9 evidence closeout')
    expect(workflow).toContain("cron: '43 3 * * *'")
    expect(workflow).toContain('workflow_dispatch:')
    expect(workflow).toContain('group: phase9-evidence-closeout')
    expect(workflow).toContain('cancel-in-progress: false')
  })

  it('is read-only with no deploy, push, PR, Worker or Vercel mutation command', () => {
    expect(workflow).toMatch(/permissions:\s*\n\s*contents: read\b/)
    expect(workflow).not.toMatch(/contents:\s*write|pull-requests:\s*write|actions:\s*write|id-token:\s*write/)
    expect(workflow).not.toMatch(/\bgit\s+push\b|\bgit\s+commit\b|\bgh\s+pr\b|\bvercel\b|\bwrangler\b|\bnpm\s+run\s+deploy\b|\bdeploy\b/)
  })

  it('wires only optional non-secret window variables and an optional read-only database secret', () => {
    expect(workflow).toContain('PULSE_PILOT_CLIENT_IDS: ${{ vars.PULSE_PILOT_CLIENT_IDS }}')
    expect(workflow).toContain('PULSE_PILOT_START_AT: ${{ vars.PULSE_PILOT_START_AT }}')
    expect(workflow).toContain('DATABASE_URL: ${{ secrets.PHASE9_READ_DATABASE_URL }}')
    expect(workflow).not.toContain('PULSE_PILOT_OPENROUTER_API_KEY')
    expect(workflow).not.toContain('OPENROUTER_API_KEY')
    expect(workflow).not.toContain('PULSE_PILOT_ENABLED')
  })

  it('writes the closeout receipt, exposes the step summary and uploads artifacts even on stop', () => {
    expect(workflow).toContain('node scripts/operator/phase9-operator.ts closeout --out artifacts/phase9/closeout.json')
    expect(workflow).toContain('tee artifacts/phase9/closeout.log')
    expect(workflow).toContain('GITHUB_STEP_SUMMARY')
    expect(workflow).toContain('uses: actions/upload-artifact@v4')
    expect(workflow).toContain('name: phase9-closeout')
    expect(workflow.match(/if: always\(\)/g)?.length).toBeGreaterThanOrEqual(2)
    expect(workflow).toContain('set -o pipefail')
  })
})
