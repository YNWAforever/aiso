import {parseStrictJson} from '@/lib/security/strict-json'
import {clientHello,matches,protocol,record,serverHello} from './contract'
import type {CompatibilityBinding} from './compatibility'
import {fields,recommend} from './project'
import {suiteCases} from './replay'
import {compareTools} from './sandbox-catalogue'
import {profileIssue,type MappingProfile} from './sandbox-mapping'

export const interopLimit=96*1024
export const interopHeader={format:'weekly-sandbox-exchange.v1',mode:'offline',protocol,maxUnits:0}
export const interopStages=['initialize','catalogue','submit','pending','interruption','reconnect','resume','isolation'] as const
type Stage=typeof interopStages[number]
type Issue='size'|'format'|'evidence'|'profile'|'id'|'sequence'|Stage|'timeout'|'unavailable'
export type InteropVerdict={passed:boolean;status:Issue|'matched';connections:number;submissions:number;reads:number}
export const interopFailure=(status:Issue):InteropVerdict=>({passed:false,status,connections:0,submissions:0,reads:0})

export function evidenceFor(binding:CompatibilityBinding) {
  const {packet,acceptedAt,validUntil,runVersion,reviewVersion,validationVersion}=binding
  return {packet,acceptedAt,validUntil,runVersion,reviewVersion,validationVersion}
}

export function currentEvidence(binding:CompatibilityBinding,now:number) {
  return typeof binding.packet==='string' && binding.packet.length>0 &&
    [binding.runVersion,binding.reviewVersion,binding.validationVersion].every(n=>Number.isSafeInteger(n) && n>0) &&
    Date.parse(binding.acceptedAt)<=now && now<Date.parse(binding.validUntil)
}

// Two different results make crossed replies observable, even when the ticket itself is correct.
export const probeCounts=[suiteCases[2].counts,suiteCases[0].counts] as const
export function probeArguments(profile:MappingProfile,job:0|1) {
  return Object.fromEntries(fields.map(key=>[profile.aliases.counts[key],probeCounts[job][key]]))
}

type Row=Record<string,unknown>
function exact(row:unknown,keys:string[]):row is Row {
  return record(row) && Object.keys(row).length===keys.length && keys.every(key=>Object.hasOwn(row,key))
}

/** Check a captured exchange independently of the fixture producer. No imported message is executed. */
export function inspectInterop(text:string|null,binding:CompatibilityBinding,profile:MappingProfile,now=Date.now()):InteropVerdict {
  if(text===null || new TextEncoder().encode(text).length>interopLimit) return interopFailure('size')
  if(profileIssue(profile)) return interopFailure('profile')
  try {
    const data=parseStrictJson(text)
    if(!record(data)) return interopFailure('format')
    const {evidence,sessions,...header}=data
    if(!matches(interopHeader,header)) return interopFailure('format')
    if(!currentEvidence(binding,now) || !matches(evidenceFor(binding),evidence)) return interopFailure('evidence')
    return inspectSessions(sessions,profile,'local')
  } catch { return interopFailure('format') }
}

/** Shared RPC checks. Outside captures must replace both receipts with fixed pseudonyms. */
export function inspectSessions(sessions:unknown,profile:MappingProfile,source:'local'|'capture'):InteropVerdict {
  let issue:Issue='format'
  try {
    if(profileIssue(profile)) return interopFailure('profile')
    if(!Array.isArray(sessions) || sessions.length!==2) return interopFailure('sequence')
    const ids=new Set<number>()
    const tickets:string[]=[]
    const a=profile.aliases
    function response(frame:unknown,method:string,params:unknown) {
      if(!exact(frame,['request','response']) || !record(frame.request) || !record(frame.response)) throw Error()
      const id=frame.request.id
      if(typeof id!=='number' || !Number.isSafeInteger(id) || ids.has(id) || frame.response.id!==id) {
        issue='id'
        throw Error()
      }
      ids.add(id)
      if(!matches({jsonrpc:'2.0',id,method,params},frame.request) || frame.response.jsonrpc!=='2.0') throw Error()
      return frame.response
    }
    function payload(frame:unknown,params:unknown) {
      const reply=response(frame,'tools/call',params)
      if(!exact(reply,['jsonrpc','id','result']) || !exact(reply.result,['content','isError','structuredContent']) ||
         !matches([],reply.result.content) || reply.result.isError!==false || !record(reply.result.structuredContent)) throw Error()
      return reply.result.structuredContent
    }
    for(const [i,session] of sessions.entries()){
      issue=i===0?'initialize':'reconnect'
      if(!exact(session,['hello','initialized','catalogue','calls'])) throw Error()
      const hello=response(session.hello,'initialize',clientHello)
      if(!exact(hello,['jsonrpc','id','result']) || !matches(serverHello,hello.result) ||
        !matches({jsonrpc:'2.0',method:'notifications/initialized'},session.initialized)) throw Error()
      issue=i===0?'catalogue':'reconnect'
      const list=response(session.catalogue,'tools/list',{})
      if(!exact(list,['jsonrpc','id','result']) || !exact(list.result,['tools']) ||
         !compareTools(list.result.tools,profile).passed) throw Error()
      const calls=session.calls
      if(!Array.isArray(calls) || calls.length!==(i===0?4:2)) return interopFailure('sequence')
      const lookup=(job:number)=>({name:a.tools.read,arguments:{[a.lookup.reference]:tickets[job]}})
      if(!i){
        issue='submit'
        for(const job of [0,1] as const){
          const ack=payload(calls[job],{name:a.tools.submit,arguments:probeArguments(profile,job)})
          const ticket=ack[a.reply.reference]
          if(source==='capture' && ticket!=='capture-'+(job+1)) return interopFailure('isolation')
          if(typeof ticket!=='string' || !/^[!-~]{1,128}$/.test(ticket) ||
             !matches({[a.reply.status]:a.states.accepted,[a.reply.reference]:ticket},ack)) throw Error()
          if(tickets.includes(ticket)) return interopFailure('isolation')
          tickets.push(ticket)
        }
        issue='pending'
        const waiting=payload(calls[2],lookup(0))
        if(!matches({[a.reply.status]:a.states.running,[a.reply.reference]:tickets[0]},waiting)) throw Error()
        issue='interruption'
        const interrupted=response(calls[3],'tools/call',lookup(1))
        if(!exact(interrupted,['jsonrpc','id','error']) || !matches({code:-32603,message:'offline'},interrupted.error)) throw Error()
      } else {
        // Resume B before A. The request, reference and independently calculated proposal must all agree.
        for(const job of [1,0] as const){
          issue='resume'
          const result=payload(calls[1-job],lookup(job))
          issue='isolation'
          const expected=recommend(probeCounts[job])
          if(!matches({[a.reply.reference]:tickets[job],[a.reply.status]:a.states.done,[a.reply.result]:{
            [a.proposal.action]:a.actions[expected.action],[a.proposal.owner]:expected.owner,
            [a.proposal.evidence]:expected.evidence,
          }},result)) throw Error()
        }
      }
    }
    return {passed:true,status:'matched',connections:2,submissions:2,reads:4}
  } catch { return interopFailure(issue) }
}
