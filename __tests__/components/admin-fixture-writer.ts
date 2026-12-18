import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { build } from 'vite'
export async function writeAdminFixture() {
  const dir = process.env.AISO_ADMIN_HTML_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const entry = join(resolve(dir), 'entry.tsx')
  writeFileSync(entry, `import React,{useEffect,useState}from'react';import{createRoot}from'react-dom/client';import{NextIntlClientProvider}from'next-intl';import{AdminDirectory}from'@/components/admin/AdminDirectory';import{SchemaHealthPanel}from'@/components/admin/SchemaHealthPanel';import en from '@/messages/en.json';import zh from '@/messages/zh-HK.json';function Fixture(){const[query,setQuery]=useState({view:'users',page:1,q:'',accountId:null});const[health,setHealth]=useState({status:'attention',checkedAt:'2026-10-12T00:00:00Z',checks:[{key:'monitoring',missing:['pulse_runs.purpose']}]});const[activationEnabled,setActivationEnabled]=useState(false);const[cohortsEnabled,setCohortsEnabled]=useState(false);const[lang,setLang]=useState(document.documentElement.lang);useEffect(()=>{window.aisoAdminQuery=setQuery;window.aisoAdminHealth=setHealth;window.aisoAdminActivation=enabled=>setActivationEnabled(!!enabled);window.aisoAdminCohorts=enabled=>setCohortsEnabled(!!enabled);window.aisoAdminLang=next=>{document.documentElement.lang=next;setLang(next)}},[]);return React.createElement(NextIntlClientProvider,{locale:lang,messages:lang==='en'?en:zh,timeZone:'UTC'},React.createElement(AdminDirectory,{lang,query,activationEnabled,cohortsEnabled},React.createElement(SchemaHealthPanel,{health})))}createRoot(document.getElementById('root')).render(React.createElement(Fixture));`)

  await build({ configFile: false, envDir: false, oxc: { jsx: { development: false } },
    resolve: { alias: { '@': resolve('.'), 'next/link': resolve('tests/fixtures/admin-link.tsx') } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { outDir: resolve(dir), emptyOutDir: false, lib: { entry, name: 'AdminFixture', formats: ['iife'], fileName: () => 'fixture.js' } },
  })
  unlinkSync(entry)
}
