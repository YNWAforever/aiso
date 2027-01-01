import {expect,it} from 'vitest'
import {blank,exportRecord,inspectRecord,reviewSummary} from '../../tests/weekly-review/uat/records'
import {buildPlan,followUps,followUpSummary,parsePlan,planLimit,resolvedAssignments,targetStatus} from '../../tests/weekly-review/uat/followup'

const now=Date.UTC(2026,11,20,12)
function fixture(){
  const books={en:blank(),'zh-HK':blank()}
  books.en.name='Hidden name'
  books['zh-HK'].name='Second name'
  const row={actual:'private note',issue:'issue-name.png',updated:new Date(now-1000).toISOString()}
  books.en.cases['02']={...row,state:'fail'}
  books.en.cases['03']={...row,state:'blocked'}
  books['zh-HK'].cases['02']={...row,state:'pass'}
  const snapshot=(at:number)=>({
    en:inspectRecord(JSON.stringify(exportRecord(books,'en',at)),'en',at),
    'zh-HK':inspectRecord(JSON.stringify(exportRecord(books,'zh-HK',at)),'zh-HK',at),
  })
  const prior=snapshot(now-500)
  books.en.cases['03']=blank().cases['03']
  books['zh-HK'].cases['02']={...row,state:'blocked',updated:new Date(now-100).toISOString()}
  const current=snapshot(now)
  const rows=followUps(current,reviewSummary(current,prior),[])
  const plan=buildPlan(rows,now)
  return {books,prior,current,snapshot,rows,plan}
}

it('creates separate language assignments for regressions, unresolved cases and discarded findings',()=>{
  const {rows,plan,current}=fixture()
  expect(rows.map(r=>[r.language,r.id,r.reason])).toEqual([
    ['en','02','failed'],['en','03','recheck'],['zh-HK','02','regression'],
  ])
  expect(followUps({},reviewSummary({}),[])).toEqual([])
  plan.items[0].owner='engineering'
  plan.items[0].due='2026-12-21'
  const raw=JSON.stringify(plan)
  expect(raw).not.toMatch(/hidden|private|note|png|updated|observations|name/i)
  const saved=parsePlan(raw,now)!
  expect(saved).toEqual(plan)
  expect(saved).toMatchObject({pilot:'hold',humanSignoff:'pending',liveApproval:false,providersEnabled:false})
  const restored=followUps(current,reviewSummary(current),saved.items)
  expect(buildPlan(restored,now+5000).items).toEqual(saved.items)
  expect(restored[0]).toMatchObject({owner:'engineering',due:'2026-12-21'})
  expect(restored[2].owner).toBe('unassigned')
})

it('keeps carried issues until there is a later retest by the same reviewer',()=>{
  const {books,snapshot,plan,prior}=fixture()
  const current=()=>snapshot(now+5000)
  const get=()=>followUps(current(),reviewSummary(current(),prior),plan.items).map(r=>r.language+r.id)
  const item=books.en.cases['02']
  item.state='pass'
  item.updated=new Date(now).toISOString()
  expect(get()).toContain('en02')
  item.updated=new Date(now+100).toISOString()
  expect(get()).not.toContain('en02')
  expect(followUps(current(),reviewSummary(current()),plan.items).some(r=>r.language==='en'&&r.id==='02')).toBe(true)
  books.en.name='Changed'
  expect(get()).toEqual([])
})

it('rejects nonlocal, duplicate, cross-build, future and out-of-scope plan data',()=>{
  const {plan}=fixture()
  const raw=JSON.stringify(plan)
  for(const patch of [{build:'old'},{pilot:'go'},{liveApproval:true},{humanSignoff:'accepted'},
    {providersEnabled:true},{extra:false},{items:[plan.items[0],plan.items[0]]},{items:[]}])
    expect(parsePlan(JSON.stringify({...plan,...patch}),now)).toBeNull()
  for(const patch of [{owner:'personal-name'},{due:'2026-02-29'},{id:'99'},{language:'fr'},{done:true},{openedAt:'2030-01-01T00:00:00.000Z'}])
    expect(parsePlan(JSON.stringify({...plan,items:[{...plan.items[0],...patch}]}),now)).toBeNull()
  for(const bad of [null,raw.replace('{','{"build":"old",'),' '.repeat(planLimit)+raw])
    expect(parsePlan(bad,now)).toBeNull()
  expect(parsePlan(raw,now-1)).toBeNull()
})

it('keeps a retest in the plan after edits and reopens with its role and date when evidence disappears',()=>{
  const {books,prior,plan,snapshot}=fixture()
  const original={...plan.items[0],owner:'engineering' as const,due:'2026-12-19'}
  plan.items[0]=original
  const pass=books.en.cases['02']
  pass.state='pass'
  pass.updated=original.openedAt
  const atOpening=snapshot(now+100)
  expect(reviewSummary(atOpening,prior,plan.items).retests.en).toMatchObject({unconfirmed:['02','03'],passed:[]})
  pass.updated=new Date(now+1).toISOString()
  const current=snapshot(now+200)
  const summary=reviewSummary(current,prior,plan.items)
  const rows=followUps(current,summary,plan.items)
  const closed=resolvedAssignments(summary,plan.items,rows)
  expect(closed).toEqual([original])
  rows[0].owner='qa'
  const reduced=buildPlan(rows,now+500,closed)
  const roundTrip=parsePlan(JSON.stringify(reduced),now+501)!
  const all=[...roundTrip.items,...roundTrip.rechecks]
  expect(followUps(current,reviewSummary(current),all)).toContainEqual({...original,reason:'recheck'})
  expect(followUpSummary(rows,closed,now)).toEqual({open:['en-03','zh-HK-02'],retested:['en-02'],overdue:[],unscheduled:['en-03','zh-HK-02']})
  expect(resolvedAssignments(reviewSummary({}),all,[])).toEqual([])
})

it('allows an all-retested plan but never imports a resolution or accepts duplicate rows',()=>{
  const {plan,current}=fixture()
  const archived=buildPlan([],now,plan.items)
  const restored=parsePlan(JSON.stringify(archived),now)!
  expect(restored.items).toEqual([])
  expect(followUps(current,reviewSummary(current),restored.rechecks)).toHaveLength(3)
  const duplicate={...plan,rechecks:[plan.items[0]]}
  expect(parsePlan(JSON.stringify(duplicate),now)).toBeNull()
  expect(parsePlan(JSON.stringify({...archived,rechecks:[{...plan.items[0],approved:true}]}),now)).toBeNull()
  const {rechecks,...legacy}=plan
  expect(rechecks).toEqual([])
  const v1={...legacy,format:'weekly-uat-followup.v1'}
  expect(parsePlan(JSON.stringify(v1),now)).toEqual(plan)
  expect(parsePlan(JSON.stringify({...v1,rechecks:[]}),now)).toBeNull()
})

it('uses UTC calendar dates for targets and handles a leap day',()=>{
  const start=Date.UTC(2028,1,29)
  expect(targetStatus('2028-02-29',start-1)).toBe('upcoming')
  expect(targetStatus('2028-02-29',start)).toBe('today')
  expect(targetStatus('2028-02-29',start+86400000)).toBe('overdue')
  expect(targetStatus('',now)).toBe('missing')
})
