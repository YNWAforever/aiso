import type {pilotHandover} from './pilot-handover'

type Handover=NonNullable<ReturnType<typeof pilotHandover>>
const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'","&#39;")

/** A disposable reading copy. Compare the JSON handover in the manager view for freshness. */
export function pilotBrief(report:Handover,locale:string,label:(key:string)=>string,now=Date.now()){
  if(!(Date.parse(report.observedAt)<=now && now<Date.parse(report.reviewUntil)) || report.renewal.pending) return null
  const lang=locale==='zh-HK'?'zh-HK':'en'
  const t=(key:string)=>escape(label(key))
  const stamp=(value:string)=>escape(new Date(value).toISOString().replace('T',' ').replace('Z',' UTC'))
  const {contract,capture,playback}=report.evidence
  const title=t('brief.title')
  const checks=[...playback.passed,...playback.missing].map(key=>
    '<li>'+t('drillCase.'+key)+' · '+t(playback.passed.includes(key)?'assurance.yes':'assurance.no')+'</li>')
  const rows=report.decisions.map(row=>{
    const exception=report.exceptions.find(item=>item.gate===row.gate)
    const recheck=report.rechecks.find(item=>item.gate===row.gate)
    const actions=[t('intake.action.'+row.followUp)]
    if(exception && exception.followUp!==row.followUp) actions.unshift(t('brief.saved')+' · '+t('intake.action.'+exception.followUp))
    if(exception?.finding) actions.push(t('peer.finding.'+exception.finding))
    if(recheck) actions.push((recheck.carried?t('brief.carried')+' · ':'')+t('freshness.outcome.'+recheck.status)+' · #'+Number(recheck.fromVersion))
    return '<li><div><b>'+t('pilotGate.'+row.gate)+'</b><br>'+t('intake.owner.'+row.owner)+'</div><div>'+actions.join('<br>')+'</div></li>'
  })
  const pair=contract.source?t('intake.source.'+contract.source)+' · '+t('brief.revision')+' '+Number(contract.revision):t('intake.issue.missing')
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:26px;max-width:880px;color:#172e40;font:15px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
header,footer{color:#43596c;font-size:.88em}header{border-bottom:3px solid #14716c;padding-bottom:10px}
h1,h2,p{margin:.45em 0}h1{font-size:1.65em}h2{font-size:1.16em;color:#115957;margin-top:1em}
aside{background:#fff5dc;border-left:4px solid #a3590d;padding:10px 14px;color:#603409}
ul{margin:.6em 0;padding-left:1.25em;columns:2}ol{padding:0;list-style:none;margin:.5em 0 1em}
li{break-inside:avoid}ol li{display:grid;grid-template-columns:1.2fr 1fr;gap:12px;border-top:1px solid #cad7dd;padding:8px 0}
footer{border-top:2px solid #14716c;padding-top:9px}
@media(max-width:550px){body{padding:16px}ul{columns:1}ol li{display:block}}
@page{size:A4;margin:12mm}@media print{body{padding:0;font-size:10pt}ol li{padding:5px 0}}
</style></head><body><header>AISO × FIMMICK AIP　/　CreativeMax MCP　·　${t('brief.offline')}</header>
<main><h1>${title}</h1>
<aside><b>${t('peer.pending')}</b><br>${t('brief.boundary')}</aside>
<p>${t('brief.asOf')} · ${stamp(report.observedAt)}<br><b>${t('brief.until')} · ${stamp(report.reviewUntil)}</b></p>
<h2>${t('peer.title')}${report.version?' · #'+Number(report.version):''}</h2>
<p>${t('peer.status.'+report.independent)} · ${t('freshness.pair.'+report.pair)}<br><b>${t('peer.next.'+report.next)}</b></p>
<h2>${t('brief.evidence')}</h2>
<p>${pair} · ${t('assurance.origin.'+report.provenance.status)}<br>${capture.status==='matched'?t('intake.counts'):t('intake.state.'+report.evidence.status)}</p>
<p>${t('brief.local')}　${Number(report.local.controls)} / 8　·　${t('brief.capture')}　${playback.passed.length} / 8　${t('brief.'+playback.status)}</p>
<ul>${checks.join('')}</ul>
<p>${t('deliverySet.coverage.'+(report.catalogue?.status??'absent'))}${report.catalogue?.status==='matched'?' · '+t('deliverySet.scope'):''}</p>
<h2>${t('brief.pending')}</h2><ol>${rows.join('')}</ol></main>
<footer>${t('brief.instructions')}</footer></body></html>`
}
