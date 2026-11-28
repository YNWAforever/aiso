'use client'
import { startTransition, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

/** Records the month's due snapshots (idempotent on the server), then re-reads the page. */
export function RecordSnapshotsButton({ clientId, month, label, failed }: { clientId: string; month: string; label: string; failed: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function record() {
    if (busy) return
    setBusy(true)
    setError(false)
    let confirmed = false
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/months/${encodeURIComponent(month)}`, { method: 'POST' })
      if (res.status === 200 || res.status === 201) {
        const receipt = await res.json()
        confirmed = Array.isArray(receipt?.recorded)
          && receipt.recorded.every((kind: unknown) => kind === 'opening' || kind === 'closing')
          && (res.status === 201 ? receipt.recorded.length > 0 : receipt.recorded.length === 0)
      }
    } catch {
      // Recording can commit before a response is lost, or before the second insert fails.
    }
    startTransition(() => {
      router.refresh()
      setError(!confirmed)
      setBusy(false)
    })
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      {error ? <p role="alert" className="text-sm text-tone-danger-fg">{failed}</p> : null}
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} aria-busy={busy} onClick={record}>{label}</Button>
    </div>
  )
}
