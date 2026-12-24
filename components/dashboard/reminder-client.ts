'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { LifecycleLocale } from '@/lib/lifecycle/contract'
import {
  parseNudgeHistory, parseNudgeSettlement, parseNudgeVisit,
  type InAppNudge, type NudgeTouchpoint, type ReminderHistoryItem, type WeeklyIntentIntent,
} from '@/lib/lifecycle/nudges'
import { parseWeeklySettlement } from '@/lib/lifecycle/weekly-focus'

const endpoint = '/api/account/nudges'
const weeklyEndpoint = '/api/account/weekly-focus'
const headers = { 'Content-Type': 'application/json' }
const closed = [401, 403, 404]
const refreshEvent = 'lifecycle-reminders-refresh'

export function useNudgePrompt(input: {
  touchpoint: NudgeTouchpoint
  clientId: string
  workId?: string
  locale: LifecycleLocale
}) {
  const router = useRouter()
  const [nudge, setNudge] = useState<InAppNudge | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'openFailed' | 'dismissFailed' | 'stale' | null>(null)
  const pending = useRef<AbortController | null>(null)
  const { touchpoint, clientId, workId, locale } = input

  useEffect(() => {
    let mounted = true
    let read: AbortController | undefined
    async function load() {
      read?.abort()
      pending.current?.abort()
      pending.current = null
      setBusy(false)
      if (!mounted || document.visibilityState !== 'visible') {
        setNudge(null)
        return
      }
      read = new AbortController()
      const { signal } = read
      try {
        const response = await fetch(endpoint, {
          method: 'POST', cache: 'no-store', signal, headers,
          body: JSON.stringify({
            intent: 'visit', touchpoint, clientId, ...(workId ? { workId } : {}), locale,
          }),
        })
        if (signal.aborted) return
        if (closed.includes(response.status)) {
          setNudge(null)
          return
        }
        if (!response.ok) return
        const parsed = parseNudgeVisit(await response.json(), locale, {
          touchpoint, clientId, ...(workId ? { workId } : {}),
        })
        if (!signal.aborted && parsed) {
          setNudge(parsed.nudge)
          if (parsed.nudge) setNotice(null)
        }
      } catch {
        /* quiet contextual prompts never take over the screen */
      }
    }
    queueMicrotask(() => { if (mounted) void load() })
    document.addEventListener('visibilitychange', load)
    window.addEventListener(refreshEvent, load)
    return () => {
      mounted = false
      read?.abort()
      pending.current?.abort()
      pending.current = null
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener(refreshEvent, load)
    }
  }, [touchpoint, clientId, workId, locale])

  async function settle(id: string, intent: WeeklyIntentIntent) {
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
      const result = response.ok ? parseNudgeSettlement(await response.json(), locale, intent) : null
      if (signal.aborted) return
      if (response.status === 409 || closed.includes(response.status)) {
        setNudge(null)
        setNotice('stale')
        return
      }
      if (!result) throw new Error('Invalid reminder response')
      setNudge(null)
      if (result.href) router.push(result.href)
    } catch {
      if (!signal.aborted) setNotice(intent === 'open' ? 'openFailed' : 'dismissFailed')
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return { nudge, busy, notice, settle }
}

export function useReminderHistory(locale: LifecycleLocale) {
  const router = useRouter()
  const [history, setHistory] = useState<ReminderHistoryItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'openFailed' | 'dismissFailed' | 'stale' | null>(null)
  const [revision, setRevision] = useState(0)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    let mounted = true
    const controller = new AbortController()
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (controller.signal.aborted) return
        if (closed.includes(response.status)) {
          setHidden(true)
          setHistory([])
          return
        }
        if (!response.ok) throw new Error('Reminder history unavailable')
        const parsed = parseNudgeHistory(await response.json())
        if (controller.signal.aborted) return
        if (!parsed) throw new Error('Invalid reminder history')
        setHistory(parsed.history)
      })
      .catch(() => { if (mounted && !controller.signal.aborted) setLoadFailed(true) })
      .finally(() => { if (mounted && !controller.signal.aborted) setLoading(false) })
    return () => { mounted = false; controller.abort() }
  }, [revision])

  async function settle(item: ReminderHistoryItem, intent: WeeklyIntentIntent, onOpened?: () => void) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setBusy(true)
    setNotice(null)
    try {
      const weekly = item.touchpoint === 'weekly_next_move'
      const response = await fetch(weekly ? weeklyEndpoint : endpoint, {
        method: 'PUT', cache: 'no-store', signal, headers,
        body: JSON.stringify({ intent, id: item.id, locale }),
      })
      const result = response.ok
        ? weekly
          ? parseWeeklySettlement(await response.json(), locale, intent)
          : parseNudgeSettlement(await response.json(), locale, intent)
        : null
      if (signal.aborted) return
      if (response.status === 409 || closed.includes(response.status)) {
        setNotice('stale')
        setLoading(true)
        setLoadFailed(false)
        setHidden(false)
        setRevision(value => value + 1)
        return
      }
      if (!result) throw new Error('Invalid reminder settlement')
      if (intent === 'open' && result.href) {
        if (weekly) window.dispatchEvent(new Event('weekly-focus-clear'))
        onOpened?.()
        router.push(result.href)
      } else {
        if (weekly) window.dispatchEvent(new Event('weekly-focus-clear'))
        setHistory(previous => previous?.map(row => row.id === item.id
          ? { ...row, state: 'dismissed' as const, actionable: false } : row) ?? previous)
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
  return {
    history, loading, loadFailed, hidden, busy, notice,
    settle,
    retry: () => {
      setLoading(true)
      setLoadFailed(false)
      setHidden(false)
      setRevision(value => value + 1)
    },
  }
}
