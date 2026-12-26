import { evaluateRecommendation, type Evaluation, type Result } from './effectiveness'
import { voteWeights, compareSignals, type Ranked, type RankPolicy, type RankProfile } from './planning'

export type StartRank = {
  policy?:RankPolicy
  position: number; priority: number; score: number
  peers: { id: string; position: number; reversedByVotes: boolean; baselineTied?: boolean; trialOrder?: number }[]
}

/** Only compare work that had not started when the order was observed. */
export function freezeRank(ranking: Ranked[], id: string,policy?:RankPolicy,previous?:RankProfile|null): StartRank | null {
  const pos = ranking.findIndex(item => item.id === id && item.stage === 'todo')
  if (pos < 0) return null
  const item = ranking[pos]
  const prior = (row:Ranked) => ({...row,calibrated:row.historyScore +
    voteWeights[previous!] * row.votes.net / (row.votes.votes+2)})
  const peers = ranking.flatMap((other, i) =>
    other.stage === 'todo' && other.priority === item.priority && other.id !== id && compareSignals(item,other) !== 0
      ? [{ id:other.id,position:i+1,baselineTied:compareSignals(item,other,false)===0,
          ...(previous && {trialOrder:Math.sign(compareSignals(item,other)*compareSignals(prior(item),prior(other)))}),
          reversedByVotes:compareSignals(item,other)*compareSignals(item,other,false)<0 }] : [])
  return { position:pos+1, priority:item.priority, score:item.calibrated, peers, ...(policy && {policy}) }
}

type Observation = Evaluation & { id: string; rank: StartRank | null
  firstWeek?: string | null; weeks?: Record<string,Evaluation['latest']> | null }
export type Accuracy = ReturnType<typeof rankingAccuracy>
const direction = { higher: 1, unchanged: 0, lower: -1 }
function comparable(value: Result): value is keyof typeof direction {
  return value !== 'pending' && value !== 'insufficient'
}

function compareLater(a: Observation, b: Observation, aFirstWon: boolean) {
  const {firstWeek:firstA,weeks:weeksA}=a, {firstWeek:firstB,weeks:weeksB}=b
  if (!firstA || !firstB || !weeksA || !weeksB) return 'waiting'
  const week = Object.keys(weeksA).sort().reverse()
    .find(date => date>firstA && date>firstB && Object.hasOwn(weeksB,date))
  if (!week) return 'waiting'
  const x = evaluateRecommendation({ ...a,latest:weeksA[week] })
  const y = evaluateRecommendation({ ...b,latest:weeksB[week] })
  if (!comparable(x) || !comparable(y)) return 'inconclusive'
  if (x===y) return 'tied'
  return (direction[x]>direction[y])===aFirstWon ? 'consistent' : 'changed'
}

/** Wilson score interval for an observed proportion. No interval for an empty sample. */
export function confidenceRange(successes: number, n: number) {
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(successes) || successes < 0 || successes > n) return null
  const z = 1.959963984540054, p = successes/n, factor = 1 + z*z/n
  const center = (p + z*z/(2*n))/factor
  const width = z * Math.sqrt((p*(1-p) + z*z/(4*n))/n)/factor
  return { lower:Math.max(0,center-width), upper:Math.min(1,center+width) }
}

export type TrialReason='continuity'|'evidence'|'judgement'
/** An advisory threshold only. Old snapshots lack coverage by week and cannot support advice. */
export function trialAdvice(score:{gained:number;lost:number;weeks?:number}) {
  const changed=score.gained+score.lost
  const range=confidenceRange(score.gained,changed)
  const state=!range || changed<5 || (score.weeks ?? 0)<2 ? 'limited' :
    range.lower>0.5 ? 'keep' : range.upper<0.5 ? 'restore' : 'uncertain'
  return {changed,range,state}
}

/** Each input includes only its first measured result. Keep ties and missing evidence out of the denominator. */
export function rankingAccuracy(observations: Observation[],active:RankProfile='standard',activeVersion=0) {
  const changedWeeks=new Set<string>()
  const trial={version:activeVersion,weeks:0,started:0,matched:0,trialCorrect:0,priorCorrect:0,gained:0,lost:0,
    missing:0,pending:0,tied:0,otherWeek:0,overlap:0}
  const paired=new Set<string>()
  const scores=new Map<number,{version:number;started:number;matched:number;correct:number;baseline:number;gained:number;lost:number}>()
  const results = new Map(observations.map(item => [item.id, evaluateRecommendation(item)]))
  const byId = new Map(observations.map(item => [item.id,item]))
  const later = { consistent:0,changed:0,tied:0,inconclusive:0,waiting:0 }
  const pairs = new Set<string>()
  const used = new Set<string>()
  const validated = new Set<string>()
  const validation = { matched:0, ranked:0, baseline:0, gained:0, lost:0, legacy:0, neutral:0, differentWeek:0, overlap:0 }
  const cohorts = new Map<string,{week:string;matched:number;gained:number;lost:number}>()
  const retested = { gained:0,lost:0,tied:0,waiting:0,inconclusive:0 }
  const profileWeeks = new Set<string>()
  const impact = { gains:0,losses:0,laterGains:0,laterLosses:0 }
  let wins = 0
  const stats = { correct:0, reversed:0, tied:0, pending:0, insufficient:0, votesHelped:0, votesHurt:0 }
  const bands = [{ first:true, improved:0, measured:0 }, { first:false, improved:0, measured:0 }]
  let tracked = 0, awaiting = 0, inconclusive = 0
  // Observations arrive in start order. Simultaneous starts may see each other.
  for (const { id, rank } of observations) {
    if (!rank) continue
    const version=rank.policy?.version ?? 0
    const score=scores.get(version) ?? {version,started:0,matched:0,correct:0,baseline:0,gained:0,lost:0}
    score.started++
    if (version===activeVersion) trial.started++
    scores.set(version,score)
    tracked++
    const current = results.get(id)!
    if (current === 'pending') awaiting++
    else if (current === 'insufficient') inconclusive++
    else {
      const band = bands[rank.position === 1 ? 0 : 1]
      band.measured++
      if (current === 'higher') band.improved++
    }
    for (const peer of rank.peers) {
      const key = [id,peer.id].sort().join('/')
      const other = results.get(peer.id)
      if (pairs.has(key)) continue
      // Compare the two orders frozen together at start. The vote-free baseline is a separate test.
      if (version===activeVersion) {
        const week=byId.get(id)?.firstWeek
        if (peer.trialOrder===undefined || current==='insufficient' || other==='insufficient') trial.missing++
        else if (!other || !comparable(current) || !comparable(other)) trial.pending++
        else if (!peer.trialOrder || current===other) trial.tied++
        else if (!week || week!==byId.get(peer.id)?.firstWeek) trial.otherWeek++
        else if (paired.has(id) || paired.has(peer.id)) trial.overlap++
        else {
          const win=(rank.position<peer.position)===(direction[current]>direction[other])
          paired.add(id)
          paired.add(peer.id)
          trial.matched++
          if (win) trial.trialCorrect++
          if (win===(peer.trialOrder>0)) trial.priorCorrect++
          if (peer.trialOrder<0) {
            trial[win?'gained':'lost']++
            changedWeeks.add(week)
          }
        }
      }
      if (!other) continue
      pairs.add(key)
      if (current === 'insufficient' || other === 'insufficient') stats.insufficient++
      else if (!comparable(current) || !comparable(other)) stats.pending++
      else if (current === other) stats.tied++
      else {
        const correct = (rank.position < peer.position) === (direction[current] > direction[other])
        const next = compareLater(byId.get(id)!,byId.get(peer.id)!,direction[current]>direction[other])
        later[next]++
        stats[correct ? 'correct' : 'reversed']++
        if (peer.reversedByVotes) stats[correct ? 'votesHelped' : 'votesHurt']++
        // Only test alternatives that had a real order at start. Never infer an old baseline from today's votes.
        const week = byId.get(id)?.firstWeek
        if (typeof peer.baselineTied !== 'boolean') validation.legacy++
        else if (peer.baselineTied) validation.neutral++
        else if (!week || week!==byId.get(peer.id)?.firstWeek) validation.differentWeek++
        else if (validated.has(id) || validated.has(peer.id)) validation.overlap++
        else {
          validated.add(id)
          validated.add(peer.id)
          validation.matched++
          score.matched++
          if (correct) score.correct++
          if (correct!==peer.reversedByVotes) score.baseline++
          if (correct) validation.ranked++
          if (correct!==peer.reversedByVotes) validation.baseline++
          const cohort = cohorts.get(week) ?? {week,matched:0,gained:0,lost:0}
          cohort.matched++
          if (peer.reversedByVotes) {
            const outcome = correct ? 'gained':'lost'
            validation[outcome]++
            score[outcome]++
            cohort[outcome]++
            if (next==='consistent' || next==='changed') {
              retested[correct===(next==='consistent') ? 'gained':'lost']++
            } else retested[next]++
            // Before profiles were introduced, all comparable orders used the standard weight.
            if (version===activeVersion && (rank.policy?.profile ?? 'standard')===active) {
              profileWeeks.add(week)
              impact[correct?'gains':'losses']++
              if (next==='consistent' || next==='changed') {
                impact[correct===(next==='consistent')?'laterGains':'laterLosses']++
              }
            }
          }
          cohorts.set(week,cohort)
        }
        // Keep all pairs for the descriptive count, but avoid counting one item as multiple trials.
        if (!used.has(id) && !used.has(peer.id)) {
          used.add(id)
          used.add(peer.id)
          if (correct) wins++
        }
      }
    }
  }
  trial.weeks=changedWeeks.size
  const sample = used.size/2
  const range = confidenceRange(wins,sample)
  const signal = !range ? 'none' : range.lower > 0.5 ? 'above' : range.upper < 0.5 ? 'below' : 'uncertain'
  const net = validation.gained-validation.lost
  const changed = validation.gained+validation.lost
  const gains = { net,changed,rate:validation.matched ? net/validation.matched : null,
    changedInterval:confidenceRange(validation.gained,changed),retested,
    weeks:[...cohorts.values()].sort((a,b)=>b.week.localeCompare(a.week)) }
  const affected=impact.gains+impact.losses
  const benefit=confidenceRange(impact.gains,affected)
  const reduce=affected>=5 && profileWeeks.size>=2 && benefit && benefit.upper<0.5 &&
    impact.laterGains+impact.laterLosses>=2 && impact.laterLosses>impact.laterGains
  const suggestion:RankProfile|null=reduce && active!=='evidence' ? active==='standard'?'reduced':'evidence' : null
  const optimisation={...impact,weeks:profileWeeks.size,suggestion}
  return { trial, tracked, awaiting, inconclusive, bands, ...stats, later, validation, gains,optimisation,
    scores:[...scores.values()].sort((a,b)=>b.version-a.version),confidence:{ sample,wins,range,signal } }
}
