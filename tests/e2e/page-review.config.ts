import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: '../..',
  testMatch: 'tests/e2e/page-review.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'artifacts/page-review-browser',
  use: { screenshot: 'off', trace: 'off', video: 'off' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 960 } } },
    { name: 'mobile', use: { ...devices['Pixel 5'], viewport: { width: 375, height: 812 } } },
  ],
})
