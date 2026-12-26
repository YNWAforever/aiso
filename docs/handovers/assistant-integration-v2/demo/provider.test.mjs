import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setup,simulation,done} from './provider.mjs'
const ack={status:'accepted',runRef:'ref-demo'}
const waiting=x=>{const j=simulation(x);j.prepare();j.accepted(ack);return j}
test('only five approved counts are given to the synthetic tool',()=>{
  const r=simulation().prepare()
  assert.deepEqual(Object.keys(r.arguments),['capabilityId','input'])
  assert.deepEqual(Object.keys(r.arguments.input),['summary'])
  assert.deepEqual(JSON.parse(r.arguments.input.summary),
    {present:18,classified:30,unknown:2,available:32,included:32})
  assert.doesNotMatch(JSON.stringify(r),/domain|customer|HKD|revenue|sessions|conversions|shop\.example/)
})
for(const [title,modify,why] of [
 ['tool missing',x=>x.discovery.tools=[],'TOOL_UNAVAILABLE'],
 ['ambiguous name',x=>x.discovery.tools.push(x.discovery.tools[0]),'TOOL_UNAVAILABLE'],
 ['field renamed',x=>x.discovery.tools[0].fields[0].key='prompt','SCHEMA_CHANGED'],
 ['unexpected file',x=>x.discovery.tools[0].fields[0].type='file','SCHEMA_CHANGED'],
 ['unrelated allowance excluded',x=>{x.budget.remaining=x.budget.confirmedRemaining=1},'BUDGET_HOLD'],
 ['empty budget in a disabled simulation',x=>{x.budget.confirmedRemaining=x.budget.remaining=x.discovery.tools[0].price=0},'BUDGET_HOLD'],
 ['estimate over allowance',x=>x.cap=2,'BUDGET_HOLD'],
 ['missing cap',x=>delete x.cap,'BUDGET_HOLD'],
 ['payer not authorised',x=>x.payer='unapproved-source','NOT_ALLOWED'],
 ['unapproved execution',x=>x.sandboxApproved=false,'NOT_ALLOWED'],
 ['another installation',x=>x.installation='brand-b','NOT_ALLOWED'],
 ['report not approved',x=>x.input.exactRead.report.decision=null,'ARTIFACT']
])test(title,()=>{const x=setup();modify(x);assert.throws(()=>simulation(x).prepare(),{message:why})})
test('acceptance, read operation and done draft are separate',()=>{
  const j=waiting()
  assert.deepEqual(j.read(),{state:'WAITING'})
  assert.deepEqual(j.pollRequest(),{operation:'demo.read',arguments:{runRef:'ref-demo'}})
  assert.equal(j.observe({...ack,status:'running'}).state,'WAITING')
  assert.equal(j.observe(done()).state,'DRAFT_FOR_REVIEW')
  assert.throws(()=>j.prepare(),/ALREADY_CLAIMED/)
  assert.throws(()=>j.observe(done()),/BAD_SEQUENCE/)
})
for(const [name,reply] of [['timeout',null],['unrelated object',[{ackId:'fake'}]],['other reference',{status:'accepted',otherRef:'example'}]]){
  test(name+' never auto-submits twice',()=>{
    const j=simulation();j.prepare()
    assert.deepEqual(j.accepted(reply),{state:'RECONCILE'})
    assert.throws(()=>j.prepare(),/ALREADY_CLAIMED/)
  })
}
test('unrelated reference is held',()=>assert.deepEqual(waiting().observe(done('other')),{state:'HELD'}))
test('revoke while running',()=>{
  const x=setup(), j=waiting(x);x.input.binding.active=false
  assert.throws(()=>j.observe(done()),/NO_GRANT/)
})
test('revocation after delivery stops access',()=>{
  const x=setup(), j=waiting(x);j.observe(done());x.input.binding.permitted=false
  assert.throws(()=>j.read(),/NO_GRANT/)
})
test('a replacement grant cannot inherit a running job',()=>{
  const x=setup(), j=waiting(x);x.input.request.grantVersion=x.input.binding.grantVersion=4
  assert.throws(()=>j.pollRequest(),/SOURCE_CHANGED/)
})
test('six reads then reconcile',()=>{
  const j=waiting()
  for(let n=0;n<6;n++){j.pollRequest();j.observe(ack)}
  assert.equal(j.pollRequest().state,'RECONCILE')
  assert.throws(()=>j.prepare(),/ALREADY_CLAIMED/)
})
test('failed result remains private',()=>assert.deepEqual(waiting().observe({...ack,status:'failed',error:'private detail'}),{state:'FAILED'}))
for(const status of ['budget-exceeded','account-paused','limit-reached','window-full'])
  test('stop on '+status,()=>assert.equal(waiting().observe({...ack,status}).state,'BUDGET_HOLD'))
test('unexpected terminal state',()=>assert.equal(waiting().observe({...ack,status:'partially-done'}).state,'RECONCILE'))
test('extra output key',()=>{const r=done();r.result.extra='unapproved';assert.equal(waiting().observe(r).state,'HELD')})
test('action disagrees with evidence',()=>{const r=done();r.result['recommendedReview'].action='CHECK_SAMPLE';assert.equal(waiting().observe(r).state,'HELD')})
