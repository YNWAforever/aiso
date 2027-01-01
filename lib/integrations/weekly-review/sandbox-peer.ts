import {clientHello,matches,record,serverHello} from './contract'
import type {CompatibilityBinding} from './compatibility'
import {expectedCatalogue,validateCatalogue} from './sandbox-catalogue'
import {currentEvidence,evidenceFor,inspectInterop,interopFailure,interopHeader,probeArguments} from './sandbox-interop'
import type {MappingProfile} from './sandbox-mapping'

type Frame=Record<string,unknown>

/**
 * Two fixed synthetic jobs only. This peer cannot register handlers, read a destination,
 * invoke a tool or use the application's adapter. The expected answers are independent
 * constants so a change to the client's recommendation rule cannot silently pass.
 */
function fixturePeer(profile:MappingProfile) {
  const a=profile.aliases
  const jobs=[
    {ticket:'sample-a',action:a.actions.REVIEW_UNMENTIONED_ANSWERS,
      input:{[a.counts.present]:18,[a.counts.classified]:30,[a.counts.unknown]:2,[a.counts.included]:32,[a.counts.available]:32}},
    {ticket:'sample-b',action:a.actions.CHECK_CLASSIFICATION,
      input:{[a.counts.present]:null,[a.counts.classified]:0,[a.counts.unknown]:3,[a.counts.included]:3,[a.counts.available]:3}},
  ]
  let submissions=0,reads=0
  return (port:MessagePort,session:number)=>{
    let phase='hello'
    port.onmessage=event=>{
      try {
        const message=JSON.parse(event.data)
        const envelope={jsonrpc:'2.0',id:message.id}
        const reply=(result:object)=>port.postMessage(JSON.stringify({...envelope,result}))
        const answer=(structuredContent:object)=>reply({content:[],isError:false,structuredContent})
        if(phase==='hello' && message.method==='initialize' && matches(clientHello,message.params)) {
          phase='initialized'
          return reply(serverHello)
        }
        if(phase==='initialized' && matches({jsonrpc:'2.0',method:'notifications/initialized'},message)) {
          phase='list'
          return
        }
        if(phase==='list' && message.method==='tools/list' && matches({},message.params)) {
          phase='calls'
          return reply({tools:expectedCatalogue(profile).tools})
        }
        if(phase!=='calls' || message.method!=='tools/call') throw Error()
        const {name,arguments:args}=message.params
        if(name===a.tools.submit){
          const job=jobs[submissions]
          if(session!==0 || !job || !matches(job.input,args)) throw Error()
          submissions++
          return answer({[a.reply.status]:a.states.accepted,[a.reply.reference]:job.ticket})
        }
        const job=jobs.find(j=>matches({[a.lookup.reference]:j.ticket},args))
        if(!job || name!==a.tools.read || submissions!==2 || ++reads>4) throw Error()
        const ref={[a.reply.reference]:job.ticket}
        if(session===0 && reads===1) return answer({...ref,[a.reply.status]:a.states.running})
        if(session===0 && reads===2) {
          port.postMessage(JSON.stringify({...envelope,error:{code:-32603,message:'offline'}}))
          return
        }
        if(session!==1 || reads<3) throw Error()
        answer({...ref,[a.reply.status]:a.states.done,[a.reply.result]:{
          [a.proposal.action]:job.action,[a.proposal.evidence]:['visibility'],[a.proposal.owner]:'search_editor',
        }})
      } catch { port.postMessage('null') }
    }
  }
}

const stopped=(code:'evidence'|'catalogue'|'timeout'|'unavailable')=>({trace:null,verdict:interopFailure(code)})

/** Bounded, local message ports only. Imported content is checked, never dispatched. */
export async function runLocalInterop(binding:CompatibilityBinding,profile:MappingProfile,catalogue:string) {
  if(!currentEvidence(binding,Date.now())) return stopped('evidence')
  if(!validateCatalogue(catalogue,profile).passed) return stopped('catalogue')
  const peer=fixturePeer(profile)
  const a=profile.aliases
  const trace={...interopHeader,evidence:evidenceFor(binding),sessions:[] as Frame[]}
  const tickets:string[]=[]
  let id=0
  let timedOut=false
  let cancel:(()=>void)|undefined
  const timer=setTimeout(()=>{timedOut=true;cancel?.()},4000)
  try {
    for(const index of [0,1]) {
      const {port1,port2}=new MessageChannel()
      try {
        peer(port2,index)
        async function rpc(method:string,params:object){
          if(timedOut || !currentEvidence(binding,Date.now())) throw Error()
          const request={jsonrpc:'2.0',id:++id,method,params}
          const response=await new Promise<Frame>((resolve,reject)=>{
            cancel=()=>reject(Error())
            port1.onmessageerror=cancel
            port1.onmessage=event=>{
              try {
                const reply:unknown=JSON.parse(event.data)
                if(!record(reply) || reply.id!==request.id || reply.jsonrpc!=='2.0') throw Error()
                resolve(reply)
              } catch {reject(Error())}
            }
            port1.postMessage(JSON.stringify(request))
          })
          return {request,response}
        }
        const hello=await rpc('initialize',clientHello)
        if(!matches(serverHello,hello.response.result)) throw Error()
        const initialized={jsonrpc:'2.0',method:'notifications/initialized'}
        port1.postMessage(JSON.stringify(initialized))
        const list=await rpc('tools/list',{})
        if(!matches({tools:expectedCatalogue(profile).tools},list.response.result)) throw Error()
        const calls:Frame[]=[]
        if(index===0) {
          for(const slot of [0,1] as const){
            const ack=await rpc('tools/call',{name:a.tools.submit,arguments:probeArguments(profile,slot)})
            calls.push(ack)
            const payload=ack.response.result
            if(!record(payload) || !record(payload.structuredContent)) throw Error()
            const ticket=payload.structuredContent[a.reply.reference]
            if(typeof ticket!=='string' || tickets.includes(ticket) ||
              !matches({content:[],isError:false,structuredContent:{[a.reply.status]:a.states.accepted,
                [a.reply.reference]:ticket}},payload)) throw Error()
            tickets.push(ticket)
          }
        }
        for(const slot of index===0?[0,1]:[1,0]){
          calls.push(await rpc('tools/call',{name:a.tools.read,arguments:{[a.lookup.reference]:tickets[slot]}}))
        }
        trace.sessions.push({hello,initialized,catalogue:list,calls})
      } finally {port1.close();port2.close()}
    }
    const verdict=inspectInterop(JSON.stringify(trace),binding,profile)
    return {trace:verdict.passed?trace:null,verdict}
  } catch {
    return stopped(timedOut?'timeout':currentEvidence(binding,Date.now())?'unavailable':'evidence')
  } finally {clearTimeout(timer)}
}
