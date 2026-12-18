import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditSpecV1 } from '@/lib/site-edit/edit-spec'

type CapturedFetcherOptions = {
  allowedProtocols?: readonly ('http:' | 'https:')[]
  maxRedirects?: number
  maxResponseBytes?: number
  timeoutMs?: number
}

const transport = vi.hoisted(() => ({
  createdOptions: [] as CapturedFetcherOptions[],
  fetchImpl: vi.fn(),
  lookup: vi.fn(),
}))

vi.mock('@/lib/security/public-url', async () => {
  const actual = await vi.importActual<typeof import('@/lib/security/public-url')>('@/lib/security/public-url')
  return {
    ...actual,
    createPublicUrlFetcher: (options: NonNullable<Parameters<typeof actual.createPublicUrlFetcher>[0]> = {}) => {
      transport.createdOptions.push(options)
      return actual.createPublicUrlFetcher({ ...options, fetchImpl: transport.fetchImpl, lookup: transport.lookup })
    },
  }
})

import * as live from '@/lib/site-edit/live-check'

const originalFlag = process.env.FEATURE_DELIVERY_VERIFICATION
const FLAG = 'FEATURE_DELIVERY_VERIFICATION'
const publicDns = async () => [{ address: '93.184.216.34', family: 4 as const }]

const payload = { '@context': 'https://schema.org', '@type': 'Organization', name: 'Bakery' }
const spec = {
  schemaVersion: 1,
  kind: 'jsonld',
  targetUrl: 'https://www.bakery.hk/',
  schemaType: 'Organization',
  payload,
} satisfies EditSpecV1
const removeSpec = {
  ...spec,
  kind: 'jsonld_remove',
} satisfies EditSpecV1
const llmsContent = '# Example Bakery\n\n> Fresh bread daily.\n'
const llmsSpec = {
  schemaVersion: 1,
  kind: 'llms_txt',
  targetUrl: 'https://www.bakery.hk/llms.txt',
  content: llmsContent,
} satisfies EditSpecV1
const block = `<script type="application/ld+json">${JSON.stringify(payload)}</script>`
const matchingHtml = `<!doctype html><html><body>${block}</body></html>`
const ordinaryHtml = '<!doctype html><html><body><h1>Bakery</h1></body></html>'

function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env[FLAG]
  else process.env[FLAG] = value
}

const serve = (makeResponse: () => Response | Error) => vi.fn(async () => {
  const result = makeResponse()
  if (result instanceof Error) throw result
  return result
})

const fetchWithFlag = (flag: string | undefined, makeResponse: () => Response | Error, editSpec: EditSpecV1 = spec) => {
  setFlag(flag)
  return live.fetchLivePage(editSpec.targetUrl, editSpec, serve(makeResponse))
}

const fetchWithDefault = (flag: string | undefined, editSpec: EditSpecV1 = spec) => {
  setFlag(flag)
  return live.fetchLivePage(editSpec.targetUrl, editSpec)
}

const bytesResponse = (body: Uint8Array, headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' }) =>
  new Response(Uint8Array.from(body), { status: 200, headers })

const bytesMatching = (extra?: Uint8Array) => {
  const html = Buffer.from(matchingHtml, 'utf8')
  return extra ? new Uint8Array(Buffer.concat([html, extra])) : new Uint8Array(html)
}

beforeEach(() => {
  vi.clearAllMocks()
  transport.fetchImpl.mockReset()
  transport.lookup.mockReset()
  transport.lookup.mockResolvedValue(publicDns())
})

afterEach(() => {
  setFlag(originalFlag)
  vi.clearAllMocks()
})

describe('flag-on complete response gate', () => {
  const rejected = [
    ['204 no-content', () => new Response(null, { status: 204, headers: { 'content-type': 'text/html' } })],
    ['205 reset-content', () => new Response(null, { status: 205, headers: { 'content-type': 'text/html' } })],
    ['206 partial', () => new Response(ordinaryHtml, { status: 206, headers: { 'content-type': 'text/html' } })],
    ['unexpected Content-Range', () => new Response(ordinaryHtml, {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-range': 'bytes 0-99/200' },
    })],
    ['blank body', () => new Response('', { status: 200, headers: { 'content-type': 'text/html' } })],
    ['whitespace body', () => new Response(' \n\t\r\uFEFF ', { status: 200, headers: { 'content-type': 'text/html' } })],
    ['redirect response', () => new Response(null, {
      status: 302,
      headers: { 'content-type': 'text/html', location: 'https://www.bakery.hk/other' },
    })],
    ['transport failure', () => new Error('connection reset')],
  ] as const

  it.each(rejected)('treats %s as fetch_failed with a null hash', async (_name, makeResponse) => {
    const result = await fetchWithFlag('1', makeResponse)
    expect(result).toMatchObject({ outcome: 'fetch_failed', pageSha256: null })
    expect(result.outcome).not.toBe('missing')
  })

  it.each(['text/html-blurb', 'foo/text/html', 'text/htmlx', 'application/xhtml+xml-blurb'])(
    'rejects the unanchored media type %s',
    async type => {
      const result = await fetchWithFlag('1', () => new Response(ordinaryHtml, {
        status: 200,
        headers: { 'content-type': type },
      }))
      expect(result).toMatchObject({ outcome: 'fetch_failed', pageSha256: null })
      expect(result.outcome).not.toBe('missing')
    },
  )

  it('confirms a match from a fully loaded page and still verifies absence from an ordinary page', async () => {
    const found = await fetchWithFlag('1', () => new Response(matchingHtml, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }))
    expect(found).toMatchObject({
      outcome: 'found',
      httpStatus: 200,
      pageSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })

    const missing = await fetchWithFlag('1', () => new Response(ordinaryHtml, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }))
    expect(missing).toMatchObject({
      outcome: 'missing',
      httpStatus: 200,
      pageSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })

  it('accepts XHTML and the established llms.txt text and Markdown media types', async () => {
    const xhtml = await fetchWithFlag('1', () => new Response(matchingHtml, {
      status: 200,
      headers: { 'content-type': 'application/xhtml+xml; charset=utf-8' },
    }))
    expect(xhtml).toMatchObject({ outcome: 'found', httpStatus: 200 })

    for (const type of ['text/plain', 'text/plain; charset=utf-8', 'text/markdown', 'text/x-markdown', 'TEXT/MARKDOWN; charset=utf-8']) {
      const llms = await fetchWithFlag('1', () => new Response(llmsContent, {
        status: 200,
        headers: { 'content-type': type },
      }), llmsSpec)
      expect(llms).toMatchObject({ outcome: 'found', httpStatus: 200, structuredData: null })
    }
  })

  it.each([
    ['gzip-encoded page bytes', () => bytesResponse(gzipSync(matchingHtml), {
      'content-type': 'text/html; charset=utf-8',
      'content-encoding': 'gzip',
    })],
    ['Brotli-encoded page bytes', () => bytesResponse(bytesMatching(), {
      'content-type': 'text/html; charset=utf-8',
      'content-encoding': 'br',
    })],
    ['an unsupported charset', () => bytesResponse(bytesMatching(), {
      'content-type': 'text/html; charset=iso-8859-1',
    })],
    ['conflicting charsets', () => bytesResponse(bytesMatching(), {
      'content-type': 'text/html; charset=utf-8; charset=utf-16le',
    })],
    ['invalid UTF-8 bytes', () => bytesResponse(bytesMatching(new Uint8Array([0xe9])), {
      'content-type': 'text/html; charset=utf-8',
    })],
    ['UTF-16LE bytes with a BOM', () => bytesResponse(Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(matchingHtml, 'utf16le'),
    ]), { 'content-type': 'text/html' })],
    ['UTF-16BE bytes with a BOM', () => bytesResponse(Buffer.concat([
      Buffer.from([0xfe, 0xff]),
      Buffer.from(matchingHtml, 'utf16le').swap16(),
    ]), { 'content-type': 'text/html' })],
    ['NUL bytes', () => bytesResponse(bytesMatching(new Uint8Array([0x00])), {
      'content-type': 'text/html',
    })],
    ['binary control bytes', () => bytesResponse(bytesMatching(new Uint8Array([0x01])), {
      'content-type': 'text/html',
    })],
  ] as const)('treats %s as fetch_failed so removal cannot be verified falsely', async (_name, makeResponse) => {
    const result = await fetchWithFlag('1', makeResponse, removeSpec)
    expect(result).toMatchObject({ outcome: 'fetch_failed', pageSha256: null })
    expect(result.outcome).not.toBe('missing')
  })

  it('accepts case-insensitive quoted UTF-8, absent charset, identity encoding and a UTF-8 BOM', async () => {
    const acceptedHeaders: Array<Record<string, string>> = [
      { 'content-type': 'TEXT/HTML; CHARSET="UtF-8"' },
      { 'content-type': 'text/html' },
      { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'Identity' },
    ]
    for (const headers of acceptedHeaders) {
      const result = await fetchWithFlag('1', () => bytesResponse(bytesMatching(), headers))
      expect(result).toMatchObject({
        outcome: 'found',
        httpStatus: 200,
        pageSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    }

    const bomMatching = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(matchingHtml, 'utf8')])
    expect(await fetchWithFlag('1', () => bytesResponse(bomMatching))).toMatchObject({ outcome: 'found' })

    const bomOrdinary = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ordinaryHtml, 'utf8')])
    const removed = await fetchWithFlag('1', () => bytesResponse(bomOrdinary), removeSpec)
    expect(removed).toMatchObject({
      outcome: 'missing',
      httpStatus: 200,
      pageSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })
})

describe('default transport policy', () => {
  it('uses a zero-redirect HTTPS-only capped fetcher on the exact flag-on path', async () => {
    expect(transport.createdOptions).toContainEqual({
      allowedProtocols: ['https:'],
      maxRedirects: 0,
      maxResponseBytes: live.LIVE_CHECK_BODY_LIMIT,
      timeoutMs: live.LIVE_CHECK_TIMEOUT_MS,
    })

    transport.fetchImpl
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location: 'https://www.bakery.hk/moved' },
      }))
      .mockResolvedValueOnce(new Response(matchingHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }))

    const result = await fetchWithDefault('1')
    expect(result).toMatchObject({ outcome: 'fetch_failed', httpStatus: null, pageSha256: null })
    expect(transport.fetchImpl).toHaveBeenCalledTimes(1)
    expect(transport.fetchImpl.mock.calls[0]?.[0]?.toString()).toBe(spec.targetUrl)
    const init = transport.fetchImpl.mock.calls[0]?.[1] as RequestInit
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual' })
    expect(new Headers(init.headers).get('accept')).toBe('text/html')
  })

  it('preserves the legacy redirect budget and transport limits when the flag is off', async () => {
    expect(transport.createdOptions).toContainEqual({
      allowedProtocols: ['https:'],
      maxRedirects: 3,
      maxResponseBytes: live.LIVE_CHECK_BODY_LIMIT,
      timeoutMs: live.LIVE_CHECK_TIMEOUT_MS,
    })

    transport.fetchImpl
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://www.bakery.hk/1' } }))
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: '/2' } }))
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: '/3' } }))
      .mockResolvedValueOnce(new Response(matchingHtml, { status: 200, headers: { 'content-type': 'text/html' } }))

    const result = await fetchWithDefault(undefined)
    expect(result).toMatchObject({ outcome: 'found', httpStatus: 200 })
    expect(transport.fetchImpl).toHaveBeenCalledTimes(4)
  })
})

describe('flag-off legacy behavior', () => {
  it.each([undefined, '0', 'true', ''])('keeps accepting a 206 response with Content-Range when the flag is %s', async value => {
    const result = await fetchWithFlag(value, () => new Response(matchingHtml, {
      status: 206,
      headers: { 'content-type': 'text/html', 'content-range': 'bytes 0-999/1000' },
    }))
    expect(result).toMatchObject({ outcome: 'found', httpStatus: 206 })
  })

  it('keeps the legacy empty-body classification and loose media type behavior', async () => {
    const empty = await fetchWithFlag(undefined, () => new Response(null, {
      status: 204,
      headers: { 'content-type': 'text/html' },
    }))
    expect(empty).toMatchObject({ outcome: 'missing', httpStatus: 204 })

    const looseType = await fetchWithFlag(undefined, () => new Response(matchingHtml, {
      status: 200,
      headers: { 'content-type': 'text/html-blurb' },
    }))
    expect(looseType).toMatchObject({ outcome: 'found', httpStatus: 200 })
  })

  it('keeps the legacy path independent of the strict encoding and charset gates', async () => {
    const result = await fetchWithFlag(undefined, () => new Response(matchingHtml, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=iso-8859-1', 'content-encoding': 'gzip' },
    }))
    expect(result).toMatchObject({ outcome: 'found', httpStatus: 200 })
  })
})
