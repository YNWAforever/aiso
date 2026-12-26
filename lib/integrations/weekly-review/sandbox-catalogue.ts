import {parseStrictJson} from '@/lib/security/strict-json'
import {contractBytes, matches, protocol, record, template} from './contract'
import {mappedTools,profileIssue,type MappingProfile} from './sandbox-mapping'

/** This is a deliberately narrow local projection of two tools, never a vendor catalogue. */
const header={format:'weekly-tool-catalogue.v1',mode:'offline',protocol,capability:template.capability,maxUnits:0}
export const catalogueLimit=contractBytes
export const schemaChecks=['submitInput','submitOutput','readInput','readOutput'] as const
type Issue='size'|'format'|'profile'|'protocol'|'allowance'|'tools'|typeof schemaChecks[number]
export type CatalogueVerdict={passed:boolean;issues:Issue[]}
const failure=(issue:Issue):CatalogueVerdict=>({passed:false,issues:[issue]})

function closed(properties:Record<string,unknown>) {
  return {type:'object',required:Object.keys(properties),properties,additionalProperties:false}
}

export function expectedCatalogue(profile:MappingProfile) {
  if (profileIssue(profile)) throw Error('Invalid local mapping')
  const [submit,read]=mappedTools(profile)
  const {lookup,reply,proposal,actions,states}=profile.aliases
  const reference=read.inputSchema.properties[lookup.reference]
  const result=closed({
    [proposal.action]:{type:'string',enum:Object.values(actions)},
    [proposal.owner]:{const:'search_editor'},
    [proposal.evidence]:{const:['visibility']},
  })
  const receipt={[reply.reference]:reference}
  const acknowledgement=closed({...receipt,[reply.status]:{const:states.accepted}})
  const other=Object.entries(states).filter(([key])=>key!=='done').map(([,value])=>value)
  const update=closed({...receipt,[reply.status]:{type:'string',enum:other}})
  const complete=closed({...receipt,[reply.status]:{const:states.done},[reply.result]:result})
  return structuredClone({...header,tools:[
    {...submit,outputSchema:acknowledgement},
    {...read,outputSchema:{type:'object',oneOf:[update,complete]}},
  ]})
}

// Only order-insensitive schema lists may move. Consume each match once, including nested alternatives.
function sameSchema(expected:unknown,input:unknown,key=''):boolean {
  if (Array.isArray(expected)) {
    if (!Array.isArray(input) || input.length!==expected.length) return false
    if (!['required','enum','anyOf','oneOf'].includes(key)) return matches(expected,input)
    const remaining=[...input]
    return expected.every(value=>{
      const i=remaining.findIndex(candidate=>sameSchema(value,candidate))
      if (i<0) return false
      remaining.splice(i,1)
      return true
    })
  }
  if (!record(expected)) return input===expected
  return record(input) && Object.keys(input).length===Object.keys(expected).length &&
    Object.entries(expected).every(([name,value])=>Object.hasOwn(input,name) && sameSchema(value,input[name],name))
}

/** Never evaluate schema extensions, patterns, references, templates or remote resources. */
export function compareTools(input:unknown,profile:MappingProfile):CatalogueVerdict {
  if (profileIssue(profile)) return failure('profile')
  if (!Array.isArray(input) || input.length!==2) return failure('tools')
  const issues:Issue[]=[]
  for(const [index,expected] of expectedCatalogue(profile).tools.entries()){
    const candidates=input.filter(value=>record(value) && value.name===expected.name)
    if(candidates.length!==1) return failure('tools')
    const tool=candidates[0]
    if(!record(tool) || Object.keys(tool).some(k=>!['name','inputSchema','outputSchema'].includes(k))) return failure('tools')
    if(!sameSchema(expected.inputSchema,tool.inputSchema)) issues.push(index?'readInput':'submitInput')
    if(!sameSchema(expected.outputSchema,tool.outputSchema)) issues.push(index?'readOutput':'submitOutput')
  }
  return {passed:issues.length===0,issues}
}

export function validateCatalogue(text:string|null,profile:MappingProfile):CatalogueVerdict {
  if(text===null || new TextEncoder().encode(text).length>catalogueLimit) return failure('size')
  try {
    const raw=parseStrictJson(text)
    if(!record(raw)) return failure('format')
    const {tools,...meta}=raw
    if(meta.protocol!==protocol) return failure('protocol')
    if(meta.mode!=='offline' || meta.maxUnits!==0) return failure('allowance')
    if(!matches(header,meta)) return failure('format')
    return compareTools(tools,profile)
  } catch {return failure('format')}
}
