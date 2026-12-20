'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ActionCard } from '@/components/operating/ActionCard'
import { EmptyState } from '@/components/ui/empty-state'
import type { WorkSummary } from '@/lib/operating-loop/contracts'
import { groupWorkSummaries } from '@/lib/operating-loop/work'

export function ActionQueue({ items, groupBy = 'state', onPrimaryAction, savingId, emptyTitle, emptyBody, emptyAction }: {
  items: readonly WorkSummary[]
  view?: 'queue' | 'opportunities' | 'results'
  groupBy?: 'state' | 'stage' | 'none'
  onPrimaryAction?: (item: WorkSummary) => void
  savingId?: string | null
  emptyTitle: string
  emptyBody: string
  emptyAction?: { label: string; href: string }
}) {
  const t = useTranslations('operatingLoop')
  if (items.length === 0) {
    return (
      <EmptyState
        illustration="tasks"
        title={emptyTitle}
        description={emptyBody}
        action={emptyAction
          ? <Link href={emptyAction.href} className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{emptyAction.label}</Link>
          : undefined}
      />
    )
  }
  const groups = groupBy === 'state'
    ? groupWorkSummaries(items)
    : [{ key: null as string | null, items: [...items] }]
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {groups.map(group => (
        <section key={group.key ?? 'all'} aria-labelledby={group.key ? `work-group-${group.key}` : undefined} className="min-w-0 space-y-3">
          {group.key && (
            <h2 id={`work-group-${group.key}`} className="text-sm font-bold uppercase tracking-[0.12em] text-muted-foreground">
              {t(`groups.${group.key}`)}
            </h2>
          )}
          <ul className="space-y-3">
            {group.items.map(item => (
              <li key={item.id} className="min-w-0">
                <ActionCard
                  item={item}
                  onPrimaryAction={onPrimaryAction && item.primaryAction.href.startsWith('#') ? () => onPrimaryAction(item) : undefined}
                  busy={savingId === item.id}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
