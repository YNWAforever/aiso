import Link from 'next/link'
import type {PulseCoverageView} from '@/lib/pulse/observed-summary'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
export function PulseCoverage({coverage,lang,href}:{coverage?:PulseCoverageView|null;lang:string;href?:string}){
 if(!coverage)return null
 const c=(lang==='zh-HK'?zh:en).pulseView
 const showClassified=coverage.recorded>0||coverage.classified>0
 const showCollection=coverage.expected===null||coverage.expected>0||coverage.collected>0
 if(!showClassified && !showCollection && !coverage.declined)return null
 return <div className="mt-2 space-y-1 text-sm text-muted-foreground">
  {showClassified && <p>{c.classifiedCoverage.replace('{classified}',String(coverage.classified)).replace('{recorded}',String(coverage.recorded))}</p>}
  {showCollection && <p>{coverage.expected===null?c.legacyCoverage:c.collectionCoverage.replace('{collected}',String(coverage.collected)).replace('{expected}',String(coverage.expected))}</p>}
  {coverage.declined>0 && <p>{c.declinedCoverage.replace('{declined}',String(coverage.declined))}</p>}
  {href && coverage.classified<coverage.collected && <Link href={href} className="inline-flex min-h-11 items-center underline">{c.unclassified}</Link>}
 </div>
}
