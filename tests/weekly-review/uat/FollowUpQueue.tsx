import {useEffect,useState} from 'react'
import {owners,targetStatus,type Task,type Assignment} from './followup'
import {translate} from './records'
import {scenarios,type Locale} from './scenarios'

type Props={
  lang:Locale;rows:Task[];resolved:Assignment[];changed:boolean;invalid:boolean;loading:boolean
  importFile:(file:File)=>void;save:()=>void
  edit:(task:Task,patch:Partial<Pick<Assignment,'owner'|'due'>>)=>void
}

export function FollowUpQueue({lang,rows,resolved,changed,invalid,loading,importFile,save,edit}:Props){
  const t=translate(lang)
  const [now,setNow]=useState(Date.now)
  const [filter,show]=useState('all')
  useEffect(()=>{
    const refresh=()=>setNow(Date.now())
    const ms=86400000
    const timer=setTimeout(refresh,ms-now%ms)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',refresh)}
  },[now])
  const roles={unassigned:t('Unassigned','待分配'),qa:t('QA','品質保證'),engineering:t('Engineering','工程'),
    product:t('Product','產品'),operations:t('Operations','營運'),language:t('Language lead','語言負責人')}
  const reasons={failed:t('Failed','不通過'),blocked:t('Blocked','受阻'),new:t('New issue','新增問題'),
    regression:t('Regression','先前通過，現有問題'),recheck:t('Retest required','須重測')}
  const timing={missing:t('No date','未定日期'),today:t('Due today','今天到期'),overdue:t('Overdue','逾期'),upcoming:t('Upcoming','未到期')}
  const overdue=rows.filter(row=>targetStatus(row.due,now)==='overdue').length
  const incomplete=rows.filter(row=>row.owner==='unassigned'||!row.due).length
  const visible=rows.filter(row=>filter==='overdue'?targetStatus(row.due,now)==='overdue':
    filter==='missing'?row.owner==='unassigned'||!row.due:filter==='recheck'?row.reason==='recheck':true)
  return <section data-testid="follow-up-queue" className="uat-follow" aria-labelledby="follow-heading">
    <h3 id="follow-heading">{t('Follow-up plan','跟進計劃')}</h3>
    <p role="status" className="uat-follow-counts"><span>{t('Open','待處理')} {rows.length}</span>
      <span>{t('Overdue','逾期')} {overdue}</span><span>{t('Missing role or date','欠角色或日期')} {incomplete}</span>
      <span>{t('Passed after follow-up','跟進後通過')} {resolved.length}</span></p>
    {rows.length>0 && <label className="uat-filter">{t('Show','顯示')}
      <select value={filter} onChange={e=>show(e.target.value)}>
        <option value="all">{t('All open cases','全部待處理個案')}</option>
        <option value="overdue">{timing.overdue}</option>
        <option value="missing">{t('Missing role or date','欠角色或日期')}</option>
        <option value="recheck">{reasons.recheck}</option>
      </select>
    </label>}
    {rows.length>0 && <p>{t('Download before leaving. Assignments stay local and send no reminders.',
      '離開前請下載計劃。安排只留在本機，不會發出通知。')}</p>}
    {rows.some(r=>r.reason==='recheck') && <p>{t('Keep the earlier failed or blocked record. A carried case needs a later observed pass after follow-up began.',
      '請保留較早的不通過或受阻記錄。延續的個案須在開始跟進後記錄重測通過。')}</p>}
    {rows.length>0 && !visible.length && <p role="status">{t('No open cases match this filter.','此篩選條件下沒有待處理個案。')}</p>}
    <ul>{visible.map(row=>{
      const key=row.language+'-'+row.id
      const timingKey=targetStatus(row.due,now)
      return <li key={key} data-case-key={key}>
        <div><b>{row.language} · {row.id}</b>　{reasons[row.reason]}
          <div>{scenarios.find(s=>s.id===row.id)?.[lang][0]}</div></div>
        <label>{t('Owner role','負責角色')}
          <select value={row.owner} disabled={loading} aria-label={key+' '+t('Owner role','負責角色')}
            onChange={e=>edit(row,{owner:e.target.value as Assignment['owner']})}>
            {owners.map(key=><option key={key} value={key}>{roles[key]}</option>)}
          </select>
        </label>
        <label>{t('Target date','目標日期')} · UTC
          <input type="date" value={row.due} min="0001-01-01" max="9999-12-31" disabled={loading}
            aria-label={key+' '+t('Target date UTC','目標日期 UTC')}
            onChange={e=>{if(!e.target.value || e.target.validity.valid) edit(row,{due:e.target.value})}}/>
        </label>
        <strong data-timing={timingKey}>{timing[timingKey]}</strong>
      </li>
    })}</ul>
    {!!resolved.length && <div className="uat-retained" data-testid="retained-cases">
      <h4>{t('Passed since follow-up began','開始跟進後重測通過')}</h4>
      {resolved.map(item=><p key={item.language+item.id}><b>{item.language} · {item.id}</b>　{roles[item.owner]} · {item.due||timing.missing}</p>)}
      <p>{t('The plan retains these assignments. Removing the earlier evidence reopens them.',
        '計劃會保留這些安排。移除較早的佐證後，個案會重新列為待處理。')}</p>
    </div>}
    {invalid && <p role="alert">{t('Use an unedited follow-up plan for this build, up to 16 KiB. No assignments were loaded.',
      '請使用本版本未經修改的跟進計劃，上限 16 KiB。未有載入任何安排。')}</p>}
    {loading && <p role="status">{t('Checking plan…','正在核對計劃…')}</p>}
    <div className="uat-controls">
      {!changed && <label className="uat-btn">{t('Load follow-up plan','載入跟進計劃')}
        <input type="file" accept=".json,application/json" onChange={e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(file) importFile(file)
        }}/>
      </label>}
      {(rows.length>0 || resolved.length>0) && <button type="button" className="uat-btn" disabled={loading} onClick={save}>
        {t('Download follow-up plan','下載跟進計劃')}</button>}
      {changed && <span>{t('Clear comparison to start another plan.','清除核對資料後可開啟另一份計劃。')}</span>}
    </div>
  </section>
}
