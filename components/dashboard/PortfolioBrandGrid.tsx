'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import type { PortfolioGroup } from '@/lib/view-models/portfolio'
import type en from '@/messages/en.json'

type Labels = Pick<typeof en.portfolio,
  'searchLabel' | 'searchPlaceholder' | 'clearSearch' | 'showing' | 'noMatches' |
  'filterLabel' | 'filters' | 'resetFilters' | 'noResults'>

type BrandRow = {
  id: string
  name: string
  domain: string | null
  group: PortfolioGroup
  card: ReactNode
}

const statuses = ['all', 'review', 'progress', 'empty', 'results'] as const

export function PortfolioBrandGrid({ rows, labels }: { rows: BrandRow[]; labels: Labels }) {
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const needle = query.trim().normalize('NFKC').toLowerCase()
  const visible = rows.filter(row =>
    (status === 'all' || row.group === status)
    && (!needle || [row.name, row.domain].some(value => value?.normalize('NFKC').toLowerCase().includes(needle))),
  )

  function clearSearch() {
    setQuery('')
    search.current?.focus()
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <div className="relative min-w-0 basis-full sm:flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={search}
          type="search"
          aria-label={labels.searchLabel}
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={labels.searchPlaceholder}
          className="min-h-11 w-full rounded-lg border border-border bg-card pr-12 pl-10 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {query && <button
          type="button"
          onClick={clearSearch}
          aria-label={labels.clearSearch}
          className="absolute top-0 right-0 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        >
          <X aria-hidden="true" className="size-4" />
        </button>}
      </div>
      <select
        value={status}
        onChange={event => setStatus(event.target.value)}
        aria-label={labels.filterLabel}
        className="min-h-11 min-w-0 flex-auto rounded-lg border border-border bg-card px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:flex-none sm:text-sm"
      >
        {statuses.map(key => <option key={key} value={key}>{labels.filters[key]}</option>)}
      </select>
      <p role="status" className="text-sm text-muted-foreground tabular-nums">
        {labels.showing.replace('{shown}', String(visible.length)).replace('{total}', String(rows.length))}
      </p>
    </div>
    {visible.length ? <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border shadow-e1">
      {visible.map(row => <li key={row.id}>{row.card}</li>)}
    </ul> : <div className="rounded-2xl border border-border bg-card p-6 text-center">
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {status === 'all' ? labels.noMatches.replace('{query}', () => query.trim()) : labels.noResults}
      </p>
      <button type="button" className="mt-2 min-h-11 rounded-lg px-3 text-sm font-semibold text-primary-accessible hover:underline focus-visible:outline-2 focus-visible:outline-primary" onClick={() => {
        setStatus('all')
        clearSearch()
      }}>{labels.resetFilters}</button>
    </div>}
  </div>
}
