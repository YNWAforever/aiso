// "Draft the top N": the browser calls the one-draft route once per URL, a few at a
// time. Pure and server-safe; the caller supplies the request.

export type DraftReply = { status: number; body: unknown }

export type TopNResult = { drafted: string[]; failed: string[]; stoppedForLimit: boolean }

/**
 * Drafts each URL with at most `concurrency` requests in flight. A 429 means the
 * brand's weekly attempts are spent: no new request starts after one, and those
 * already in flight finish. Any other failure (including a thrown request) is
 * recorded and the rest carry on. `drafted` and `failed` keep the input order.
 */
export async function runTopN(
  urls: string[],
  draftOne: (url: string) => Promise<DraftReply>,
  opts: { concurrency: number; onProgress: (done: number, total: number) => void },
): Promise<TopNResult> {
  const outcome = new Map<string, boolean>()
  let next = 0
  let done = 0
  let stoppedForLimit = false
  opts.onProgress(0, urls.length)

  const worker = async () => {
    while (!stoppedForLimit && next < urls.length) {
      const url = urls[next++]
      let status = 0
      try { status = (await draftOne(url)).status } catch { status = 0 }
      outcome.set(url, status >= 200 && status < 300)
      if (status === 429) stoppedForLimit = true
      done++
      opts.onProgress(done, urls.length)
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency, urls.length)) }, worker))
  const ran = urls.filter(url => outcome.has(url))
  return {
    drafted: ran.filter(url => outcome.get(url)),
    failed: ran.filter(url => !outcome.get(url)),
    stoppedForLimit,
  }
}
