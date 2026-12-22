import {NextResponse} from 'next/server'
import {startCronRun,finishCronRun} from '@/lib/cron/recordRun'
import {currentScanWeek} from '@/lib/pulse/schedule'
import {consumeDuePulseWork} from './worker'
import {sweepOutreachPageChecks} from '@/lib/outreach/page-checks'
import {readRepairCursor,readWeeklyEnqueue,saveWeeklyEnqueue,type WeeklyEnqueue} from './dispatch'
import {pulseExecutionGate} from '@/lib/pulse/pilot/gate'

export async function runLedgerCron(url:URL,secret:string){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return NextResponse.json({skipped:gate.code,outcome:'blocked',done:false},{status:200})
  const pilot=gate.state==='pilot'
  const mode=url.searchParams.get('mode')==='repair'?'repair':'weekly'
  const hop=Number(url.searchParams.get('hop')??0)
  let master:Awaited<ReturnType<typeof readWeeklyEnqueue>>=null
  let cursor:string|null=null
  try{
    if(!pilot&&(mode==='repair'||hop>0))master=await readWeeklyEnqueue()
    const supplied=url.searchParams.get('runAfter')
    if(!pilot&&supplied&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(supplied))return NextResponse.json({error:'Invalid run cursor'},{status:400})
    cursor=pilot?null:(supplied??(mode==='repair'?await readRepairCursor():null))
  }catch{return NextResponse.json({error:'Dispatch checkpoint unavailable'},{status:503})}
  const initial:WeeklyEnqueue={scanWeek:currentScanWeek(),after:null,failedClientIds:[],complete:false}
  const newIntent=mode==='weekly'&&hop===0
  const runId=await startCronRun('/api/cron/pulse',{mode,...(newIntent?{enqueue:initial}:{})})
  if(!runId)return NextResponse.json({error:'Dispatch intent unavailable'},{status:503})
  if(!Number.isSafeInteger(hop)||hop<0||hop>=200){
    const payload={error:'Chain limit reached',outcome:'partial',done:false,mode,hop,nextRunCursor:cursor}
    await finishCronRun(runId,'error',payload);return NextResponse.json(payload)
  }
  try{
    const deadlineAt=Date.now()+45_000
    const result=await consumeDuePulseWork({mode:newIntent?'weekly':'repair',enqueue:newIntent?initial:(pilot?undefined:master?.state),
      deadlineAt,owner:`cron:${runId}`,afterRunId:cursor})
    // Repair mode also catches outreach page checks whose after() step did not finish,
    // in whatever budget the consumer left. A sweep failure never fails the cron.
    let outreachPageChecks:Awaited<ReturnType<typeof sweepOutreachPageChecks>>|null=null
    if(mode==='repair'&&!pilot){
      try{outreachPageChecks=await sweepOutreachPageChecks({deadlineAt})}
      catch{console.error('[cron/pulse] outreach page-check sweep unavailable')}
    }
    if(!pilot&&master&&result.enqueue)await saveWeeklyEnqueue(master.id,master.state,result.enqueue)
    const {enqueue,...safeResult}=result
    const payload={...safeResult,...(mode==='repair'?{outreachPageChecks}:{}),mode,hop,done:result.outcome==='complete',...(newIntent?{enqueue}:{enqueueRootId:master?.id??null})}
    await finishCronRun(runId,result.outcome==='complete'?'ok':'error',payload)
    // Continuation belongs to the scheduler. A function that calls its own URL
    // is stopped by Vercel's recursion guard after a few hops, which left the
    // daily Pulse chain unfinished while the ledger still showed work due.
    return NextResponse.json(payload,{status:result.outcome==='failed'?502:200,headers:{'x-aiso-outcome':result.outcome}})
  }catch{
    const payload={error:'Pulse consumer failed',outcome:'partial',done:false,mode,hop,nextRunCursor:cursor}
    await finishCronRun(runId,'error',payload);return NextResponse.json(payload,{status:503})
  }
}
