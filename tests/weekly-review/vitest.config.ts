import base from '../../vitest.config'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  ...base,
  test: { ...base.test, include: ['tests/weekly-review/browser.spec.ts'], hookTimeout: 90000, testTimeout: 60000,
    reporters: ['default'], outputFile: undefined },
})
