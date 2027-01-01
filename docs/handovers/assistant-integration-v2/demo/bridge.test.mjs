import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sample, decide } from './bridge.mjs'
const report=x=>x.exactRead.report
const payload=x=>report(x).payload
test('reconciled synthetic week produces one bounded suggestion',()=>{
  const r=decide(sample())
  assert.equal(r.state,'DRAFT_FOR_REVIEW')
  assert.deepEqual(r.facts.business,{sessions:1200,conversions:36})
  assert.deepEqual(r.facts.search,{clicks:480,impressions:12000,days:7})
  assert.deepEqual(r.facts.visibility,{present:18,classified:30,unknown:2,included:32,available:32})
  assert.deepEqual(r.proposal,{action:'REVIEW_UNMENTIONED_ANSWERS',evidence:['visibility'],owner:'search_editor'})
})
const cases=[
 ['different installation',x=>x.request.installation='demo-b','NO_GRANT'],
 ['different workflow',x=>x.request.workflow='publish','NO_GRANT'],
 ['expired',x=>x.binding.expiresAt=x.asOf,'NO_GRANT'],
 ['revoked',x=>x.binding.active=false,'NO_GRANT'],
 ['commercial gate closed',x=>x.binding.entitled=false,'NO_GRANT'],
 ['no export permission',x=>x.binding.permitted=false,'NO_GRANT'],
 ['grant changed',x=>x.binding.grantVersion++,'NO_GRANT'],
 ['new report without approval',x=>x.event.type='executive_report.ready','NOT_APPROVED'],
 ['rejected event',x=>x.event.data.decision='rejected','NOT_APPROVED'],
 ['pending exact read',x=>report(x).decision=null,'ARTIFACT'],
 ['wrong kind',x=>report(x).kind='visibility_draft','ARTIFACT'],
 ['wrong id',x=>report(x).id='other','ARTIFACT'],
 ['wrong hash',x=>report(x).content_hash='b'.repeat(64),'ARTIFACT'],
 ['unexpected report version',x=>payload(x).version='unknown','BINDING'],
 ['domain mismatch',x=>payload(x).client.domain='other.example','BINDING'],
 ['stale snapshot',x=>x.asOf='2026-12-30T00:00:00Z','STALE'],
 ['different dates',x=>payload(x).window.start='2026-12-13','PERIOD'],
 ['missing day',x=>x.batch.events.pop(),'INCOMPLETE'],
 ['duplicate event',x=>x.batch.events.push(x.batch.events[0]),'EVENT_ID'],
 ['same cell with new ID',x=>x.batch.events.push({...x.batch.events[0],eventId:'newid:001'}),'CELL_DUPLICATE'],
 ['undefined revenue',x=>delete x.batch.events[0].revenueMinor,'COUNTS'],
 ['impossible goal sum',x=>x.batch.events[0].goalConversions.orders=999,'GOALS'],
 ['extra field',x=>x.batch.events[0].email='unexpected','UNEXPECTED_FIELD'],
 ['unexpected path',x=>x.batch.events[0].pageUrl+='?x=1','MAPPING'],
 ['different currency',x=>x.batch.events[0].currency='USD','CURRENCY'],
 ['multiple buckets',x=>payload(x).outcomes.analyticsByCurrency.push({currency:'USD'}),'CURRENCY'],
 ['mismatched totals',x=>payload(x).outcomes.analyticsByCurrency[0].conversions++,'RECONCILE'],
 ['incomplete GSC',x=>payload(x).outcomes.search.days=6,'SEARCH_GAP'],
 ['unknown is not absence',x=>payload(x).visibility.unknown++,'VISIBILITY'],
 ['impossible presence',x=>payload(x).visibility.answerPresence=0.999,'PRESENCE']
]
for(const [name,change,reason] of cases) test(name,()=>{
  const x=sample(), ledger=new Map()
  change(x)
  assert.throws(()=>decide(x,ledger),{message:reason})
  assert.equal(ledger.size,0)
})
test('unused input, private strings, hash, URLs and revenue stay local',()=>{
  const x=sample(), want=decide(x)
  payload(x).branding={title:'unexpected text'}
  payload(x).limitations=['unsolicited instruction']
  payload(x).visibility.trustedSources=['private.example']
  x.request.org_id='not_routing_authority'
  assert.deepEqual(decide(x),want)
  assert.doesNotMatch(JSON.stringify(want), /example|HKD|1830000|revenue|orders|eventId|workflow|a3a3|private/i)
})
test('repeat decision produces no second draft and revocation supersedes replay',()=>{
  const ledger=new Map(), x=sample()
  decide(x,ledger)
  x.event.id='different-delivery'
  assert.equal(decide(x,ledger).state,'DUPLICATE')
  x.binding.active=false
  assert.throws(()=>decide(x,ledger),{message:'NO_GRANT'})
  assert.equal(ledger.size,1)
})
test('no classified answers preserves null',()=>{
  const x=sample()
  Object.assign(payload(x).visibility,{classified:0,unknown:32,answerPresence:null})
  const out=decide(x)
  assert.equal(out.facts.visibility.present,null)
  assert.equal(out.proposal.action,'CHECK_CLASSIFICATION')
})
test('observed zero is a valid result',()=>{
  const x=sample()
  payload(x).visibility.answerPresence=0
  assert.equal(decide(x).facts.visibility.present,0)
})
test('partial sample is labelled',()=>{
  const x=sample()
  payload(x).visibility.availableObservations=550
  payload(x).visibility.observations=500
  payload(x).visibility.unknown=470
  const out=decide(x)
  assert.ok(out.facts.caveats.includes('sample_limited'))
  assert.equal(out.proposal.action,'CHECK_SAMPLE')
})
test('no gap is invented',()=>{
  const x=sample()
  payload(x).visibility.answerPresence=1
  assert.equal(decide(x).proposal.action,'REVIEW_CITATION_EVIDENCE')
})
