/** Pure, offline classification safety rules. Literal evidence is not sentiment. */
export type AnswerAnalysisV2 = {
  providerUsage?:{requestId:string|null;model:string|null;promptTokens:number|null;completionTokens:number|null;costUsd:number|null}|null
  /** Safe categories only; never provider bodies, answer text or exception messages. */
  diagnosticReason?:'brand_identity_uncertain'|'invalid_classifier_output'|'empty_answer'|'provider_error'
  classificationStatus:'classified'|'fallback'|'failed'|'legacy_unknown'
  method:string;version:string;brandMentioned:boolean|null
  sentiment:'positive'|'neutral'|'negative'|'unknown'
  /** Normalized literal excerpts, never consumer ranking. */
  matchedText:string[];mentionPosition:number|null;competitorsMentioned:string[]
}
// v8 recognizes both written names in an explicitly bilingual display name.
export const ANALYSIS_VERSION='2026-12-05.v8'

/** Mask link destinations while preserving source offsets and visible link labels. */
export function visibleAnswerText(answer: string) {
  return answer.replace(/^(?: {0,3})\[[^\]\n]+\]:[^\n]*|\]\((?:[^()\n]|\([^()\n]*\))*\)|<[^<>\n]+>|(?:https?:\/\/|www\.)[^\s<>\]）)]+/gim, match => ' '.repeat(match.length))
}
const normalize=(value:string)=>value.normalize('NFKC').normalize('NFC')
const latinWord=(value:string|undefined)=>!!value&&/[\p{Script=Latin}\p{N}\p{M}_]/u.test(value)
const latin=(value:string|undefined)=>!!value&&/\p{Script=Latin}/u.test(value)
const SEPARATORS='[\\s\\-_\\u2010-\\u2015]'
const escapeRegExp=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')

/**
 * Comparison form of a text, with each folded unit's source span. Folding is
 * case, accents on Latin letters only (a Thai or Hangul mark is part of the
 * letter), and the full stops of a dotted acronym (A.S. -> AS, but Inc. keeps
 * its stop).
 */
function fold(text:string){
  const chars=[...text],starts:number[]=[],ends:number[]=[]
  let folded='',offset=0
  chars.forEach((char,index)=>{
    const at=offset;offset+=char.length
    const previous=chars[index-1],beforePrevious=chars[index-2]
    if(char==='.'&&latin(previous)&&(!beforePrevious||beforePrevious==='.'||!/[\p{L}\p{N}]/u.test(beforePrevious)))return
    const base=latin(char)?char.normalize('NFD').replace(/\p{M}/gu,''):char
    for(const unit of base.toLowerCase()){folded+=unit;for(let i=0;i<unit.length;i++){starts.push(at);ends.push(at+char.length)}}
  })
  return {folded,starts,ends}
}

/**
 * Latin word boundaries reject pineapple/ApplePay, while allowing adjacent CJK.
 * Words of a multi-word name may be joined by any separator or none
 * (Acme Shop = acme-shop = AcmeShop). The evidence is the answer's own
 * span, as written.
 */
export function literalBrandEvidence(answer:string,brandName:string):{text:string;position:number}|null{
  const text=normalize(answer),source=fold(visibleAnswerText(text))
  const words=fold(normalize(brandName)).folded.split(new RegExp(`${SEPARATORS}+`,'u')).filter(Boolean)
  if(!words.length)return null
  const first=words[0][0],last=words.at(-1)!.at(-1)
  const pattern=new RegExp(words.map(escapeRegExp).join(`${SEPARATORS}*`),'gu')
  for(let match=pattern.exec(source.folded);match;match=pattern.exec(source.folded)){
    const index=match.index,end=index+match[0].length
    const before=source.folded[index-1],after=source.folded[end]
    if((!latinWord(first)||!latinWord(before))&&(!latinWord(last)||!latinWord(after))){
      const position=source.starts[index]
      return {text:text.slice(position,source.ends[end-1]),position}
    }
    pattern.lastIndex=index+1
  }
  return null
}
/**
 * The owner's configured spellings of their own brand. The display name is
 * always a form; aliases are explicit, never inferred from the answer.
 */
export function brandForms(brandName:string,brandAliases:readonly string[]=[]):string[]{
  const forms:string[]=[],seen=new Set<string>()
  const display = normalize(brandName ?? '').trim()
  const pair = /^([^()]+?)\s*\(([^()]+)\)$/u.exec(display)
  const han = (value: string) => /\p{Script=Han}/u.test(value) && !/\p{Script=Latin}/u.test(value)
  const latin = (value: string) => /\p{Script=Latin}/u.test(value) && !/\p{Script=Han}/u.test(value)
  const bilingual = pair && ((han(pair[1]) && latin(pair[2])) || (latin(pair[1]) && han(pair[2])))
  for(const candidate of [display,...(bilingual ? pair.slice(1) : []),...brandAliases]){
    const value=normalize(candidate??'').trim()
    if(!value)continue
    const key=value.toLowerCase()
    if(seen.has(key))continue
    seen.add(key)
    forms.push(value)
  }
  return forms
}
/** First configured spelling found in the answer, earliest source position wins across forms. */
export function literalBrandEvidenceAny(answer:string,forms:readonly string[]):{text:string;position:number}|null{
  let best:{text:string;position:number}|null=null
  for(const form of forms){
    const match=literalBrandEvidence(answer,form)
    if(match&&(!best||match.position<best.position))best=match
  }
  return best
}
/**
 * A competitor as the matcher sees it. A plain string is a name with no
 * aliases, which is what manifests written before 061 carry. Aliases are the
 * owner's configured spellings (`competitors.aliases`), never inferred.
 */
export type CompetitorMatch=string|{name:string;aliases?:readonly string[]|null}
const refsOf=(competitors:readonly CompetitorMatch[])=>competitors
  .map(c=>typeof c==='string'?{name:c,forms:[c]}:{name:c.name,forms:[c.name,...(c.aliases??[])]})
  .filter(ref=>!!ref.name?.trim())
/** Canonical names of the competitors whose name or an alias is literally in the answer. */
const literalCompetitors=(answer:string,competitors:readonly CompetitorMatch[])=>
  refsOf(competitors).filter(ref=>ref.forms.some(form=>literalBrandEvidence(answer,form))).map(ref=>ref.name)

export function naiveAnalysis(answer:string,brandName:string,competitors:readonly CompetitorMatch[]=[],brandAliases:readonly string[]=[]):AnswerAnalysisV2{
  const match=literalBrandEvidenceAny(answer,brandForms(brandName,brandAliases))
  return {classificationStatus:'fallback',method:'literal-evidence-abstention',version:ANALYSIS_VERSION,
    brandMentioned:null,sentiment:'unknown',matchedText:match?[match.text]:[],mentionPosition:match?.position??null,
    competitorsMentioned:[...new Set(literalCompetitors(answer,competitors))].slice(0,10)}
}
/** The positive literal guard makes absence decisive under the same configured-name contract, aliases included. */
export function literalAbsenceAnalysis(answer:string,brandName:string,competitors:readonly CompetitorMatch[]=[],brandAliases:readonly string[]=[]):AnswerAnalysisV2|null{
  if(!answer.trim()||!brandForms(brandName,brandAliases).some(form=>fold(form).folded.split(new RegExp(`${SEPARATORS}+`,'u')).some(Boolean)))return null
  const evidence=naiveAnalysis(answer,brandName,competitors,brandAliases)
  if(evidence.matchedText.length)return null
  return {...evidence,classificationStatus:'classified',method:'literal-absence',brandMentioned:false,providerUsage:null}
}
/** Validate classifier output against saved text; only configured forms are used, never inferred ones. */
export function coerceAnalysis(value:unknown,answer:string,brandName:string,competitors:readonly CompetitorMatch[]=[],brandAliases:readonly string[]=[]):AnswerAnalysisV2|null{
  if(!value||typeof value!=='object')return null
  const row=value as Record<string,unknown>
  if((typeof row.brand_mentioned!=='boolean'&&row.brand_mentioned!==null)
    ||!Array.isArray(row.competitors_mentioned)||row.competitors_mentioned.some(c=>typeof c!=='string'))return null
  const allowed=['positive','neutral','negative','not_mentioned','unknown']
  if(typeof row.sentiment!=='string'||!allowed.includes(row.sentiment))return null
  const match=literalBrandEvidenceAny(answer,brandForms(brandName,brandAliases))
  if(row.brand_mentioned===null&&row.sentiment!=='unknown')return null
  if(row.brand_mentioned&&(!match||!['positive','neutral','negative','unknown'].includes(row.sentiment)))return null
  // A classifier-named spelling of a configured competitor is reported under
  // that competitor's canonical name, so one brand is never counted twice.
  const canonical=new Map(refsOf(competitors).flatMap(ref=>ref.forms.map(form=>[form.trim().toLowerCase(),ref.name] as const)))
  const named=row.competitors_mentioned.filter((c):c is string=>typeof c==='string'&&!!c.trim())
    .map(c=>c.trim().slice(0,120)).filter(c=>literalBrandEvidence(answer,c))
    .map(c=>canonical.get(c.toLowerCase())??c)
  const competitorsMentioned=[...new Set([...named,...literalCompetitors(answer,competitors)])].slice(0,10)
  if(row.brand_mentioned===null)return {...naiveAnalysis(answer,brandName,competitors,brandAliases),
    competitorsMentioned,diagnosticReason:'brand_identity_uncertain'}
  return {classificationStatus:'classified',method:'openrouter-json-literal-guard',version:ANALYSIS_VERSION,
    brandMentioned:row.brand_mentioned,sentiment:row.brand_mentioned?row.sentiment as AnswerAnalysisV2['sentiment']:'unknown',
    matchedText:row.brand_mentioned&&match?[match.text]:[],mentionPosition:row.brand_mentioned?match?.position??null:null,
    competitorsMentioned}
}
