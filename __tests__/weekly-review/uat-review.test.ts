import {expect,it} from 'vitest'
import {blank,exportRecord,inspectRecord,reviewSummary,recordLimit} from '../../tests/weekly-review/uat/records'
import {sourceBuild} from '../../tests/weekly-review/uat/scenarios'
const now=Date.UTC(2026,11,27,12)
const stamp=new Date(now-60_000).toISOString()
const books=()=>({en:blank(),'zh-HK':blank()})
const inspect=(value:unknown,lang:'en'|'zh-HK'='en')=>inspectRecord(JSON.stringify(value),lang,now)

it('credits only observed retests after the prior export and carries forward unresolved cases',()=>{
  const pair=books()
  pair.en.name='Example person'
  const prior=now-30_000
  for(const id of ['01','02','03','04','05']) pair.en.cases[id]={
    state:id==='04'?'pass':'fail',actual:'confidential',issue:'issue-9',updated:stamp,
  }
  const before=inspect(exportRecord(pair,'en',prior))
  const later=new Date(now-1).toISOString()
  Object.assign(pair.en.cases['01'],{state:'pass',updated:later})
  Object.assign(pair.en.cases['02'],{state:'pass',updated:new Date(prior).toISOString()})
  pair.en.cases['03']=blank().cases['03']
  Object.assign(pair.en.cases['04'],{state:'blocked',updated:later})
  Object.assign(pair.en.cases['06'],{state:'fail',actual:'x',issue:'y',updated:later})
  const current={en:inspect(exportRecord(pair,'en',now)),'zh-HK':inspect(exportRecord(pair,'zh-HK',now),'zh-HK')}
  const result=reviewSummary(current,{en:before})
  expect(result).toMatchObject({next:'retest',retests:{en:{status:'compared',passed:['01'],unconfirmed:['02','03'],
    open:['05'],regressed:['04'],newIssues:['06']},'zh-HK':null},jointDecision:'pending',liveApproval:false})
  expect(JSON.stringify(result)).not.toMatch(/person|confidential|issue-9|2026-|updated|reviewer/i)
})

it('rejects a stale, mismatched or invalid earlier record without granting a retest',()=>{
  const pair=books()
  pair.en.name='Primary'
  const current={en:inspect(exportRecord(pair,'en',now)),'zh-HK':inspect(exportRecord(pair,'zh-HK',now),'zh-HK')}
  expect(reviewSummary(current,{en:current.en})).toMatchObject({next:'compare',retests:{en:{status:'order'}}})
  pair.en.name='Another'
  const different=inspect(exportRecord(pair,'en',now-100))
  expect(reviewSummary(current,{en:different})).toMatchObject({next:'compare',retests:{en:{status:'identity'}}})
  expect(reviewSummary(current,{en:inspect({})}).next).toBe('compare')
  expect(reviewSummary(current).next).toBe('complete')
})
it('exports only the selected language and reduces human observations to counts and case IDs',()=>{
  const pair=books()
  pair['zh-HK'].name='other reviewer'
  pair.en.name='reviewer private'
  pair.en.cases['02']={state:'fail',issue:'internal-id',actual:'sensitive notes',updated:stamp}
  pair.en.cases['04']={state:'blocked',issue:'file.jpg',actual:'see notes',updated:stamp}
  pair.en.cases['12']={state:'pass',issue:'',actual:'checked',updated:stamp}
  const record=exportRecord(pair,'en',now)
  expect(JSON.stringify(record)).not.toContain('other reviewer')
  expect(inspect(record,'zh-HK')).toEqual({status:'language'})
  const en=inspect(record)
  const hk=inspect(exportRecord(pair,undefined,now),'zh-HK')
  const result=reviewSummary({en,'zh-HK':hk})
  expect(result).toMatchObject({build:sourceBuild,next:'resolve',pilot:'hold',jointDecision:'pending',providersEnabled:false,
    languages:{en:{passed:1,failed:['02'],blocked:['04']},'zh-HK':{passed:0}}})
  expect(JSON.stringify(result)).not.toMatch(/other reviewer|private|notes|internal-id|file.jpg|sensitive/)
  expect(reviewSummary({en}).next).toBe('collect')
})
it('requires all case and checklist text to match this build, in the correct order',()=>{
  const raw=exportRecord(books(),undefined,now)
  for(const change of [(r:typeof raw)=>r.reviews[0].checks.pop(),(r:typeof raw)=>r.reviews[0].cases.shift(),
    (r:typeof raw)=>r.reviews[0].cases.reverse(),(r:typeof raw)=>r.reviews[0].cases[0].expected='changed',
    (r:typeof raw)=>r.reviews[1].language='en',(r:typeof raw)=>r.reviews[0].cases[0].state='pass',
    (r:typeof raw)=>r.reviews[0].verdict='accept',(r:typeof raw)=>r.reviews[0].checks[0].item='changed',
    (r:typeof raw)=>Object.assign(r.reviews[0],{extra:true}),(r:typeof raw)=>r.liveApproval=true]){
    const copy=structuredClone(raw)
    change(copy)
    expect(inspect(copy).status).not.toBe('valid')
  }
  expect(inspect({...raw,build:'S31-RC2.1'})).toEqual({status:'build'})
  expect(inspect({...raw,exportedAt:new Date(now+1).toISOString()})).toEqual({status:'time'})
  expect(inspectRecord('x'.repeat(recordLimit+1),'en',now)).toEqual({status:'size'})
  expect(inspectRecord(JSON.stringify(raw).replace('{','{"build":"other",'),'en',now)).toEqual({status:'format'})
})
it('never grants approval from a complete set of observations, and flags matching reviewer names',()=>{
  const pair=books()
  for(const book of Object.values(pair)){
    Object.assign(book,{name:'Reviewer',date:'2026-12-27',device:'local'})
    book.checks.fill(true)
    for(const row of Object.values(book.cases)) Object.assign(row,{state:'pass',actual:'ok',updated:stamp})
  }
  pair['zh-HK'].name='  Ｒeviewer '
  const summary=()=>reviewSummary({en:inspect(exportRecord(pair,'en',now)),
    'zh-HK':inspect(exportRecord(pair,'zh-HK',now),'zh-HK')})
  expect(summary().next).toBe('separate')
  pair['zh-HK'].name='different'
  expect(summary()).toMatchObject({next:'signatures',jointDecision:'pending',liveApproval:false})
  pair.en.cases['02'].updated=new Date(now+1000).toISOString()
  expect(inspect(exportRecord(pair,'en',now))).toEqual({status:'time'})
})
