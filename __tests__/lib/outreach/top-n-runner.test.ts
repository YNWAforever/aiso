import { describe, expect, it } from 'vitest'

import { runTopN } from '@/lib/outreach/top-n-runner'

type Reply = { status: number; body: unknown }

/** A draftOne whose calls stay pending until the test settles them by URL. */
function controlled() {
  const pending = new Map<string, (reply: Reply) => void>()
  const started: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  const draftOne = (url: string) => new Promise<Reply>(resolve => {
    started.push(url)
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    pending.set(url, reply => { inFlight--; pending.delete(url); resolve(reply) })
  })
  const settle = async (url: string, status: number) => {
    const finish = pending.get(url)
    if (!finish) throw new Error(`${url} is not in flight`)
    finish({ status, body: {} })
    // Let the runner's continuation start the next request.
    await new Promise(r => setTimeout(r, 0))
  }
  return { draftOne, settle, started, pending, max: () => maxInFlight }
}

const URLS = ['https://a.example/', 'https://b.example/', 'https://c.example/', 'https://d.example/', 'https://e.example/']

describe('runTopN', () => {
  it('runs two at a time', async () => {
    const c = controlled()
    const progress: Array<[number, number]> = []
    const run = runTopN(URLS, c.draftOne, { concurrency: 2, onProgress: (done, total) => progress.push([done, total]) })
    await new Promise(r => setTimeout(r, 0))
    expect(c.started).toEqual(URLS.slice(0, 2))
    await c.settle(URLS[0], 200)
    expect(c.started).toEqual(URLS.slice(0, 3))
    await c.settle(URLS[1], 200)
    await c.settle(URLS[2], 200)
    await c.settle(URLS[3], 200)
    await c.settle(URLS[4], 200)
    const result = await run
    expect(c.max()).toBe(2)
    expect(result).toEqual({ drafted: URLS, failed: [], stoppedForLimit: false })
    expect(progress[0]).toEqual([0, 5])
    expect(progress.at(-1)).toEqual([5, 5])
  })

  it('stops starting new drafts after a 429', async () => {
    const c = controlled()
    const run = runTopN(URLS, c.draftOne, { concurrency: 2, onProgress: () => {} })
    await new Promise(r => setTimeout(r, 0))
    await c.settle(URLS[0], 429)
    // The other in-flight request finishes; nothing new starts.
    expect(c.started).toEqual(URLS.slice(0, 2))
    await c.settle(URLS[1], 200)
    const result = await run
    expect(c.started).toEqual(URLS.slice(0, 2))
    expect(result).toEqual({ drafted: [URLS[1]], failed: [URLS[0]], stoppedForLimit: true })
  })

  it('keeps going after a 502', async () => {
    const c = controlled()
    const run = runTopN(URLS, c.draftOne, { concurrency: 2, onProgress: () => {} })
    await new Promise(r => setTimeout(r, 0))
    await c.settle(URLS[0], 502)
    await c.settle(URLS[1], 200)
    await c.settle(URLS[2], 200)
    await c.settle(URLS[3], 503)
    await c.settle(URLS[4], 200)
    const result = await run
    expect(c.started).toEqual(URLS)
    expect(result).toEqual({ drafted: [URLS[1], URLS[2], URLS[4]], failed: [URLS[0], URLS[3]], stoppedForLimit: false })
  })

  it('counts a thrown request as a failure, not a stop', async () => {
    let n = 0
    const result = await runTopN(URLS.slice(0, 3), async () => {
      if (n++ === 0) throw new Error('network')
      return { status: 200, body: {} }
    }, { concurrency: 2, onProgress: () => {} })
    expect(result.failed).toEqual([URLS[0]])
    expect(result.drafted).toEqual([URLS[1], URLS[2]])
    expect(result.stoppedForLimit).toBe(false)
  })
})
