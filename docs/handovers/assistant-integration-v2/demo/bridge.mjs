/**
 * Offline example. Only use trusted, synthetic fixture objects here.
 * No transport, key handling, persistence, model, webhook verification or real authorization.
 * The source mapper and review gate run in DIFFERENT trust zones in a real installation.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const read = name => JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url), 'utf8'))
export const sample = () => ({ ...read('review'), batch: read('customer-batch') })
const count = n => Number.isSafeInteger(n) && n >= 0
const check = (ok, why) => { if (!ok) throw new Error(why) }
const only = (obj, fields) => !!obj && Object.keys(obj).every(k => fields.includes(k))
const day = (d, offset) => new Date(Date.parse(d + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0,10)

// Customer side. This example deliberately enforces a stricter one-row-per-cell input.
export function reconcileLocal(batch,b) {
  check(only(batch,['events']) && Array.isArray(batch.events), 'BATCH')
  const ids = new Set(), cells = new Set()
  let sessions=0, conversions=0, revenue=0
  const { start, end } = b.agreedWindow
  check(day(start,6) === end && b.expectedPaths.length === 2, 'FIXTURE_SCOPE')
  const days = Array.from({length:7}, (_,i) => day(start,i))
  const pages = b.expectedPaths.map(p => 'https://' + b.expectedDomain + p)
  for (const e of batch.events) {
    check(only(e,['eventId','occurredAt','pageUrl','currency','sessions','conversions','revenueMinor','goalConversions']), 'UNEXPECTED_FIELD')
    check(typeof e.eventId === 'string' && /^[A-Za-z0-9:_-]{8,128}$/.test(e.eventId) && !ids.has(e.eventId),'EVENT_ID')
    ids.add(e.eventId)
    check(days.some(x => x + 'T00:00:00Z' === e.occurredAt) && pages.includes(e.pageUrl),'MAPPING')
    const k = e.occurredAt + ' ' + e.pageUrl
    check(!cells.has(k),'CELL_DUPLICATE')
    cells.add(k)
    check(e.currency === b.currency, 'CURRENCY')
    check([e.sessions,e.conversions,e.revenueMinor].every(n => count(n) && n <= 1e9),'COUNTS')
    const g=e.goalConversions
    if (g !== undefined) {
      check(only(g,['trials','enquiries','orders']) && Object.keys(g).length > 0 &&
        Object.values(g).every(count) && Object.values(g).reduce((x,y)=>x+y,0)<=e.conversions,'GOALS')
    }
    sessions+=e.sessions
    conversions+=e.conversions
    revenue+=e.revenueMinor
  }
  check(cells.size === days.length * pages.length,'INCOMPLETE')
  return {sessions,conversions,events:cells.size,currency:b.currency,revenue_minor:revenue}
}

// Bridge side. In production receive a reconciled control total, never the customer's raw rows.
// Both event and exactRead must be independently authenticated before reaching this function.
export function project(input, control) {
  const {binding:b, request:q, event:e, exactRead:r, asOf} = input
  const now=Date.parse(asOf)
  check(b.active===true && b.entitled===true && b.permitted===true &&
    Date.parse(b.expiresAt)>now && b.installation===q.installation && b.grantVersion===q.grantVersion &&
    q.workflow==='weekly-review-v1' && q.workflow===b.approvedWorkflow, 'NO_GRANT')
  check(e.version==='v1' && e.type==='workflow.decided' && e.data?.decision==='approved','NOT_APPROVED')
  const a=r.report, p=a?.payload
  check(r.version==='v1' && a?.kind==='executive_report' && a.decision==='approved' &&
    a.id===e.data.artifactId && typeof a.id==='string' && a.id.length>0 &&
    /^[a-f0-9]{64}$/.test(a.content_hash) && a.content_hash===e.data.contentHash, 'ARTIFACT')
  check(p?.version==='executive-report.v1' && p.client?.domain===b.expectedDomain, 'BINDING')
  const t=Date.parse(p.generatedAt), approved=Date.parse(e.occurredAt)
  check(t<=approved && approved<=now && now-t<=b.maxAgeHours*3600000,'STALE')
  check(p.window.start===b.agreedWindow.start && p.window.end===b.agreedWindow.end, 'PERIOD')
  const c=p.outcomes.analyticsByCurrency, s=p.outcomes.search, v=p.visibility
  check(Array.isArray(c) && c.length===1 && c[0].currency===b.currency,'CURRENCY')
  check(['sessions','conversions','revenue_minor','events','currency'].every(k=>c[0][k]===control[k]), 'RECONCILE')
  check(s?.days===7 && s.through===p.window.end && count(s.clicks) && count(s.impressions),'SEARCH_GAP')
  check(v?.provenance==='accepted-provider-ledger' && [v.classified,v.unknown,v.observations,v.availableObservations].every(count) &&
    v.classified+v.unknown===v.observations && v.observations<=500 && v.availableObservations>=v.observations,'VISIBILITY')
  const rate=v.answerPresence
  check(v.classified===0 ? rate===null : Number.isFinite(rate) && rate>=0 && rate<=1 &&
    Math.abs(rate*v.classified-Math.round(rate*v.classified))<1e-6,'PRESENCE')
  // Construct from scratch. No raw strings, URLs, scopes, revenue or arbitrary branding are passed.
  return {
    version:'weekly-facts.v1', period:{start:p.window.start,end:p.window.end},
    search:{clicks:s.clicks,impressions:s.impressions,days:s.days},
    business:{sessions:c[0].sessions,conversions:c[0].conversions},
    visibility:{present:v.classified ? Math.round(rate*v.classified) : null,classified:v.classified,
      unknown:v.unknown,available:v.availableObservations,included:v.observations},
    caveats:['association_only','source_windows_may_differ','brand_totals_only','reporting_lag_possible',
      ...(v.availableObservations>v.observations?['sample_limited']:[])]
  }
}

// An application renderer owns all numerical claims. The specialist can select a reviewed action only.
export function decide(input, ledger=new Map()) {
  const facts=project(input,reconcileLocal(input.batch,input.binding))
  const {request:q,event:e}=input
  const key=JSON.stringify([q.installation,q.workflow,e.data.artifactId,e.data.contentHash])
  if(ledger.has(key)) return {state:'DUPLICATE',attempts:0}
  const v=facts.visibility
  const next = v.classified===0 ? 'CHECK_CLASSIFICATION' :
    v.available>v.included ? 'CHECK_SAMPLE' :
    v.present<v.classified ? 'REVIEW_UNMENTIONED_ANSWERS' : 'REVIEW_CITATION_EVIDENCE'
  const record={state:'DRAFT_FOR_REVIEW',facts,proposal:{action:next,evidence:['visibility'],owner:'search_editor'}}
  ledger.set(key,record)
  return structuredClone(record)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(JSON.stringify(decide(sample()),null,2))
