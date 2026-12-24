import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
export async function writeC9cFixture(
  slice: string,
  component: string,
  module: string,
  props: object,
  html: (lang: string) => string,
  variants: Record<
    string,
    { props: object; html: (lang: string) => string }
  > = {},
  namespace: 'opportunities' | 'changeSets' | 'approverAccess' | 'delivery' | 'outcomes' | 'sources' = 'opportunities',
) {
  const dir = process.env[`${slice}_HTML_DIR`]
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const lang of ['en', 'zh-HK']) {
    const messages = lang === 'en' ? en : zh
    writeFileSync(
      join(dir, `${lang}-copy.json`),
      JSON.stringify(messages[namespace]),
    )
    writeFileSync(join(dir, `${lang}-data.json`), JSON.stringify(props))
    writeFileSync(
      join(dir, `${lang}-default.html`),
      `<div id="root">${html(lang)}</div><script id="fixture-props" type="application/json">${JSON.stringify({ props, messages, lang }).replace(/</g, '\\u003c')}</script>`,
    )
  }
  for (const [name, variant] of Object.entries(variants)) {
    for (const lang of ['en', 'zh-HK']) {
      const messages = lang === 'en' ? en : zh
      writeFileSync(
        join(dir, `${lang}-${name}.html`),
        `<div id="root">${variant.html(lang)}</div><script id="fixture-props" type="application/json">${JSON.stringify({ props: variant.props, messages, lang }).replace(/</g, '\\u003c')}</script>`,
      )
    }
  }
  const entry = join(resolve(dir), 'entry.tsx')
  writeFileSync(
    entry,
    `import React,{useEffect}from'react';import{hydrateRoot}from'react-dom/client';import{NextIntlClientProvider}from'next-intl';import{${component}}from'${module}';const d=JSON.parse(document.getElementById('fixture-props').textContent);function Fixture(){useEffect(()=>{window.c9cFixtureReady=true},[]);const c=React.createElement(${component},{...d.props,onSaved:()=>{}});return React.createElement(NextIntlClientProvider,{locale:d.lang,messages:d.messages,timeZone:"UTC"},${component === 'DraftEditor' ? "React.createElement('main',null,React.createElement('h1',null,'Draft fixture'),c)" : 'c'})}hydrateRoot(document.getElementById('root'),React.createElement(Fixture));`,
  )
  const navigationShim=join(resolve(dir),'navigation-shim.js')
  writeFileSync(navigationShim, component==='SourcePackWorkspace'
    ? "export function useRouter(){return {refresh(){window.dispatchEvent(new Event('fixture-refresh'))}}}"
    : "export function useParams(){const [,lang,,clientId]=location.pathname.split('/');return {lang,clientId}}\nexport function usePathname(){return location.pathname}\nexport function useSearchParams(){return new URLSearchParams(location.search)}\nexport function useRouter(){return {push(href){location.assign(href)},replace(href){location.assign(href)},refresh(){location.reload()},prefetch(){}}}")
  // Browser fixtures render components that link to other routes; a plain anchor
  // avoids bundling Next's client router (and its process.env reads) into the
  // standalone HTML fixture.
  const linkShim=join(resolve(dir),'link-shim.js')
  writeFileSync(linkShim,"import React from 'react';export default function Link({href,prefetch,children,...props}){return React.createElement('a',{href,...props},children)}")
  await build({
    configFile: false,
    envDir: false,
    oxc: { jsx: { development: false } },
    resolve: { alias: { '@': resolve('.'),'next/link':linkShim,'next/navigation':navigationShim } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: resolve(dir),
      emptyOutDir: false,
      lib: {
        entry,
        name: 'C9cFixture',
        formats: ['iife'],
        fileName: () => 'fixture.js',
      },
    },
  })
  unlinkSync(entry)
  unlinkSync(navigationShim)
  unlinkSync(linkShim)
}
