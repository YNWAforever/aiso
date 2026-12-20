import { afterAll, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PulseReportView } from '@/components/pulse/PulseReportView'
import { VisibilityView } from '@/components/pulse/VisibilityView'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { SovChart } from '@/components/pulse/SovChart'
import type { PulseView } from '@/lib/view-models/pulse'
import type { SavedTaskRead } from '@/lib/conversation-studio/saved-task'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
function fixture(state:'ready'|'empty'|'error'):PulseView{return {client:{id:'owned-client',brand_name:'Fixture brand'},observations:{state,latestKpi:state==='ready'?{sovScore:0,brandMentions:0,totalQueries:10,platformCount:1,scanWeek:'2026-09-06'}:null,latestWeek:state==='ready'?'2026-09-06':null,series:state==='ready'?[{platform:null,points:[{week:'2026-08-23',sov:0},{week:'2026-08-30',sov:null},{week:'2026-09-06',sov:null}]},{platform:'openai',points:[{week:'2026-08-23',sov:25},{week:'2026-08-30',sov:null},{week:'2026-09-06',sov:null}]}]:[]},prompts:{state,data:state==='ready'?[{id:'p1',question:'Which local service is suitable?',category:'brand_query',language:'en',is_active:true}]:[]},missed:{state,data:state==='ready'?[{platform:'openai',question:'Which local service is suitable?',competitors_mentioned:['Other brand'],scan_week:'2026-08-23'}]:[]}}}
const savedDiscussion: SavedTaskRead = { state: 'ready', thread: { id: 'thread-pulse', title: 'Why the brand was missed', updatedAt: '2026-11-15T00:00:00Z', turnCount: 2, outcomeExcerpt: 'Two saved answers missed the brand.', skill: 'visibility_now', visibility: 'private', mine: true } }
const render=(state:'ready'|'empty'|'error',lang:string,saved:SavedTaskRead|null=null)=>renderToStaticMarkup(<main className="mx-auto max-w-5xl p-6"><h1>{(lang==='en'?en:zh).pulseView.title}</h1><PulseReportView view={fixture(state)} lang={lang} savedDiscussion={saved}/></main>)
it.each(['en','zh-HK'])('preserves observed zero and unavailable gaps in %s',lang=>{const copy=(lang==='en'?en:zh).pulseView;const html=render('ready',lang);expect(html).toContain('0%');expect(html).toContain(copy.unknown);expect(html).toContain(copy.gaps);expect(html).toContain('25%');expect(html).toContain(copy.freshness);expect(render('empty',lang)).not.toContain('0%');expect(render('error',lang)).toContain(copy.error);expect(render('error',lang)).not.toContain('0%')})
it.each(['en','zh-HK'])('answers baseline, change and next action in reading order in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView
 const html=render('ready',lang)
 expect(html.indexOf(copy.report.whatChanged)).toBeGreaterThan(html.indexOf(copy.visibility.mentionRate))
 expect(html.indexOf(copy.report.next)).toBeGreaterThan(html.indexOf(copy.report.whatChanged))
 expect(html).toContain(copy.report.evidence)
 expect(html).toContain(`?step=improve`)
 expect(html).toContain(copy.report.nextBody)
 expect(html).toContain(copy.report.askAi)
 const handoff = html.match(/href="([^"]*\/assistant\?[^"]*)"/)?.[1]?.replace(/&amp;/g, '&')
 expect(handoff).toBeTruthy()
 const handoffUrl = new URL(handoff!, 'https://fixture.invalid')
 expect(handoffUrl.searchParams.get('task')).toBe('pulse')
 expect(handoffUrl.searchParams.get('ask')).toBe(copy.report.askPrompt)
})

it.each(['en','zh-HK'])('puts the saved discussion for this report back on the next-action card in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView.report
 const html=render('ready',lang,savedDiscussion)
 expect(html).toContain(copy.savedDiscussion)
 expect(html).toContain('Why the brand was missed')
 expect(html).toContain('Two saved answers missed the brand.')
 expect(html).toContain(`href="/${lang}/dashboard/owned-client/assistant?thread=thread-pulse"`)
 expect(html).not.toContain(copy.savedDiscussionUnavailable)
})

it.each(['en','zh-HK'])('falls back to the stored turn count when the newest reply has no excerpt in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView.report
 const saved: SavedTaskRead = { state: 'ready', thread: { ...savedDiscussion.thread, outcomeExcerpt: null } }
 const html=render('ready',lang,saved)
 expect(html).toContain(lang==='en'?'2 turns':'共 2 輪')
 expect(html).not.toContain(copy.savedDiscussionUnavailable)
})

it.each(['en','zh-HK'])('names a failed saved-discussion read without inventing a thread in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView.report
 const html=render('ready',lang,{state:'unavailable'})
 expect(html).toContain(copy.savedDiscussionUnavailable)
 expect(html).not.toContain('/assistant?thread=')
})

it.each(['en','zh-HK'])('offers a baseline action without inventing a value when empty in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView
 const html=render('empty',lang)
 expect(html).toContain(copy.report.changeUnavailable)
 expect(html).toContain(copy.report.nextBaseline)
 expect(html).toContain(`?step=monitor`)
 expect(html).not.toContain('0%')
 expect(html).not.toContain(copy.report.nextBody)
 expect(html).not.toContain(copy.report.askAi)
})

it.each(['en','zh-HK'])('keeps a read failure separate from an empty baseline in %s',lang=>{
 const copy=(lang==='en'?en:zh).pulseView
 const html=render('error',lang)
 expect(html).toContain(copy.error)
 expect(html).toContain(copy.report.nextRetry)
 expect(html).not.toContain('0%')
})

it('does not connect null observations in the rendered chart',()=>{const tree=SovChart({data:[{week:'2026-09-06',sov:null}]});const chart=tree.props.children[1].props.children.props.children;const line=chart.props.children[3];expect(line.props.connectNulls).toBe(false);expect(chart.props.data[0].sov).toBeNull()})
afterAll(()=>{const dir=process.env.C8C_HTML_DIR;if(!dir)return;mkdirSync(dir,{recursive:true});for(const lang of ['en','zh-HK']){writeFileSync(join(dir,`${lang}-copy.json`),JSON.stringify((lang==='en'?en:zh).pulseView));for(const state of ['ready','empty','error'] as const)writeFileSync(join(dir,`${lang}-${state}.html`),render(state,lang,state==='ready'?savedDiscussion:null))}})

it.each(['en','zh-HK'])('shows partial coverage and keeps sample charts in %s',lang=>{
 const v=fixture('ready');v.observations.state='partial';v.observations.coverage={expected:null,recorded:40,collected:40,declined:0,classified:31,mentioned:3,settled:40,collectionRate:null,classificationRate:31/40,mentionRate:3/31,provenance:'legacy'};v.observations.latestKpi={sovScore:300/31,brandMentions:3,totalQueries:31,platformCount:1,scanWeek:'2026-10-05'};
 const html=renderToStaticMarkup(<PulseReportView view={v} lang={lang}/>);const c=(lang==='en'?en:zh).pulseView;expect(html).toContain(c.partial);expect(html).toContain(c.legacyCoverage);expect(html).toContain('result=incomplete');expect(html).toContain('9.7%');
});

it.each(['en','zh-HK'])('shows the saved visibility summary before the platform details in %s',lang=>{
 const html=renderWithIntl(<VisibilityView view={fixture('ready')} lang={lang} now={new Date('2026-09-07T00:00:00Z')}/>,lang)
 const headline=html.indexOf('id="visibility-headline"')
 const grid=html.indexOf('id="platform-grid-heading"')
 expect(headline).toBeGreaterThan(-1)
 expect(grid).toBeGreaterThan(headline)
 expect(html.slice(headline,grid)).toContain('0%')
 expect(html).not.toContain('data-testid="monitor-status"')
})
