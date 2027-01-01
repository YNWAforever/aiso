type StrictJsonObjectOptions = {
  limit: number
  keys: readonly string[]
}

function invalid(): never {
  throw new Error('INVALID_STRICT_JSON')
}

/** Reject duplicate decoded keys in an already size-limited JSON document. */
export function parseStrictJson(text: string): unknown {
  const value: unknown = JSON.parse(text)
  const objectKeys: Set<string>[] = []
  // JSON.parse validates the grammar. Scan the original tokens to catch duplicate
  // decoded keys before using its result. Whole string tokens hide braces in values.
  for (const [token, string, colon] of text.matchAll(/("(?:[^"\\]|\\[\s\S])*")([ \t\r\n]*:)?|[{}]/gu)) {
    if (token === '{') {
      objectKeys.push(new Set())
    } else if (token === '}') {
      objectKeys.pop()
    } else if (colon) {
      const key = JSON.parse(string) as string
      const keys = objectKeys.at(-1)
      if (!keys || keys.has(key)) invalid()
      keys.add(key)
    }
  }
  return value
}

export async function readStrictJsonObject(
  request: Request,
  options: StrictJsonObjectOptions,
): Promise<Record<string, unknown>> {
  if (!request.body || request.signal.aborted) invalid()
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let bytes = 0
  let text = ''
  const cancel = () => reader.cancel().catch(() => {})
  request.signal.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      const chunk = await reader.read()
      if (request.signal.aborted) invalid()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > options.limit) {
        await cancel()
        invalid()
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
    const body = parseStrictJson(text)
    if (
      !body || typeof body !== 'object' || Object.getPrototypeOf(body) !== Object.prototype ||
      Object.keys(body).length !== options.keys.length ||
      !options.keys.every(key => Object.hasOwn(body, key))
    ) invalid()
    return body as Record<string, unknown>
  } catch {
    invalid()
  } finally {
    request.signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
