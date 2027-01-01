import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,protocol,record} from './contract'
import {catalogueLimit,expectedCatalogue,verifyContract,type SchemaFinding} from './sandbox-catalogue'
import {inspectSessions,interopLimit,type InteropVerdict} from './sandbox-interop'
import {profileIssue,type MappingProfile} from './sandbox-mapping'
import {controlNames,exerciseCaptureControls,type ControlVerdict} from './sandbox-playback'

export const intakeLimits={contract:catalogueLimit,capture:interopLimit,origin:4096}
type Source='fixture'|'sanitised'
type Rejection='format'|'size'|'expired'|'pages'|'schema'|'unavailable'
type IntakeMeta={source:Source;revision:number;issuedAt:string;validUntil:string;pages:number;digest:string}
export type Intake={status:Rejection;findings:SchemaFinding[]} |
  (IntakeMeta & {status:'matched';findings:SchemaFinding[];sameProfile:(profile:MappingProfile)=>boolean})
type CaptureIssue='size'|'format'|'binding'|'contract'|'expired'|'timeline'|Exclude<InteropVerdict['status'],'matched'>
export type Capture={status:CaptureIssue} | {status:'matched';digest:string;captureDigest?:string;playback?:ControlVerdict;frames:number;sessions:number;
  submissions:number;reads:number;startedAt:string;finishedAt:string}

const base={provider:'CreativeMax',protocol,mode:'offline',maxUnits:0}
const encoder=new TextEncoder()
function instant(value:unknown):value is string {
  return typeof value==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
}

function readPages(pages:unknown) {
  if(!Array.isArray(pages) || (pages.length!==1 && pages.length!==2)) return null
  const tools:unknown[]=[]
  const ids=new Set<number>()
  for(const [index,page] of pages.entries()){
    if(!record(page) || !record(page.request) || !record(page.response) || !record(page.response.result)) return null
    const id=page.request.id
    const batch=page.response.result.tools
    if(typeof id!=='number' || !Number.isSafeInteger(id) || ids.has(id) ||
      !Array.isArray(batch) || batch.length!==(pages.length===1?2:1)) return null
    ids.add(id)
    const params=index===0?{}:{cursor:'page-2'}
    const result=index+1<pages.length?{tools:batch,nextCursor:'page-2'}:{tools:batch}
    if(!matches({request:{jsonrpc:'2.0',id,method:'tools/list',params},response:{jsonrpc:'2.0',id,result}},page)) return null
    tools.push(...batch)
  }
  return tools
}

export async function fingerprint(text:string){
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(text))
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')
}

/** Only the exact bytes of an accepted offline file are fingerprinted. The digest cannot attest to its author. */
export async function checkIntake(text:string|null,profile:MappingProfile,now=Date.now()):Promise<Intake>{
  const fail=(status:Rejection,findings:SchemaFinding[]=[]):Intake=>({status,findings})
  if(text===null || encoder.encode(text).length>catalogueLimit) return fail('size')
  if(profileIssue(profile)) return fail('schema')
  try{
    const doc=parseStrictJson(text)
    if(!record(doc)) return fail('format')
    const {source,revision,issuedAt,validUntil,pages,...header}=doc
    if(!matches({...base,format:'weekly-contract-intake.v1'},header) ||
      (source!=='fixture' && source!=='sanitised') || typeof revision!=='number' ||
      !Number.isSafeInteger(revision) || revision<1 || !instant(issuedAt) || !instant(validUntil)) return fail('format')
    if(!(Date.parse(issuedAt)<=now && now<Date.parse(validUntil))) return fail('expired')
    const tools=readPages(pages)
    if(!tools || !Array.isArray(pages)) return fail('pages')
    const snapshot=structuredClone(profile)
    const checked=verifyContract(JSON.stringify({...expectedCatalogue(snapshot),tools}),snapshot)
    if(!checked.passed) return fail('schema',checked.findings)
    try {
      const digest=await fingerprint(text)
      return {status:'matched',revision,source,issuedAt,validUntil,pages:pages.length,digest,findings:[],
        sameProfile:value=>matches(snapshot,value)}
    } catch {return fail('unavailable')}
  }catch {return fail('format')}
}

/** Accept ordered, sanitised messages, never an AISO acceptance packet or bound local replay. */
export function checkCapture(text:string|null,contract:Intake,profile:MappingProfile,now=Date.now()):Capture {
  return inspectCapture(text,contract,profile,now)
}

function inspectCapture(text:string|null,contract:Intake,profile:MappingProfile,now:number,
  verified?:(sessions:unknown)=>void):Capture {
  if(contract.status!=='matched' || !contract.sameProfile(profile)) return {status:'contract'}
  if(!(Date.parse(contract.issuedAt)<=now && now<Date.parse(contract.validUntil))) return {status:'expired'}
  if(text===null || encoder.encode(text).length>interopLimit) return {status:'size'}
  try {
    const input=parseStrictJson(text)
    if(!record(input)) return {status:'format'}
    const {frames,...header}=input
    if(!matches({...base,format:'weekly-sandbox-evidence.v1',source:contract.source,revision:contract.revision,
      contractSha256:contract.digest},header)) return {status:'binding'}
    // Each session has a hello pair, a notification, a catalogue pair, then four or two RPC pairs.
    if(!Array.isArray(frames) || frames.length!==22) return {status:'sequence'}
    let last=Date.parse(contract.issuedAt)
    for(const [i,frame] of frames.entries()){
      if(!record(frame) || !instant(frame.at) || !record(frame.message) ||
        !matches({session:i<13?1:2,at:frame.at,message:frame.message},frame)) return {status:'sequence'}
      const time=Date.parse(frame.at)
      if(time<last || time>now) return {status:'timeline'}
      last=time
    }
    const pair=(i:number)=>({request:frames[i].message,response:frames[i+1].message})
    const sessions=[0,13].map((offset,i)=>({
      hello:pair(offset),initialized:frames[offset+2].message,catalogue:pair(offset+3),
      calls:Array.from({length:i===0?4:2},(_,j)=>pair(offset+5+j*2)),
    }))
    const verdict=inspectSessions(sessions,profile,'capture')
    if(verdict.status!=='matched') return {status:verdict.status}
    verified?.(sessions)
    return {status:'matched',digest:contract.digest,frames:frames.length,sessions:verdict.connections,
      submissions:verdict.submissions,reads:verdict.reads,startedAt:frames[0].at,finishedAt:frames[21].at}
  }catch{return {status:'format'}}
}

export async function readCapture(text:string|null,contract:Intake,profile:MappingProfile,now=Date.now()):Promise<Capture>{
  let frames:unknown
  const verdict=inspectCapture(text,contract,profile,now,sessions=>{frames=sessions})
  if(verdict.status!=='matched' || !text || contract.status!=='matched') return verdict
  try {
    const [captureDigest,playback]=await Promise.all([
      fingerprint(text),exerciseCaptureControls(frames,profile,contract.issuedAt,contract.validUntil,now),
    ])
    return {...verdict,captureDigest,playback}
  }
  catch {return {status:'unavailable'}}
}

export function deliveryReport(contract?:Intake,capture?:Capture,now=Date.now()){
  const accepted=contract?.status==='matched'?contract:null
  const expired=accepted && !(Date.parse(accepted.issuedAt)<=now && now<Date.parse(accepted.validUntil))
  const paired=accepted && capture?.status==='matched' && capture.digest===accepted.digest &&
    Date.parse(capture.finishedAt)<=now && !expired
  const status=!accepted?'contract':expired?'expired':!paired?'capture':
    accepted.source==='fixture'?'fixtureOnly':'review'
  const result=paired && capture?.status==='matched'?capture.playback:undefined
  const passed=controlNames.filter(key=>result?.checks[key]===true)
  const missing=controlNames.filter(key=>!passed.includes(key))
  return {
    format:'weekly-intake-review.v1',mode:'offline',protocol,status,observedAt:new Date(now).toISOString(),
    playback:{status:!result?'missing':result.passed && !missing.length?'passed':'failed',passed,missing},
    contract:{status:expired?'expired':contract?.status??'missing',findings:contract?.findings??[],
      pages:accepted?.pages??0,revision:accepted?.revision??null,source:accepted?.source??null,
      issuedAt:accepted?.issuedAt??null,validUntil:accepted?.validUntil??null},
    capture:paired && capture?.status==='matched' ?
      {status:'matched',frames:capture.frames,sessions:capture.sessions,submissions:capture.submissions,
        reads:capture.reads,startedAt:capture.startedAt,finishedAt:capture.finishedAt}:
      {status:expired?'expired':capture?.status==='matched'?'binding':capture?.status??'missing'},
    origin:'unverified',pilot:'hold',vendorConnected:false,vendorContractVerified:false,sandboxVerified:false,
    liveRelease:'blocked',externalSpend:0,humanSignoff:'pending',
  } as const
}

/** Reject malformed UTF-8 and BOMs so the digest always names the selected bytes. */
export async function intakeText(file:File,kind:keyof typeof intakeLimits){
  if(file.size>intakeLimits[kind]) return null
  try {return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())}
  catch {return ''}
}
