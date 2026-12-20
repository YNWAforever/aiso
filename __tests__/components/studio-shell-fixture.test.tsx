import { afterAll, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { StudioDocuments, StudioConnections, StudioTools } from '@/components/dashboard/StudioSecondaryViews'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
const clientId = '11111111-1111-4111-8111-111111111111'
it.each(['en', 'zh-HK'])('renders READ states and existing flow links in %s', lang => {
  const copy = (lang === 'en' ? en : zh).conversationStudio
  const missing = renderWithIntl(<StudioDocuments clientId={clientId} documents={null} outputs={null} />, lang)
  expect(missing).toContain(copy.readUnavailable)
  const docs = renderWithIntl(<StudioDocuments clientId={clientId} documents={{ items: [{ id: 'doc', label: 'Approved facts', versionId: 'version', versionNumber: 2, approvedAt: '2026-10-28', importedAt: '2026-10-27' }], truncated: true }} outputs={{ items: [{ id: 'item-id', title: 'Output title', revision: 3, status: 'draft', updatedAt: '2026-10-29' }], truncated: true }} />, lang)
  expect(docs).toContain('/actions/item-id?view=review')
  expect(docs).toContain('Approved facts')
  expect(docs).toContain(copy.evidence.documentsTruncated)
  expect(docs).toContain(copy.views.documents.outputsTruncated)
  expect(docs).not.toMatch(/<button|<form|attach=/)
  const connections = renderWithIntl(<StudioConnections clientId={clientId} connection={{ sourceStatus: 'bound', state: { kind: 'synced', dataThrough: '2026-10-26' } }} />, lang)
  expect(connections).toContain(`/${lang}/dashboard/${clientId}/assets`)
  expect(connections).toContain('2026-10-26')
  expect(connections).toContain(copy.connections.settingsUnavailable)
  expect(connections).toContain(copy.connections.readScopeNote)
  expect(connections).not.toMatch(/<button|<form|Harbour|WI-DEMO|fetch/)
  const tools = renderWithIntl(<StudioTools clientId={clientId} features={{}} admin={false} />, lang)
  expect(tools).not.toContain('/admin')
  expect(tools).not.toContain('?step=')
  expect(tools).toContain(`/${lang}/dashboard/${clientId}/actions/scan`)
})

// Same production components and memory provider; only the Next router transport
// is replaced. This fixture is never served as an application/auth bypass.
afterAll(async () => {
  const directory = process.env.STUDIO_HTML_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  const entry = join(resolve(directory), 'shell-entry.tsx')
  const navigation = join(resolve(directory), 'navigation.tsx')
  const link = join(resolve(directory), 'link.tsx')
  writeFileSync(navigation, `import {useSyncExternalStore} from 'react';
export function navigate(href){history.pushState({},'',href);window.dispatchEvent(new PopStateEvent('popstate'));window.scrollTo(0,0)}
export function usePathname(){return useSyncExternalStore(cb=>{window.addEventListener('popstate',cb);return()=>window.removeEventListener('popstate',cb)},()=>location.pathname)}
export function useRouter(){return {push:navigate,refresh:()=>location.reload()}}
export function useSearchParams(){return new URLSearchParams(location.search)}
export function useParams(){const parts=usePathname().split('/');return {lang:parts[1],clientId:parts[3]}}
`)
  writeFileSync(link, `import React from 'react';import {navigate} from './navigation';export default function Link({href,onClick,prefetch,replace,scroll,...props}){return <a href={href} {...props} onClick={e=>{onClick?.(e);if(!e.defaultPrevented&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.button===0){e.preventDefault();navigate(href)}}}/>}`)
  writeFileSync(entry, `import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import {usePathname} from 'next/navigation';import Link from 'next/link';import {StudioSessionProvider,useStudioSession} from '@/components/dashboard/StudioSession';
import {DashboardChrome} from '@/components/dashboard/shell/DashboardChrome';import {DashboardSidebar} from '@/components/dashboard/DashboardSidebar';
import {TopBar} from '@/components/dashboard/shell/TopBar';
import {OperatingSectionTabs} from '@/components/dashboard/shell/OperatingSectionTabs';
import {AssistantPanelNav} from '@/components/operating/AssistantPanelNav';
import {ConversationStudio} from '@/components/dashboard/ConversationStudio';import {StudioThreads,StudioDocuments,StudioConnections,StudioTools} from '@/components/dashboard/StudioSecondaryViews';import {StudioOverviewView,StudioWeeklyView} from '@/components/dashboard/StudioOverviewViews';
import {savedStudioEvidence} from '@/__tests__/helpers/studio-evidence';import {resolveCommercialEntitlement} from '@/lib/tier';
import en from '@/messages/en.json';import zh from '@/messages/zh-HK.json';

import {matchesThread,matchedPromptExcerpt,normalizeThreadSearch,threadSkillLabelKey} from '@/lib/conversation-studio/thread-list';
import {skillForThread} from '@/lib/conversation-studio/skills';
import {focusWeeklyReply,selectedWeekFocus} from '@/lib/conversation-studio/selected-week';
import {requestedPulseWeek,selectWeeklyPulse,weeklyFollowupFocus,weeklyObservation} from '@/lib/conversation-studio/weekly-view';
const weeks={status:'ok',data:[{week:'2026-10-26',sovScore:37.5,brandMentions:15,totalQueries:40},{week:'2026-10-19',sovScore:30,brandMentions:12,totalQueries:40},{week:'2026-10-12',sovScore:22.5,brandMentions:9,totalQueries:40}]};

function fixturePulse(turn, last) {
  const focus=turn.sourceTurnId ? selectedWeekFocus(turn.prompt) : !turn.task&&weeklyFollowupFocus(turn.prompt);
  if(focus&&last?.reply.weeklyPulse) {
    const followup=focusWeeklyReply(last.reply.weeklyPulse,focus,weeklyObservation(last.reply.weeklyPulse,last.reply.observations));
    if(followup)return {...turn.reply,template:'pulse',observations:[],weeklyPulse:{...followup,sourceTurnId:turn.sourceTurnId}};
  }
  if(turn.reply?.template!=='pulse') return turn.reply;
  const snapshot=selectWeeklyPulse(requestedPulseWeek(turn.prompt)??savedStudioEvidence.week,weeks);
  if(snapshot.status==='ready'&&snapshot.current.week==='2026-10-19') snapshot.comparison={status:'matched',question:'Which bakery delivers in Central?',platform:'perplexity-sonar',improvement:'start',
    previous:{id:'10000000-0000-4000-8000-000000000011',week:'2026-10-12',mentioned:true,excerpt:'Example Bakery delivers in Central.'},
    current:{id:'10000000-0000-4000-8000-000000000012',week:'2026-10-19',mentioned:false,excerpt:'Harbour Bakery offers local delivery.'}};
  if(snapshot.status==='ready'&&snapshot.current.week==='2026-10-26') snapshot.comparison={status:'matched',question:'Who delivers sourdough?',platform:'gemini-flash',movement:{gained:2,lost:1,unchanged:5},coverage:{matched:8,currentOnly:3,previousOnly:1},
    previous:{id:'10000000-0000-4000-8000-000000000021',week:'2026-10-19',mentioned:false,excerpt:'Harbour delivers sourdough.'},
    current:{id:'10000000-0000-4000-8000-000000000022',week:'2026-10-26',mentioned:true,excerpt:'Example Bakery now offers sourdough delivery.'},
    improvement:'start',improvementTarget:'opposite',opposite:{question:'Where can I buy a rye loaf?',platform:'perplexity-sonar',previous:{id:'10000000-0000-4000-8000-000000000023',week:'2026-10-19',mentioned:true,excerpt:'Example Bakery sells rye loaves.'},
      current:{id:'10000000-0000-4000-8000-000000000024',week:'2026-10-26',mentioned:false,excerpt:'Island Bakery bakes rye loaves.'}}};
  if(snapshot.status==='ready'&&snapshot.previous&&localStorage.getItem('studio-unmatched-coverage')) snapshot.comparison={status:'unmatched',coverage:{matched:0,currentOnly:2,previousOnly:3}};
  return {...turn.reply,weeklyPulse:snapshot};
}

// Synthetic persistence for the offline fixture: the production provider still
// uses the real thread endpoints, so reload can prove the UI hydrates.
const studioKey=()=>{const account=new URLSearchParams(location.search).get('account')||'account-a';const client=location.pathname.split('/')[3];return 'studio-threads:'+account+':'+client};
const studioRead=()=>{try{return JSON.parse(localStorage.getItem(studioKey())||'[]')}catch{return[]}};
const studioWrite=list=>localStorage.setItem(studioKey(),JSON.stringify(list));
const studioJson=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
// Two tabs can share the fixture store while acting as different brand members.
const studioViewer=()=>sessionStorage.getItem('studio-fixture-member') || 'owner';
const studioMine=t=>t.mine!==false && (t.owner || 'owner')===studioViewer();
const studioVisible=t=>studioMine(t) || t.visibility==='shared';
const studioThread=t=>({id:t.id,title:t.title,goal:t.goal,week:t.week,kind:t.kind,sourceTitle:t.sourceTitle,createdAt:t.createdAt,updatedAt:t.updatedAt,turnCount:t.turns.length,mine:studioMine(t),visibility:t.visibility||'private',pinned:Boolean(t.pinned),archived:Boolean(t.archived)});
function studioList(list, params) {
  const archived = params.get('archived') === '1';
  const query = params.get('q') || '';
  const locale = params.get('locale') || 'en';
  const copy = (locale === 'zh-HK' ? zh : en).conversationStudio;
  const limit = archived ? 200 : 50;
  const visible = list.filter(studioVisible).filter(item => Boolean(item.archived) === archived).map(item => {
    const skill = skillForThread({skill:item.skill, firstTask:item.turns[0]?.task});
    const key = threadSkillLabelKey(skill);
    const label = key?.split('.').reduce((obj, part) => obj[part], copy);
    const turn = query && item.turns.filter(turn => turn.id && typeof turn.prompt === 'string' && normalizeThreadSearch(turn.prompt).includes(normalizeThreadSearch(query))).sort((a,b) => b.position - a.position)[0];
    return {...studioThread(item), skill, matches: Boolean(turn) || matchesThread(item, query, label), ...(turn && {matchedTurn:{id:turn.id,excerpt:matchedPromptExcerpt(turn.prompt,query)}})};
  }).filter(item => item.matches).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  const cursor = params.get('cursor');
  const offset = cursor ? visible.findIndex(item => item.id === cursor) + 1 : 0;
  const page = visible.slice(offset, offset + limit);
  const truncated = offset + page.length < visible.length;
  return studioJson({threads:page.map(({matches,turns,...record}) => record), truncated, nextCursor:truncated ? page.at(-1).id : null});
}
const studioFetch=window.fetch.bind(window);
window.fetch=async(input,init={})=>{const url=typeof input==='string'?input:input.url;if(url.includes('/studio/dataforseo/settings'))return studioJson({enabled:true});if(url.includes('/studio/dataforseo'))return studioJson({snapshot:{status:'ok',locationPending:true,week:{weekStart:'2026-11-02',timeZone:'Asia/Hong_Kong',remaining:19,cap:20},locationCode:2344,languageCode:'zh-TW',keyword:'fixture',items:[]}});if(url.includes('/studio/search-console'))return studioJson({snapshot:{status:'ok',country:'hkg',completeness:'complete',window:{startDate:'2026-10-03',endDate:'2026-10-30',timeZone:'America/Los_Angeles',lagDays:3},totals:{clicks:20,impressions:500,ctr:0.04,position:4.9},topQueries:[{query:'buy widgets',clicks:5,impressions:100}]}});const match=url.match(new RegExp('/api/dashboard/clients/([^/]+)/studio/threads(?:/([^/?]+))?(?:/turns)?(?:[?](.*))?$'));if(!match)return studioFetch(input,init);const method=(init.method||'GET').toUpperCase();const list=studioRead();if(!match[2]){if(method==='GET'){return studioList(list,new URLSearchParams(match[3]||''))}const body=JSON.parse(init.body);const now=new Date().toISOString();const created={id:crypto.randomUUID(),owner:studioViewer(),title:body.title,goal:body.goal,week:body.week==null?null:body.week,kind:body.kind,sourceTitle:body.sourceTitle==null?null:body.sourceTitle,turns:[],createdAt:now,updatedAt:now};studioWrite([created,...list]);return studioJson({thread:studioThread(created)},201)}const found=list.find(item=>item.id===match[2]);if(!found || !studioVisible(found)){if(method==='GET'&&document.documentElement.dataset.scopeProbe==='fired')document.documentElement.dataset.scopeProbeMisses=String(Number(document.documentElement.dataset.scopeProbeMisses||'0')+1);return studioJson({error:'NOT_FOUND'},404)}if(method==='HEAD')return new Response(null,{status:200});
if(method==='GET')return studioJson({thread:studioThread(found),turns:found.turns});
if(!studioMine(found))return studioJson({error:'NOT_FOUND'},404);
if(method==='POST'){
  const body = JSON.parse(init.body);
  const existing = body.requestId && found.turns.find(turn => turn.requestId === body.requestId);
  if (existing) return existing.reply.weeklyPulse?.sourceTurnId === body.sourceTurnId ? studioJson({turn:existing}) : studioJson({error:'STUDIO_THREAD_CHANGED'},409);
  const last = found.turns.at(-1);
  const source = body.sourceTurnId ? found.turns.find(turn => turn.id === body.sourceTurnId && turn.receipts?.some(r => r.kind === 'compose')) : body.previousTurnId ? last : null;
  if (body.sourceTurnId && !source?.reply.weeklyPulse) return studioJson({error:'STUDIO_SOURCE_UNAVAILABLE'},409);
  if (body.previousTurnId !== undefined && body.previousTurnId !== (last?.id ?? null)) return studioJson({error:'STUDIO_THREAD_CHANGED'},409);
  const failure = localStorage.getItem('studio-fail-next-append');
  localStorage.removeItem('studio-fail-next-append');
  if (failure === 'network') throw new TypeError('Failed to fetch');
  if (failure === 'refused') return studioJson({error:'STUDIO_THREAD_FULL'},409);
  const turn = {id: crypto.randomUUID(), requestId: body.requestId, position: found.turns.length, prompt: body.prompt, task: body.task ?? null,
    reply: fixturePulse(body, source), receipts: [{kind:'compose',id:null,records:1,truncated:false,digest:'a'.repeat(64)}], attached: body.attached ?? null, live: null, createdAt: new Date().toISOString()};
  found.turns.push(turn);
  found.updatedAt = turn.createdAt;
  studioWrite(list);
  if (failure === 'after-commit') throw new TypeError('Lost acknowledgement');
  if (failure === 'partial-ack') return studioJson({turn:{id:turn.id}},201);
  return studioJson({turn},201);
}if(method==='PATCH'&&JSON.parse(init.body).position===undefined){const body=JSON.parse(init.body);for(const key of ['title','pinned','archived','visibility'])if(body[key]!==undefined)found[key]=body[key];if(body.title!==undefined||body.archived!==undefined)found.updatedAt=new Date().toISOString();studioWrite(list);return studioJson({thread:studioThread(found)})}if(method==='PATCH'){const body=JSON.parse(init.body);const turn=found.turns.find(item=>item.position===body.position);if(!turn)return studioJson({error:'NOT_FOUND'},404);turn.live=body.live;found.updatedAt=new Date().toISOString();studioWrite(list);return studioJson({turn})}return studioJson({error:'INVALID_STUDIO_THREAD'},400)};
// Force a native account navigation after UUID commit and before passive URL effects.
// This opt-in layout witness exercises the real provider, without timer ordering guesses.
function ScopeSwitchAtCommit(){const {activeId,hydrated,navigationVersion}=useStudioSession();React.useEffect(()=>{if(new URLSearchParams(location.search).has('switchAtCommit')&&hydrated&&navigationVersion>0&&activeId===null){document.documentElement.dataset.scopeProbe='armed';document.documentElement.dataset.scopeProbeMisses='0'}},[activeId,hydrated,navigationVersion]);React.useLayoutEffect(()=>{if(document.documentElement.dataset.scopeProbe!=='armed'||!new URLSearchParams(location.search).has('switchAtCommit')||!activeId||!/^[a-f0-9-]{36}$/i.test(activeId))return;document.documentElement.dataset.scopeProbe='fired';history.pushState({},'',location.pathname+'?account=account-b');window.dispatchEvent(new PopStateEvent('popstate'))},[activeId]);return null}
const brands=[{id:'${clientId}',name:'Example Brand'},{id:'22222222-2222-4222-8222-222222222222',name:'Second Brand'}];
const entitlement=resolveCommercialEntitlement({override_plan:'pro'});const features=entitlement.features;
function App(){const search=React.useSyncExternalStore(cb=>{window.addEventListener('popstate',cb);return()=>window.removeEventListener('popstate',cb)},()=>location.search);const queryParams=new URLSearchParams(location.search);const accountId=queryParams.get('account')||'account-a';const path=usePathname();const lang=path.split('/')[1];const clientId=path.split('/')[3];const assistant=path.includes('/assistant')||path.includes('/studio');const studio=assistant;const legacyView=path.split('/')[5]||'';const panel=queryParams.get('panel')||'';const fixtureView=queryParams.get('fixtureView')||'';const view=assistant?(legacyView==='connections'||legacyView==='improvements'?legacyView:({history:'threads',weekly:'weekly',documents:'documents',tools:'tools'}[panel]||fixtureView)):legacyView;const brand=brands.find(b=>b.id===(queryParams.get('brand')||clientId))||brands[0];const staff=queryParams.has('staff');const shellBrands=staff?[]:brands;const copy=(lang==='zh-HK'?zh:en).conversationStudio;
const sme=new URLSearchParams(location.search).has('sme');
const documents=new URLSearchParams(location.search).has('empty')?{items:[],truncated:false}:{items:[{id:'doc',label:'Approved brand facts',versionId:'version',versionNumber:2,approvedAt:'2026-10-28',importedAt:'2026-10-27'}],truncated:false};
const overview={visibility:{status:'ok',data:{sovScore:37.5,brandMentions:15,totalQueries:40,platformCount:3,week:'2026-10-26'}},weeks,scan:{status:'ok',data:{state:'scored',score:72,grade:'B',recordedAt:'2026-10-30T08:00:00.000Z'}},searchConsole:{status:'unbound'},opportunities:{status:'empty'}};
const selectedWeek=new URLSearchParams(location.search).get('week');const reportWeeks=selectedWeek?{status:'ok',data:weeks.data.filter(row=>row.week<=selectedWeek)}:weeks;
const suggestions=['What fees apply?', 'Which documents do I need?', 'How long does it take?'].map((question,index)=>({kind:'pulse',key:'question-'+index,question,platform:'google-aio',week:'2026-10-26',observed:'2026-10-27',observation:'10000000-0000-4000-8000-00000000000'+index}));
const content=view==='overview'?<StudioOverviewView clientId={clientId} brandName={brand.name} overview={overview}/>:view==='weekly'?<StudioWeeklyView clientId={clientId} selectedWeek={selectedWeek} weeks={reportWeeks} showTabs={false}/>:view==='threads'?<StudioThreads clientId={clientId} showTabs={false}/>:view==='documents'?<StudioDocuments clientId={clientId} documents={documents} outputs={{items:[{id:'fixture-output',title:'Existing work output',revision:1,status:'draft',updatedAt:'2026-10-29'}],truncated:false}} showTabs={false}/>:view==='connections'?<StudioConnections clientId={clientId} connection={{sourceStatus:'bound',state:{kind:'synced',dataThrough:'2026-10-26'}}} showTabs={false}/>:view==='tools'?<StudioTools clientId={clientId} features={features} admin={false} showTabs={false}/>:<ConversationStudio {...(new URLSearchParams(search).has('buying')?{smeCopilot:true,brandDomain:'example.com',improvementHome:{suggestions}}:{})} clientId={clientId} brandName={brand.name} evidence={savedStudioEvidence} sourceStatus="bound" staffView={staff} live={new URLSearchParams(location.search).has('liveChat')?{platforms:['gemini-flash','gpt-4o'],cap:10}:undefined}/>;
const assistantNav=<AssistantPanelNav lang={lang} clientId={clientId} staff={staff}/>;
const topbar=<TopBar lang={lang} brands={shellBrands} unreadCount={0} features={features} assistantBrands={staff?[]:brands.map(item=>item.id)} profile={{displayName:'Fixture Owner',email:null,isAdmin:staff,plan:'pro'}}/>;
return <NextIntlClientProvider locale={lang} messages={lang==='zh-HK'?zh:en} timeZone="UTC"><DashboardChrome sectionTabs={<OperatingSectionTabs lang={lang} brands={shellBrands} features={features}/>} sidebar={<DashboardSidebar entitlement={entitlement} brands={shellBrands}/>} topbar={topbar}>
{studio?<StudioSessionProvider key={accountId+':'+clientId} historyScope={accountId+':'+clientId} clientId={clientId} persist={!staff}><ScopeSwitchAtCommit/><div id="aiso-studio">{staff&&<section className="mx-auto max-w-6xl space-y-1 px-4 pt-4"><p className="font-semibold">{brand.name}</p><p role="note" className="as-staff-banner">{copy.staff.banner}</p><Link href={'/admin?lang='+lang+'&view=brands'} className="inline-flex min-h-11 items-center text-sm underline">{copy.staff.backToAdmin}</Link></section>}{assistantNav}{content}</div></StudioSessionProvider>:<main data-testid="dashboard-content"><h1>{(lang==='zh-HK'?zh:en).dashboard.nav_overview}</h1><a href={'/'+lang+'/dashboard/'+brand.id+'/assistant'} onClick={e=>{e.preventDefault();history.pushState({},'',e.currentTarget.href);window.dispatchEvent(new PopStateEvent('popstate'))}}>{(lang==='zh-HK'?zh:en).dashboard.operating.assistant}</a></main>}
</DashboardChrome></NextIntlClientProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
  await build({
    configFile: false, envDir: false, oxc: { jsx: { development: false } },
    resolve: { alias: { 'next/navigation': navigation, 'next/link': link, '@': resolve('.') } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { outDir: resolve(directory), emptyOutDir: false, lib: { entry, name: 'StudioShellFixture', formats: ['iife'], fileName: () => 'shell-fixture.js' } },
  })
  for (const path of [entry, navigation, link]) unlinkSync(path)
})
