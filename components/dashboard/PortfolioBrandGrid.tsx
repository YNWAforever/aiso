'use client'

import { useId, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { BrandCard } from '@/components/dashboard/BrandCard'
import type { Portfolio } from '@/lib/view-models/portfolio'

export interface PortfolioBrandGridLabels {
  searchLabel: string
  searchPlaceholder: string
  clearSearch: string
  showing: string
  noMatches: string
}

export function filterPortfolioClients(
  clients: Portfolio['clients'],
  query: string,
): Portfolio['clients'] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return clients
  return clients.filter(client =>
    client.brand_name.toLocaleLowerCase().includes(needle)
    || (client.domain ?? '').toLocaleLowerCase().includes(needle),
  )
}

export function PortfolioBrandGrid({
  clients,
  lang,
  labels,
}: {
  clients: Portfolio['clients']
  lang: string
  labels: PortfolioBrandGridLabels
}) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const showSearch = clients.length > 6
  const visible = useMemo(() => filterPortfolioClients(clients, query), [clients, query])

  return <div className="space-y-4">
    {showSearch && <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
      <div className="w-full sm:max-w-sm">
        <label htmlFor={searchId} className="mb-1.5 block text-xs font-semibold text-muted-foreground">{labels.searchLabel}</label>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={labels.searchPlaceholder}
            className="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-12 text-sm text-foreground shadow-e1 placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          {query && <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={labels.clearSearch}
            className="absolute right-0.5 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            <X aria-hidden="true" className="size-4" />
          </button>}
        </div>
      </div>
      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {labels.showing.replace('{shown}', String(visible.length)).replace('{total}', String(clients.length))}
      </p>
    </div>}

    {visible.length > 0
      ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(client => <BrandCard key={client.id} client={client} lang={lang} />)}
        </div>
      : <p role="status" className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          {labels.noMatches.replace('{query}', query.trim())}
        </p>}
  </div>
}
