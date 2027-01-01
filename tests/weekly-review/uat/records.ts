import {parseStrictJson} from '@/lib/security/strict-json'
import {record,matches} from '@/lib/integrations/weekly-review/contract'
import {scenarios,sourceBuild,type Locale} from './scenarios'

export const locales:Locale[]=['en','zh-HK']
export const results=['untested','pass','fail','blocked'] as const
export type Result=typeof results[number]
export type Local=(english:string,chinese:string)=>string
export const translate=(lang:Locale):Local=>(a,b)=>lang==='zh-HK'?b:a
export const checks=(t:Local)=>[
  t('I ran the 15 cases in this language, recorded the actual results and retested any fixes.','我已用本語言測試 15 個情境，記錄實際結果並重測修正項目。'),
  t('The wording, keyboard focus, mobile layout and reading order are usable.','用語、鍵盤焦點、流動版面及閱讀次序均可接受。'),
  t('Evidence totals reconcile. Unknown answers are separate. No claim of AI-driven conversions appears.','依據數字相符，未能判讀的答案分開顯示，沒有聲稱轉換由 AI 帶來。'),
  t('Role limits, revocation and private print exclusions behaved as expected.','角色限制、撤銷權限及列印時排除私人內容的表現均符合預期。'),
  t('No unresolved blocking issue remains. I used sample data only and authorised no live access.','沒有尚待解決的阻礙問題。我只使用範例資料，未有批准實際連線。'),
]
export type Finding={state:Result;actual:string;issue:string;updated:string}
export type RecordBook={name:string;date:string;device:string;notes:string;checks:boolean[];verdict:'pending'|'accept'|'hold'
  signed:string;cases:Record<string,Finding>}
export type Books=Record<Locale,RecordBook>
export const blank=():RecordBook=>({name:'',date:'',device:'',notes:'',checks:checks(translate('en')).map(()=>false),
  verdict:'pending',signed:'',cases:Object.fromEntries(scenarios.map(s=>[s.id,{state:'untested',actual:'',issue:'',updated:''}]))})
export const eligible=(book:RecordBook)=>book.name.trim() && book.date && book.device.trim() &&
  book.checks.length===checks(translate('en')).length && book.checks.every(Boolean) &&
  scenarios.every(s=>book.cases[s.id].state==='pass' && book.cases[s.id].actual.trim())
const textField=(value:unknown,max:number)=>typeof value==='string' && value.length<=max
export const stamp=(value:string)=>typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
export const exact=(value:unknown,keys:string[])=>!!value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key))
export function validBook(book:RecordBook){
  return exact(book,Object.keys(blank())) && textField(book.name,100) && textField(book.device,100) && textField(book.notes,2000) &&
    (book.date==='' || (textField(book.date,10) && stamp(book.date+'T00:00:00.000Z'))) &&
    Array.isArray(book.checks) && book.checks.length===checks(translate('en')).length && book.checks.every(c=>typeof c==='boolean') &&
    exact(book.cases,scenarios.map(s=>s.id)) && scenarios.every(s=>{
      const row=book.cases[s.id]
      return exact(row,['state','actual','issue','updated']) && results.includes(row.state) &&
        textField(row.actual,1500) && textField(row.issue,160) && (row.updated==='' || stamp(row.updated)) &&
        (row.state==='untested' || (row.actual.trim() && row.updated && (row.state==='pass' || row.issue.trim())))
    }) && (book.verdict==='pending' ? book.signed==='' : stamp(book.signed) &&
      (book.verdict==='accept' ? eligible(book) : book.verdict==='hold' && book.name.trim() && book.date && book.notes.trim()))
}

export function exportRecord(books:Books,only?:Locale,now=Date.now()){
  const reviews=(only?[only]:locales).map(lang=>({language:lang,...books[lang],
    checks:checks(translate(lang)).map((item,i)=>({item,confirmed:books[lang].checks[i]})),
    cases:scenarios.map(s=>({id:s.id,role:s.role,title:s[lang][0],expected:s[lang][3],...books[lang].cases[s.id]}))}))
  return {format:'weekly-uat.v1',build:sourceBuild,exportedAt:new Date(now).toISOString(),scope:'local samples only',
    liveApproval:false,providersEnabled:false,reviews}
}

export const recordLimit=512*1024
type Invalid='size'|'format'|'build'|'language'|'time'
type Review=ReturnType<typeof exportRecord>['reviews'][number]
type Inspection={status:Invalid}|{status:'valid';reviewer:string;summary:ReturnType<typeof summarise>
  exportedAt:string;observations:Record<string,Pick<Finding,'state'|'updated'>>}
export type Inspections=Partial<Record<Locale,Inspection>>

function decode(review:Review){
  if(!record(review) || !locales.includes(review.language) ||
    !Array.isArray(review.checks) || !Array.isArray(review.cases) || review.cases.length!==scenarios.length) return null
  const {language,checks,cases,...details}=review
  const book:RecordBook={...details,checks:checks.map(c=>c.confirmed),
    cases:Object.fromEntries(cases.map(({id,role:_,title:_title,expected:_expected,...finding})=>[id,finding]))}
  if(!validBook(book)) return null
  // Canonical round-trip also checks labels, order, role, IDs and unexpected keys.
  const expected=exportRecord({en:book,'zh-HK':book},language).reviews[0]
  return matches(expected,review)?book:null
}

function summarise(book:RecordBook){
  const ids=(state:Result)=>scenarios.filter(s=>book.cases[s.id].state===state).map(s=>s.id)
  return {passed:ids('pass').length,failed:ids('fail'),blocked:ids('blocked'),untested:ids('untested'),
    checks:book.checks.filter(Boolean).length,details:!!(book.name.trim() && book.date && book.device.trim()),
    reportedDecision:book.verdict}
}

// Reports are declarations, never authority. Do not rehydrate a desk or forward free text.
export function inspectRecord(text:string|null,lang:Locale,now=Date.now()):Inspection{
  if(text===null || new TextEncoder().encode(text).length>recordLimit) return {status:'size'}
  try {
    const data=parseStrictJson(text)
    if(!record(data) || !exact(data,['format','build','exportedAt','scope','liveApproval','providersEnabled','reviews']) ||
      data.format!=='weekly-uat.v1' || data.scope!=='local samples only' || data.liveApproval!==false ||
      data.providersEnabled!==false || !Array.isArray(data.reviews) || ![1,2].includes(data.reviews.length)) return {status:'format'}
    if(data.build!==sourceBuild) return {status:'build'}
    if(typeof data.exportedAt!=='string' || !stamp(data.exportedAt) || Date.parse(data.exportedAt)>now) return {status:'time'}
    const seen=new Set<Locale>()
    let selected:RecordBook|undefined
    for(const review of data.reviews){
      const book=decode(review)
      if(!book || seen.has(review.language)) return {status:'format'}
      seen.add(review.language)
      const updates=Object.values(book.cases).map(c=>c.updated).filter(Boolean)
      const latest=book.signed || data.exportedAt
      if(book.signed>data.exportedAt || updates.some(when=>when>latest)) return {status:'time'}
      if(review.language===lang) selected=book
    }
    return selected?{status:'valid',reviewer:selected.name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase(),
      summary:summarise(selected),exportedAt:data.exportedAt,
      observations:Object.fromEntries(Object.entries(selected.cases).map(([id,{state,updated}])=>[id,{state,updated}]))}
      :{status:'language'}
  } catch {return {status:'format'}}
}

export async function readRecord(file:File,lang:Locale):Promise<Inspection>{
  if(file.size>recordLimit) return {status:'size'}
  try{return inspectRecord(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()),lang)}
  catch{return {status:'format'}}
}

// A later export alone is insufficient. The case itself must have been observed after the earlier export.
type Opening={language:Locale;id:string;openedAt:string}
function compareRound(current:Inspection|undefined,earlier:Inspection|undefined,openings:Opening[]){
  if(!earlier) return null
  if(current?.status!=='valid'||earlier.status!=='valid') return {status:'invalid'} as const
  if(earlier.exportedAt>=current.exportedAt) return {status:'order'} as const
  if(!current.reviewer || earlier.reviewer!==current.reviewer) return {status:'identity'} as const
  const groups={passed:[] as string[],open:[] as string[],unconfirmed:[] as string[],regressed:[] as string[],newIssues:[] as string[]}
  const issue=(state:Result)=>state==='fail'||state==='blocked'
  for(const {id} of scenarios){
    const before=earlier.observations[id],after=current.observations[id]
    if(issue(before.state)){
      if(issue(after.state)) groups.open.push(id)
      else if(after.state==='pass' && after.updated>earlier.exportedAt &&
        after.updated>(openings.find(item=>item.id===id)?.openedAt??'')) groups.passed.push(id)
      else groups.unconfirmed.push(id)
    } else if(issue(after.state)){
      if(before.state==='pass') groups.regressed.push(id)
      else groups.newIssues.push(id)
    }
  }
  return {status:'compared',...groups} as const
}

export function reviewSummary(input:Inspections,earlier:Inspections={},openings:Opening[]=[]){
  const a=input.en,b=input['zh-HK']
  const summaries=locales.map(lang=>input[lang]).map(item=>item?.status==='valid'?item.summary:null)
  const retests={en:compareRound(a,earlier.en,openings.filter(item=>item.language==='en')),
    'zh-HK':compareRound(b,earlier['zh-HK'],openings.filter(item=>item.language==='zh-HK'))}
  const next=a?.status!=='valid'||b?.status!=='valid'?'collect':
    Object.values(retests).some(row=>row && row.status!=='compared')?'compare':
    Object.values(retests).some(row=>row?.status==='compared' && row.unconfirmed.length)?'retest':
    summaries.some(s=>s && (s.failed.length || s.blocked.length || s.reportedDecision==='hold'))?'resolve':
    a.reviewer && a.reviewer===b.reviewer?'separate':
    summaries.some(s=>s && (s.untested.length || s.checks!==checks(translate('en')).length || !s.details))?'complete':
    summaries.some(s=>s?.reportedDecision!=='accept')?'signatures':'joint'
  return {format:'weekly-uat-coordination.v1',build:sourceBuild,next,retests,languages:{en:summaries[0],'zh-HK':summaries[1]},
    jointDecision:'pending',humanSignoff:'pending',pilot:'hold',providersEnabled:false,liveApproval:false,externalSpend:0} as const
}
