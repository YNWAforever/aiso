import {aliasGroups,inspectProfile,profileLimit,sampleProfile,type AliasGroup,type MappingProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {pilotGates} from '@/lib/integrations/weekly-review/pilot'
import {canCompare,createReference,readReference,type ReferenceCheck} from '@/lib/integrations/weekly-review/contract-recheck'
import {readDelivery,intakePlan,type SetIssue,type CatalogueCheck} from '@/lib/integrations/weekly-review/delivery-set'
import {readCapture,checkIntake,deliveryReport,intakeText,type Intake,type Capture} from '@/lib/integrations/weekly-review/intake'
import {checkOrigin,compareRevision,originReview,type Origin} from '@/lib/integrations/weekly-review/provenance'
import {catalogueLimit,expectedCatalogue,verifyContract} from '@/lib/integrations/weekly-review/sandbox-catalogue'
type Copy=Pick<typeof import('@/messages/en.json')['weeklyReview'],'pilotTitle'|'pilotGate'|'aliasGroup'|'profileRules'|
  'catalogueMatch'|'catalogueHelp'|'catalogueLoad'|'catalogueDownload'|'schemaIssue'|'boundaryName'|'contractRule'|'verificationExport'|
  'intake'|'interopStatus'|'assurance'|'brief'|'deliverySet'|'evidenceCheck'>
declare const WORKSHEET_COPY:[Copy,Copy]

// Local file only. No API, storage, credentials, customer data or recorded acceptance.
type Pair=[string,string]
const labels:Record<AliasGroup,Pair>={
  tools:['One submission, then reads of the same job. These names never select a transport.',
    '只提交一次，其後讀取同一工作。名稱不會用於選取實際連線。'],
  counts:['Nonnegative integers. Present is null only when classified is zero. Classified + unknown = included ≤ available. Include at most 500.',
    '只用非負整數。已判讀為零時，提及數必須為空值。已判讀加未判讀等於納入數，且不超過可用數。最多納入 500 個。'],
  lookup:['Read by the original opaque reference only. Never submit again on a timeout.',
    '只可用原有收據編號查詢。逾時後切勿再次提交。'],
  reply:['The receipt must match the job. Only a completed response can carry a proposal.',
    '收據須與工作吻合。只有完成的回應可附帶建議。'],
  proposal:['The action must agree with the local rule. Evidence stays visibility and the owner stays search_editor.',
    '行動須符合本機規則。依據固定為 visibility，負責人固定為 search_editor。'],
  states:['Accepted and running wait for a read. Unknown results require reconciliation. The four allowance states stop processing.',
    '接納及處理中須等待查詢。未知結果須核對。四種開支限制狀態均會停止處理。'],
  actions:['Four controlled cases cover missing classification, a partial sample, omissions and citation review.',
    '四個指定案例涵蓋欠缺分類、部分樣本、未提及品牌及引用覆核。'],
}

const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T
const box=byId<HTMLDivElement>('groups')
const save=byId<HTMLButtonElement>('save')
const file=byId<HTMLInputElement>('file')
const feedback=byId('feedback')
const generate=byId<HTMLButtonElement>('generate')
const catalogue=byId<HTMLInputElement>('catalogue')
const verdict=byId('verdict')
const details=byId('field-findings')
const exportReport=byId<HTMLButtonElement>('report')
let checked:ReturnType<typeof verifyContract>|null=null
let lang:0|1=0
let current:MappingProfile=structuredClone(sampleProfile)
let loadError:string|null=null
let importId=0
let discovery:Intake|undefined
let capture:Capture|undefined
let receipt:Origin|undefined
let candidate:Intake|undefined
let expiry:ReturnType<typeof setTimeout>|undefined
let setIssue:SetIssue|undefined
let supplement:CatalogueCheck|undefined
let fileCheck:ReferenceCheck|undefined
let checkTurn=0
const selection=()=>({contract:discovery,capture,origin:receipt,candidate,catalogue:supplement})
function resetComparison(){
  ++checkTurn
  fileCheck=undefined
}
function clearIntake(){
  resetComparison()
  clearTimeout(expiry)
  setIssue=undefined
  supplement=undefined
  discovery=undefined
  capture=undefined
  receipt=undefined
  candidate=undefined
}

const copy=()=>WORKSHEET_COPY[lang]
const tr=(a:string,b:string)=>lang?b:a
function showIntake(blocked:boolean){
  clearTimeout(expiry)
  const t=copy().intake
  const report=deliveryReport(discovery,capture)
  const status=report.contract.status!=='matched'?report.contract.status:report.capture.status
  byId('intake-title').textContent=t.title
  byId('intake-scope').textContent=t.scope
  const set=copy().deliverySet
  byId('set-help').textContent=discovery?'':set.help
  byId('set-label').textContent=set.pick
  byId('set-pick').hidden=blocked || !!discovery
  byId('set-error').hidden=!setIssue
  const errors=setIssue?[set.error[setIssue.status]]:[]
  if(setIssue?.status==='catalogue'){
    errors.push(...setIssue.issues.map(issue=>copy().schemaIssue[issue]))
    for(const item of setIssue.findings)
      errors.push(copy().boundaryName[item.boundary]+' · '+item.field+' · '+copy().contractRule[item.rule])
  }
  byId('set-error').textContent=errors.join(' ')
  const plan=intakePlan(selection())
  const check=copy().evidenceCheck
  const comparable=!blocked && canCompare(selection(),Date.now())
  if(!comparable) resetComparison()
  byId('file-compare').hidden=!comparable
  byId('file-title').textContent=check.title
  byId('file-help').textContent=check.help
  byId('file-save').textContent=check.save
  byId('file-label').textContent=check.load
  byId('file-status').textContent=check.status[fileCheck?.status??'unchecked']
  byId('file-differences').replaceChildren(...(fileCheck?.differences??[]).map(({role,change})=>{
    const item=document.createElement('li')
    item.textContent=check.role[role]+' · '+check.difference[change]
    return item
  }))
  byId('set-next').textContent=discovery?t.owner[plan.owner]+' · '+set.next[plan.next]:''
  byId('discovery-label').textContent=t.contract
  byId<HTMLInputElement>('discovery').disabled=blocked
  byId('capture-label').textContent=t.capture
  const a=copy().assurance
  const preview=candidate && discovery && compareRevision(discovery,candidate)
  byId('offered-label').textContent=a.compare
  byId('origin-label').textContent=a.pick
  byId('offered-pick').hidden=blocked || report.contract.status!=='matched'
  byId('capture-pick').hidden=blocked || !!preview || report.contract.status!=='matched'
  byId('origin-pick').hidden=blocked || !!preview || report.capture.status!=='matched'
  byId('origin-state').hidden=byId('origin-pick').hidden
  byId('origin-state').textContent=a.origin[originReview(discovery,capture,receipt).status]+' · '+a.help
  byId('revision-review').hidden=!preview
  if(preview){
    const changes=preview.status==='rejected'?preview.findings.map(row=>
      copy().boundaryName[row.boundary]+' · '+row.field+' · '+copy().contractRule[row.rule]):[]
    const delta='from' in preview?a.delta.replace('{from}',String(preview.from)).replace('{to}',String(preview.to)):''
    byId('revision-feedback').textContent=[delta,a.comparison[preview.status],...changes].filter(Boolean).join(' · ')
    byId('adopt').textContent=a.adopt
    byId('adopt').hidden=preview.status!=='newer'
    byId('dismiss').textContent=a.dismiss
  }
  byId('clear-intake').hidden=!discovery
  byId('clear-intake').textContent=t.clear
  byId('intake-download').textContent=t.download
  byId('intake-download').hidden=!discovery || blocked
  const result=byId('intake-result')
  result.textContent=discovery?t.state[report.status]:''
  result.dataset.invalid=String(status!=='missing' && status!=='matched')
  const labels:Record<string,string>={...copy().interopStatus,...t.issue}
  const details=[t.help]
  if(discovery) details.push(set.coverage[plan.catalogue.status])
  if(plan.catalogue.status==='matched') details.push(plan.catalogue.boundaries.map(name=>copy().boundaryName[name]).join(' · '),set.scope)
  if(report.contract.source) details.push(t.source[report.contract.source]+' · '+
    t.summary.replace('{revision}',String(report.contract.revision)).replace('{pages}',String(report.contract.pages)))
  if(status==='matched') details.push(t.counts,copy().brief.capture+' · '+report.playback.passed.length+' / 8 · '+copy().brief[report.playback.status])
  else if(status!=='missing') details.push(labels[status])
  for(const row of report.contract.findings)
    details.push(copy().boundaryName[row.boundary]+' · '+row.field+' · '+copy().contractRule[row.rule])
  byId('intake-details').textContent=details.join('\n')
  const now=Date.now()
  const due=Math.min(...[discovery,candidate,receipt].map(item=>item && 'validUntil' in item?
    Date.parse(item.validUntil):Infinity).filter(value=>value>now))
  if(Number.isFinite(due)) expiry=setTimeout(()=>showIntake(blocked),Math.min(2147483647,due-now))
}
function validate() {
  const {issue,profile}=inspectProfile(JSON.stringify(current))
  const problem=loadError??issue
  showIntake(!!problem)
  save.disabled=!!problem
  generate.disabled=!!problem
  catalogue.disabled=!!problem
  verdict.textContent=!checked?'':checked.passed?copy().catalogueMatch:checked.issues.map(issue=>copy().schemaIssue[issue]).join(' ')
  verdict.dataset.invalid=String(!!checked && !checked.passed)
  exportReport.hidden=!checked || !!problem
  exportReport.textContent=copy().verificationExport
  details.replaceChildren(...(checked?.findings??[]).map(item=>{
    const row=document.createElement('li')
    row.textContent=copy().boundaryName[item.boundary]+' · '+item.field+' · '+copy().contractRule[item.rule]
    return row
  }))
  feedback.dataset.invalid=String(!!problem)
  feedback.textContent=problem ? tr('Check mapping · ','請檢查對應 · ')+
    copy().aliasGroup[problem as keyof Copy['aliasGroup']]
    :tr('27 names checked locally','已在本機檢查 27 個名稱')
  for(const group of aliasGroups) {
    const panel=byId(group)
    panel.dataset.invalid=String(problem===group)
    panel.querySelectorAll('input').forEach(input=>input.setAttribute('aria-invalid',String(problem===group)))
  }
  return problem ? null : profile
}

function render(){
  const t=copy()
  document.documentElement.lang=lang?'zh-HK':'en'
  document.title=t.pilotTitle
  document.querySelectorAll<HTMLElement>('[data-en]').forEach(el=>{
    el.textContent=(lang?el.dataset.zh:el.dataset.en)??''
  })
  byId('english').setAttribute('aria-pressed',String(!lang))
  byId('chinese').setAttribute('aria-pressed',String(!!lang))
  byId('rules').textContent=t.profileRules
  byId('schema-help').textContent=t.catalogueHelp
  byId('schema-pick').textContent=t.catalogueLoad
  generate.textContent=t.catalogueDownload
  byId('blockers').replaceChildren(...pilotGates.map(gate=>{
    const item=document.createElement('li')
    item.textContent=t.pilotGate[gate]
    return item
  }))
  box.replaceChildren()
  for(const [i,group] of aliasGroups.entries()){
    const section=document.createElement('section')
    section.id=group
    const heading=document.createElement('h2')
    heading.textContent='0'+(i+1)+'   '+t.aliasGroup[group]
    const paragraph=document.createElement('p')
    paragraph.textContent=labels[group][lang]
    section.append(heading,paragraph)
    const entries:Record<string,string>=current.aliases[group]
    for(const key of Object.keys(sampleProfile.aliases[group])){
      const row=document.createElement('label')
      const name=document.createElement('code')
      name.textContent=key
      const input=document.createElement('input')
      input.type='text'
      input.value=entries[key]
      input.setAttribute('aria-label',t.aliasGroup[group]+' · '+key)
      input.id=group+'-'+key
      input.autocomplete='off'
      input.spellcheck=false
      input.oninput=()=>{
        ++importId
        clearIntake()
        checked=null
        loadError=null
        entries[key]=input.value
        validate()
      }
      row.append(name,input)
      section.append(row)
    }
    box.append(section)
  }
  validate()
}
byId('english').onclick=()=>{lang=0;render()}
byId('chinese').onclick=()=>{lang=1;render()}
byId('reset').onclick=()=>{
  ++importId
  clearIntake()
  checked=null
  current=structuredClone(sampleProfile)
  loadError=null
  render()
}
file.onchange=async()=>{
  const source=file.files?.[0]
  file.value=''
  if(!source) return
  const id=++importId
  clearIntake()
  checked=null
  loadError='format'
  validate()
  try {
    const result=inspectProfile(source.size>profileLimit ? null : await source.text())
    if(id!==importId) return
    if(result.profile) current=result.profile
    loadError=result.issue
  } catch { if(id!==importId) return }
  render()
}
function download(data:object,name:string) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
save.onclick=()=>{
  const profile=validate()
  if(profile) download(profile,'weekly-mapping-profile.json')
}
generate.onclick=()=>{
  const profile=validate()
  if(profile) download(expectedCatalogue(profile),'weekly-tool-catalogue.json')
}
catalogue.onchange=async()=>{
  const file=catalogue.files?.[0]
  catalogue.value=''
  const profile=validate()
  if(!file || !profile) return
  const id=++importId
  checked=null
  validate()
  try {
    const text=file.size<=catalogueLimit?await file.text():null
    if(id!==importId) return
    checked=verifyContract(text,profile)
  } catch {
    if(id!==importId) return
    checked=verifyContract('',profile)
  }
  validate()
}
exportReport.onclick=()=>{
  if(checked && !exportReport.hidden) download(checked,'weekly-contract-verification.json')
}
byId('clear-intake').onclick=()=>{++importId;clearIntake();validate()}
async function compareFiles(source?:File){
  if(!validate()) return
  const current=selection()
  if(!canCompare(current,Date.now())) return
  const turn=++checkTurn
  const id=importId
  if(source){fileCheck=undefined;validate()}
  const result=source?await readReference(source,current):undefined
  const output=source?null:await createReference(current)
  if(turn!==checkTurn || id!==importId || current.contract!==discovery || current.capture!==capture ||
    current.origin!==receipt || current.candidate!==candidate || current.catalogue!==supplement) return
  if(output) download(output,'weekly-contract-comparison.json')
  else fileCheck=result??{status:'unavailable',differences:[]}
  validate()
}
byId('file-save').onclick=()=>void compareFiles()
const original=byId<HTMLInputElement>('file-load')
original.onchange=()=>{
  const file=original.files?.[0]
  original.value=''
  if(file) void compareFiles(file)
}
const delivery=byId<HTMLInputElement>('delivery')
delivery.onchange=async()=>{
  const group=Array.from(delivery.files??[])
  delivery.value=''
  const profile=validate()
  if(!group.length || !profile || discovery) return
  const id=++importId
  clearIntake()
  validate()
  const result=await readDelivery(group,profile)
  if(id!==importId) return
  if(result.status==='matched'){
    discovery=result.files.contract
    capture=result.files.capture
    receipt=result.files.origin
    supplement=result.files.catalogue
  } else setIssue=result
  validate()
}
byId('dismiss').onclick=()=>{++importId;resetComparison();candidate=undefined;validate()}
byId('adopt').onclick=()=>{
  if(!candidate || !discovery || compareRevision(discovery,candidate).status!=='newer') return
  ++importId
  discovery=candidate
  supplement=undefined
  candidate=undefined
  capture=undefined
  receipt=undefined
  validate()
}
byId('intake-download').onclick=()=>{
  const now=Date.now()
  if(discovery && validate()) download({...deliveryReport(discovery,capture,now),format:'weekly-intake-review.v2',
    intake:intakePlan(selection(),now),
    provenance:originReview(discovery,capture,receipt,now),comparison:candidate?compareRevision(discovery,candidate,now):null},
    'weekly-intake-review.json')
}
for(const kind of ['contract','capture','origin','candidate'] as const){
  const input=byId<HTMLInputElement>(kind==='contract'?'discovery':kind)
  input.onchange=async()=>{
    const source=input.files?.[0]
    input.value=''
    const profile=validate()
    if(!source || !profile) return
    const id=++importId
    resetComparison()
    if(kind==='contract') clearIntake()
    if(kind==='capture'){capture=undefined;receipt=undefined;supplement=undefined}
    if(kind==='origin') receipt=undefined
    if(kind==='candidate') candidate=undefined
    validate()
    const text=await intakeText(source,kind==='candidate'?'contract':kind)
    if(id!==importId) return
    if(kind==='contract' || kind==='candidate'){
      const next=await checkIntake(text,profile)
      if(id!==importId) return
      if(kind==='contract') discovery=next
      else candidate=next
    } else if(kind==='capture' && discovery){
      const next=await readCapture(text,discovery,profile)
      if(id!==importId) return
      capture=next
    } else if(kind==='origin' && discovery && capture){
      const checkedOrigin=await checkOrigin(text,discovery,capture)
      if(id!==importId) return
      receipt=checkedOrigin
    }
    validate()
  }
}
render()
