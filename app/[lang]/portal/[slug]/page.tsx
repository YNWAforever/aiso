import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { readPublicPortal } from '@/lib/enterprise/public-portal'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
export const dynamic='force-dynamic'
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'}
export default async function PortalPage({params,searchParams}:{params:Promise<{lang:string;slug:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const{lang,slug}=await params,raw=await searchParams,query=new URLSearchParams()
 for(const[key,value]of Object.entries(raw)){if(Array.isArray(value))notFound();if(value!==undefined)query.set(key,value)}
 const portal=await readPublicPortal(slug,lang,query);if(!portal)notFound()
 const copy=(lang==='zh-HK'?zhHK:en).enterpriseOS
 return <ReportDocument locale={lang==='zh-HK'?'zh-HK':'en'} mode="public" reportType="executive" telemetry={false} printable
   title={copy.executive} brand={{name:portal.snapshot.client.name,domain:portal.snapshot.client.domain}}
   preparedBy={{name:portal.snapshot.branding.companyName,logoUrl:portal.snapshot.branding.logoUrl}}
   periodLabel={`${portal.snapshot.window.start} — ${portal.snapshot.window.end}`} meta={[copy.utc]} state="approved" accentColor={portal.snapshot.branding.primaryColor}>
   <ExecutiveReportBody snapshot={portal.snapshot} lang={lang}/>
 </ReportDocument>
}
