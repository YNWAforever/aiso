import {expect,it} from 'vitest'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import {checkCapture,checkIntake,deliveryReport,readCapture} from '@/lib/integrations/weekly-review/intake'
import {pilotBrief} from '@/lib/integrations/weekly-review/pilot-brief'
import {pilotChecklist,checklistFile,checkChecklist,checklistLimit} from '@/lib/integrations/weekly-review/pilot-checklist'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {checkOrigin} from '@/lib/integrations/weekly-review/provenance'
import {pilotAcceptance,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {pilotReport} from '@/lib/integrations/weekly-review/pilot'
import {controlNames} from '@/lib/integrations/weekly-review/sandbox-playback'
import {canReview,pilotHandover,reviewState,validFindings} from '@/lib/integrations/weekly-review/pilot-handover'
import {compareHandover,pairComparison} from '@/lib/integrations/weekly-review/handover-freshness'
import {expiryState,nextExpiryChange,warningWindow} from '@/lib/integrations/weekly-review/pilot-expiry'

const now=Date.UTC(2026,11,20)
const recordedAt=new Date(now).toISOString()
const clean=Array(6).fill('clear')
const entry:PilotEntry={version:1,authored:false,authorActive:true,current:true,source:'fixture',contractRevision:7,pair:'matched',
  actions:Array(6).fill('request'),recordedAt}
const checked={...entry,review:{recordedAt,active:true,findings:clean}}
const returned:PilotEntry={...entry,review:{recordedAt,active:true,findings:['missing','mismatch','clear','escalate','clear','clear']}}

it('holds a started renewal without extending the deadline and requires a new independent check',async()=>{
  const {local,files}=await scenario()
  const before=pilotHandover(local,files,{},[checked],now)!
  const started=pilotHandover(local,files,{},[{...checked,renewing:true}],now)!
  expect(started).toMatchObject({status:'blocked',next:'renewing',reviewUntil:before.reviewUntil,
    renewal:{pending:true,fromVersion:null},pilot:'hold',humanSignoff:'pending'})
  expect(compareHandover(JSON.stringify(before),started,now)).toBe('changed')
  const pending={...entry,renewing:true}
  expect(canReview(pending,pilotAcceptance(local,files,{},[pending],now)!)).toBe(false)
  const next={...entry,version:2,renewedFrom:1,renewing:false}
  const refreshed=pilotHandover(local,files,{},[next],now)!
  expect(refreshed).toMatchObject({status:'blocked',next:'independent',renewal:{pending:false,fromVersion:1}})
  const complete=pilotHandover(local,files,{},[{...next,review:checked.review}],now)!
  expect(complete).toMatchObject({status:'prepared',acceptance:'held',renewal:{pending:false,fromVersion:1}})
  expect(complete.languages).toEqual({en:'pending','zh-HK':'pending'})
})

async function scenario(){
  const raw=signedExample()
  const contract=await checkIntake(raw.contract,sampleProfile,now)
  const capture=await readCapture(JSON.stringify(raw.capture,null,2),contract,sampleProfile,now)
  const origin=await checkOrigin(JSON.stringify(proofs.default7),contract,capture,now)
  const binding={packet:'private-binding',acceptedAt:new Date(now-1000).toISOString(),validUntil:new Date(now+10000).toISOString(),
    reviewVersion:2,validationVersion:1,runVersion:2}
  const exchange={status:'matched',passed:true,connections:2,submissions:2,reads:4} as const
  const local=pilotReport({binding,activity:{pending:0,reconcile:0,drafts:0,blocked:0},externalSpend:0,vendorConnected:false,
    liveRelease:'blocked',humanSignoff:'pending'},
    {status:'matched',passed:true,controls:8,extraHolds:3,actions:4,recovery:8,connections:3},now,
    {catalogue:{passed:true,issues:[]},local:exchange,replay:exchange,controls:{passed:true,
      checks:Object.fromEntries(controlNames.map(key=>[key,true])) as Record<typeof controlNames[number],boolean>}})
  return {local,files:{contract,capture,origin},binding}
}

it('keeps all owner decisions pending after matching the files and invalidates stale checklist credit',async()=>{
  const {local,files}=await scenario()
  const report=pilotHandover(local,files,{},[checked],now)!
  const ready=pilotChecklist(report,'matched',now)
  expect(ready).toMatchObject({comparison:'matched',next:'owners',checks:8,exceptions:0,
    pilot:'hold',humanSignoff:'pending',jointDecision:'pending',liveRelease:'blocked',liveApproval:false,
    providersEnabled:false,sandboxVerified:false,vendorContractVerified:false,externalSpend:0})
  expect(ready.decisions).toHaveLength(6)
  expect(ready.decisions.every(row=>row.decision==='pending')).toBe(true)
  expect(JSON.stringify(ready)).not.toMatch(/signature|nonce|digest|packet|ticket|private-binding|sha256|capture-1|author_id/i)
  expect(pilotChecklist(report,undefined,now).next).toBe('compare')
  expect(pilotChecklist(report,'changed',now).next).toBe('recheck')
  expect(pilotChecklist(report,'matched',Date.parse(report.reviewUntil))).toMatchObject({next:'renew',comparison:'expired',checks:0})
  const lapsed=pilotChecklist({...report,provenance:{status:'window'}},'matched',now)
  expect(lapsed).toMatchObject({comparison:'expired',next:'recheck',pilot:'hold'})
  expect(pilotChecklist({...report,checks:{...report.checks,pair:false}},'matched',now).comparison).toBe('unavailable')
  const blocked=pilotChecklist(pilotHandover(local,files,{},[returned],now)!,'matched',now)
  expect(blocked.next).toBe('review')
  expect(blocked.decisions[0].finding).toBe('missing')
})

it('rechecks a pilot checklist against a later observation of the same review and files',async()=>{
  const {local,files,binding}=await scenario()
  const pairCheck=await pairComparison(binding,files,now)
  const snapshot=pilotHandover(local,files,{},[checked],now)!
  const review={snapshot,pairCheck,files,result:'matched' as const}
  const data=(await checklistFile(review,()=>now))!
  const raw=JSON.stringify(data)
  expect(data).toMatchObject({format:'weekly-pilot-checklist.v2',next:'owners',pilot:'hold',humanSignoff:'pending'})
  expect(data.reviewKey).toHaveLength(64)
  expect(raw).not.toContain(pairCheck!)
  expect(raw).not.toMatch(/signature|nonce|digest|private-binding|packet|ticket|capture-1|email|actor_id|accountId/i)
  const later={...review,snapshot:pilotHandover(local,files,{},[checked],now+101)!}
  const compare=(value:string|null,context=later)=>checkChecklist(value,context,()=>now+101)
  expect(await compare(raw)).toBe('current')
  expect(await compare(raw,{...later,pairCheck:'a'.repeat(64)})).toBe('changed')
  const previous=pilotHandover(local,files,{},[{...checked,version:2}],now+101)!
  expect(await compare(raw,{...later,snapshot:previous})).toBe('changed')
  const proof=await checkOrigin(JSON.stringify(proofs.default7)+' ',files.contract,files.capture,now)
  expect(await compare(raw,{...later,files:{...files,origin:proof}})).toBe('changed')
  for(const edit of [{extra:1},{humanSignoff:'approved'},{liveApproval:true},{decisions:[]},{comparison:'unchecked'}])
    expect(await compare(JSON.stringify({...data,...edit}))).toBe('changed')
  expect(await compare(raw.replace('{','{"next":"owners",'))).toBe('format')
  expect(await compare(' '.repeat(checklistLimit)+raw)).toBe('size')
  expect(await compare(JSON.stringify({...data,format:'weekly-pilot-checklist.v1'}))).toBe('legacy')
  expect(await checkChecklist(raw,review,()=>now-1)).toBe('future')
  expect(await checkChecklist(raw,{...review,result:'changed'},()=>now)).toBe('blocked')
  expect(await checkChecklist(raw,review,()=>Date.parse(data.reviewUntil))).toBe('expired')
  const clock=()=>{let tick=0;return ()=>tick++?Date.parse(data.reviewUntil):now}
  expect(await checkChecklist(raw,review,clock())).toBe('expired')
  expect(await checklistFile(review,clock())).toBeNull()
  const blocked=await checklistFile({...review,result:undefined},()=>now)
  expect(blocked).toMatchObject({reviewKey:null,next:'compare'})
  expect(await compare(JSON.stringify(blocked))).toBe('blocked')
})

it('requires all eight checks on the imported messages even after a successful local run',async()=>{
  const {local,files,binding}=await scenario()
  const {contract,capture}=files
  if(capture.status!=='matched' || !capture.playback || contract.status!=='matched') throw Error('Missing playback')
  const report=deliveryReport(contract,capture,now)
  expect(report.playback).toEqual({status:'passed',passed:controlNames,missing:[]})
  expect(deliveryReport(contract,capture,Date.parse(contract.validUntil)).playback.passed).toEqual([])
  const structural=checkCapture(JSON.stringify(signedExample().capture,null,2),contract,sampleProfile,now)
  expect(structural.status).toBe('matched')
  expect(deliveryReport(contract,structural,now).playback.status).toBe('missing')
  for(const name of controlNames){
    const playback={passed:true,checks:{...capture.playback.checks,[name]:false}}
    const incomplete={...files,capture:{...capture,playback}}
    expect(await pairComparison(binding,incomplete,now)).toBeUndefined()
    const handover=pilotHandover(local,incomplete,{},[checked],now)!
    expect(handover).toMatchObject({status:'blocked',checks:{pair:false,saved:false},humanSignoff:'pending',
      evidence:{playback:{status:'failed',missing:[name]}}})
  }
})

it('exports only a dated reading copy and withholds it during renewal or after expiry',async()=>{
  const {local,files}=await scenario()
  const report=pilotHandover(local,files,{},[returned],now)!
  const label=(key:string)=>key==='brief.title'?'<unsafe & label>':key
  const html=pilotBrief(report,'zh-HK',label,now)!
  expect(html).toContain('&lt;unsafe &amp; label&gt;')
  expect(html).toContain('peer.next.correct')
  expect(html).toContain('peer.finding.mismatch')
  expect(html).toContain('brief.capture　8 / 8')
  expect(html).not.toMatch(/<script|<unsafe|<form|href=|src=|accountId|private-binding|ticket|capture-1|digest/i)
  expect(pilotBrief(report,'en',label,now-1)).toBeNull()
  expect(pilotBrief(report,'en',label,Date.parse(report.reviewUntil))).toBeNull()
  const renewing=pilotHandover(local,files,{},[{...checked,renewing:true}],now)!
  expect(pilotBrief(renewing,'en',label,now)).toBeNull()
})

it('keeps handover distinct from approval and redacts account, reviewer and file identifiers',async()=>{
  const {local,files}=await scenario()
  const result=pilotHandover(local,files,{},[checked],now)!
  expect(result).toMatchObject({status:'prepared',next:'handover',independent:'checked',exceptions:[],outstanding:[],
    languages:{en:'pending','zh-HK':'pending'},pilot:'hold',acceptance:'held',liveRelease:'blocked',
    humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,externalSpend:0})
  expect(result.decisions.every(row=>row.decision==='pending')).toBe(true)
  expect(result.pending).toHaveLength(6)
  expect(JSON.stringify(result)).not.toMatch(/authored|authorActive|reviewer_id|actor_id|accountId|packet|private-binding|signature|digest|sha256|capture-1|ticket/i)
  expect(pilotHandover(local,files,{},[checked],now+10000)).toBeNull()
  expect(pilotHandover(null,files,{},[checked],now)).toBeNull()
})

it('reports open exceptions until a fresh independent review of the correction',async()=>{
  const {local,files}=await scenario()
  const run=(history:PilotEntry[])=>pilotHandover(local,files,{},history,now)!
  expect(run([]).next).toBe('save')
  expect(run([entry]).next).toBe('independent')
  expect(run([returned])).toMatchObject({status:'blocked',next:'correct'})
  expect(run([returned]).exceptions.map(item=>item.gate)).toEqual(['vendorContract','sandboxAccess','allowance'])
  const revised={...entry,version:2,prior:{version:1,findings:returned.review!.findings}}
  expect(run([revised,returned]).exceptions).toHaveLength(3)
  expect(run([revised,returned]).next).toBe('independent')
  expect(run([{...revised,review:{...checked.review,recheckOf:1}},returned])).toMatchObject({status:'prepared',exceptions:[],reviews:[
    {version:2,state:'checked'},{version:1,state:'returned'}]})
  expect(run([{...checked,authorActive:false}]).next).toBe('replace')
  expect(run([{...checked,current:false}]).status).toBe('blocked')
  expect(run([{...checked,review:{...checked.review,active:false}}]).status).toBe('blocked')
  expect(pilotHandover(local,{...files,origin:undefined},{},[checked],now)?.next).toBe('evidence')
  expect(pilotHandover(local,files,{operations:'correct'},[checked],now)?.next).toBe('save')
})

it('permits only a distinct reviewer on the current matching entry and requires every finding',async()=>{
  const {local,files}=await scenario()
  const assessment=pilotAcceptance(local,files,{},[entry],now)!
  expect(canReview(entry,assessment)).toBe(true)
  for(const item of [checked,returned,{...entry,authored:true},{...entry,current:false},
    {...entry,authorActive:false},{...entry,contractRevision:9}]) expect(canReview(item,assessment)).toBe(false)
  expect(reviewState({...checked,review:{...checked.review,findings:[]}})).toBe('returned')
  expect(validFindings(entry,[])).toBe(false)
  expect(validFindings(entry,Array(6).fill(''))).toBe(false)
  expect(validFindings({...entry,actions:Array(6).fill('correct')},clean)).toBe(false)
  expect(validFindings(entry,clean)).toBe(true)
})

it('recomputes a validation-scoped comparison from both exact files in a fresh session',async()=>{
  const {binding,files}=await scenario()
  const other=await scenario()
  const code=await pairComparison(binding,files,now)
  expect(code).toMatch(/^[a-f0-9]{64}$/)
  expect(await pairComparison(other.binding,other.files,now)).toBe(code)
  const raw=signedExample()
  const changed=await readCapture(JSON.stringify(raw.capture,null,2)+' ',files.contract,sampleProfile,now)
  expect(changed.status).toBe('matched')
  expect(await pairComparison(binding,{...files,capture:changed},now)).not.toBe(code)
  expect(await pairComparison({...binding,packet:'another'},files,now)).not.toBe(code)
  expect(await pairComparison({...binding,validationVersion:2},files,now)).not.toBe(code)
  expect(await pairComparison(binding,{},now)).toBeUndefined()
  expect(await pairComparison(binding,files,now+10000)).toBeUndefined()
  for(const pair of ['different','required','unbound'] as const){
    const history=[{...checked,pair}]
    const view=pilotHandover(other.local,other.files,{},history,now)!
    expect(view.status).toBe('blocked')
    expect(view.pair).toBe(pair)
    expect(canReview({...entry,pair},pilotAcceptance(other.local,other.files,{},history,now)!)).toBe(false)
    expect(JSON.stringify(view)).not.toContain(code!)
  }
})

it('compares snapshots without importing file state, including deadline and role changes',async()=>{
  const {local,files}=await scenario()
  const original=pilotHandover(local,files,{},[checked],now)!
  const text=JSON.stringify(original)
  const fresh=pilotHandover(local,files,{},[checked],now+100)!
  expect(compareHandover(text,fresh,now+100)).toBe('current')
  expect(compareHandover(text,null,now)).toBe('unavailable')
  expect(compareHandover(text,original,now+10000)).toBe('unavailable')
  const replacement=pilotHandover(local,files,{},[{...checked,version:2}],now+100)!
  expect(compareHandover(text,replacement,now+100)).toBe('changed')
  expect(compareHandover(JSON.stringify(fresh),original,now)).toBe('future')
  expect(compareHandover(JSON.stringify({...original,reviewUntil:new Date(now+100).toISOString()}),fresh,now+100)).toBe('expired')
  expect(compareHandover(text.replace('"held"','"approved"'),fresh,now+100)).toBe('changed')
  expect(compareHandover(text.replace('"format":','"format":"bad","format":'),fresh,now+100)).toBe('format')
  expect(compareHandover('界'.repeat(22000),fresh,now+100)).toBe('size')
  expect(compareHandover(text,pilotHandover(local,files,{},[{...checked,authorActive:false}],now),now)).toBe('changed')
})

it('requires each previous exception and keeps unresolved rechecks in the handover',async()=>{
  const {local,files}=await scenario()
  const latest={...entry,version:22,prior:{version:1,findings:returned.review!.findings}}
  expect(validFindings(latest,clean)).toBe(false)
  expect(validFindings(latest,clean,[0,1])).toBe(false)
  expect(validFindings(latest,clean,[0,1,3])).toBe(true)
  const blocked=pilotHandover(local,files,{},[latest],now)!
  expect(blocked.exceptions).toHaveLength(3)
  expect(blocked.rechecks.map(r=>r.status)).toEqual(['pending','pending','pending'])
  const reviewed={...latest,review:{...checked.review,recheckOf:1,findings:['clear','expired',...clean.slice(2)]}}
  const after=pilotHandover(local,files,{},[reviewed],now)!
  expect(after.rechecks.map(r=>r.status)).toEqual(['resolved','open','resolved'])
  expect(after.exceptions).toMatchObject([{gate:'sandboxAccess',fromVersion:22,finding:'expired'}])
  expect(after.status).toBe('blocked')
})

it('shows a saved deadline up to its exclusive boundary, then blocks reviews and handover',async()=>{
  const {local,files}=await scenario()
  const reviewUntil=new Date(now+1000).toISOString()
  const history=[{...checked,reviewUntil}]
  expect(pilotHandover(local,files,{},history,now+999)).toMatchObject({status:'prepared',reviewUntil})
  expect(pilotHandover(local,files,{},history,now+1000)).toMatchObject({status:'blocked',next:'renew'})
  expect(canReview({...entry,reviewUntil},pilotAcceptance(local,files,{},history,now+1000)!)).toBe(false)
  expect(expiryState(reviewUntil,now+1000)).toBe('expired')
  expect(expiryState(reviewUntil,now+1000-warningWindow)).toBe('soon')
  expect(expiryState(reviewUntil,now+999-warningWindow)).toBe('later')
  expect(nextExpiryChange(reviewUntil,now)).toBe(now+1000)
  expect(nextExpiryChange(reviewUntil,now-warningWindow)).toBe(now+1000-warningWindow)
  expect(expiryState('bad',now)).toBe('expired')
})

it('restricts assigned reviews, redacts names and preserves open issues on validation changes',async()=>{
  const {local,files}=await scenario()
  const assignment={version:2,state:'assigned' as const,mine:false,name:'Private assignee',recordedAt}
  const assessment=pilotAcceptance(local,files,{},[entry],now)!
  expect(canReview({...entry,assignment},assessment)).toBe(false)
  expect(canReview({...entry,assignment:{...assignment,mine:true}},assessment)).toBe(true)
  expect(canReview({...entry,assignment:{...assignment,state:'inactive',mine:true}},assessment)).toBe(false)
  const snapshot=pilotHandover(local,files,{},[{...entry,assignment}],now)!
  expect(snapshot.assignment).toEqual({version:2,state:'assigned'})
  expect(JSON.stringify(snapshot)).not.toMatch(/Private assignee|"mine"/)
  const stale=pilotHandover(local,files,{},[{...returned,assignment,current:false}],now)!
  expect(stale.assignment).toBeNull()
  expect(stale.rechecks).toHaveLength(3)
  expect(stale.rechecks.every(item=>item.carried && item.status==='pending')).toBe(true)
  expect(stale.exceptions).toHaveLength(3)
})
