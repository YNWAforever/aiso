import { describe, expect, it } from 'vitest'
import { MAX_COMPETITORS, MAX_NAME_LENGTH } from '@/lib/competitors/limits'
import { addCompetitorNames, competitorKey, competitorWebsite, mergeSuggestedCompetitors, prepareCompetitorEntry, splitCompetitorInput } from '@/lib/onboarding/competitors'

describe('splitCompetitorInput', () => {
  it('splits a pasted list on ASCII and full-width commas and newlines', () => {
    expect(splitCompetitorInput(' Semrush, Ahrefs，Moz\nSE Ranking , '))
      .toEqual(['Semrush', 'Ahrefs', 'Moz', 'SE Ranking'])
  })
  it('returns an empty list for blank input', () => {
    expect(splitCompetitorInput(' , ，\n ')).toEqual([])
  })
})

describe('competitorKey', () => {
  it('folds width and case so one brand compares as one', () => {
    expect(competitorKey(' ＡＣＭＥ ')).toBe(competitorKey('acme'))
  })
})

describe('addCompetitorNames', () => {
  it('adds a pasted list, trimming and NFC-normalising each name', () => {
    expect(addCompetitorNames([], ' Cafe\u0301 , Ogilvy ', 'Brand').competitors).toEqual(['Café', 'Ogilvy'])
  })
  it('keeps the first spelling of a case/width-insensitive duplicate', () => {
    expect(addCompetitorNames([], 'Acme, ACME, ＡＣＭＥ', 'Brand').competitors).toEqual(['Acme'])
  })
  it('revalidates existing rivals after changing the brand name or approving an alias', () => {
    expect(prepareCompetitorEntry(['Studio'], '', '', 'ＳＴＵＤＩＯ')).toEqual({ problem: 'brand' })
    expect(prepareCompetitorEntry(['Studio'], '', '', 'Workshops', ['studio'])).toEqual({ problem: 'brand' })
    expect(prepareCompetitorEntry([], 'studio', '', 'Workshops', ['ＳＴＵＤＩＯ'])).toEqual({ problem: 'brand' })
  })
  it('does not add the brand itself', () => {
    expect(addCompetitorNames([], 'ＡＣＭＥ', 'Acme')).toEqual({ competitors: [], problem: 'brand' })
  })
  it('refuses a name past the shared limit without adding the rest of the paste', () => {
    const existing = ['Rival 1']
    expect(addCompetitorNames(existing, `Rival 2, ${'x'.repeat(MAX_NAME_LENGTH + 1)}`, 'Brand'))
      .toEqual({ competitors: existing, problem: 'too_long' })
  })
  it('stops at the shared cap and reports it', () => {
    const existing = Array.from({ length: MAX_COMPETITORS - 1 }, (_, i) => `Rival ${i}`)
    const result = addCompetitorNames(existing, 'Last, Extra', 'Brand')
    expect(result.competitors).toHaveLength(MAX_COMPETITORS)
    expect(result.competitors.at(-1)).toBe('Last')
    expect(result.problem).toBe('limit')
  })
  it('ignores an add that is already present', () => {
    expect(addCompetitorNames(['Acme'], 'acme', 'Brand')).toEqual({ competitors: ['Acme'], problem: null })
  })
})

describe('preparing a competitor entry', () => {
  it('requires one name for a website and keeps a pasted list available to correct', () => {
    expect(prepareCompetitorEntry([], '', 'rival.test', 'Brand')).toEqual({ problem: 'websiteName' })
    expect(prepareCompetitorEntry([], 'Rival A\nRival B', 'rival.test', 'Brand')).toEqual({ problem: 'websiteName' })
    expect(prepareCompetitorEntry([], 'Rival A\nRival B', '', 'Brand')).toEqual({ problem: null, competitors: ['Rival A', 'Rival B'], website: null })
    expect(prepareCompetitorEntry([], 'Rival A', 'not a domain', 'Brand')).toEqual({ problem: 'websiteInvalid' })
  })
  it('retains the part of a paste that fits and leaves the overflow editable', () => {
    const existing = Array.from({ length: MAX_COMPETITORS - 1 }, (_, i) => `Rival ${i}`)
    expect(prepareCompetitorEntry(existing, 'Rival 1\nFinal slot\nStill pending', '', 'Brand')).toEqual({
      problem: 'limit', partial: { competitors: [...existing, 'Final slot'], remaining: ['Still pending'] },
    })
  })
  it('uses the display spelling already on the list even at the limit', () => {
    const existing = Array.from({ length: MAX_COMPETITORS }, (_, i) => `Rival ${i}`)
    expect(prepareCompetitorEntry(existing, 'ＲＩＶＡＬ 0', 'https://www.rival.test/' + 'classes/'.repeat(48), 'Brand'))
      .toEqual({ problem: null, competitors: existing, website: { name: 'Rival 0', domain: 'rival.test' } })
  })
  it.each([['www.www.rival.test', 'rival.test'], ['www.github.io', 'www.github.io'], ['www2.rival.test', 'www2.rival.test']])('preserves the same host on the server for %s', (raw, expected) => {
    expect(competitorWebsite(raw)).toBe(expected)
    expect(competitorWebsite(expected)).toBe(expected)
  })
})

describe('mergeSuggestedCompetitors', () => {
  it('skips confirmed brand aliases and only attaches usable competitor hosts', () => {
    expect(mergeSuggestedCompetitors([], [
      { name: 'ＡＣＭＥ', domain: 'acme.test' },
      { name: 'Actual Rival', domain: 'https://www.rival.test/about' },
      { name: 'Another Rival', domain: 'not a website' },
    ], 'Acme Group', ['Acme'])).toEqual({
      competitors: ['Actual Rival', 'Another Rival'], domains: { 'Actual Rival': 'rival.test' },
    })
  })
  it('adds confirmed proposals with their websites', () => {
    expect(mergeSuggestedCompetitors([], [
      { name: 'Semrush', domain: 'semrush.com' },
      { name: 'Ahrefs', domain: null },
    ], 'Brand')).toEqual({ competitors: ['Semrush', 'Ahrefs'], domains: { Semrush: 'semrush.com' } })
  })
  it('attaches a website to a competitor the member already typed', () => {
    expect(mergeSuggestedCompetitors(['acme'], [{ name: 'ACME', domain: 'acme.com' }], 'Brand'))
      .toEqual({ competitors: ['acme'], domains: { acme: 'acme.com' } })
  })
  it('never proposes the brand itself and never exceeds the shared cap', () => {
    expect(mergeSuggestedCompetitors([], [{ name: 'brand', domain: 'brand.com' }], 'Brand').competitors).toEqual([])
    const existing = Array.from({ length: 10 }, (_, i) => `Rival ${i}`)
    expect(mergeSuggestedCompetitors(existing, [{ name: 'Extra', domain: 'extra.example' }], 'Brand').competitors).toHaveLength(10)
  })
})
