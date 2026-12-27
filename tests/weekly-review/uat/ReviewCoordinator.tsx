import {useRef,useState} from 'react'
import {locales,readRecord,reviewSummary,translate,type Inspections} from './records'
import {sourceBuild,type Locale} from './scenarios'

export function ReviewCoordinator({lang,download}:{lang:Locale;download:(data:object,name:string)=>void}){
  const t=translate(lang)
  const [loaded,set]=useState<Inspections>({})
  const [pending,wait]=useState<Partial<Record<Locale,boolean>>>({})
  const turn=useRef({en:0,'zh-HK':0})
  const summary=reviewSummary(loaded)
  async function inspect(locale:Locale,file:File){
    const id=++turn.current[locale]
    set(old=>({...old,[locale]:undefined}))
    wait(old=>({...old,[locale]:true}))
    const result=await readRecord(file,locale)
    if(turn.current[locale]!==id) return
    set(old=>({...old,[locale]:result}))
    wait(old=>({...old,[locale]:false}))
  }
  function clear(){
    for(const locale of locales) turn.current[locale]++
    set({})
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
      const label=locale==='en'?'English':'繁體中文（香港）'
      const row=result?.status==='valid'?result.summary:null
      return <article key={locale} data-language={locale}>
        <h3>{label}</h3>
        <label className="uat-btn">{t('Choose results','選取記錄')} · {locale}
          <input type="file" accept=".json,application/json" onChange={e=>{
            const file=e.target.files?.[0]
            e.target.value=''
            if(file) void inspect(locale,file)
          }}/></label>
        {pending[locale] && <p role="status">{t('Checking…','核對中…')}</p>}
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
      </article>
    })}</div>
    <output>{next[summary.next]}</output>
    <p>{t('Joint decision pending · Connected pilot on hold','聯合決定待簽核 · 連線試點暫緩')}</p>
    <div className="uat-controls">
      <button className="uat-btn solid" disabled={summary.next==='collect'} onClick={()=>download(summary,'coordination-')}>
        {t('Download anonymised checklist','下載匿名核對清單')}</button>
      <button className="uat-btn" onClick={clear}>{t('Clear comparison','清除核對資料')}</button>
    </div>
  </details>
}
