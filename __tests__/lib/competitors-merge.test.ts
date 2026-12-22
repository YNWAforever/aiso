import { describe, expect, it } from 'vitest'
import { previewCompetitorMerge } from '@/lib/competitors/merge'

describe('previewCompetitorMerge', () => {
  it('unions reviewed aliases and domains with NFKC/case deduplication and keeps target order', () => {
    const preview = previewCompetitorMerge(
      { name: 'Morgan Stanley', aliases: ['MS', 'ＨＳＢＣ'], domains: ['morganstanley.com'] },
      { name: '摩根士丹利', aliases: ['morgan stanley', 'MS', '大摩'], domains: ['morganstanley.com.cn', 'MORGANSTANLEY.com'] },
    )
    expect(preview.aliases).toEqual(['MS', 'ＨＳＢＣ', '摩根士丹利', '大摩'])
    expect(preview.addedAliases).toEqual(['摩根士丹利', '大摩'])
    expect(preview.domains).toEqual(['morganstanley.com', 'morganstanley.com.cn'])
    expect(preview.addedDomains).toEqual(['morganstanley.com.cn'])
    expect(preview.overAliasLimit).toBe(false)
    expect(preview.overDomainLimit).toBe(false)
  })

  it('treats fullwidth/case equivalents as duplicates and never repeats the target name', () => {
    expect(previewCompetitorMerge(
      { name: 'Acme', aliases: ['ＨＳＢＣ'], domains: [] },
      { name: 'hsbc', aliases: ['HSBC', 'acme'], domains: [] },
    ).aliases).toEqual(['ＨＳＢＣ'])
  })

  it('flags cap overflow before submit', () => {
    const five = ['a', 'b', 'c', 'd', 'e']
    const preview = previewCompetitorMerge(
      { name: 'Acme', aliases: five, domains: five },
      { name: 'Rival', aliases: [], domains: ['f.com'] },
    )
    expect(preview.overAliasLimit).toBe(true)
    expect(preview.overDomainLimit).toBe(true)
  })
})
