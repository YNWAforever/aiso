import {createHash} from 'node:crypto'
import catalogue from './fixtures/independent-catalogue.json'

// Independently authored RPC messages. Neither the local peer nor the application's mapper generates this sample.
export function intakeFixture(now:number,edited=false,revision=7,validUntil?:string) {
  const tools=JSON.parse(JSON.stringify(catalogue.tools,(key,value)=>edited && value==='sample_start'?'local_start':
    edited && value==='mentions'?'local_mention_count':value).replaceAll('"mentions":',edited?'"local_mention_count":':'"mentions":'))
  const iso=(offset:number)=>new Date(now+offset).toISOString()
  const common={mode:'offline',provider:'CreativeMax',source:'fixture',protocol:'2025-06-18',maxUnits:0,revision}
  const request=(id:number,method:string,params:object)=>({jsonrpc:'2.0',id,method,params})
  const response=(id:number,result:object)=>({jsonrpc:'2.0',id,result})
  const intake={...common,format:'weekly-contract-intake.v1',issuedAt:iso(-60000),validUntil:validUntil??iso(30*86400000),
    pages:[
      {request:request(41,'tools/list',{}),response:response(41,{tools:[tools[0]],nextCursor:'page-2'})},
      {request:request(42,'tools/list',{cursor:'page-2'}),response:response(42,{tools:[tools[1]]})},
    ]}
  const frames:{session:number;at:string;message:object}[]=[]
  let session=1
  const push=(message:object)=>frames.push({session,at:iso(-30000+frames.length*270),message})
  function connect(id:number){
    push(request(id,'initialize',{protocolVersion:common.protocol,capabilities:{},clientInfo:{name:'weekly-review',version:'1'}}))
    push(response(id,{protocolVersion:common.protocol,capabilities:{tools:{listChanged:false}},serverInfo:{name:'weekly-offline',version:'1'}}))
    push({jsonrpc:'2.0',method:'notifications/initialized'})
    push(request(id+1,'tools/list',{}))
    push(response(id+1,{tools}))
  }
  const answer=(id:number,structuredContent:object)=>push(response(id,{content:[],isError:false,structuredContent}))
  function submit(id:number,ticket:string,counts:object){
    push(request(id,'tools/call',{name:edited?'local_start':'sample_start',arguments:counts}))
    answer(id,{ticket,phase:'received'})
  }
  const read=(id:number,ticket:string)=>push(request(id,'tools/call',{name:'sample_status',arguments:{ticket}}))
  function finish(id:number,ticket:string,step:string){
    read(id,ticket)
    answer(id,{ticket,phase:'completed',proposal:{step,basis:['visibility'],review_role:'search_editor'}})
  }
  connect(101)
  const field=edited?'local_mention_count':'mentions'
  submit(103,'capture-1',{[field]:18,labelled:30,unlabelled:2,sample_size:32,population:32})
  submit(104,'capture-2',{[field]:null,labelled:0,unlabelled:3,sample_size:3,population:3})
  read(105,'capture-1')
  answer(105,{phase:'in_progress',ticket:'capture-1'})
  read(106,'capture-2')
  push({jsonrpc:'2.0',id:106,error:{code:-32603,message:'offline'}})
  session=2
  connect(120)
  finish(122,'capture-2','review_labels')
  finish(123,'capture-1','review_omissions')
  const contract=JSON.stringify(intake,null,2)
  const capture={...common,format:'weekly-sandbox-evidence.v1',
    contractSha256:createHash('sha256').update(contract).digest('hex'),frames}
  return {contract,capture}
}

// Stable files for the detached test signatures. Never use a live key or vary the serialisation.
export function signedExample(edited=false,revision:7|8=7){
  return intakeFixture(Date.UTC(2026,0,revision),edited,revision,'2030-01-01T00:00:00.000Z')
}
