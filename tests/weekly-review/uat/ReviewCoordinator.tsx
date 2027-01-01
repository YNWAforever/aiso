import {useRef,useState} from 'react'
import {locales,readRecord,reviewSummary,translate,type Inspections} from './records'
import {sourceBuild,type Locale} from './scenarios'
import {buildPlan,followUps,followUpSummary,readPlan,resolvedAssignments,type Assignment,type Task} from './followup'
import {FollowUpQueue} from './FollowUpQueue'

export function ReviewCoordinator({lang,download}:{lang:Locale;download:(data:object,name:string)=>void}){
  const t=translate(lang)
  const [loaded,set]=useState<Inspections>({})
  const [earlier,setEarlier]=useState<Inspections>({})
  const [pending,wait]=useState<Record<string,boolean>>({})
  const turn=useRef<Record<string,number>>({})
  const [assignments,assign]=useState<Assignment[]>([])
  const [planState,planStatus]=useState<'idle'|'loading'|'invalid'>('idle')
  const summary=reviewSummary(loaded,earlier,assignments)
  const busy=Object.values(pending).some(Boolean)
  const tasks=followUps(loaded,summary,assignments)
  const resolved=resolvedAssignments(summary,assignments,tasks)
  const nextStep=tasks.some(r=>r.reason==='recheck')?'retest':summary.next
  function changeTask(row:Task,patch:Partial<Pick<Assignment,'owner'|'due'>>){
    const {items}=buildPlan(tasks)
    assign([...items.map(item=>item.id===row.id && item.language===row.language?{...item,...patch}:item),...resolved])
  }
  function savePlan(){
    const plan=buildPlan(tasks,undefined,resolved)
    assign([...plan.items,...plan.rechecks])
    download(plan,'follow-up-')
  }
  async function importPlan(file:File){
    const id=(turn.current.plan??0)+1
    turn.current.plan=id
    planStatus('loading')
    const plan=await readPlan(file)
    if(id!==turn.current.plan) return
    planStatus(plan?'idle':'invalid')
    if(plan) assign([...plan.items,...plan.rechecks])
  }
  async function inspect(locale:Locale,round:'current'|'earlier',file?:File){
    turn.current.plan=(turn.current.plan??0)+1
    planStatus('idle')
    const key=locale+round
    const id=(turn.current[key]??0)+1
    turn.current[key]=id
    const change=round==='current'?set:setEarlier
    change(old=>({...old,[locale]:undefined}))
    wait(old=>({...old,[key]:!!file}))
    if(!file) return
    const result=await readRecord(file,locale)
    if(turn.current[key]!==id) return
    change(old=>({...old,[locale]:result}))
    wait(old=>({...old,[key]:false}))
  }
  function clear(){
    for(const key of Object.keys(turn.current)) turn.current[key]++
    set({})
    setEarlier({})
    assign([])
    planStatus('idle')
    wait({})
  }
  const problem={
    size:t('Use a file up to 512 KiB.','請使用不超過 512 KiB 的檔案。'),
    format:t('Use an unedited results export.','請選用未經修改的結果匯出檔。'),
    build:t('Choose a record from this build.','請選用此版本的記錄。'),
    time:t('Check the recording and export times.','請核對記錄及匯出時間。'),
    language:t('Choose the correct language.','請選用正確語言。'),
  }
  const next={
    compare:t('Check the earlier exports before continuing.','繼續前請核對較早的匯出檔。'),
    retest:t('Retest the unconfirmed cases and export the results again.','請重測尚未確認的情境，再匯出結果。'),
    collect:t('Load a current export for each language.','請載入兩種語言的最新匯出檔。'),
    resolve:t('Resolve open issues and retest before joint review.','請先處理未解決的問題並重測，再進行聯合審閱。'),
    separate:t('The reviewer names match. Confirm independent reviewers.','審閱員名稱相同。請核對兩位獨立審閱員的身分。'),
    complete:t('Complete the missing observations, reviewer fields and checks.','請補齊觀察記錄、審閱員資料及核對項目。'),
    signatures:t('Return pending decisions to the language reviewers.','請交回各語言審閱員簽核。'),
    joint:t('Verify both originals and reviewer identities before completing workbook page 15.','請先核對兩份原始記錄及審閱員身分，再填寫工作簿第 15 頁。'),
  }
  return <details className="uat-compare uat-chrome" data-testid="review-coordinator">
    <summary>{t('Compare reviewer exports','核對審閱員匯出記錄')} · {sourceBuild}</summary>
    <p>{t('Read-only comparison. Files stay in this tab. No results or signatures are imported.',
      '只供核對。檔案只留在此分頁，不會匯入結果或簽核。')}</p>
    <div className="uat-files">{locales.map(locale=>{
      const result=loaded[locale]
      const previous=earlier[locale]
      const delta=summary.retests[locale]
      const label=locale==='en'?'English':'繁體中文（香港）'
      const row=result?.status==='valid'?result.summary:null
      return <article key={locale} data-language={locale}>
        <h3>{label}</h3>
        <label className="uat-btn">{t('Choose results','選取記錄')} · {locale}
          <input data-round="current" type="file" accept=".json,application/json" onChange={e=>{
            const file=e.target.files?.[0]
            e.target.value=''
            if(file) void inspect(locale,'current',file)
          }}/></label>
        {(pending[locale+'current'] || pending[locale+'earlier']) && <p role="status">{t('Checking…','核對中…')}</p>}
        {result && result.status!=='valid' && <p role="alert">{problem[result.status]}</p>}
        {row && <>
          <p><b>{row.passed} / 15 {t('passed','通過')} · {row.checks} / 5 {t('checks','已核對')}</b></p>
          {!row.details && <p>{t('Reviewer details incomplete','審閱員資料未齊')}</p>}
          {!!row.failed.length && <p>{t('Failed','不通過')} · {row.failed.join(', ')}</p>}
          {!!row.blocked.length && <p>{t('Blocked','受阻')} · {row.blocked.join(', ')}</p>}
          {!!row.untested.length && <p>{t('Untested','未測試')} · {row.untested.join(', ')}</p>}
          <p>{t('Reported decision','檔案記錄的決定')} · {({
            hold:t('Hold','暫緩'),pending:t('Pending','待簽核'),accept:t('Offline acceptance','接受離線版本'),
          })[row.reportedDecision]}</p>
        </>}
        {row && <div className="uat-retests">
          <label className="uat-btn">{t('Earlier export (optional)','較早的匯出檔（選填）')} · {locale}
            <input data-round="earlier" type="file" accept=".json,application/json" onChange={e=>{
              const file=e.target.files?.[0]
              e.target.value=''
              if(file) void inspect(locale,'earlier',file)
            }}/>
          </label>
          {previous && previous.status!=='valid' && <p role="alert">{problem[previous.status]}</p>}
          {delta?.status==='identity' && <p role="alert">{t('Both records need the same reviewer name.','兩份記錄須填寫相同審閱員姓名。')}</p>}
          {delta?.status==='order' && <p role="alert">{t('Choose an export made before the current one.','請選取較目前記錄更早匯出的檔案。')}</p>}
          {delta?.status==='compared' && <div data-testid="retest-delta">
            <h3>{t('Retest results','重測結果')}</h3>
            <dl>{(['passed','open','unconfirmed','regressed','newIssues'] as const).map(key=>
              <div key={key}><dt>{{
                passed:t('Passed on retest','重測通過'),open:t('Still open','尚未解決'),
                unconfirmed:t('Retest unconfirmed','重測未確認'),regressed:t('Previously passed, now open','先前通過，現有問題'),
                newIssues:t('New issues','新增問題'),
              }[key]}</dt><dd>{delta[key].join(', ')||'—'}</dd></div>)}</dl>
            {!!delta.unconfirmed.length && <p>{t('A pass must follow the earlier export and any follow-up opening.','通過記錄必須晚於較早的匯出時間及相關跟進的開始時間。')}</p>}
          </div>}
          {(previous || pending[locale+'earlier']) && <button type="button" onClick={()=>inspect(locale,'earlier')}>
            {t('Remove earlier export','移除較早的匯出檔')} · {locale}</button>}
        </div>}
      </article>
    })}</div>
    <output>{busy || planState==='loading'?t('Checking…','核對中…'):next[nextStep]}</output>
    {!busy && summary.next!=='collect' && summary.next!=='compare' && <FollowUpQueue lang={lang} rows={tasks} resolved={resolved}
      changed={assignments.length>0} invalid={planState==='invalid'} loading={planState==='loading'}
      importFile={importPlan} edit={changeTask} save={savePlan}/>}
    <p>{t('Joint decision pending · Connected pilot on hold','聯合決定待簽核 · 連線試點暫緩')}</p>
    <div className="uat-controls">
      <button className="uat-btn solid" disabled={busy || planState==='loading' || summary.next==='collect' || summary.next==='compare'}
        onClick={()=>download({...summary,next:nextStep,followUp:followUpSummary(tasks,resolved)},'coordination-')}>
        {t('Download anonymised checklist','下載匿名核對清單')}</button>
      <button className="uat-btn" onClick={clear}>{t('Clear comparison','清除核對資料')}</button>
    </div>
  </details>
}
