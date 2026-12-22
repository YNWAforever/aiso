import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

import { previewCompetitorMerge } from '@/lib/competitors/merge'

describe('competitor merge browser fixture', () => {
  it('models the reviewed bilingual alias union', () => {
    const preview = previewCompetitorMerge(
      { name: 'Morgan Stanley', aliases: ['MS'], domains: ['morganstanley.com'] },
      { name: '摩根士丹利', aliases: ['大摩'], domains: ['morganstanley.com.cn'] },
    )
    expect(preview.aliases).toEqual(['MS', '摩根士丹利', '大摩'])
    expect(preview.domains).toEqual(['morganstanley.com', 'morganstanley.com.cn'])
  })
})

afterAll(async () => {
  const directory = process.env.AISO_SHELL_HTML_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  const entry = join(resolve(directory), 'competitors-merge-entry.tsx')
  writeFileSync(entry, `
import React, { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { CompetitorsEditor } from '@/components/dashboard/CompetitorsEditor'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const lang = document.documentElement.lang === 'zh-HK' ? 'zh-HK' : 'en'
const competitors = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Morgan Stanley', aliases: ['MS'], domains: ['morganstanley.com'], created_at: '2026-10-10T00:00:00Z', updated_at: '2026-10-10T00:00:00Z' },
  { id: '22222222-2222-4222-8222-222222222222', name: '摩根士丹利', aliases: ['大摩'], domains: ['morganstanley.com.cn'], created_at: '2026-10-11T00:00:00Z', updated_at: '2026-10-11T00:00:00Z' },
]

function Fixture() {
  useEffect(() => { window.competitorMergeFixtureReady = true }, [])
  return React.createElement(NextIntlClientProvider, { locale: lang, messages: lang === 'en' ? en : zh, timeZone: 'UTC' },
    React.createElement('main', { className: 'mx-auto max-w-3xl p-4' },
      React.createElement(CompetitorsEditor, { clientId: 'client-1', initialCompetitors: competitors, max: 10 })))
}

createRoot(document.getElementById('root')).render(React.createElement(Fixture))
`)
  await build({
    configFile: false,
    envDir: false,
    oxc: { jsx: { development: false } },
    resolve: { alias: { '@': resolve('.') } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: resolve(directory), emptyOutDir: false,
      lib: { entry, name: 'CompetitorMergeFixture', formats: ['iife'], fileName: () => 'competitors-merge.js' },
    },
  })
  unlinkSync(entry)
})
