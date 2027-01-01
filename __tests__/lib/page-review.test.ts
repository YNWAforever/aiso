import { describe, expect, it, vi } from 'vitest'
import { normalizeReviewOrigin, normalizeSuggestedPage } from '@/lib/site-audit-sample'
import { readReviewQuestions } from '@/lib/prompts/review-questions'

const origin = 'https://catalog.example'
const active = {
  id: 'one', client_id: 'brand', question: 'Is installation included?',
  language: 'zh-HK', market: 'HK', is_active: true,
}

describe('one suggested page', () => {
  it('accepts an explicit same-origin homepage or product and drops fragments without fetching', () => {
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    expect(normalizeReviewOrigin('https://Catalog.Example:443/')).toBe(origin)
    expect(normalizeSuggestedPage(origin, `${origin}/#top`)).toBe(`${origin}/`)
    expect(normalizeSuggestedPage(origin, 'https://Catalog.Example:443/products/mini#terms')).toBe(`${origin}/products/mini`)
    expect(normalizeSuggestedPage(origin, `${origin}/sale-25%25`)).toBe(`${origin}/sale-25%25`)
    expect(normalizeSuggestedPage(`${origin}:8080`, `${origin}:8080/zh-HK/安裝`)).toBe(`${origin}:8080/zh-HK/%E5%AE%89%E8%A3%9D`)
    expect(network).not.toHaveBeenCalled()
  })

  it.each([
    undefined, null, 'catalog.example', `${origin}/path`, `${origin}?`, `${origin}#fragment`,
    'https://user@catalog.example', 'https://@catalog.example', 'https:\\\\catalog.example',
    'https:///catalog.example', 'https://catalog.example:', 'https://%63atalog.example',
    'https://catalog.example\n', 'https://catalog..example', 'https://catalog.example.',
  ])('refuses an ambiguous scan origin: %s', value => {
    expect(normalizeReviewOrigin(value)).toBeNull()
  })

  it.each([
    '', '/products/mini', '//catalog.example/mini', 'https:catalog.example', 'https:///catalog.example',
    'https://elsewhere.example', 'http://catalog.example', `${origin}:80`, 'https://catalog.example.extra/mini',
    'https://user:pass@catalog.example/mini', 'https://@catalog.example/mini', 'https://%63atalog.example/mini',
    `${origin}?`, `${origin}/products?private=1#anchor`, `${origin}/file.PDF`, `${origin}/file%2Epdf`,
    `${origin}/photo.webp`, `${origin}/inventory.csv`, `${origin}/offer%ZZ`, `${origin}/product\nname`,
    `${origin}/offer%3Fadmin`, `${origin}/offer%23frag`, `${origin}/%5Cother`, `${origin}/brochure%252Epdf`,
    `${origin}/bad path`, `${origin}/\\other.example`, `${origin}/${'long'.repeat(520)}`,
  ])('refuses a non-page, malformed or foreign direct suggestion (%#)', url => {
    expect(normalizeSuggestedPage(origin, url)).toBeNull()
  })
})

describe('the private prompt-bank read', () => {
  const signal = new AbortController().signal
  function answer(body: unknown, status = 200) {
    const network = vi.fn().mockResolvedValue(Response.json(body, { status }))
    vi.stubGlobal('fetch', network)
    return network
  }

  it('only requests the authenticated client endpoint and keeps active context, not the full response', async () => {
    const network = answer({ prompts: [active, { ...active, id: 'two', is_active: false, question: 'Paused?' }] })
    expect(await readReviewQuestions('brand', signal)).toEqual({
      state: 'ready', questions: [{ id: 'one', question: active.question, language: 'zh-HK', market: 'HK' }],
    })
    expect(network).toHaveBeenCalledExactlyOnceWith('/api/dashboard/clients/brand/prompts', {
      signal, method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', mode: 'same-origin',
    })
  })

  it.each([401, 403, 404])('keeps denial %i distinct from an empty list', async status => {
    answer({ prompts: [active] }, status)
    expect(await readReviewQuestions('brand', signal)).toEqual({ state: 'denied' })
  })

  it('rejects a mixed-client response without exposing either question', async () => {
    answer({ prompts: [active, { ...active, client_id: 'other', question: 'Private?' }] })
    expect(await readReviewQuestions('brand', signal)).toEqual({ state: 'denied' })
  })

  it('leaves a missing market unspecified and never substitutes the interface language', async () => {
    answer({ prompts: [{ ...active, market: null, language: 'en-GB' }] })
    expect(await readReviewQuestions('brand', signal)).toMatchObject({ questions: [{ market: null, language: 'en-GB' }] })
  })

  it('can retry errors, malformed data and transport failures without conflating them with an empty bank', async () => {
    const network = vi.fn()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ prompts: [null] }))
      .mockRejectedValueOnce(new Error('connection unavailable'))
      .mockResolvedValueOnce(Response.json({ prompts: [{ ...active, is_active: false }] }))
    vi.stubGlobal('fetch', network)
    for (let attempt = 0; attempt < 4; attempt++) {
      expect(await readReviewQuestions('brand', signal)).toEqual({ state: 'error' })
    }
    expect(await readReviewQuestions('brand', signal)).toEqual({ state: 'ready', questions: [] })
  })

  it('keeps legacy questions usable with explicit unspecified context', async () => {
    answer({ prompts: [{ ...active, language: null, market: null }, { ...active, id: 'bad', language: 17 }] })
    expect(await readReviewQuestions('brand', signal)).toEqual({ state: 'error' })
    answer({ prompts: [{ ...active, language: null, market: null }] })
    expect(await readReviewQuestions('brand', signal)).toMatchObject({ state: 'ready', questions: [{ language: null, market: null }] })
  })
})
