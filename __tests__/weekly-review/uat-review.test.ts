import {expect,it} from 'vitest'
import {blank,exportRecord,inspectRecord,reviewSummary,recordLimit} from '../../tests/weekly-review/uat/records'
import {sourceBuild} from '../../tests/weekly-review/uat/scenarios'
const now=Date.UTC(2026,11,27,12)
const stamp=new Date(now-60_000).toISOString()
const books=()=>({en:blank(),'zh-HK':blank()})
const inspect=(value:unknown,lang:'en'|'zh-HK'='en')=>inspectRecord(JSON.stringify(value),lang,now)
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
