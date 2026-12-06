import { defineConfig } from '@playwright/test'
import base from './playwright.config'

// The Studio shell fixture serves the document and API responses inside the browser test.
export default defineConfig({
  ...base,
  webServer: undefined,
  grep: /@studio-sharing\b/,
  projects: base.projects
    ?.filter(project => project.name === 'chromium' || project.name === 'mobile')
    .map(project => ({ ...project, testMatch: 'tests/e2e/studio-shell.spec.ts' })),
})
