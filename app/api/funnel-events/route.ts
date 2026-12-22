import { NextRequest, NextResponse } from 'next/server'
import { readLimitedJson } from '@/lib/approvals/request'
import { logRedactedFunnelEvent, redactFunnelEvent } from '@/lib/observability/funnel'
import { recordFunnelAggregate } from '@/lib/observability/funnel-store'
import {
  consumeFunnelEventRateLimit,
  funnelEventRateLimitHeaders,
} from '@/lib/security/funnel-rate-limit'

const MAX_BODY_BYTES = 2 * 1024
const INVALID_EVENT = { error: 'Invalid funnel event' }

export async function POST(request: NextRequest) {
  const contentLength = request.headers.get('content-length')
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    return NextResponse.json(INVALID_EVENT, { status: 400 })
  }

  let body: unknown
  try {
    body = await readLimitedJson(request, MAX_BODY_BYTES - 1)
  } catch {
    return NextResponse.json(INVALID_EVENT, { status: 400 })
  }

  // Redact before metering: a malformed body should get its 400 without buying
  // a database round-trip. The limiter guards the thing that actually costs
  // something downstream — the log write.
  const redacted = redactFunnelEvent(body)
  if (!redacted) return NextResponse.json(INVALID_EVENT, { status: 400 })

  // This endpoint is unauthenticated and writes a runtime log line plus one
  // aggregate upsert per request. The 2 KiB cap above bounds each line's size;
  // this bounds how many writes there can be.
  let headers: Headers | undefined
  let metered = false
  try {
    const decision = await consumeFunnelEventRateLimit(request)
    headers = funnelEventRateLimitHeaders(decision)
    if (!decision.allowed) {
      return NextResponse.json({ error: 'Too many funnel events' }, { status: 429, headers })
    }
    metered = true
  } catch {
    // Fail open for the runtime log line only. This is a cost control, not a
    // security boundary, and the fire-and-forget beacon cannot act on an error.
    // The aggregate write is skipped: an undecided limiter must not open an
    // unmetered database write path.
    console.error('[funnel] rate-limit-failed')
  }

  logRedactedFunnelEvent(redacted)
  if (metered) {
    try {
      await recordFunnelAggregate(redacted)
    } catch {
      // Telemetry is best-effort: a failed aggregate write never fails the
      // beacon and never logs the payload.
      console.error('[funnel] aggregate-failed')
    }
  }
  return NextResponse.json({ ok: true }, { headers })
}
