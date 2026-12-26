import { defineConfig } from 'vitest/config'
import base from '../../vitest.config'

export default defineConfig({...base,test:{...base.test,include:['tests/weekly-review/postgres.spec.ts'],
  hookTimeout:90000,testTimeout:120000,reporters:['default'],outputFile:undefined}})
