'use client'

import { useTranslations } from 'next-intl'
import type { ActionSummary } from '@/lib/integrations/weekly-review/effectiveness'

const results = ['higher','unchanged','lower','insufficient','pending'] as const
const tones = { higher: 'bg-teal-600', unchanged: 'bg-blue-500', lower: 'bg-orange-600',
  insufficient: 'bg-slate-500', pending: 'bg-slate-300' }

export function WeeklyEffectiveness({ groups }: { groups: ActionSummary[] }) {
  const t = useTranslations('weeklyReview')
  return <section className="space-y-3 border-t border-border pt-4" data-testid="weekly-effectiveness">
    <h3 className="font-semibold">{t('effectTitle')}</h3>
    <p className="text-sm text-muted-foreground">{t('effectHelp')}</p>
    {groups.map(group => <div className="space-y-2 rounded-xl bg-muted/50 p-4" key={group.action}>
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
        <h4 className="font-semibold">{t('effectMetric.' + group.action)}</h4>
        <span>{t('effectCount', { count: group.completed })}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t('workAction.' + group.action)}</p>
      <div aria-hidden className="flex h-2 overflow-hidden rounded-full">
        {results.map(key => <span className={tones[key]} key={key} style={{ width: group[key] * 100 / group.completed + '%' }} />)}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
        {results.map(key => <li className="flex items-center gap-1.5" key={key}>
          <span aria-hidden className={'size-2 rounded-full ' + tones[key]} />
          {t('effectState.' + key)} <strong>{group[key]}</strong>
        </li>)}
      </ul>
    </div>)}
  </section>
}
