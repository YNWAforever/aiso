import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { filterPortfolioClients, PortfolioBrandGrid } from '@/components/dashboard/PortfolioBrandGrid'
import type { Portfolio } from '@/lib/view-models/portfolio'

const labels = {
  searchLabel: 'Search brands',
  searchPlaceholder: 'Name or domain',
  clearSearch: 'Clear search',
  showing: '{shown} of {total} brands',
  noMatches: 'No brands match “{query}”.',
}

function brand(index: number): Portfolio['clients'][number] {
  return {
    id: `brand-${index}`,
    brand_name: `Brand ${index}`,
    domain: `brand-${index}.example`,
    industry: 'technology',
    status: 'active',
    visibility: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
  }
}

describe('PortfolioBrandGrid', () => {
  it('filters by brand name or domain without case sensitivity', () => {
    const clients = [brand(1), { ...brand(2), brand_name: 'Harbour Books', domain: 'books.example' }]
    expect(filterPortfolioClients(clients, '')).toBe(clients)
    expect(filterPortfolioClients(clients, 'HARBOUR').map(client => client.id)).toEqual(['brand-2'])
    expect(filterPortfolioClients(clients, 'brand-1.EXAMPLE').map(client => client.id)).toEqual(['brand-1'])
    expect(filterPortfolioClients(clients, 'missing')).toEqual([])
  })

  it('shows search and a live count only when the portfolio is larger than six brands', () => {
    const six = renderToStaticMarkup(<PortfolioBrandGrid clients={Array.from({ length: 6 }, (_, index) => brand(index + 1))} lang="en" labels={labels} />)
    expect(six).not.toContain('type="search"')
    const seven = renderToStaticMarkup(<PortfolioBrandGrid clients={Array.from({ length: 7 }, (_, index) => brand(index + 1))} lang="en" labels={labels} />)
    expect(seven).toContain('type="search"')
    expect(seven).toContain(labels.searchLabel)
    expect(seven).toContain('7 of 7 brands')
  })
})
