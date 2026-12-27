import {createRoot} from 'react-dom/client'
import {useEffect,useRef,useState,type MouseEvent} from 'react'
import {NextIntlClientProvider} from 'next-intl'
import {ArrowRight,Check,ChevronLeft,Download,ClipboardCheck,RotateCcw,LockKeyhole,Printer,Menu,X,ExternalLink,CheckCircle2,CircleAlert} from 'lucide-react'
import {WeeklyConnection,WeeklyReview} from '@/components/enterprise/WeeklyReview'
import {WeeklyMonitor} from '@/components/enterprise/WeeklyMonitor'
import {WeeklyCustomers} from '@/components/enterprise/WeeklyCustomers'
import {ExecutiveReportBody} from '@/components/enterprise/ExecutiveReportBody'
import type {ExecutiveSnapshot} from '@/lib/enterprise/reports'
import type {Monitor,WeeklySnapshot} from '@/lib/integrations/weekly-review/types'
import {guidedActionsHref,guidedAssistantConnectionsHref,guidedExecutiveReportHref} from '@/lib/operating-loop/links'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import {demoUrl,scenarios,sourceBuild,samplePages,type Actor,type Locale,type Scenario,type Screen} from './scenarios'
import '@/app/globals.css'
import './desk.css'

const guide=location.protocol==='file:'
const examples:Record<string,string>=JSON.parse(document.getElementById('examples')!.textContent!)
const rawFetch=window.fetch.bind(window)
type Fixture={id:string;lang:Locale;token:string;clientId:string;release:{hash:string;artifactId:string}
  approved:boolean;snapshot:ExecutiveSnapshot;period:{start:string;end:string}}
const locales:Locale[]=['en','zh-HK']
const results=['untested','pass','fail','blocked'] as const
type Result=typeof results[number]
type Local=(english:string,chinese:string)=>string
const translate=(lang:Locale):Local=>(a,b)=>lang==='zh-HK'?b:a
const statuses=(t:Local)=>({untested:t('Not tested','未測試'),pass:t('Pass','通過'),fail:t('Fail','不通過'),blocked:t('Blocked','受阻')})
const roleLabel=(t:Local,role:Actor)=>({manager:t('Manager','管理員'),reviewer:t('Reviewer','審閱員'),editor:t('Editor · Alex Chan','編輯 · Alex Chan')})[role]
const views=(t:Local)=>({access:t('Permissions','權限'),report:t('Report','報告'),work:t('Work','工作'),customers:t('Customers','客戶')})
const checks=(t:Local)=>[
  t('I ran the 15 cases in this language, recorded the actual results and retested any fixes.','我已用本語言測試 15 個情境，記錄實際結果並重測修正項目。'),
  t('The wording, keyboard focus, mobile layout and reading order are usable.','用語、鍵盤焦點、流動版面及閱讀次序均可接受。'),
  t('Evidence totals reconcile. Unknown answers are separate. No claim of AI-driven conversions appears.','依據數字相符，未能判讀的答案分開顯示，沒有聲稱轉換由 AI 帶來。'),
  t('Role limits, revocation and private print exclusions behaved as expected.','角色限制、撤銷權限及列印時排除私人內容的表現均符合預期。'),
  t('No unresolved blocking issue remains. I used sample data only and authorised no live access.','沒有尚待解決的阻礙問題。我只使用範例資料，未有批准實際連線。'),
]
type Finding={state:Result;actual:string;issue:string;updated:string}
type RecordBook={name:string;date:string;device:string;notes:string;checks:boolean[];verdict:'pending'|'accept'|'hold'
  signed:string;cases:Record<string,Finding>}
type Books=Record<Locale,RecordBook>
const blank=():RecordBook=>({name:'',date:'',device:'',notes:'',checks:checks(translate('en')).map(()=>false),
  verdict:'pending',signed:'',cases:Object.fromEntries(scenarios.map(s=>[s.id,{state:'untested',actual:'',issue:'',updated:''}]))})
const storage='weekly-uat-v1-'+sourceBuild
const eligible=(book:RecordBook)=>book.name.trim() && book.date && book.device.trim() &&
  book.checks.length===checks(translate('en')).length && book.checks.every(Boolean) &&
  scenarios.every(s=>book.cases[s.id].state==='pass' && book.cases[s.id].actual.trim())
const textField=(value:unknown,max:number)=>typeof value==='string' && value.length<=max
const stamp=(value:string)=>typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
const exact=(value:unknown,keys:string[])=>!!value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key))
function validBook(book:RecordBook){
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
type StorageIssue='damaged'|'unavailable'|'conflict'|null
function readBooks():{books:Books;raw:string|null;issue:StorageIssue}{
  const books={en:blank(),'zh-HK':blank()}
  let raw=null
  try {
    raw=localStorage.getItem(storage)
    if(raw===null) return {books,raw,issue:null}
    const value=JSON.parse(raw)
    let issue:StorageIssue=exact(value,locales)?null:'damaged'
    for(const lang of locales){
      if(validBook(value?.[lang])) books[lang]=value[lang]
      else issue='damaged'
    }
    return {books,raw,issue}
  } catch {return {books,raw,issue:raw===null?'unavailable':'damaged'}}
}
function exportBook(books:Books) {
  const reviews=locales.map(lang=>({language:lang,...books[lang],
    checks:checks(translate(lang)).map((item,i)=>({item,confirmed:books[lang].checks[i]})),
    cases:scenarios.map(s=>({id:s.id,role:s.role,title:s[lang][0],expected:s[lang][3],...books[lang].cases[s.id]}))}))
  const data={format:'weekly-uat.v1',build:sourceBuild,exportedAt:new Date().toISOString(),scope:'local samples only',
    liveApproval:false,providersEnabled:false,reviews}
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url
  link.download='weekly-UAT-'+sourceBuild+'-'+Date.now()+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),2000)
}

function Signoff({lang,books,save,go,locked}:{lang:Locale;books:Books;save:(b:RecordBook)=>void;go:(id:string)=>void;locked:boolean}) {
  const t=translate(lang),book=books[lang]
  const change=(patch:Partial<RecordBook>)=>save({...book,...patch,verdict:'pending',signed:''})
  const decide=(verdict:'accept'|'hold')=>{
    const prompt=verdict==='accept'?t('Confirm your acceptance of this language for offline review only?','確認此語言只通過離線驗收？'):
      t('Record a hold for this language?','確認此語言暫緩驗收？')
    if(confirm(prompt)) save({...book,verdict,signed:new Date().toISOString()})
  }
  const verdict={pending:t('Pending','待簽核'),accept:t('Accepted offline','接受離線版本'),hold:t('On hold','暫緩')}
  return <section className="uat-sign uat-card">
    <p className="uat-kicker">{t('Human review','人工驗收')} · {sourceBuild}</p>
    <h1>{t('Sign-off checklist','驗收簽核清單')}</h1>
    <p>{t('Each language needs its own reviewer. This record cannot enable providers or approve deployment.','每種語言均需獨立審閱。本記錄不會啟用供應商或批准部署。')}</p>
    <div className="uat-pair">{locales.map(l=><div key={l}><b>{l==='en'?'English':'繁體中文（香港）'}</b>
      <span>{verdict[books[l].verdict]} · {Object.values(books[l].cases).filter(c=>c.state==='pass').length} / {scenarios.length} {t('passed','通過')}</span></div>)}</div>
    <h2>{t('Case results','測試結果')}</h2>
    {scenarios.map(s=><button key={s.id} className="uat-row" onClick={()=>go(s.id)}>
      <span>{s.id}　{s[lang][0]}</span><b data-state={book.cases[s.id].state}>{statuses(t)[book.cases[s.id].state]}</b>
      {book.cases[s.id].actual && <small>{book.cases[s.id].actual} {book.cases[s.id].issue}</small>}
    </button>)}
    <h2>{t('Reviewer confirmation','審閱員確認')} · {lang}</h2>
    <div className="uat-fields">{(['name','date','device'] as const).map((key,i)=><label key={key}>
      {[t('Reviewer / initials','姓名或簡稱'),t('Test date','測試日期'),t('Browser and device','瀏覽器及裝置')][i]}
      <input className="uat-field" type={key==='date'?'date':'text'} value={book[key]} maxLength={100}
        onChange={e=>change({[key]:e.target.value})}/></label>)}</div>
    {checks(t).map((line,i)=><label className="uat-check" key={line}><input type="checkbox" checked={book.checks[i]}
      onChange={e=>change({checks:book.checks.map((v,j)=>j===i?e.target.checked:v)})}/>{line}</label>)}
    <label>{t('Open issues, owners and retest dates','待處理問題、負責人及重測日期')}
      <textarea className="uat-field" rows={3} value={book.notes} maxLength={2000} onChange={e=>change({notes:e.target.value})}/></label>
    <p className="uat-muted">{t('Acceptance needs all 15 passes with observations, the three reviewer fields and every check. Hold requires a reviewer, date and reason. Editing a result reopens sign-off.','接受須有 15 項通過及觀察記錄、三個審閱員欄位和全部勾選項。暫緩須填寫審閱員、日期及原因。修改結果會重新開啟簽核。')}</p>
    <div className="uat-controls">
      <button className="uat-btn solid" disabled={locked || !eligible(book)} onClick={()=>decide('accept')}>{t('Accept offline build','接受離線版本')}</button>
      <button className="uat-btn" disabled={locked || !book.name.trim() || !book.date || !book.notes.trim()} onClick={()=>decide('hold')}>{t('Place on hold','暫緩驗收')}</button>
      <button className="uat-btn" onClick={()=>window.print()}><Printer/>{t('Print record','列印記錄')}</button>
    </div>
    <p role="status">{verdict[book.verdict]} {book.signed && new Date(book.signed).toLocaleString(lang)}</p>
    <p>{t('Export before closing. Results stay in this browser and are never submitted to the demo server.','關閉前請匯出結果。記錄只存於此瀏覽器，不會提交至示範伺服器。')}</p>
  </section>
}

function ResultDialog({test,lang,value,close,save}:{test:Scenario;lang:Locale;value:Finding;close:()=>void;save:(v:Finding)=>void}) {
  const t=translate(lang),[form,edit]=useState(value)
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[])
  const problem=form.state==='fail'||form.state==='blocked'
  return <dialog ref={dialog} className="uat-dialog" onCancel={close} aria-labelledby="result-title">
    <form onSubmit={e=>{e.preventDefault();save({...form,updated:new Date().toISOString()});close()}}>
      <p className="uat-kicker">UAT {test.id} · {lang}</p><h2 id="result-title">{test[lang][0]}</h2>
      <p className="uat-muted">{test[lang][3]}</p>
      <label>{t('Result','測試結果')}<select className="uat-field" value={form.state}
        onChange={e=>edit({...form,state:e.target.value as Result})}>
        {results.map(key=><option key={key} value={key}>{statuses(t)[key]}</option>)}
      </select></label>
      <label>{t('What happened?','實際結果')}<textarea className="uat-field" rows={4} maxLength={1500} value={form.actual}
        onChange={e=>edit({...form,actual:e.target.value})} placeholder={t('Describe what you saw. Use sample data only.','記下畫面所見，只可使用範例資料。')}/></label>
      <label>{t('Issue ID or evidence filename','問題編號或佐證檔名')} {problem?'*':''}<input className="uat-field" maxLength={160}
        value={form.issue} onChange={e=>edit({...form,issue:e.target.value})}/></label>
      <div className="uat-controls"><button type="button" className="uat-btn" onClick={close}>{t('Cancel','取消')}</button>
        <button className="uat-btn solid" type="submit" disabled={(form.state!=='untested'&&!form.actual.trim()) || (problem&&!form.issue.trim())}>
          {t('Save result','儲存結果')}</button></div>
    </form>
  </dialog>
}

function OriginalEvidence({clientId,artifactId,lang,close}:{
  clientId:string;artifactId:string;lang:Locale;close:()=>void
}) {
  const t=translate(lang),copy=(lang==='en'?en:zh).weeklyReview
  const dialog=useRef<HTMLDialogElement>(null)
  const [facts,display]=useState<WeeklySnapshot|null>()
  useEffect(()=>{
    // The sample ledger retains only the prior totals. Recheck access through the monitor
    // and never render the current executive report in place of that earlier source.
    const node=dialog.current!
    node.showModal()
    const controller=new AbortController()
    void fetch('/api/dashboard/clients/'+encodeURIComponent(clientId)+'/weekly-review?monitor=1',
      {cache:'no-store',redirect:'error',signal:controller.signal}).then(async response=>{
      const data:Monitor|null=response.ok ? await response.json() : null
      if(!controller.signal.aborted) display(data?.items.find(item=>item.artifactId===artifactId)?.baseline ?? null)
    }).catch(()=>{if(!controller.signal.aborted)display(null)})
    return ()=>{controller.abort();node.close()}
  },[artifactId,clientId])
  return <dialog className="uat-dialog uat-chrome" data-testid="source-evidence" ref={dialog}
    aria-labelledby="source-heading" onCancel={close}>
    <h2 id="source-heading">{t('Original week · Saved evidence','原有星期 · 已儲存依據')}</h2>
    {facts===undefined?<p role="status">{copy.loading}</p>:!facts?
      <p role="alert">{t('This earlier source is unavailable.','未能查閱此較早期的依據。')}</p>:
      <>
        <p>{facts.start} — {facts.end} UTC</p>
        <dl className="uat-source">
          {(['clicks','impressions','sessions','conversions'] as const).map(k=>
            <div key={k}><dt>{copy[k]}</dt><dd>{facts[k].toLocaleString(lang)}</dd></div>)}
          <div><dt>{t('Mentions / classified','提及品牌 / 可判讀')}</dt>
            <dd>{facts.visibility.present===null ? copy.notComparable : facts.visibility.present+' / '+facts.visibility.classified}</dd></div>
          <div><dt>{copy.unknownLabel}</dt><dd>{facts.visibility.unknown}</dd></div>
        </dl>
        <p className="uat-muted">{t('This historical sample contains the starting figures only. The later report is available separately.',
          '歷史範例只包含起始數字。後續報告可另行查閱。')}</p>
      </>}
    <div className="uat-controls"><button type="button" className="uat-btn solid" onClick={close}>{t('Back to work','返回工作')}</button></div>
  </dialog>
}

function savedScreen(test:Scenario,lang:Locale,reset:number) {
  const [language,id,screen]=location.hash.slice(1).split('/')
  if(!reset && id===test.id && language===lang &&
    (screen==='access'||screen==='work'||screen==='report'||(screen==='customers'&&test.role==='manager'))) return screen
  return test.view
}

function reveal(target:HTMLElement) {
  if(!target.matches('a,button,input,textarea,select')) target.tabIndex=-1
  target.focus({preventScroll:true})
  target.scrollIntoView({block:'start',behavior:'instant'})
}

function LivePanel({test,lang,reset}:{test:Scenario;lang:Locale;reset:number}) {
  const [data,load]=useState<Fixture>()
  const [failed,fail]=useState(false)
  const [view,show]=useState<Screen>(()=>savedScreen(test,lang,reset))
  const [source,openSource]=useState('')
  const [anchor,target]=useState('')
  const warningRef=useRef<HTMLParagraphElement>(null)
  const [warning,warn]=useState('')
  const top=useRef<HTMLDivElement>(null)
  const t=translate(lang)
  useEffect(()=>{
    let current=true
    const controller=new AbortController()
    rawFetch('/case',{method:'POST',redirect:'error',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/json','x-weekly-uat':'local'},
      body:JSON.stringify({id:test.id,lang,reset:reset>0})})
      .then(async res=>{
        if (!res.ok) throw Error()
        const fixture:Fixture=await res.json()
        if(!current) return
        window.fetch=async(input,options)=>{
          const url=new URL(input instanceof Request?input.url:String(input),location.href)
          if (url.origin!==location.origin || !url.pathname.startsWith('/api/dashboard/')) throw Error('Local demo only')
          const headers=new Headers(options?.headers)
          headers.set('x-weekly-uat','local')
          headers.set('x-weekly-run',fixture.token)
          const response=await rawFetch(url,{...options,headers,redirect:'error'})
          if(!response.ok && current) {
            const issue=await response.clone().json().catch(()=>({}))
            if(issue.error==='CASE_CHANGED') fail(true)
            if(issue.error==='SAMPLE_ONLY') warn('sample')
          } else if(current) warn('')
          return response
        }
        load(fixture)
      }).catch(()=>{if(current)fail(true)})
    return ()=>{current=false;controller.abort();window.fetch=rawFetch}
  },[test,lang,reset])
  useEffect(()=>{
    if(!data) return
    history.replaceState(null,'','#'+lang+'/'+test.id+'/'+view)
  },[data,lang,test.id,view])
  useEffect(()=>{
    if(warning && warningRef.current) reveal(warningRef.current)
  },[warning])
  useEffect(()=>{
    const root=top.current
    if(!root || !anchor) return
    function findTarget(){
      const element=document.getElementById(anchor)
      if(!element || !root?.contains(element)) return false
      reveal(element)
      target('')
      return true
    }
    if(findTarget()) return
    const observer=new MutationObserver(()=>{if(findTarget())observer.disconnect()})
    observer.observe(root,{childList:true,subtree:true})
    return ()=>observer.disconnect()
  },[anchor,view])
  function goTo(next:Screen,fragment=''){
    show(next)
    target(fragment)
    warn('')
    top.current?.scrollIntoView({block:'start'})
  }
  function navigate(event:MouseEvent){
    const link=(event.target as Element).closest('a')
    if(!link) return
    event.preventDefault()
    const url=new URL(link.href)
    if(!data || url.origin!==location.origin) return
    if(link.getAttribute('href')?.startsWith('#')){
      target(url.hash.slice(1))
    } else if(url.pathname===guidedActionsHref(lang,data.clientId)) goTo('work',url.hash.slice(1))
    else if(url.pathname===guidedAssistantConnectionsHref(lang,data.clientId)) goTo('access')
    else if(url.pathname===guidedExecutiveReportHref(lang,data.clientId)){
      const id=url.searchParams.get('report')
      if(id && id!==data.release.artifactId) openSource(id)
      else goTo('report',url.hash.slice(1))
    } else if(url.pathname==='/'+lang+'/dashboard' && test.role==='manager') goTo('customers',url.hash.slice(1))
    else warn('outside')
  }
  const available:Screen[]=test.role==='manager'?['access','report','work','customers']:['access','report','work']
  if(failed) return <p role="alert" className="uat-card">{t('Demo unavailable or changed in another tab. Restart the local demo if necessary and reload the page.','示範無法使用或已在其他分頁切換。請按需要重新啟動本機示範並重新載入。')}</p>
  if(!data) return <p role="status" className="uat-card">{t('Preparing a disposable sample…','正在準備臨時範例…')}</p>
  return <div ref={top} className="uat-live">
    <div className="uat-livebar uat-chrome">
      <nav aria-label={t('Demo screens','示範畫面')}>{available.map(key=>
        <button key={key} aria-pressed={key===view} onClick={()=>goTo(key)}>{views(t)[key]}</button>)}</nav>
      <span>{data.period.start} – {data.period.end} UTC</span>
    </div>
    {source && <OriginalEvidence artifactId={source} clientId={data.clientId} lang={lang} close={()=>openSource('')}/>}
    {warning && <p role="alert" ref={warningRef} className="uat-chrome uat-warning">{warning==='sample'?
      t('Use exactly the two sample URLs, HKD and no simulation.','只可使用兩個指定範例網址和 HKD，請勿啟用模擬。'):
      t('This destination is outside the sample. Only Harbour Bags is available for review.','此連結不屬於範例範圍。只可檢視海港手袋的資料。')}</p>}
    <NextIntlClientProvider locale={lang} timeZone="Asia/Hong_Kong" messages={{weeklyReview:(lang==='en'?en:zh).weeklyReview}}>
      <div data-testid="uat-app" className="space-y-5" onClickCapture={navigate}>
        {view==='access' ? <WeeklyConnection clientId={data.clientId}/> :
          view==='work' ? <WeeklyMonitor clientId={data.clientId}/> :
          view==='customers' ? <WeeklyCustomers/> : <>
            <WeeklyReview clientId={data.clientId} release={data.release}/>
            <ExecutiveReportBody snapshot={data.snapshot} visibilityId="weekly-evidence" lang={lang}/>
          </>}
      </div>
    </NextIntlClientProvider>
  </div>
}

function Desk() {
  const initial=location.hash.slice(1).split('/')
  const [lang,language]=useState<Locale>(initial[0]==='zh-HK'?'zh-HK':'en')
  const [id,select]=useState(initial[1]==='sign'||scenarios.some(s=>s.id===initial[1])?initial[1]:'01')
  const [snapshot]=useState(readBooks)
  const [books,setBooks]=useState(snapshot.books)
  const raw=useRef(snapshot.raw)
  const [issue,warnStorage]=useState(snapshot.issue)
  useEffect(()=>{
    const changed=(event:StorageEvent)=>{
      if((event.key===storage || event.key===null) && event.newValue!==raw.current) warnStorage('conflict')
    }
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[])
  const [reset,restart]=useState(0)
  const [navigation,navigate]=useState(0)
  const [record,open]=useState(false)
  const [menu,toggle]=useState(false)
  const rail=useRef<HTMLDivElement>(null)
  const menuButton=useRef<HTMLButtonElement>(null)
  const [stopped,end]=useState(false)
  const [notice,message]=useState('')
  const t=translate(lang)
  const book=books[lang]
  const index=scenarios.findIndex(s=>s.id===id)
  const test=scenarios[index]
  const done=Object.values(book.cases).filter(c=>c.state!=='untested').length
  // Pasting a second case URL or using Back can change only the fragment. Read
  // the destination again so the selected role, screen and sample stay together.
  useEffect(()=>{
    const follow=(event:HashChangeEvent)=>{
      const [locale,next,screen,...extra]=location.hash.slice(1).split('/')
      const item=scenarios.find(s=>s.id===next)
      if((locale!=='en' && locale!=='zh-HK') || (!item && next!=='sign') || extra.length ||
        (screen && (!item || !['access','work','report','customers'].includes(screen) ||
          (screen==='customers' && item.role!=='manager')))){
        history.replaceState(null,'',new URL(event.oldURL).hash)
        return
      }
      toggle(false)
      open(false)
      message('')
      restart(0)
      language(locale)
      select(next)
      navigate(sequence=>sequence+1)
      window.scrollTo(0,0)
    }
    window.addEventListener('hashchange',follow)
    return ()=>window.removeEventListener('hashchange',follow)
  },[])
  useEffect(()=>{
    if(!menu) return
    const opener=menuButton.current
    const panel=rail.current!
    const narrow=matchMedia('(max-width: 940px)')
    const dismiss=()=>toggle(false)
    const buttons=()=>Array.from(panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    buttons()[0]?.focus()
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape') {
        event.preventDefault()
        dismiss()
      }
      if(event.key!=='Tab') return
      const items=buttons()
      const [first,last]=[items[0],items[items.length-1]]
      if(document.activeElement===(event.shiftKey?first:last)){
        event.preventDefault()
        const next=event.shiftKey?last:first
        next.focus()
      }
    }
    window.addEventListener('keydown',onKey)
    narrow.addEventListener('change',dismiss)
    return ()=>{
      window.removeEventListener('keydown',onKey)
      narrow.removeEventListener('change',dismiss)
      if(narrow.matches) opener?.focus({preventScroll:true})
    }
  },[menu])
  const save=(next:RecordBook)=>{
    const updated={...books,[lang]:next}
    try {
      if(!issue && localStorage.getItem(storage)===raw.current){
        const data=JSON.stringify(updated)
        localStorage.setItem(storage,data)
        raw.current=data
        setBooks(updated)
        return true
      }
      if(!issue) warnStorage('conflict')
    } catch {warnStorage('unavailable')}
    setBooks({...books,[lang]:{...next,verdict:'pending',signed:''}})
    return false
  }
  useEffect(()=>{
    document.documentElement.lang=lang
    document.title=(test?test[lang][0]:lang==='en'?'Sign-off':'簽核')+' · AISO UAT'
    history.replaceState(null,'','#'+lang+'/'+id)
    window.scrollTo(0,0)
  },[id,lang,test])
  function go(next:string) {
    toggle(false)
    message('')
    if(next!==id) restart(0)
    select(next)
  }
  function clear(){
    if(confirm(t('Clear the current language’s results and sign-off? Export them first if needed.','清除目前語言的結果及簽核？如需保留，請先匯出。'))){
      save(blank())
      go('01')
      restart(1)
    }
  }
  return <div className={'uat-shell '+(test?'uat-testing':'uat-record')}>
    <div id="case-menu" ref={rail} aria-label={t('Test cases','驗收情境')}
      role={menu?'dialog':'complementary'} aria-modal={menu || undefined} className={'uat-rail uat-chrome '+(menu?'visible':'')}>
      <div className="uat-brand"><i aria-hidden="true"><em/><em/><em/></i>AISO <small>× FIMMICK AIP</small>
        <button className="uat-mobile" aria-label={t('Close menu','關閉選單')} onClick={()=>toggle(false)}><X/></button></div>
      <div className="uat-progress">
        <span>{t('Cases recorded','已記錄情境')} <b>{done} / {scenarios.length}</b></span>
        <progress max={scenarios.length} value={done} aria-label={t('Cases recorded','已記錄情境')}/>
      </div>
      <nav aria-label={t('Test cases','驗收情境')}>
        {scenarios.map(s=>{
          const state=book.cases[s.id].state
          return <button key={s.id} data-case={s.id} aria-current={id===s.id?'step':undefined}
            onClick={()=>go(s.id)}><span>{s.id}</span>{s[lang][0]}
            {state!=='untested' && <b data-state={state} aria-label={statuses(t)[state]}>{state==='pass'?<Check/>:<CircleAlert/>}</b>}
          </button>
        })}
      </nav>
      <button className="uat-sign-link" aria-current={id==='sign'?'step':undefined} onClick={()=>go('sign')}><ClipboardCheck/>{t('Sign-off checklist','驗收簽核清單')}</button>
      <footer><LockKeyhole/> {t('Sample data · Providers off','範例資料 · 供應商已停用')}</footer>
      {!guide && !stopped && <button className="uat-stop" onClick={async()=>{
        if(!confirm(t('End the local demo? Sample data will be discarded. Recorded results stay in this browser.','結束本機示範？範例資料會被清除，驗收結果會保留在此瀏覽器。'))) return
        try {
          const response=await rawFetch('/stop',{method:'POST',headers:{'Content-Type':'application/json','x-weekly-uat':'local'},body:'{"stop":true}'})
          if (!response.ok) throw Error('Stop failed')
          end(true)
          go('sign')
        } catch {
          alert(t('Could not confirm shutdown. Check the demo terminal.','無法確認示範是否已結束，請查看示範終端機。'))
        }
      }}>{t('End local demo','結束本機示範')}</button>}
    </div>
    {menu && <button type="button" tabIndex={-1} aria-hidden="true" className="uat-shade" onClick={()=>toggle(false)}/>}
    <main className="uat-main" inert={menu}>
      <header className="uat-bar uat-chrome">
        <button className="uat-mobile" ref={menuButton} aria-haspopup="dialog" aria-controls={menu?'case-menu':undefined} aria-expanded={menu}
          aria-label={t('Menu','選單')} onClick={()=>toggle(true)}><Menu/></button>
        <div className="uat-crumb">{t('Weekly review','每週檢視')} <span>/</span> {guide?t('Field guide','驗收指南'):t('Local UAT','本機驗收')}</div>
        <div className="uat-lang">{locales.map(key=><button key={key} lang={key} aria-pressed={key===lang}
          onClick={()=>{if(lang!==key){language(key);go(id)}}}>{key==='en'?'English':'繁體中文'}</button>)}</div>
        <button className="uat-btn" onClick={()=>exportBook(books)}><Download/>{t('Export results','匯出結果')}</button>
      </header>
      <div className="uat-content">
        {stopped && <p role="status" className="uat-warning">{t('Local demo ended. You can still export results.','本機示範已結束。你仍可匯出結果。')}</p>}
        {issue && <p role="alert" className="uat-warning">{{
          conflict:t('Another tab changed this record. Export your draft before reloading the saved copy.','另一分頁已修改記錄。請先匯出草稿，再重新載入已儲存的版本。'),
          damaged:t('A saved checklist is incomplete. The original is unchanged. Export this draft and ask the review owner to check the record.','已儲存的清單不完整，原本的記錄未有改動。請匯出草稿並交由驗收負責人核對。'),
          unavailable:t('Browser storage is unavailable. Export before closing.','無法使用瀏覽器儲存空間。請在關閉前匯出。'),
        }[issue]} {t('Changes are temporary. Sign-off is paused.','更改只會暫時保留，簽核已暫停。')}</p>}
        {test ? <>
          <div className="uat-chrome uat-head">
            <div><div className="uat-kicker">UAT {test.id} / {scenarios.length}　·　{roleLabel(t,test.role)}</div>
              <h1>{test[lang][0]}</h1></div>
            <div className="uat-controls">
              {!guide && <button className="uat-btn" onClick={()=>{
                if(confirm(t('Restore this sample? Your recorded findings stay intact.','重設此範例？已記錄的驗收結果會保留。'))) {restart(reset+1);message('')}
              }}><RotateCcw/>{t('Reset sample','重設範例')}</button>}
              <button className="uat-btn solid" onClick={()=>open(true)}><ClipboardCheck/>{book.cases[id].state==='untested'?
                t('Record result','記錄結果'):statuses(t)[book.cases[id].state]}</button>
            </div>
          </div>
          <section className="uat-card uat-guide uat-chrome">
            <div><h2>{t('Steps','測試步驟')}</h2><p>{test[lang][1]}</p>
              <ol>{test[lang][2].map(step=><li key={step}>{step}</li>)}</ol>
              {id==='01' && <pre>{samplePages.join('\n')}</pre>}</div>
            <div className="uat-expected"><h2><CheckCircle2/>{t('Expected result','預期結果')}</h2><p>{test[lang][3]}</p></div>
          </section>
          <div className="uat-next uat-chrome">
            <span role="status">{notice || t('Each case uses a separate sample. Switching cases replaces the sample.','各情境使用獨立範例。切換情境會更換範例。')}</span>
            <button aria-label={t('Previous case','上一個情境')} disabled={!index} onClick={()=>go(scenarios[index-1].id)}><ChevronLeft/></button>
            <button onClick={()=>go(scenarios[index+1]?.id??'sign')}>{index===scenarios.length-1?t('Review sign-off','查看簽核'):t('Next case','下一個情境')}<ArrowRight/></button>
          </div>
          {guide ? <section className="uat-card uat-preview">
            <h2>{t('Example screen','範例畫面')} · {views(t)[test.view]}</h2>
            <p>{t('This file is a guide. Start the local demo for hands-on testing. Use just one copy of the results form.','此檔案是指南。請啟動本機示範進行操作測試，並只用一份表格記錄結果。')}</p>
            <a className="uat-btn" href={demoUrl+'#'+lang+'/'+id} target="_blank" rel="noreferrer">{t('Open running demo','開啟已啟動的示範')}<ExternalLink/></a>
            {examples[id+'-'+lang] && <picture><img src={examples[id+'-'+lang]} alt={test[lang][0]}/></picture>}
          </section> : !stopped && <LivePanel key={[lang,id,reset,navigation].join('/')} test={test} lang={lang} reset={reset}/>}
          {record && <ResultDialog key={lang+id} test={test} lang={lang} value={book.cases[id]} close={()=>open(false)}
            save={value=>{const saved=save({...book,cases:{...book.cases,[id]:value},signed:'',verdict:'pending'})
              message(saved?t('Recorded in this browser. Export a copy before closing.','已在此瀏覽器記錄。關閉前請匯出副本。'):'')}}/>}
        </> : <>
          <Signoff lang={lang} books={books} save={save} go={go} locked={!!issue}/>
          <button className="uat-btn uat-chrome uat-clear" onClick={clear}>{t('Clear this language’s record','清除此語言的記錄')} · {lang}</button>
        </>}
        <div className="uat-foot uat-chrome">{t('Harbour Bags · Example data only','海港手袋 · 只限範例資料')}　·　Sprint 31　{sourceBuild}</div>
      </div>
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<Desk/>)
