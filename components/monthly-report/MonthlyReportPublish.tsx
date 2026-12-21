'use client'
import { startTransition, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

type Copy = { shared: string; notShared: string; revoked: string; shareLink: string; publish: string; revoke: string; failed: string; stale: string; sharingChanged: string }

/**
 * Publishes the draft on screen (its version id is what the server checks), or
 * stops sharing. The share link comes from the server and is shown only while
 * the report is published.
 */
export function MonthlyReportPublish({ clientId, month, versionId, publishedVersionId, shareVersion, latestIsPublished, shareUrl, revoked = false, copy, canPublish = true }: {
  clientId: string; month: string; versionId: string; publishedVersionId: string | null; shareVersion: number
  latestIsPublished: boolean; shareUrl: string | null
  /** True only while sharing is stopped; an absent share link is not by itself a revocation. */
  revoked?: boolean; copy: Copy
  /** False for a month outside the view's lookback: it can still stop sharing, never publish. */
  canPublish?: boolean
}) {
  const router = useRouter()
  const [pending, setPending] = useState<'publish' | 'revoke' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const base = `/api/clients/${encodeURIComponent(clientId)}/months/${encodeURIComponent(month)}/report`
  async function call(path: 'publish' | 'revoke') {
    if (pending || (path === 'revoke' && !publishedVersionId)) return
    const body = path === 'publish' ? { versionId, shareVersion } : { publishedVersionId, shareVersion }
    setPending(path); setError(null)
    try {
      const res = await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) {
        const problem = res.status === 409 ? await res.json().catch(() => null) : null
        setError(problem?.error === 'SHARING_CHANGED' ? copy.sharingChanged : path === 'publish' && res.status === 409 ? copy.stale : copy.failed)
      }
    } catch {
      setError(copy.failed)
    } finally {
      startTransition(() => {
        router.refresh()
        setPending(null)
      })
    }
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-5" aria-label={copy.shareLink}>
      <p className="text-sm font-medium">{shareUrl ? copy.shared : revoked ? copy.revoked : copy.notShared}</p>
      {shareUrl && !pending ? (
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{copy.shareLink}</span>
          <input readOnly value={shareUrl} className="block min-h-11 w-full rounded-md border border-border bg-background px-3" onFocus={e => e.currentTarget.select()} />
        </label>
      ) : null}
      {error ? <p role="alert" className="text-sm text-tone-danger-fg">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {canPublish && !latestIsPublished ? <Button type="button" className="min-h-11 max-w-full whitespace-normal text-center" disabled={pending !== null} aria-busy={pending === 'publish'} onClick={() => void call('publish')}>{copy.publish}</Button> : null}
        {shareUrl && publishedVersionId ? <Button type="button" variant="outline" className="min-h-11 max-w-full whitespace-normal text-center" disabled={pending !== null} aria-busy={pending === 'revoke'} onClick={() => void call('revoke')}>{copy.revoke}</Button> : null}
      </div>
    </section>
  )
}
