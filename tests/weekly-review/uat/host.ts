import {createServer, type IncomingMessage} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
import {build} from 'vite'
import {ids} from '../../../__tests__/enterprise/fixture'
import {call,editor,path,resetActor,scope,seed,session} from '../../../__tests__/weekly-review/fixture'
import {pastWork} from '../../../__tests__/weekly-review/past-work'
import {addPilotReviewer} from '../../../__tests__/weekly-review/peer-fixture'
import {createExecutiveReport,decideEnterpriseArtifact,readEnterpriseArtifact} from '@/lib/enterprise/store'
import {weeklyPeriod} from '@/lib/integrations/weekly-review/policy'
import {weeklyRequest} from '@/lib/integrations/weekly-review/service'
import {GET as portfolio,POST as capture} from '@/app/api/dashboard/weekly-reviews/route'
import {demoUrl,samplePages,scenarios,type Locale,type Scenario} from './scenarios'

const run=process.env.WEEKLY_UAT_WALKTHROUGH
export const output=run==='baseline' || run==='retest'
  ? 'artifacts/weekly-review-walkthrough/'+run : 'artifacts/weekly-review-s30/uat'
const customers='/api/dashboard/weekly-reviews'
const operations=new Set(['grant','revoke','request','decide','createWork','assignWork','startWork','completeWork',
  'measureWork','acknowledgeWork','escalateWork','startRecovery','checkRecovery','captureHealth','trackRecovery'])
const localSettings={pages:samplePages,currency:'HKD',simulate:false}
export async function bundle() {
  mkdirSync(output,{recursive:true})
  const result=await build({configFile:false,logLevel:'error',
    resolve:{alias:{'@':resolve('.')}},
    define:{'process.env.NODE_ENV':'"development"'},
    build:{write:false,lib:{entry:'tests/weekly-review/uat/desk.tsx',name:'WeeklyUat',formats:['iife']}},
  })
  let js='',css=''
  for (const group of Array.isArray(result)?result:[result]) {
    if ('output' in group) for (const file of group.output) {
      if (file.type==='chunk') js=file.code
      else if (file.fileName.endsWith('.css')) css=String(file.source)
    }
  }
  if (!js || !css) throw Error('Missing UAT browser assets')
  return {js,css}
}

export function documentHtml(assets:{js:string;css:string},images?:Record<string,string>) {
  const policy="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; "+
    (images?"connect-src 'none'":"connect-src 'self'")+"; form-action 'none'; base-uri 'none'"
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${policy}"><title>Weekly review · Local acceptance</title>
    <style>${assets.css}</style></head><body><div id="root"></div>
    <script type="application/json" id="examples">${JSON.stringify(images??{}).replaceAll('<','\\u003c')}</script>
    <script>${assets.js.replace(/<\\?\/script/gi,'<\\/script')}</script></body></html>`
}

async function prepare(test:Scenario,lang:Locale) {
  await session.pg?.close()
  session.pg=null
  const pg=await seed()
  const zh=lang==='zh-HK'
  await pg.exec('reset role')
  await pg.query('update clients set brand_name=case when id=$2 then $3 else $4 end where account_id=$1',
    [ids.account,ids.client,zh?'海港手袋':'Harbour Bags',zh?'行山用品':'Trail Essentials'])
  await pg.exec('set role aeo_app')
  const stage=test.stage
  let manager=ids.manager
  const period=weeklyPeriod(new Date())
  const artifact=await createExecutiveReport(scope,ids.manager,period,lang)
  const artifactId=String(artifact.id)
  if (stage!=='unapproved') await decideEnterpriseArtifact(scope,ids.admin,
    {artifactId,decision:'approved',reason:'Local acceptance fixture',requestId:randomUUID()})
  const release={artifactId,hash:String(artifact.content_hash)}
  async function apply(body:object) {
    const response=await call(body,undefined,ids.client,null)
    if (!response.ok) throw Error('Unable to initialise the local case')
    return response.json()
  }
  if (stage!=='fresh') {
    const {revision}=await apply({op:'grant',revision:0,settings:localSettings})
    const key={revision,...release}
    if(stage==='standby' || stage==='expired' || stage==='renewal'){
      // Only the in-process test adapter is used to prepare evidence. Interactive requests use null.
      const local=async(body:object)=>{
        const res=await call(body)
        if(!res.ok) throw Error('Unable to prepare the offline review')
        return res.json()
      }
      const primary=await addPilotReviewer('Case reviewer')
      const backup=await addPilotReviewer('Case backup')
      await local({op:'diagnose'})
      const diagnosticAt=(await local({op:'rehearseSandbox',revision})).diagnostic.checkedAt
      await local({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
      const base={revision,diagnosticAt,runVersion:2}
      await local({...base,op:'decideSandbox',reviewVersion:0,decision:'accept'})
      await local({...base,op:'validateSandbox',reviewVersion:1,validationVersion:0})
      const scopeCheck={...base,reviewVersion:1,validationVersion:1,pairCheck:'c'.repeat(64)}
      await local({...scopeCheck,op:'recordPilotFollowup',expectedRevision:0,
        choice:{source:'fixture',contractRevision:7,actions:Array(6).fill('request')}})
      await local({...scopeCheck,op:'assignPilotReviewer',expectedRevision:1,
        choice:{assignee:primary,backup,assignmentVersion:0}})
      if(stage==='standby') manager=backup
      else{
        if(stage==='renewal'){
          session.user=primary
          await local({...scopeCheck,op:'recordPilotReview',expectedRevision:1,
            choice:{assignmentVersion:1,findings:['clear','mismatch','clear','clear','escalate','clear']}})
          session.user=ids.manager
        }
        await pg.exec('reset role')
        await pg.query("update weekly_review_pilot_history set review_until=clock_timestamp()-interval '1 minute' where account_id=$1 and client_id=$2 and grant_revision=$3",
          [ids.account,ids.client,revision])
        await pg.exec('set role aeo_app')
        if(stage==='renewal') await apply({op:'managePilot',kind:'take',revision,version:1,expectedRevision:0})
      }
    }
    else if (stage==='outcome') await pastWork(revision)
    else if (stage!=='granted' && stage!=='unapproved') {
      await apply({op:'request',...key})
      if (stage!=='draft') {
        session.user=ids.admin
        await apply({op:'decide',...key,version:1,decision:'accept'})
        session.user=ids.manager
        if (stage!=='accepted') {
          const {workId}=await apply({op:'createWork',...key,version:2})
          const work={workId,revision,version:2,expectedRevision:1}
          if (stage==='assigned') {
            const due=new Date(Date.now()+5*86400000).toISOString().slice(0,10)
            await apply({...work,op:'assignWork',ownerId:editor,due})
          }
          if (stage==='escalated') await apply({...work,op:'escalateWork'})
        }
      }
    }
  }
  if(session.tasks.length) throw Error('Unexpected background task')
  session.user={reviewer:ids.admin,manager,editor}[test.role]
  const snapshot=(await readEnterpriseArtifact(scope,artifactId))!.payload
  return {id:test.id,lang,token:randomUUID(),clientId:ids.client,release,snapshot,period,approved:stage!=='unapproved'}
}

async function readBody(req:IncomingMessage) {
  const chunks:Buffer[]=[]
  let length=0
  for await(const chunk of req) {
    length+=chunk.length
    if(length>16384) throw Error('Demo request too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function startDemo(assets:{js:string;css:string},interactive=false) {
  // One local operator. Serialise case changes and route calls because the test identity belongs to the fixture.
  let active:Awaited<ReturnType<typeof prepare>>|undefined
  let queue=Promise.resolve()
  const page=documentHtml(assets)
  let origin=''
  let finish:()=>void=()=>{}
  const stopped=new Promise<void>(resolve=>{finish=resolve})
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Type','application/json; charset=utf-8')
    const reply=(status:number,body:object={})=>{res.statusCode=status;res.end(JSON.stringify(body))}
    if ('http://'+req.headers.host!==origin || !req.url?.startsWith('/') || req.url.startsWith('//')) return reply(403)
    const url=new URL(req.url,origin)
    if(url.origin!==origin || (req.headers.origin && req.headers.origin!==origin)) return reply(403)
    if(url.pathname==='/' && req.method==='GET') {
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end(page)
      return
    }
    if(req.headers['x-weekly-uat']!=='local' || req.headers['sec-fetch-site']!=='same-origin' ||
       (req.method!=='GET' && (req.method!=='POST' || req.headers.origin!==origin ||
        !req.headers['content-type']?.startsWith('application/json')))) return reply(403)
    queue=queue.then(async()=>{
      const text=req.method==='POST'?await readBody(req):undefined
      const body=text ? JSON.parse(text) : null
      if (url.pathname==='/stop' && req.method==='POST' && body?.stop===true) {
        res.once('finish',finish)
        return reply(200,{stopped:true})
      }
      if(url.pathname==='/case' && req.method==='POST'){
        const item=scenarios.find(s=>s.id===body?.id)
        if(!item || !['en','zh-HK'].includes(body.lang)) return reply(400)
        if(active?.id!==item.id || active.lang!==body.lang || body.reset===true) {
          active=undefined
          active=await prepare(item,body.lang)
        }
        return reply(200,active)
      }
      if(!active || req.headers['x-weekly-run']!==active.token) return reply(409,{error:'CASE_CHANGED'})
      if(url.pathname!==path && url.pathname!==customers) return reply(404)
      if(req.method==='POST' && !operations.has(body?.op) &&
        !(body?.op==='managePilot' && (active.id==='14' || active.id==='15'))) return reply(403)
      if(body?.op==='grant' && (body.settings?.simulate!==false || body.settings?.currency!=='HKD' ||
        !Array.isArray(body.settings?.pages) || body.settings.pages.length!==2 ||
        !samplePages.every(p=>body.settings.pages.includes(p)))) return reply(400,{error:'SAMPLE_ONLY'})
      const request=new Request(url,{method:req.method,headers:{'content-type':'application/json'},body:text})
      const result=url.pathname===path ? await weeklyRequest(ids.client,request,null)
        : await (req.method==='GET'?portfolio:capture)(request)
      res.statusCode=result.status
      res.end(await result.text())
    }).catch(()=>reply(400,{error:'LOCAL_UAT_FAILED'}))
  })
  server.listen(interactive?Number(new URL(demoUrl).port):0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  if(!address || typeof address==='string') throw Error('Local listener failed')
  origin='http://127.0.0.1:'+address.port
  return {origin,stopped,async close(){
    server.close()
    server.closeAllConnections()
    await queue
    await session.pg?.close()
    session.pg=null
    resetActor()
  }}
}

export function saveGuide(assets:{js:string;css:string},images:Record<string,string>) {
  writeFileSync(output+'/UAT.html',documentHtml(assets,images))
}
