import type { ClaimForecast, ExceptionSummary, Monitor, RecordedForecast } from './types'
import type { Booking, WorkingHours } from './optimizer'
import { confidenceRange } from './accuracy'

const day = 86400000, halfHour = 1800000

/** Count only whole bookable slots in the active brand's permission window.
 * Slots on other brands occupy time, but contribute no work or client details. */
export function utilisation(data: Pick<Monitor,'asOf'|'scheduleUntil'|'schedule'|'assignees'|'manager'|'canManage'|'items'>,
  hours: WorkingHours, preview: (Booking & {ownerId?:string})[]) {
  const now = Date.parse(data.asOf), until = Date.parse(data.scheduleUntil ?? '')
  if (!data.canManage || !Number.isFinite(now) || !Number.isFinite(until) || until<=now ||
    !Number.isInteger(hours.start) || hours.start<0 || !Number.isInteger(hours.end) || hours.end>24 || hours.start>=hours.end) return []
  const owners = new Map(data.items.filter(row=>row.mine).map(row=>[row.ownerId,row.owner]))
  if (data.manager) {
    owners.clear()
    for (const member of data.assignees) owners.set(member.id,member.name)
  }
  const tasks = new Map(data.items.map(row=>[row.id,row.ownerId]))
  const occupied = new Set(data.schedule.map(row=>row.ownerId+'/'+Date.parse(row.start)))
  const proposed = new Set(preview.map(row=>(row.ownerId ?? tasks.get(row.workId))+'/'+Date.parse(row.start)))
  const first = Math.floor(now/day)*day
  return [...owners.entries()].map(([id,name]) => {
    let available = 0, reserved = 0, suggested = 0
    const days = Array.from({ length:7 },(_,i) => {
      const start = first+i*day
      const dow = new Date(start).getUTCDay()
      let capacity = 0, booked = 0, planned = 0
      if (hours.weekends || (dow>0 && dow<6)) {
        const end = Math.min(start+hours.end*3600000,until)
        for (let slot=start+hours.start*3600000; slot+halfHour<=end; slot+=halfHour) {
          if (slot<=now) continue
          capacity++
          const key = id+'/'+slot
          if (occupied.has(key)) booked++
          else if (proposed.has(key)) planned++
        }
      }
      available+=capacity
      reserved+=booked
      suggested+=planned
      return { date:new Date(start).toISOString().slice(0,10),capacity,booked,planned }
    })
    return { id,name,available,reserved,suggested,free:available-reserved-suggested,days }
  }).filter(member=>member.available>0 || member.reserved>0)
    .sort((a,b)=>a.free-b.free || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

const estimate = (counts:number[]) => Math.ceil(counts.reduce((sum,n)=>sum+n,0)/counts.length)
const weighted = (newest:number,previous:number) => Math.ceil((2*newest+previous)/3)

/** Re-run the trailing-week rule at each eligible UTC midnight using only prior data. */
export function validateForecast(days: { date:string; claims:number }[]) {
  const windows = []
  const ordered = [...days].sort((a,b)=>a.date.localeCompare(b.date))
  if (ordered.some((row,i)=> !Number.isSafeInteger(row.claims) || row.claims<0 || !Number.isFinite(Date.parse(row.date)) ||
      (i>0 && Date.parse(row.date)-Date.parse(ordered[i-1].date)!==day))) return null
  const week = (start:number) => ordered.slice(start,start+7).reduce((sum,row)=>sum+row.claims,0)
  for (let i=14;i+7<=ordered.length;i++) {
    const baseline=week(i-7), prior=[baseline,week(i-14)]
    if (i>=21) prior.push(week(i-21))
    windows.push({ start:ordered[i].date,end:ordered[i+6].date,predicted:estimate(prior),baseline,
      weighted:weighted(baseline,prior[1]),actual:week(i) })
  }
  if (!windows.length) return null
  const n=windows.length
  const errors=windows.map(row=>row.predicted-row.actual)
  const absolute = errors.reduce((sum,v)=>sum+Math.abs(v),0)
  const actual = windows.reduce((sum,w)=>sum+w.actual,0)
  return { windows,mae:absolute/n,bias:errors.reduce((sum,v)=>sum+v,0)/n,
    baselineMae:windows.reduce((sum,w)=>sum+Math.abs(w.baseline-w.actual),0)/n,
    weightedMae:windows.reduce((sum,w)=>sum+Math.abs(w.weighted-w.actual),0)/n,
    wape:actual ? absolute/actual : null,under:errors.filter(v=>v<0).length }
}

/** Only past, fully observed windows choose the method for a future period. Keep the mean on weak evidence. */
export function adaptiveOutlook(summary: Pick<ExceptionSummary,'trend'|'validation'>) {
  const demand=claimOutlook(summary.trend)
  if (!demand) return null
  const {validation}=summary
  const totals=summary.trend.filter(w=>w.coverage==='full').sort((a,b)=>b.week.localeCompare(a.week)).map(w=>w.claims)
  const alternatives = { recent:totals[0], weighted:weighted(totals[0],totals[1]) }
  const fallback = { ...demand,standard:demand.estimate,method:'mean' as const,alternatives }
  if (!validation || validation.windows.length<4) return fallback
  const {windows,mae,baselineMae,weightedMae}=validation
  const candidates = (['recent','weighted'] as const).map(method=>{
    const error=method==='recent'?baselineMae:weightedMae
    const wins=windows.filter(row=>Math.abs((method==='recent'?row.baseline:row.weighted)-row.actual) <
      Math.abs(row.predicted-row.actual)).length
    return {method,error,wins}
  }).filter(c=>mae-c.error>=0.5 && c.wins>windows.length/2).sort((a,b)=>a.error-b.error)
  if (!candidates.length || candidates[0].error===candidates[1]?.error) return fallback
  const method=candidates[0].method
  return { ...fallback,method,estimate:alternatives[method] }
}

/** Use the selected method's empirical absolute error. Never present it as a guaranteed coverage level. */
export function calibratedForecast(summary:Pick<ExceptionSummary,'trend'|'validation'|'tomorrow'>):ClaimForecast|null {
  const demand=adaptiveOutlook(summary)
  if (!demand) return null
  const errors=(summary.validation?.windows ?? []).map(w=>{
    const predicted=demand.method==='mean' ? w.predicted : demand.method==='recent' ? w.baseline : w.weighted
    return Math.abs(predicted-w.actual)
  }).sort((a,b)=>a-b)
  return {startsOn:summary.tomorrow,method:demand.method,predicted:demand.estimate,standard:demand.standard,samples:errors.length,
    radius:errors.length ? errors[Math.ceil(errors.length*0.8)-1] : null}
}

export function observedCalibration(forecasts:RecordedForecast[]) {
  const completed=forecasts.filter((row):row is RecordedForecast & {actual:number}=>row.actual!==null)
  const errors=completed.map(row=>row.predicted-row.actual)
  const ranged=completed.filter(row=>row.radius!==null)
  const covered=ranged.filter(row=>Math.abs(row.predicted-row.actual)<=row.radius!).length
  return {completed:completed.length,covered,ranged:ranged.length,
    mae:errors.length ? errors.reduce((n,e)=>n+Math.abs(e),0)/errors.length : null,
    bias:errors.length ? errors.reduce((n,e)=>n+e,0)/errors.length : null}
}

/** Sample the earliest completed window, then advance at least seven days. Selection never uses results. */
export function forecastReliability(forecasts:RecordedForecast[]) {
  const completed=forecasts.filter((row):row is RecordedForecast & {actual:number}=>row.actual!==null)
    .sort((a,b)=>a.startsOn.localeCompare(b.startsOn))
  const sampled:typeof completed=[]
  let next=-Infinity
  for (const row of completed) {
    const start=Date.parse(row.startsOn)
    if (!Number.isFinite(start) || start<next) continue
    sampled.push(row)
    next=start+7*day
  }
  const paired=sampled.filter((row):row is typeof row & {standard:number}=>Number.isInteger(row.standard))
  const errors=paired.map(row=>({forecast:Math.abs(row.predicted-row.actual),baseline:Math.abs(row.standard-row.actual)}))
  const average=(key:'forecast'|'baseline')=>errors.length ? errors.reduce((sum,row)=>sum+row[key],0)/errors.length : null
  const lower=sampled.filter(row=>row.radius!==null && row.actual<row.predicted-row.radius).length
  const higher=sampled.filter(row=>row.radius!==null && row.actual>row.predicted+row.radius).length
  return {
    ...observedCalibration(sampled),overlap:completed.length-sampled.length,paired:paired.length,
    forecastError:average('forecast'),baselineError:average('baseline'),
    improved:errors.filter(row=>row.forecast<row.baseline).length,worse:errors.filter(row=>row.forecast>row.baseline).length,
    lower,higher,dates:sampled.map(row=>row.startsOn),
  }
}

/** Select dates globally before splitting by method, so changing methods cannot double-count a week. */
export function methodAccuracy(history:RecordedForecast[],dates=forecastReliability(history).dates) {
  const used=new Set(dates)
  const completed=history.filter((row):row is RecordedForecast & {actual:number}=>row.actual!==null && used.has(row.startsOn))
  return (['mean','recent','weighted'] as const).flatMap(method=>{
    const rows=completed.filter(row=>row.method===method)
    if (!rows.length) return []
    const sample=forecastReliability(rows)
    const under=rows.filter(row=>row.actual>row.predicted).length
    const over=rows.filter(row=>row.actual<row.predicted).length
    return [{method,...sample,under,over,exact:rows.length-under-over}]
  })
}

/** Compare adjacent pairs of complete UTC weeks. Missing periods break the sequence. */
export function forecastDrift(history:RecordedForecast[],tomorrow:string) {
  const dates=forecastReliability(history).dates
  const byDate=new Map(history.map(row=>[row.startsOn,row]))
  const periods:RecordedForecast[]=[]
  for (const date of dates.slice(-4).reverse()) {
    const next=periods[0]
    const distance=((next ? Date.parse(next.startsOn) : Date.parse(tomorrow)-day)-Date.parse(date))/day
    if (next ? distance!==7 : !(distance>=7 && distance<14)) break
    periods.unshift(byDate.get(date)!)
  }
  const recent=periods.slice(-2)
  const previous=periods.slice(0,-2)
  const recentStats=observedCalibration(recent)
  const priorStats=observedCalibration(previous)
  const delta=periods.length===4 ? recentStats.mae!-priorStats.mae! : null
  const direction=recent.length<2 ? 'none' : recent.every(r=>r.predicted<r.actual!) ? 'under' :
    recent.every(r=>r.predicted>r.actual!) ? 'over' : 'none'
  const state=delta===null ? 'limited' : delta>=1 ? 'worse' : delta<=-1 ? 'better' : 'steady'
  return {periods,delta,state,direction,recent:recentStats,previous:priorStats,
    mixed:new Set(periods.map(row=>row.method)).size>1}
}

/** Apply at most one claim to a fresh point estimate. Never feed a past correction back into the rule. */
export function recalibration(choice:ClaimForecast,history:RecordedForecast[]):ClaimForecast|null {
  if (choice.basePrediction!==undefined || history.some(row=>row.startsOn===choice.startsOn)) return null
  const recent=forecastDrift(history,choice.startsOn).periods.slice(-2)
  if (recent.length!==2 || recent.some(row=>row.method!==choice.method)) return null
  const errors=recent.map(row=>row.actual!-(row.basePrediction ?? row.predicted))
  const shift=errors.every(n=>n>0) ? 1 : errors.every(n=>n<0) ? -1 : 0
  if (!shift || choice.predicted+shift<0) return null
  return {...choice,basePrediction:choice.predicted,predicted:choice.predicted+shift,samples:2,radius:null}
}

export function correctionResults(history:RecordedForecast[]) {
  const rows=history.filter(row=>row.basePrediction!==undefined)
  const completed=rows.filter(row=>row.actual!==null)
  const better=completed.filter(row=>Math.abs(row.predicted-row.actual!)<Math.abs(row.basePrediction!-row.actual!)).length
  return {total:rows.length,pending:rows.length-completed.length,better,worse:completed.length-better}
}

/** Confidence in the range for the method being proposed, separate from the pooled forecast summary. */
export function forecastConfidence(choice:ClaimForecast, history:RecordedForecast[]) {
  const sample=forecastReliability(history.filter(row=>row.method===choice.method && row.radius!==null))
  const interval=confidenceRange(sample.covered,sample.ranged)
  const state=choice.radius===null ? 'noRange' : !sample.ranged ? 'unverified' :
    sample.higher>0 ? 'exceeded' : sample.lower>0 ? 'below' : sample.ranged<3 ? 'limited' : 'within'
  const upper=choice.radius===null ? null : choice.predicted+choice.radius
  return {state,interval,upper,covered:sample.covered,ranged:sample.ranged,above:sample.higher,below:sample.lower}
}

/** Estimate first-claim demand only. Partial coverage is never interpreted as zero. */
export function claimOutlook(trend: ExceptionSummary['trend']) {
  const weeks = trend.filter(row=>row.coverage==='full').sort((a,b)=>a.week.localeCompare(b.week))
  if (weeks.length<2) return null
  const counts = weeks.map(row=>row.claims)
  const last = counts.at(-1)!
  const prior = counts.slice(0,-1)
  const timed = weeks.reduce((sum,row)=>sum+row.timed,0)
  const late = weeks.reduce((sum,row)=>sum+row.timed-row.timely,0)
  return { weeks:counts.length, estimate:estimate(counts), low:Math.min(...counts), high:Math.max(...counts),
    timed,late,backtest:prior.length>=2 ? { estimate:estimate(prior),observed:last } : null }
}
