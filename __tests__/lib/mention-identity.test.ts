import { describe, it, expect } from 'vitest'
import { needsIdentityReview } from '@/lib/pulse/identity-review'
import { literalBrandEvidence } from '@/lib/pulse/analysis-fallback'
import { validateNameSuggestions } from '@/lib/entities/name-suggestions'
import { parseOnboardingInput, onboardingInputHash } from '@/lib/onboarding/schema'

const identity = { name: 'Wynn Resort Macau', aliases: ['Wynn Macau', 'Wynn Palace'], revision: 2 }
const absent = { brandMentioned: false, method: 'literal-absence' }
describe('brand name review', () => {
  it('can reassess a historical literal absence against the same bilingual name', () => {
    const bilingual = {name:'光大證券國際 (Everbright Securities International)',aliases:[],revision:1}
    const answer = '香港光大證券國際的手續費及佣金'
    expect(needsIdentityReview(answer,{...absent,identity:bilingual},bilingual)).toBe(true)
    expect(needsIdentityReview(answer,{...absent,method:'openrouter-json-literal-guard',identity:bilingual},bilingual)).toBe(false)
  })
  it('counts the 28 distinct candidates in the Wynn 37-answer distribution', () => {
    const repeat = (s: string, n: number) => Array.from({ length: n }, () => s)
    const answers = [
      ...repeat('Wynn Macau and Wynn Palace', 13),
      ...repeat('Wynn Macau', 6),
      ...repeat('Wynn Palace', 9),
      'Wynn Resorts Macau',
      'Wynn',
      ...repeat('Another property', 7),
    ]
    expect(answers).toHaveLength(37)
    expect(answers.filter((a) => needsIdentityReview(a, absent, identity))).toHaveLength(28)
  })
  it('keeps the visible link label, ignores a URL and checks deleted names', () => {
    expect(literalBrandEvidence('參觀[永利皇宮](https://wynn-palace.example)', '永利皇宮')?.text).toBe(
      '永利皇宮',
    )
    expect(literalBrandEvidence('參觀[酒店](https://wynn-palace.example)', 'Wynn Palace')).toBeNull()
    expect(
      needsIdentityReview(
        'Wynn Palace',
        { brandMentioned: true, identity },
        { ...identity, revision: 3, aliases: [] },
      ),
    ).toBe(true)
    expect(needsIdentityReview('Wynn Palace', { brandMentioned: false, identity }, identity)).toBe(false)
  })
  it('accepts only proposals whose quoted source supports that spelling', () => {
    const source = '歡迎來到永利皇宮。'
    const suggestion = { relationship: 'property', name: '永利皇宮', quote: source }
    expect(
      validateNameSuggestions(
        [
          suggestion,
          { ...suggestion, name: 'Wynn Palace' },
          { ...suggestion, quote: '永利皇宮 is open' },
        ],
        [source],
        [],
      ),
    ).toEqual([suggestion])
    expect(validateNameSuggestions([suggestion], [source], ['永利皇宮'])).toEqual([])
  })
  it('preserves old onboarding hashes and normalizes newly confirmed names', () => {
    const legacy = parseOnboardingInput({ brandName: 'Wynn' })
    expect(onboardingInputHash(parseOnboardingInput({ brandName: 'Wynn', brandAliases: [] }))).toBe(
      onboardingInputHash(legacy),
    )
    expect(
      parseOnboardingInput({
        brandName: 'Wynn',
        brandAliases: ['Wynn', ' Wynn Palace ', 'wynn palace', '永利皇宮'],
      }).brandAliases,
    ).toEqual(['Wynn Palace', '永利皇宮'])
  })
})
