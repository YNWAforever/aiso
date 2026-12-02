import {describe,it,expect} from 'vitest'
import {projectPrimaryNextStep} from '@/lib/view-models/primary-next-step'
describe('owned primary next step',()=>{
 it('uses the actual prompt route before starting',()=>{expect(projectPrimaryNextStep({lang:'en',clientId:'c',setup:{active:0,contextConfirmed:false},daily:null}).href).toBe('/en/dashboard/c/prompts')})
 it('starts configured brands and keeps partial runs repairable',()=>{
 const input={lang:'en',clientId:'c',setup:{active:3,contextConfirmed:true},daily:null,availability:{canStart:true,reasons:[],action:'start' as const}}
 expect(projectPrimaryNextStep(input).kind).toBe('start_run')
 expect(projectPrimaryNextStep({...input,daily:{state:'partial'} as never}).href).toBe('/en/dashboard/c/observations?result=incomplete')
 expect(projectPrimaryNextStep({...input,daily:{state:'complete'} as never}).kind).toBe('review_results')
 })
 it('does not equate a setup outage with zero prompts',()=>{expect(projectPrimaryNextStep({lang:'en',clientId:'c',setup:null,daily:null}).reasonKey).toBe('unknown')})
})

describe('T33 primary action from confirmed monitoring and work state',()=>{
 const base={lang:'en',clientId:'owned',setup:{active:2,contextConfirmed:true},daily:null}
 const available={canStart:true,reasons:[],action:'start' as const}
 it('unknown monitoring never presents start',()=>expect(projectPrimaryNextStep(base)).toMatchObject({kind:'monitoring_status',labelKey:'status',reasonKey:'unknown'}))
 it('setup read failure has an unknown status action',()=>expect(projectPrimaryNextStep({...base,setup:null,availability:available})).toMatchObject({kind:'monitoring_status',reasonKey:'unknown'}))
 it('paused state remains a status while available state navigates to confirmation',()=>{expect(projectPrimaryNextStep({...base,availability:{canStart:false,reasons:['paused'],action:'wait'}})).toMatchObject({kind:'monitoring_status',reasonKey:'paused'});expect(projectPrimaryNextStep({...base,availability:available})).toMatchObject({kind:'start_run',labelKey:'start'})})
 it('pending run goes to saved progress ahead of work',()=>expect(projectPrimaryNextStep({...base,daily:{state:'pending',nextActions:[{kind:'review-pending-run',path:'/observations?run=saved#run-status'},{kind:'open-draft',path:'/opportunities?draft=private'}]} as never})).toMatchObject({kind:'review_run',href:'/en/dashboard/owned/observations?run=saved#run-status'}))
 it('partial evidence never becomes empty or new collection',()=>expect(projectPrimaryNextStep({...base,daily:{state:'partial',nextActions:[{kind:'review-classification',path:'/observations?run=saved&runStatus=unclassified'}]} as never,availability:available})).toMatchObject({kind:'review_run',href:'/en/dashboard/owned/observations?run=saved&runStatus=unclassified'}))
 it.each(['review-source','open-draft'])('saved %s work precedes complete results',kind=>expect(projectPrimaryNextStep({...base,daily:{state:'complete',nextActions:[{kind,path:kind==='review-source'?'/sources?source=s&version=v':'/opportunities?draft=d'}]} as never})).toMatchObject({kind:'review_work',labelKey:'work'}))
 it('cannot create an external or cross-client work link',()=>expect(projectPrimaryNextStep({...base,daily:{state:'complete',nextActions:[{kind:'open-draft',path:'//foreign.example/p'}]} as never})).toMatchObject({kind:'review_results',href:'/en/dashboard/owned/observations'}))
})

describe('a plan that cannot edit questions is never sent to a locked page', () => {
  it('opens deferred starter questions on Basic after returning to the saved brand', () => {
    const step = projectPrimaryNextStep({ lang: 'zh-HK', clientId: 'saved', daily: null,
      setup: { active: 0, contextConfirmed: false, canEditPrompts: false, unfinishedOnboarding: true } })
    expect(step).toMatchObject({ kind: 'resume_questions', labelKey: 'configure', href: '/zh-HK/dashboard/saved/prompts' })
  })
  it('routes confirm_prompts to plans with a label that says why', () => {
    const step = projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false, canEditPrompts: false }, daily: null })
    expect(step).toMatchObject({ kind: 'confirm_prompts', labelKey: 'configureNeedsPro', href: '/en/pricing' })
  })
  it('keeps the prompts page for plans that can edit, and when the plan is unknown', () => {
    expect(projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false, canEditPrompts: true }, daily: null }).href).toBe('/en/dashboard/c/prompts')
    expect(projectPrimaryNextStep({ lang: 'en', clientId: 'c', setup: { active: 0, contextConfirmed: false }, daily: null }).href).toBe('/en/dashboard/c/prompts')
  })
})
