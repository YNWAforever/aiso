/**
 * Offline simulation only. Inputs below are synthetic application-level objects
 * after decoding a fictional protocol, not wire traces. There is no transport or credential.
 */
import { decide, sample } from './bridge.mjs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same } from 'node:util'

const assertRule = (v,reason) => {if(!v) throw Error(reason)}
const name='sample-capability'
const resultKey='recommendedReview'  // fictional response key
const budgetHolds=new Set(['budget-exceeded','window-full',
  'limit-reached','account-paused'])
export function setup() {
  return {input:sample(), installation:'demo-store', userRef:'fixture-owner',
    sandboxApproved:true, payer:'demo-budget', cap:3,
    discovery:{tools:[{name,price:3,guideLabel:'sample/'+name,
      fields:[{key:'summary',type:'textarea',optional:false}]}]},
    budget:{remaining:3,confirmedRemaining:3,unrelatedAllowance:100}}
}
const allowed=x=>x.installation===x.input.binding.installation &&
  x.input.request.installation===x.installation && x.userRef==='fixture-owner' &&
  x.sandboxApproved===true && x.payer==='demo-budget'
function checkCatalog(x) {
  const matches=x.discovery.tools.filter(t=>t.name===name)
  assertRule(matches.length===1,'TOOL_UNAVAILABLE')
  const t=matches[0], f=t.fields, bal=x.budget
  assertRule(t.guideLabel==='sample/'+name && f.length===1 &&
    f[0].key==='summary' && f[0].optional===false &&
    f[0].type==='textarea', 'SCHEMA_CHANGED')
  assertRule([t.price,x.cap,bal.confirmedRemaining].every(n=>Number.isSafeInteger(n)&&n>=0)
    && bal.confirmedRemaining===bal.remaining && bal.confirmedRemaining>0 &&
    t.price<=bal.confirmedRemaining && x.cap>=t.price && x.cap>0,'BUDGET_HOLD')
  return t.price
}
function project(x) {
  assertRule(allowed(x),'NOT_ALLOWED')
  const draft=decide(x.input)
  // AISO keeps business numbers, source names, URLs and date ranges local.
  return {summary:draft.facts.visibility, proposal:draft.proposal}
}
// One instance is one installation and one immutable approved artifact in this demo.
export function simulation(x=setup()) {
  const {id,content_hash}=x.input.exactRead.report
  const binding=JSON.stringify([x.installation,x.userRef,x.input.binding.grantVersion,id,content_hash])
  let state='READY', token, expected, proposed, polls=0
  const report=()=>({state,...(state==='DRAFT_FOR_REVIEW'?{proposal:structuredClone(proposed)}:{})})
  const verify=()=>{
    try{
      const fresh=project(x),r=x.input.exactRead.report
      assertRule(JSON.stringify([x.installation,x.userRef,x.input.binding.grantVersion,r.id,r.content_hash])===binding,'SOURCE_CHANGED')
      if(expected)assertRule(same(expected,fresh),'SOURCE_CHANGED')
      return fresh
    }catch(err){state='HELD';proposed=undefined;throw err}
  }
  return {
    prepare(){
      const fresh=verify()
      assertRule(state==='READY','ALREADY_CLAIMED')
      const estimatedUnits=checkCatalog(x)
      expected=structuredClone(fresh)
      state='SUBMITTING'
      return {operation:'demo.submit',estimatedUnits,arguments:{
        capabilityId:name,input:{summary:JSON.stringify(fresh.summary)}}}
    },
    accepted(reply){
      verify()
      assertRule(state==='SUBMITTING','BAD_SEQUENCE')
      if(reply?.status!=='accepted'||typeof reply.runRef!=='string'||!reply.runRef.trim())
        state='RECONCILE'
      else {token=reply.runRef; state='WAITING'}
      return report()
    },
    pollRequest(){
      verify()
      assertRule(state==='WAITING','BAD_SEQUENCE')
      if(++polls>6){state='RECONCILE';return report()}
      return {operation:'demo.read',arguments:{runRef:token}}
    },
    observe(reply){
      verify()
      assertRule(state==='WAITING','BAD_SEQUENCE')
      if(!reply||reply.runRef!==token)state='HELD'
      else if(['accepted','running'].includes(reply.status))state='WAITING'
      else if(budgetHolds.has(reply.status))state='BUDGET_HOLD'
      else if(reply.status==='failed')state='FAILED'
      else if(reply.status==='done'){
        const proposal=reply.result?.[resultKey]
        if(!same(reply.result,{[resultKey]:expected.proposal}))state='HELD'
        else {proposed=structuredClone(proposal);state='DRAFT_FOR_REVIEW'}
      }else state='RECONCILE'
      return report()
    },
    read(){verify();return report()}
  }
}
export const done=(token='ref-demo')=>({runRef:token,status:'done',
  duration:42,result:{[resultKey]:{action:'REVIEW_UNMENTIONED_ANSWERS',owner:'search_editor',evidence:['visibility']}}})
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const job=simulation()
  const request=job.prepare()
  const accepted=job.accepted({status:'accepted',runRef:'ref-demo'})
  const result=job.pollRequest()
  console.log(JSON.stringify({mode:'OFFLINE',request,accepted,readOperation:result.operation,
    finished:job.observe(done()),externalSpend:0},null,2))
}
