import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

/**
 * @param {string} root
 * @param {NodeJS.ProcessEnv} environment
 * @param {(command: string, args: string[], options: {cwd: string, env: NodeJS.ProcessEnv, stdio: 'inherit'}) => {status: number | null, error?: Error}} run
 */
export async function prepareComponentFixtures(root, environment = process.env, run = spawnSync) {
  const chunks = join(root,'.next/static/chunks')
  const cssFiles = (await readdir(chunks)).filter(file=>file.endsWith('.css')).sort()
  if(!cssFiles.length) throw new Error('Production build CSS is required for component acceptance')
  const output = join(root,'.next/component-fixtures')
  await mkdir(output,{recursive:true})
  await writeFile(join(output,'build.css'),(await Promise.all(cssFiles.map(file=>readFile(join(chunks,file),'utf8')))).join('\n'))
  const env = {...environment}
  const slices = ['C8A','C8B','C8C','C8G','C9A','C9B','C9C','C9C_DRAFT','C9D','C9D_APPROVERS','C9E','C9F','C9J','AISO_SOURCES','AISO_ONBOARDING','AISO_ADMIN','AISO_PRIORITY','PROMPT_BANK','OUTREACH','AUTH_RETURN','AISO_FIRST_PULSE','AISO_AUDIT_LOOP','AISO_SHELL','AISO_REPORT','AISO_SCAN_UX','STUDIO']
  for(const slice of slices) {
    env[`${slice}_HTML_DIR`] = join(output,slice)
    env[`${slice}_CSS_PATH`] = join(output,'build.css')
    await mkdir(join(output,slice),{recursive:true})
    await copyFile(join(output,'build.css'),join(output,slice,'build.css'))
  }
  const files = ['workspace-home','portfolio','pulse-view','settings','entity','observation','opportunity','draft','change-set','approver-access','delivery','outcomes'].map(name=>`__tests__/components/${name}-render.test.tsx`)
  files.push(...['domain-verification-first-use','onboarding-wizard-bilingual','prompt-bank-editor','top-issue-card','auth-return-fixture','source-maintenance-fixture','first-pulse-fixture','audit-loop-fixture','app-shell-fixture','report-print-fixture','post-login-fixture'].map(name=>`__tests__/components/${name}.test.tsx`))
  files.push('__tests__/components/admin-directory.test.tsx')
  files.push('__tests__/components/outreach-targets.test.tsx')
  files.push('__tests__/components/suggest-questions-panel.test.tsx')
  files.push('__tests__/components/conversation-studio.test.tsx')
  files.push('__tests__/components/studio-shell-fixture.test.tsx')
  files.push('__tests__/components/studio-chat-fixture.test.tsx')
  files.push('__tests__/components/today-saved-work-render.test.tsx')
  files.push('__tests__/components/journey-render.test.tsx')
  const result = run(process.execPath,[join(root,'node_modules/vitest/vitest.mjs'),'run',...files,'--maxWorkers=1'],{cwd:root,env,stdio:'inherit'})
  if(result.error || result.status !== 0) throw new Error('Component fixture renderer failed')
}
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareComponentFixtures(process.cwd()).catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=1})
}
