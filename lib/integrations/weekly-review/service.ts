import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { authorizeEnterprise, enterpriseHeaders, enterpriseErrorResponse } from '@/lib/enterprise/guard'
import { conflict, missing } from '@/lib/enterprise/store'
import { canonicalOutcomeUrl, object, OutcomeError, text, uuid } from '@/lib/outcome-integrations/input'
import { readOutcomeBody } from '@/lib/outcome-integrations/request'
import { parseStrictJson } from '@/lib/security/strict-json'
import { appendPilotHistory, parseAssignment, parseFindings, parsePilotChoice, pilotHistory, pilotReviewers } from './pilot-history'
import { inspect, weeklyEnabled } from './policy'
import {managePilot} from './pilot-reminders'
import { changeGrant, connection, enqueue, recordDecision, transition, type Actor, type Key } from './store'
import { recommend } from './project'
import { decisions, type GrantInput } from './types'
import { readiness, type ReviewAdapter } from './adapter'
import { processJob } from './worker'
import { createWork, advanceWork } from './work'
import { monitor } from './monitor'
import { freezeRank, trialAdvice } from './accuracy'
import { savePolicy } from './automation'
import { allocate, coordinate, parsePlan } from './coordination'
import { setCapacity, setTarget, triage } from './management'
import { captureCheckpoint, manageFollowup, reviewRecovery, trackRecovery } from './customers'
import { finishRankTrial, recordFeedback, setRankPolicy } from './calibration'
import { scheduleReview, parseStart } from './scheduling'
import { bookingLimit, previewBookings, proposeAllocation, transferOptions } from './optimizer'
import { preflight } from './creative-max'
import { decideSandbox, diagnosticView, recordDiagnostic, recordSandbox, recordValidation, type SandboxReview } from './diagnostics'
import { validateSandbox } from './validation'
import { reviewRelease } from './release'
import { calibratedForecast, recalibration } from './outlook'
import { exceptionSummary, recordForecast } from './exceptions'
import { rehearseSandbox } from './sandbox'
import { readAnswers } from './evidence'
import { resolveCommercialEntitlement } from '@/lib/tier'

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: enterpriseHeaders })
function invalid(): never { throw new OutcomeError('INVALID_WEEKLY_INPUT') }
function revision(n: unknown) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n >= 2147483647) invalid()
  return n
}
function parseSettings(raw: unknown, domain: string): GrantInput {
  const input = object(raw, ['pages', 'currency', 'simulate'])
  if (!Array.isArray(input.pages) || !input.pages.length || input.pages.length > 100 ||
    typeof input.simulate !== 'boolean') invalid()
  const currency = text(input.currency, 3).toUpperCase()
  const pages = input.pages.map(url => canonicalOutcomeUrl(url, domain))
  if (!/^[A-Z]{3}$/.test(currency) || new Set(pages).size !== pages.length) invalid()
  return { pages, currency, simulate: input.simulate }
}

export async function weeklyRequest(clientId: string, request: Request, adapter: ReviewAdapter | null, schedule?: (key: Key) => void) {
  try {
    if (!weeklyEnabled()) return missing()
    const { scope, profile, role, client } = await authorizeEnterprise(clientId)
    if (client.status !== 'active') return missing()
    const actor: Actor = { ...scope, actor: profile.id, domain: client.domain ?? '' }
    const params = new URL(request.url).searchParams
    const editor = role === 'editor' || role === 'manager'
    if (request.method === 'GET' && params.size === 1 && params.get('monitor') === '1') {
      return json(await monitor(actor, editor))
    }
    const connectionView = async (reviewRevision?:number, sandbox?:{version:number;checkedAt?:unknown},review?:SandboxReview) => {
      const status = readiness(adapter)
      const current = await connection(actor)
      const view = { ...current, diagnostic: await diagnosticView(actor, current), preflight: status === 'ready' ? await preflight()
        : status === 'budget' ? 'allowance' as const : 'unavailable' as const }
      if (reviewRevision===undefined) return json(view)
      if (!current.manager || reviewRevision!==current.revision) return conflict()
      const releaseReview=reviewRelease(view)
      if (review) {
        if (!releaseReview.offlinePassed || !view.diagnostic || view.diagnostic.checkedAt!==review.checkedAt ||
          view.diagnostic.runs[0]?.version!==review.run || !weeklyEnabled()) return conflict()
        await decideSandbox(actor,reviewRevision,review)
        const diagnostic=await diagnosticView(actor,current)
        if (!diagnostic?.matches || diagnostic.checkedAt!==review.checkedAt) return conflict()
        return json({ ...view,releaseReview,diagnostic })
      }
      if (!sandbox || !releaseReview.offlinePassed) return json({ ...view,releaseReview })
      if (!view.diagnostic || (view.diagnostic.runs[0]?.version ?? 0)!==sandbox.version ||
        (sandbox.checkedAt!==undefined && sandbox.checkedAt!==view.diagnostic.checkedAt)) return conflict()
      const report=await rehearseSandbox(releaseReview)
      const after=await connection(actor)
      if (!weeklyEnabled() || !after.manager || !after.active || after.revision!==reviewRevision) return conflict()
      await recordSandbox(actor,reviewRevision,view.diagnostic.checkedAt,sandbox.version,report)
      const diagnostic=await diagnosticView(actor,after)
      if (!diagnostic?.matches || diagnostic.checkedAt!==view.diagnostic?.checkedAt) return conflict()
      return json({ ...view,diagnostic,releaseReview,sandbox:report })
    }
    if (request.method === 'GET' && !params.size) return await connectionView()
    let input: Record<string, unknown>
    if (request.method === 'GET') {
      if (!params.has('artifactId') || !params.has('hash')) invalid()
      if (params.has('group')) {
        if (params.size !== 5 || !params.has('revision') || !params.has('page')) invalid()
      } else if (params.size !== 2) invalid()
      input = { op: 'read', artifactId: params.get('artifactId'), hash: params.get('hash') }
    } else {
      if (params.size || request.headers.get('content-type')?.split(';')[0] !== 'application/json') invalid()
      const bodyText=await readOutcomeBody(request)
      let raw:unknown
      try {raw=parseStrictJson(bodyText)} catch {invalid()}
      const { op } = object(raw, ['op','revision','settings','artifactId','hash','version','decision','polls','workId','expectedRevision','ownerId','due',
        'autoMeasure','reminderDays','policyVersion','memberId','limit','capacityVersion','jobId','occurrence','caseVersion','recoveryVersion',
        'start','vote','voteVersion','hours','targetVersion','slots','window','days','followupVersion','choice','profile','rankVersion',
        'runVersion','diagnosticAt','reviewVersion','validationVersion','actionVersion','kind','step','reason','snapshot','pairCheck'])
      if(op==='managePilot'){
        if(role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','version','expectedRevision','kind'])
        return json(await managePilot(actor,revision(body.revision),revision(body.version),revision(body.expectedRevision),body.kind))
      }
      if (op==='trackRecovery') {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','actionVersion','recoveryVersion','kind','step'])
        if ((body.kind!=='begin' && body.kind!=='complete' && body.kind!=='cancel') || typeof body.step!=='string') invalid()
        return json(await trackRecovery(actor,revision(body.revision),revision(body.actionVersion),
          revision(body.recoveryVersion),body.kind,body.step))
      }
      const pilotWrite=op==='recordPilotFollowup' || op==='recordPilotReview' || op==='assignPilotReviewer'
      const pilot=op==='preparePilot' || pilotWrite
      if (op==='prepareOnboarding' || op==='validateSandbox' || op==='prepareCompatibility' || pilot) {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','reviewVersion','runVersion','diagnosticAt',
          ...(op!=='prepareOnboarding'?['validationVersion']:[]),
          ...(pilot?['pairCheck']:[]),...(pilotWrite?['choice','expectedRevision']:[])])
        if(body.pairCheck!==undefined && (typeof body.pairCheck!=='string' || !/^[a-f0-9]{64}$/.test(body.pairCheck))) invalid()
        const pairCheck=typeof body.pairCheck==='string'?body.pairCheck:null
        const write=op==='assignPilotReviewer'?{expected:revision(body.expectedRevision),...parseAssignment(body.choice)}:
          op==='recordPilotReview'?{expected:revision(body.expectedRevision),...parseFindings(body.choice)}:
          op==='recordPilotFollowup'?{expected:revision(body.expectedRevision),choice:parsePilotChoice(body.choice)}:null
        const grant=revision(body.revision),review=revision(body.reviewVersion),run=revision(body.runVersion)
        if (typeof body.diagnosticAt!=='string') invalid()
        if (readiness(adapter)!=='ready' || await preflight()!=='ready') return conflict()
        const current=await connection(actor)
        if (!current.manager || !current.active || grant!==current.revision) return conflict()
        const diagnostic=await diagnosticView(actor,current,pilot)
        const release=reviewRelease({...current,diagnostic,preflight:'ready'})
        const decision=diagnostic?.decisions[0]
        if (!release.offlinePassed || !release.validUntil || !diagnostic || diagnostic.checkedAt!==body.diagnosticAt ||
          !decision?.eligible || decision.decision!=='accept' || !decision.packetId || decision.version!==review ||
          decision.runVersion!==run || diagnostic.runs[0]?.version!==run ||
          !diagnostic.runs[0]?.passed || !diagnostic.runs[1]?.passed || !weeklyEnabled()) return conflict()
        const binding={packet:decision.packetId,acceptedAt:decision.recordedAt,validUntil:release.validUntil,
          reviewVersion:review,runVersion:run}
        if (op==='prepareOnboarding') return json(binding)
        const version=revision(body.validationVersion)
        if ((diagnostic.validations[0]?.version ?? 0)!==version) return conflict()
        if (op==='prepareCompatibility' || pilot) {
          if (!diagnostic.validations[0]?.passed) return conflict()
          if (pilot) {
            if (!diagnostic.activity || Date.parse(binding.validUntil)<=Date.now()) return conflict()
            const evidence={...binding,validationVersion:version}
            if(write){
              if(Object.values(diagnostic.activity).some(n=>n!==0)) return conflict()
              await appendPilotHistory(actor,grant,evidence,body.diagnosticAt,write,pairCheck)
            }
            const history=await pilotHistory(actor,grant,evidence,pairCheck)
            const latest=history[0]
            const reviewers=latest?.current && latest.authored && latest.pair==='matched' && !latest.review && !latest.renewing &&
              latest.reviewUntil && Date.parse(latest.reviewUntil)>Date.now()?await pilotReviewers(actor,grant):[]
            if(!weeklyEnabled() || Date.parse(binding.validUntil)<=Date.now() ||
              (write && !history.some(row=>row.current && ('assignee' in write?
                row.version===write.expected && row.assignment?.version===write.assignmentVersion+1:'findings' in write?
                row.version===write.expected && !!row.review:row.version===write.expected+1)))) return conflict()
            return json({binding:evidence,activity:diagnostic.activity,history,reviewers,
              humanSignoff:'pending',liveRelease:'blocked',vendorConnected:false,externalSpend:0})
          }
          return json({...binding,validationVersion:version})
        }
        const result=await validateSandbox(binding,release)
        if (!weeklyEnabled()) return conflict()
        await recordValidation(actor,grant,diagnostic.checkedAt,binding,version,result)
        const after=await diagnosticView(actor,current)
        if (after?.decisions[0]?.packetId!==binding.packet || !after?.validations.length) return conflict()
        return json({validations:after.validations,validUntil:binding.validUntil})
      }
      if (op==='decideSandbox') {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','runVersion','reviewVersion','decision','diagnosticAt'])
        if ((body.decision!=='accept' && body.decision!=='return') || typeof body.diagnosticAt!=='string') invalid()
        return await connectionView(revision(body.revision),undefined,{checkedAt:body.diagnosticAt,
          run:revision(body.runVersion),version:revision(body.reviewVersion),decision:body.decision})
      }
      if (op==='recordForecast') {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','choice'])
        const grant=revision(body.revision)
        const summary=await exceptionSummary(actor,grant)
        const forecast=calibratedForecast(summary)
        if (!summary.canRecord || !forecast) return conflict()
        const selected=isDeepStrictEqual(forecast,body.choice) ? forecast : recalibration(forecast,summary.forecasts)
        if (!selected || !isDeepStrictEqual(selected,body.choice)) return conflict()
        await recordForecast(actor,grant,selected)
        return json(await monitor(actor,editor))
      }
      if (op==='finishRankTrial') {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','rankVersion','decision','reason','snapshot'])
        if (body.decision!=='keep' && body.decision!=='restore') invalid()
        const {reason,snapshot}=body
        if (reason!==undefined && reason!=='evidence' && reason!=='continuity' && reason!=='judgement') invalid()
        if ((reason===undefined)!==(snapshot===undefined)) invalid()
        const grant=revision(body.revision), version=revision(body.rankVersion)
        const data=await monitor(actor,editor)
        if (data.revision!==grant || !data.trialPrevious || data.rankPolicy.version!==version) return conflict()
        if (snapshot!==undefined && !isDeepStrictEqual(snapshot,data.accuracy.trial)) return conflict()
        if (reason==='evidence' && trialAdvice(data.accuracy.trial).state!==body.decision) return conflict()
        await finishRankTrial(actor,grant,version,body.decision,data.accuracy.trial,reason)
        return json(await monitor(actor,editor))
      }
      if (op==='setRankPolicy') {
        if (role!=='manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','rankVersion','profile','days'])
        const days=body.days===undefined ? 0 : revision(body.days)
        if (![0,7,14,21].includes(days)) invalid()
        if (body.profile!=='standard' && body.profile!=='reduced' && body.profile!=='evidence') invalid()
        await setRankPolicy(actor,revision(body.revision),revision(body.rankVersion),body.profile,days)
        return json(await monitor(actor,editor))
      }
      if (op === 'bookSlots' || op === 'transferAndBook' || op==='allocateTeam') {
        if (!editor || (op!=='bookSlots' && role!=='manager')) throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body = object(raw,['op','revision',op==='bookSlots'?'slots':'choice','window'])
        const grant = revision(body.revision)
        const hours = object(body.window,['start','end','weekends','compact','earliest'])
        const start = revision(hours.start), end = revision(hours.end)
        if (start >= end || end > 24 || typeof hours.weekends !== 'boolean' || typeof hours.compact !== 'boolean') invalid()
        if ((hours.earliest!==undefined && typeof hours.earliest!=='boolean') || (hours.compact && hours.earliest)) invalid()
        const window={start,end,weekends:hours.weekends,compact:hours.compact,earliest:hours.earliest===true}
        if (op!=='bookSlots') {
          const data=await monitor(actor,editor)
          const choice=op==='allocateTeam' ? proposeAllocation(data,window) :
            transferOptions(data,window).find(option=>isDeepStrictEqual(option,body.choice))
          if (!choice || (Array.isArray(choice) && choice.length<2) ||
            data.revision!==grant || !isDeepStrictEqual(choice,body.choice)) return conflict()
          await allocate(actor,grant,Array.isArray(choice)?choice:[choice],window.earliest?'earliest':window.compact?'compact':'spread')
          return json(await monitor(actor,editor))
        }
        if (!Array.isArray(body.slots) || body.slots.length < 2 || body.slots.length > bookingLimit) invalid()
        const slots = body.slots.map(value => {
          const s = object(value,['workId','version','expectedRevision','start'])
          return { workId:uuid(s.workId), version:revision(s.version), expectedRevision:revision(s.expectedRevision),
            start:parseStart(s.start) }
        })
        if (new Set(slots.map(s => s.workId)).size !== slots.length) invalid()
        const data = await monitor(actor,editor)
        const proposed = previewBookings(data,window)
        if (data.revision !== grant || !isDeepStrictEqual(slots,proposed.slots.slice(0,bookingLimit))) {
          return conflict()
        }
        await scheduleReview(actor,slots.map(slot => ({ ...slot,revision:grant })))
        return json(await monitor(actor,editor))
      }
      if (op === 'rankFeedback') {
        if (!editor) throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body = object(raw, ['op','revision','jobId','version','voteVersion','vote'])
        const jobId = uuid(body.jobId), version = revision(body.version), expected = revision(body.voteVersion)
        if (body.vote !== 'raise' && body.vote !== 'right' && body.vote !== 'lower') invalid()
        const current = await monitor(actor, editor)
        if (current.revision !== revision(body.revision) || !current.ranking.some(item =>
          item.jobId === jobId && item.decisionVersion === version && item.votes.version === expected)) return conflict()
        await recordFeedback(actor,current.revision,jobId,version,expected,body.vote)
        return json(await monitor(actor, editor))
      }
      if (op === 'scheduleWork' || op === 'unscheduleWork') {
        if (!editor) throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body = object(raw, ['op','revision','workId','version','expectedRevision', ...(op === 'scheduleWork' ? ['start'] : [])])
        await scheduleReview(actor, { workId: uuid(body.workId), revision: revision(body.revision),
          version: revision(body.version), expectedRevision: revision(body.expectedRevision),
          start: op === 'scheduleWork' ? parseStart(body.start) : null })
        return json(await monitor(actor, editor))
      }
      if (op === 'setFollowup') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body=object(raw,['op','revision','recoveryVersion','followupVersion','hours'])
        const hours=body.hours===null ? null : revision(body.hours)
        if (hours!==null && ![24,48,72,120].includes(hours)) invalid()
        return json(await manageFollowup(actor,revision(body.revision),revision(body.recoveryVersion),
          revision(body.followupVersion),hours))
      }
      if (op === 'captureCheckpoint') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        const body = object(raw,['op','revision','recoveryVersion','days'])
        const days = revision(body.days)
        if (![7,14,21].includes(days)) invalid()
        return json(await captureCheckpoint(actor,revision(body.revision),revision(body.recoveryVersion),days))
      }
      if (op === 'startRecovery' || op === 'checkRecovery') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const body = object(raw, ['op','revision','recoveryVersion'])
        return json(await reviewRecovery(actor, revision(body.revision), revision(body.recoveryVersion), op === 'startRecovery'))
      }
      if (op === 'setTarget') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        await setTarget(actor, object(raw, ['op','revision','hours','targetVersion']))
        return json(await monitor(actor, editor))
      }
      if (op === 'setCapacity' || op === 'takeException' || op === 'releaseException') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        if (op === 'setCapacity') {
          await setCapacity(actor, object(raw, ['op','revision','memberId','limit','capacityVersion']))
        } else {
          await triage(actor, object(raw, ['op','revision','jobId','occurrence','caseVersion']))
        }
        return json(await monitor(actor, editor))
      }
      if (op === 'setPolicy') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const body = object(raw, ['op','revision','autoMeasure','reminderDays','policyVersion'])
        const reminderDays = revision(body.reminderDays)
        if (![1,2,3,7].includes(reminderDays) || typeof body.autoMeasure !== 'boolean') invalid()
        await savePolicy(actor, revision(body.revision), { version: revision(body.policyVersion),
          autoMeasure: body.autoMeasure, reminderDays })
        return json(await monitor(actor, editor))
      }
      if (op === 'reviewRelease' || op === 'rehearseSandbox') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN',403)
        if (op==='reviewRelease') return await connectionView(revision(object(raw,['op','revision']).revision))
        const body=object(raw,['op','revision','runVersion','diagnosticAt'])
        const version=revision(body.runVersion===undefined ? 0 : body.runVersion)
        if (version>0 && typeof body.diagnosticAt!=='string') invalid()
        return await connectionView(revision(body.revision),{version,checkedAt:body.diagnosticAt})
      }
      if (op === 'diagnose') {
        object(raw, ['op'])
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        await recordDiagnostic(actor)
        return await connectionView()
      }
      if (op === 'assignWork' || op === 'escalateWork' || op === 'acknowledgeWork') {
        if (!editor || (op !== 'escalateWork' && role !== 'manager')) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const body = object(raw, ['op','workId','revision','version','expectedRevision', ...(op === 'assignWork' ? ['ownerId','due'] : [])])
        const base = { workId: uuid(body.workId), revision: revision(body.revision),
          version: revision(body.version), expectedRevision: revision(body.expectedRevision) }
        await coordinate(actor, op === 'assignWork' ? { ...base, op, ...parsePlan(body.ownerId, body.due) } : { ...base, op })
        return json(await monitor(actor, editor))
      }
      if (op === 'startWork' || op === 'completeWork' || op === 'measureWork') {
        if (!editor) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const body = object(raw, ['op','workId','revision','version','expectedRevision'])
        const command = { op, workId: uuid(body.workId), revision: revision(body.revision),
          version: revision(body.version), expectedRevision: revision(body.expectedRevision) } as const
        const current = op === 'startWork' ? await monitor(actor,editor) : null
        const rank = current ? freezeRank(current.ranking,command.workId,current.rankPolicy,current.trialPrevious) : null
        await advanceWork(actor, command, undefined, rank)
        return json(await monitor(actor, editor))
      }
      if (op === 'grant' || op === 'revoke') {
        if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
        const data = object(raw, op === 'grant' ? ['op','settings','revision'] : ['op','revision'])
        await changeGrant(actor, revision(data.revision), op === 'grant' ? parseSettings(data.settings, actor.domain) : null)
        return await connectionView()
      }
      if (op !== 'decide' && op !== 'request' && op !== 'advance' && op !== 'check' && op !== 'close' && op !== 'createWork') invalid()
      input = object(raw, ['op','artifactId','hash','revision', ...(op === 'decide' ? ['decision','version']
        : op === 'check' || op === 'close' ? ['polls'] : op === 'createWork' ? ['version'] : [])])
    }
    if (typeof input.hash !== 'string' || !/^[a-f0-9]{64}$/.test(input.hash)) invalid()
    const release = { artifactId: uuid(input.artifactId), hash: input.hash }
    const { view, key, job } = await inspect(actor, release)
    if (key && !resolveCommercialEntitlement(profile.accounts).features.closed_loop_visibility) view.hasSample = false
    if (params.has('group')) {
      if (!key || !view.hasSample || params.get('revision') !== String(key.revision)) return missing()
      const group = params.get('group'), page = params.get('page') ?? ''
      if ((group !== 'absent' && group !== 'mentioned' && group !== 'unknown') || !/^(0|[1-9]\d?)$/.test(page)) invalid()
      const v = view.facts.visibility
      const expected = group === 'unknown' ? v.unknown : group === 'mentioned' ? v.present ?? 0 : v.classified - (v.present ?? 0)
      return json(await readAnswers(key, group, Number(page), expected))
    }
    if (input.op === 'read') {
      if (key && view.simulate && view.status === 'ready' && readiness(adapter) === 'unavailable') {
        return json({ hold: 'unavailable' })
      }
      return json(view)
    }
    if (!key || key.revision !== revision(input.revision)) return conflict()
    if (input.op === 'createWork') {
      if (!editor) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      if (!job) return conflict()
      await createWork(key, job, view, revision(input.version))
    } else if (input.op === 'decide') {
      if (!view.canDecide) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      if (!view.proposal) return conflict()
      const decision = decisions.find(d => d === input.decision)
      if (!decision) invalid()
      await recordDecision(key, revision(input.version), decision)
    } else if (input.op === 'check' || input.op === 'close') {
      if (role !== 'manager') throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      const polls = revision(input.polls)
      if (!view.recovery || polls !== view.polls) return conflict()
      if (input.op === 'check') await processJob(key, adapter, polls)
      else if (!await transition(key, { kind: 'close', polls })) return conflict()
    } else if (input.op === 'request') {
      if (!view.canRequest) throw new OutcomeError('ENTERPRISE_FORBIDDEN', 403)
      if (!job) await enqueue(key, view.simulate ? null : recommend(view.facts.visibility))
    } else if (!job) {
      return conflict()
    }
    const updated = await inspect(actor, release)
    if (!updated.key || updated.key.revision !== key.revision || !updated.job) return conflict()
    if (!resolveCommercialEntitlement(profile.accounts).features.closed_loop_visibility) updated.view.hasSample = false
    const pending = ['queued', 'submitting', 'reading', 'waiting'].includes(updated.job.state)
    if (pending && (input.op === 'request' || input.op === 'advance')) {
      schedule?.({ ...key, actor: updated.job.requested_by })
    }
    return json(updated.view, pending ? 202 : 200)
  } catch (error) { return enterpriseErrorResponse(error) }
}
