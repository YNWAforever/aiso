'use client'
import {LineChart,Line,XAxis,YAxis,Tooltip,ResponsiveContainer} from 'recharts'
import { formatDisplayDate } from '@/lib/format/date'
import type {PulsePoint} from '@/lib/view-models/pulse'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
export function SovChart({data,lang='en',label}:{data:PulsePoint[];lang?:string;label?:string}){
 const copy=(lang==='zh-HK'?zhHK:en).pulseView
 return <div className="min-w-0">
  <p className="mb-3 text-xs text-muted-foreground">{copy.gaps}</p>
  <div aria-hidden="true"><ResponsiveContainer width="100%" height={180}>
   <LineChart data={data} accessibilityLayer={false}><XAxis dataKey="week" tick={{fontSize:10}} tickFormatter={week => formatDisplayDate(week, lang)}/><YAxis domain={[0,100]} unit="%"/>
    <Tooltip labelFormatter={week => formatDisplayDate(week, lang)} formatter={value=>[`${value}%`,copy.value]}/><Line type="linear" dataKey="sov" stroke="var(--primary)" strokeWidth={2} dot={({cx,cy,payload})=><circle cx={cx} cy={cy} r={payload?.state==='partial'?5:3} fill={payload?.state==='partial'?'var(--background)':'var(--primary)'} stroke="var(--primary)"><title>{payload?.state==='partial'?copy.partial:copy.value}</title></circle>} connectNulls={false} isAnimationActive={false}/>
   </LineChart>
  </ResponsiveContainer></div>
  <details><summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-foreground">{label??copy.aggregate} · {copy.value}</summary>
   <table className="w-full text-sm"><caption className="sr-only">{label??copy.aggregate}</caption><thead><tr><th scope="col" className="py-2 text-left">{copy.week}</th><th scope="col" className="py-2 text-right">{copy.value}</th></tr></thead>
    <tbody>{data.map(point=><tr key={point.week} className="border-t border-border"><th scope="row" className="py-2 text-left font-normal">{formatDisplayDate(point.week, lang)}</th><td className="py-2 text-right">{point.sov===null?copy.unknown:`${Number(point.sov.toFixed(1))}%${point.state==='partial'?` · ${copy.partial}`:''}`}</td></tr>)}</tbody>
   </table>
  </details>
 </div>
}
