import { evaluateRecommendation, type Evaluation, type Result } from './effectiveness'
import { compareSignals, type Ranked } from './planning'

export type StartRank = {
  position: number; priority: number; score: number
  peers: { id: string; position: number; reversedByVotes: boolean }[]
}

/** Only compare work that had not started when the order was observed. */
export function freezeRank(ranking: Ranked[], id: string): StartRank | null {
  const pos = ranking.findIndex(item => item.id === id && item.stage === 'todo')
  if (pos < 0) return null
  const item = ranking[pos]
  const peers = ranking.flatMap((other, i) =>
    other.stage === 'todo' && other.priority === item.priority && other.id !== id && compareSignals(item,other) !== 0
      ? [{ id: other.id, position:i+1, reversedByVotes:compareSignals(item,other)*compareSignals(item,other,false)<0 }] : [])
  return { position:pos+1, priority:item.priority, score:item.calibrated, peers }
}

type Observation = Evaluation & { id: string; rank: StartRank | null }
export type Accuracy = ReturnType<typeof rankingAccuracy>
const direction = { higher: 1, unchanged: 0, lower: -1 }
function comparable(value: Result): value is keyof typeof direction {
  return value !== 'pending' && value !== 'insufficient'
}

/** Each input includes only its first measured result. Keep ties and missing evidence out of the denominator. */
export function rankingAccuracy(observations: Observation[]) {
  const results = new Map(observations.map(item => [item.id, evaluateRecommendation(item)]))
  const pairs = new Set<string>()
  const stats = { correct:0, reversed:0, tied:0, pending:0, insufficient:0, votesHelped:0, votesHurt:0 }
  const bands = [{ first:true, improved:0, measured:0 }, { first:false, improved:0, measured:0 }]
  let tracked = 0, awaiting = 0, inconclusive = 0
  // Observations arrive in start order. Simultaneous starts may see each other.
  for (const { id, rank } of observations) {
    if (!rank) continue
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
      if (!other || pairs.has(key)) continue
      pairs.add(key)
      if (current === 'insufficient' || other === 'insufficient') stats.insufficient++
      else if (!comparable(current) || !comparable(other)) stats.pending++
      else if (current === other) stats.tied++
      else if ((rank.position < peer.position) === (direction[current] > direction[other])) {
        stats.correct++
        if (peer.reversedByVotes) stats.votesHelped++
      } else {
        stats.reversed++
        if (peer.reversedByVotes) stats.votesHurt++
      }
    }
  }
  return { tracked, awaiting, inconclusive, bands, ...stats }
}
