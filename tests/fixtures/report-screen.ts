import { test as base, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import type { ListData } from './report-lists'

export const test = base.extend<object, { bundle: string }>({
  bundle: [async ({}, use) => {
    const { build } = await import('vite')
    const output = await build({ configFile: false, envDir: false, logLevel: 'error',
      resolve: { alias: { '@': resolve('.'), 'next/link': resolve('tests/fixtures/admin-link.tsx') } },
      define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
      build: { write: false, lib: { entry: resolve('tests/fixtures/report-lists.tsx'), name: 'ReportLists', formats: ['iife'] } },
    })
    const result = Array.isArray(output) ? output[0] : output
    if (!('output' in result) || result.output[0]?.type !== 'chunk') throw new Error('Missing report list bundle')
    await use(result.output[0].code)
  }, { scope: 'worker' }],
})
export async function mount(page: Page, bundle: string, data: ListData) {
  await page.route('**/*', route => route.abort())
  await page.route('http://reports.test/list', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><main id="root"></main><script type="application/json" id="list-data">${JSON.stringify(data)}</script>` }))
  await page.goto('http://reports.test/list')
  const ready = Promise.race([
    page.getByRole('button', { name: 'Refresh rows' }).waitFor(),
    page.waitForEvent('pageerror').then(error => { throw error }),
  ])
  await page.addScriptTag({ content: bundle })
  await ready
  page.on('dialog', dialog => dialog.accept())
}
