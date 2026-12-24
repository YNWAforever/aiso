'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { LifecycleLocale } from '@/lib/lifecycle/contract'
import {
  parseWeeklyHistory, parseWeeklySettlement, parseWeeklyVisit,
  type WeeklyFocus, type WeeklyHistoryItem,
} from '@/lib/lifecycle/weekly-focus'

const endpoint = '/api/account/weekly-focus'
const cleared = 'weekly-focus-clear'
const refresh = 'weekly-focus-refresh'
const delivered = 'weekly-history-refresh'
const headers = { 'Content-Type': 'application/json' }
const inaccessible = [401, 403, 404]

type WeeklyData = {
  focus?: WeeklyFocus | null
  history?: WeeklyHistoryItem[]
  loadFailed?: boolean
  loading?: boolean
}

export function useWeeklyReminder(surface: 'visit' | 'history', locale: LifecycleLocale) {
  const router = useRouter()
  const [data, setData] = useState<WeeklyData>({})
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'openFailed' | 'dismissFailed' | 'stale' | null>(null)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    let read: AbortController | undefined
    let mounted = true
    async function load(event?: Event) {
      if (event?.type === delivered && pending.current) return
      read?.abort()
      pending.current?.abort()
      pending.current = null
      setBusy(false)
      setNotice(null)
      if (document.visibilityState !== 'visible' || (surface === 'visit' && event?.type === cleared)) {
        setData({})
        return
      }
      read = new AbortController()
      const { signal } = read
      setData({ loading: true })
      try {
        const response = await fetch(endpoint, {
          cache: 'no-store', signal,
          ...(surface === 'visit' && {
            method: 'POST', headers, body: JSON.stringify({ intent: 'visit', locale }),
          }),
        })
        if (signal.aborted) return
        if (inaccessible.includes(response.status)) {
          setData({})
          return
        }
        const body: unknown = response.ok ? await response.json() : null
        const result = surface === 'visit' ? parseWeeklyVisit(body, locale) : parseWeeklyHistory(body)
        if (signal.aborted) return
        setData(result ?? { loadFailed: true })
        if (result && 'focus' in result && result.focus) window.dispatchEvent(new Event(delivered))
      } catch {
        if (!signal.aborted) setData({ loadFailed: true })
      }
    }
    queueMicrotask(() => { if (mounted) void load() })
    document.addEventListener('visibilitychange', load)
    window.addEventListener(cleared, load)
    window.addEventListener(refresh, load)
    if (surface === 'history') window.addEventListener(delivered, load)
    return () => {
      mounted = false
      read?.abort()
      pending.current?.abort()
      pending.current = null
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener(cleared, load)
      window.removeEventListener(refresh, load)
      window.removeEventListener(delivered, load)
    }
  }, [surface, locale, revision])

  async function settle(id: string, intent: 'open' | 'dismiss', onOpened?: () => void) {
    if (pending.current || document.visibilityState !== 'visible') return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setBusy(true)
    setNotice(null)
    try {
      const response = await fetch(endpoint, {
        method: 'PUT', cache: 'no-store', signal, headers,
        body: JSON.stringify({ intent, id, locale }),
      })
      const result = response.ok ? parseWeeklySettlement(await response.json(), locale, intent) : null
      if (signal.aborted) return
      const stale = response.status === 409 || inaccessible.includes(response.status)
        || (result?.href && data.focus && result.href !== data.focus.href)
      if (!stale && !result) throw new Error('Invalid weekly settlement')
      pending.current = null
      window.dispatchEvent(new Event(cleared))
      if (stale) {
        setNotice('stale')
      } else if (result?.href) {
        onOpened?.()
        router.push(result.href)
      }
    } catch {
      if (!signal.aborted) setNotice(intent === 'open' ? 'openFailed' : 'dismissFailed')
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return { ...data, busy, notice, settle, retry: () => setRevision(previous => previous + 1) }
}
