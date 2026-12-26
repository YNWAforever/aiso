import {defineConfig} from 'vitest/config'
import base from '../../../vitest.config'

export default defineConfig({...base,test:{...base.test,include:['tests/weekly-review/uat/session.spec.ts'],
  hookTimeout:180000,testTimeout:600000,reporters:['default'],outputFile:undefined}})
