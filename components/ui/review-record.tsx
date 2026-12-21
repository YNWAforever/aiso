import type { ReactNode } from 'react'

export function ReviewRecord({ title, detail, reason }: { title: ReactNode; detail: ReactNode; reason: string }) {
  return (
    <div className="min-w-0 space-y-1.5 rounded-xl border border-border bg-background p-3 [overflow-wrap:anywhere]">
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground">{title}</p>
      <p className="text-xs text-muted-foreground">{detail}</p>
      <p className="whitespace-pre-wrap text-sm text-foreground">{reason}</p>
    </div>
  )
}
