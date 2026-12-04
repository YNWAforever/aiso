import { afterAll, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { renderToReadableStream } from 'react-dom/server'
import { StudioChatFixture } from '@/__tests__/helpers/studio-chat-fixture'
import { ConversationStudio } from '@/components/dashboard/ConversationStudio'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { savedStudioEvidence } from '@/__tests__/helpers/studio-evidence'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

it.each(['en', 'zh-HK'])('keeps the actual chat composer editable before an explicit Send in %s', lang => {
  const copy = (lang === 'en' ? en : zh).conversationStudio
  const html = renderWithIntl(<ConversationStudio brandName="Chat fixture brand" clientId="11111111-1111-4111-8111-111111111111" evidence={savedStudioEvidence} smeCopilot initialDraft="A question carried from Today" live={{ platforms: ['gemini-flash'], cap: 10 }} />, lang)
  expect(html).toContain('A question carried from Today')
  expect(html).toContain(copy.oneTapHint)
  expect(html).toContain(copy.composerHelp.replace(/'/g, '&#x27;'))
  expect(html).not.toContain('role="log"')
})

// Production React components and fetch transports, with Next navigation replaced
// only for this offline origin. The browser spec supplies isolated HTTP responses;
// the fixture never calls a database, a real provider or an authenticated service.
afterAll(async () => {
  const directory = resolve(process.env.STUDIO_HTML_DIR ?? '.next/component-fixtures/STUDIO')
  mkdirSync(directory, { recursive: true })
  const entry = join(directory, 'chat-entry.tsx')
  const navigation = join(directory, 'chat-navigation.tsx')
  const link = join(directory, 'chat-link.tsx')
  const serverStream = await renderToReadableStream(<StudioChatFixture lang="zh-HK" clientId="11111111-1111-4111-8111-111111111111" />)
  writeFileSync(join(directory, 'chat-initial.html'), await new Response(serverStream).text())
  writeFileSync(navigation, `export function useRouter(){return {push:href=>{history.pushState(null,'',href);window.dispatchEvent(new PopStateEvent('popstate'))},refresh:()=>location.reload()}}`)
  writeFileSync(link, `import React from 'react';export default function Link({prefetch,...props}){return <a {...props}/>}`)
  writeFileSync(entry, `import React from 'react';
import {createRoot,hydrateRoot} from 'react-dom/client';
import {StudioChatFixture} from '@/__tests__/helpers/studio-chat-fixture';
const lang=location.pathname.split('/')[1],clientId=location.pathname.split('/')[3];
const root=document.getElementById('root');
const app=<React.StrictMode><StudioChatFixture lang={lang} clientId={clientId} search={location.search}/></React.StrictMode>;
if(root.hasChildNodes()) hydrateRoot(root,app); else createRoot(root).render(app);
`)
  await build({
    configFile: false, envDir: false, oxc: { jsx: { development: false } },
    resolve: { alias: { 'next/navigation': navigation, 'next/link': link, '@': resolve('.') } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { outDir: directory, emptyOutDir: false, lib: { entry, name: 'StudioChatFixture', formats: ['iife'], fileName: () => 'chat-fixture.js', cssFileName: 'chat-build' } },
  })
})
