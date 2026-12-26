import { matches, protocol, record, template } from './contract'
import { parseStrictJson } from '@/lib/security/strict-json'
import { compatibilitySample, type CompatibilityBinding } from './compatibility'
import { inspectConformance } from './conformance'
import { onboardingBytes } from './onboarding'
import { fields } from './project'
import { classifyRead } from './read-decision'
import { exampleSession, suiteCases } from './replay'

/** Illustrative aliases only. These are never registered as tools or supplied to a transport. */
export const sampleProfile = {
  format:'weekly-mapping-profile.v1',mode:'offline',protocol,capability:template.capability,maxUnits:0,
  aliases:{
    tools:{submit:'sample_start',read:'sample_status'},
    counts:{present:'mentions',classified:'labelled',unknown:'unlabelled',included:'sample_size',available:'population'},
    lookup:{reference:'ticket'},
    reply:{reference:'ticket',status:'phase',result:'proposal'},
    proposal:{action:'step',evidence:'basis',owner:'review_role'},
    states:{accepted:'received',running:'in_progress',done:'completed',failed:'stopped',unknown:'unresolved',
      'budget-exceeded':'budget_hold','account-paused':'paused','window-full':'window_hold','limit-reached':'limit_hold'},
    actions:{CHECK_CLASSIFICATION:'review_labels',CHECK_SAMPLE:'review_sample',
      REVIEW_UNMENTIONED_ANSWERS:'review_omissions',REVIEW_CITATION_EVIDENCE:'review_sources'},
  },
}
export type MappingProfile=typeof sampleProfile
export type AliasGroup=keyof MappingProfile['aliases']
export const aliasGroups=Object.keys(sampleProfile.aliases) as AliasGroup[]
export const profileLimit=16*1024
export const mappedLimit=onboardingBytes
const identifier=/^[A-Za-z][A-Za-z0-9_-]{0,47}$/
const reserved=/^(?:constructor|prototype|authorization|headers?|endpoint|password|secret|token|api[_-]?key|url|credentials?)$/i

function hasKeys(value:unknown,keys:string[]):value is Record<string,unknown> {
  return record(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key))
}

export function profileIssue(value:unknown) {
  if (!record(value)) return 'format'
  const {aliases,...header}=value
  const {aliases:expected,...fixed}=sampleProfile
  if (!matches(fixed,header) || !hasKeys(aliases,aliasGroups)) return 'format'
  for (const group of aliasGroups) {
    const entries=aliases[group]
    const keys=Object.keys(expected[group])
    if (!hasKeys(entries,keys)) return group
    const seen=new Set<string>()
    for (const key of keys) {
      const name=entries[key]
      if (typeof name!=='string' || !identifier.test(name) || reserved.test(name) ||
          seen.has(name.toLowerCase())) return group
      seen.add(name.toLowerCase())
    }
  }
  return null
}

export function inspectProfile(text:string|null) {
  if (text===null || new TextEncoder().encode(text).length>profileLimit) return {issue:'size' as const,profile:null}
  try {
    const value=parseStrictJson(text)
    const issue=profileIssue(value)
    return issue ? {issue,profile:null} : {issue:null,profile:value as MappingProfile}
  } catch { return {issue:'format' as const,profile:null} }
}

type Dict=Record<string,unknown>
type Packet=ReturnType<typeof compatibilitySample>
type Section='contract'|'actions'|'reconnect'|'recovery'|'allowance'
type Failure=Section|'size'|'format'|'profile'|'evidence'|'distinct'|'conformance'
const holdStates=['account-paused','window-full','limit-reached'] as const
const mappingFormat='weekly-mapped-sandbox.v1'

/** Construct fresh schema objects. Never reinterpret schema keywords or opaque reference values as aliases. */
export function mappedTools({aliases:a}:MappingProfile) {
  const [submit,read]=template.tools
  return [
    {name:a.tools.submit,inputSchema:{...submit.inputSchema,
      required:fields.map(key=>a.counts[key]),
      properties:Object.fromEntries(fields.map(key=>[a.counts[key],submit.inputSchema.properties[key]]))}},
    {name:a.tools.read,inputSchema:{...read.inputSchema,required:[a.lookup.reference],
      properties:{[a.lookup.reference]:read.inputSchema.properties.reference}}},
  ]
}

function dictionary(names:Record<string,string>,encode:boolean) {
  const table=new Map(Object.entries(names).map(([key,value])=>encode?[key,value]:[value,key]))
  function translate(key:unknown) {
    const mapped=typeof key==='string' && table.get(key)
    if (!mapped) throw Error('Unmapped identifier')
    return mapped
  }
  function rename(value:unknown):Dict {
    if (!record(value)) throw Error('Invalid payload')
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[translate(k),v]))
  }
  return {translate,rename}
}

/** Traverse just the declared positions in an offline packet. Preserve all envelope fields for strict replay. */
function transform(packet:Packet,profile:MappingProfile,encode:boolean,section:(s:Section)=>void) {
  const a=profile.aliases
  const tools=mappedTools(profile)
  const fromTools=encode?template.tools:tools
  const toTools=encode?tools:template.tools
  const contract={...template,tools}
  const checkContract=(raw:unknown)=>{
    if (!matches(encode?template:contract,raw)) throw Error('Contract drift')
    return encode?contract:template
  }
  const counts=dictionary(a.counts,encode),lookup=dictionary(a.lookup,encode)
  const reply=dictionary(a.reply,encode),proposal=dictionary(a.proposal,encode)
  const states=dictionary(a.states,encode),actions=dictionary(a.actions,encode)
  function call(raw:unknown,index:number) {
    if (!record(raw) || !record(raw.request) || !record(raw.request.params) || !record(raw.response)) throw Error('Envelope')
    const params=raw.request.params
    const op=index===0?0:1
    if (params.name!==fromTools[op].name) throw Error('Unexpected operation')
    params.name=toTools[op].name
    params.arguments=(op===0?counts:lookup).rename(params.arguments)
    // The intentional JSON-RPC error case has no structured payload. The recovery verifier pins it.
    if (!Object.hasOwn(raw.response,'result')) return
    const result=raw.response.result
    if (!record(result)) throw Error('Result')
    const content=reply.rename(result.structuredContent)
    const statusKey=encode?a.reply.status:'status'
    const resultKey=encode?a.reply.result:'result'
    content[statusKey]=states.translate(content[statusKey])
    if (Object.hasOwn(content,resultKey)) {
      const value=proposal.rename(content[resultKey])
      const actionKey=encode?a.proposal.action:'action'
      value[actionKey]=actions.translate(value[actionKey])
      content[resultKey]=value
    }
    result.structuredContent=content
  }
  function connections(rows:unknown) {
    if (!Array.isArray(rows) || rows.length<2 || rows.length>7) throw Error('Invalid sequence')
    rows.forEach((row,i)=>{
      const catalogue=row.catalogue.response.result
      if (!matches({tools:fromTools},catalogue)) throw Error('Catalogue drift')
      catalogue.tools=toTools
      call(row.call,i)
    })
  }
  section('contract')
  Object.assign(packet,{contract:checkContract(packet.contract)})
  section('actions')
  if (packet.actions.cases.length!==suiteCases.length) throw Error('Action count')
  for (const item of packet.actions.cases) {
    const {transcript}=item
    Object.assign(transcript,{contract:checkContract(transcript.contract)})
    if (!Array.isArray(transcript.exchanges) || transcript.exchanges.length>7) throw Error('Call count')
    transcript.exchanges.forEach(call)
    const expected=suiteCases.find(c=>c.name===item.name)
    if (!expected || (!encode && !matches(expected.counts,transcript.exchanges[0].request.params.arguments))) throw Error('Sample drift')
  }
  section('reconnect')
  connections(packet.session.connections)
  if (!encode && !matches(exampleSession.connections[0].call.request.params.arguments,
    packet.session.connections[0].call.request.params.arguments)) throw Error('Session sample drift')
  section('recovery')
  if (packet.recovery.tests.length!==8) throw Error('Missing scenario')
  for (const test of packet.recovery.tests) connections(test.connections)
  return packet
}

export function mappedSample(binding:CompatibilityBinding,profile:MappingProfile) {
  if (profileIssue(profile)) throw Error('Invalid offline mapping')
  // Copy by value. Built-in fixtures share references between their catalogues.
  const packet:Packet=JSON.parse(JSON.stringify(compatibilitySample(binding)))
  transform(packet,profile,true,()=>{})
  const {status,reference}=profile.aliases.reply
  const holds=holdStates.map(state=>({[status]:profile.aliases.states[state],[reference]:'sample-hold'}))
  return {format:mappingFormat,profile,packet,holds}
}

type MappingVerdict={status:Failure|'matched';passed:boolean;actions:number;connections:number;
  recovery:number;controls:number;extraHolds:number}

/** Any returned value is safe to display or include in a report. Never include the submitted file or its labels. */
export function checkMappedSample(text:string|null,binding:CompatibilityBinding,profile:MappingProfile,now=Date.now()):MappingVerdict {
  const fail=(status:Failure)=>({status,passed:false,actions:0,connections:0,recovery:0,controls:0,extraHolds:0})
  if (text===null || new TextEncoder().encode(text).length>mappedLimit) return fail('size')
  let section:Failure='format'
  try {
    const data=parseStrictJson(text)
    if (!hasKeys(data,['format','profile','packet','holds']) || data.format!==mappingFormat || !record(data.packet)) return fail('format')
    if (profileIssue(profile) || !matches(profile,data.profile)) return fail('profile')
    if (!matches(compatibilitySample(binding).evidence,data.packet.evidence) || !Number.isSafeInteger(binding.validationVersion)
      || binding.validationVersion<1 || !(Date.parse(binding.acceptedAt)<=now && now<Date.parse(binding.validUntil))) return fail('evidence')
    const packet=transform(data.packet as Packet,profile,false,s=>{section=s})
    section='allowance'
    const reply=dictionary(profile.aliases.reply,false),states=dictionary(profile.aliases.states,false)
    if (!Array.isArray(data.holds) || data.holds.length!==holdStates.length) return fail('allowance')
    for (const [index,row] of data.holds.entries()) {
      const decoded=reply.rename(row)
      decoded.status=states.translate(decoded.status)
      if (!matches({status:holdStates[index],reference:'sample-hold'},decoded) ||
        classifyRead(decoded,'sample-hold',{action:'CHECK_SAMPLE',owner:'search_editor',evidence:['visibility']},1,matches).state!=='budget') {
        return fail('allowance')
      }
    }
    section='conformance'
    const {report,proof}=inspectConformance(JSON.stringify(packet),binding,now)
    if (!report.passed) {
      if (report.status!=='mismatch') return fail(report.status==='evidence'?'evidence':'format')
      for (const key of ['contract','actions','reconnect','recovery','distinct'] as const) if (!report.checks[key]) return fail(key)
    }
    if (!proof?.passed) return fail('conformance')
    return {status:'matched',passed:true,...report.counts,controls:Object.keys(proof.checks).length,extraHolds:holdStates.length}
  } catch { return fail(section) }
}
