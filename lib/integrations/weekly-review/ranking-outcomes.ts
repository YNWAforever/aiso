import type {StartRank} from './accuracy'
import {evaluateRecommendation,type Evaluation} from './effectiveness'
import type {PolicyRecord} from './calibration'

type Observation=Evaluation & {rank:StartRank|null;firstWeek?:string|null;weeks?:Record<string,Evaluation['latest']>|null}
const empty=()=>({started:0,higher:0,lower:0,unchanged:0,pending:0,insufficient:0,
  retained:0,reversed:0,unconfirmed:0})
type Counts=ReturnType<typeof empty>
type Cohort={total:Counts;byAction:Map<Evaluation['action'],Counts>}
export type DecisionOutcomes={trial:Counts;decision:Counts;actions:{action:Evaluation['action'];trial:Counts;decision:Counts}[]}

/** Keep decisions and trials separate even when they use the same weight. Recheck initial gains at the latest later report. */
export function withDecisionOutcomes(history:PolicyRecord[],observations:Observation[]):PolicyRecord[] {
  const groups=new Map<number,Cohort>()
  for (const row of observations) {
    const version=row.rank?.policy?.version
    if (!version) continue
    const cohort=groups.get(version) ?? {total:empty(),byAction:new Map<Evaluation['action'],Counts>()}
    const action=cohort.byAction.get(row.action) ?? empty()
    const first=evaluateRecommendation(row)
    const latest=first==='higher' && row.firstWeek && row.weeks ?
      Object.keys(row.weeks).filter(date=>date>row.firstWeek!).sort().at(-1) : undefined
    const later=latest ? evaluateRecommendation({...row,latest:row.weeks![latest]}) : 'pending'
    for (const counts of [action,cohort.total]) {
      counts.started++
      counts[first]++
      if (first==='higher') {
        if (later==='higher') counts.retained++
        else if (later==='lower' || later==='unchanged') counts.reversed++
        else counts.unconfirmed++
      }
    }
    cohort.byAction.set(row.action,action)
    groups.set(version,cohort)
  }
  return history.map(record=>{
    if (record.kind!=='keep' && record.kind!=='restore') return record
    const trial=groups.get(record.version-1),decision=groups.get(record.version)
    const actions=[...new Set([...(trial?.byAction.keys() ?? []),...(decision?.byAction.keys() ?? [])])].sort()
    return {...record,outcomes:{trial:trial?.total ?? empty(),decision:decision?.total ?? empty(),
      actions:actions.map(action=>({action,trial:trial?.byAction.get(action) ?? empty(),decision:decision?.byAction.get(action) ?? empty()}))}}
  })
}
