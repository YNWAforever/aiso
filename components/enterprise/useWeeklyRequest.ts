'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

type Flight = { controller: AbortController; write: boolean; refresh: boolean }

/** Only the newest read may update a private view. Never repeat a write on focus or retry. */
export function useWeeklyRequest<T extends object>(send: (signal: AbortSignal, body?: T) => Promise<void>) {
  const flightRef = useRef<Flight | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const request = useCallback(async (body?: T) => {
    if (flightRef.current?.write) {
      if (!body) flightRef.current.refresh = true
      return
    }
    flightRef.current?.controller.abort()
    const flight: Flight = { controller: new AbortController(), write: !!body, refresh: false }
    flightRef.current = flight
    if (body) setBusy(true)
    try {
      await send(flight.controller.signal, body)
      if (flightRef.current === flight && flight.refresh) {
        flight.write = false
        await send(flight.controller.signal)
      }
    } finally {
      if (flightRef.current === flight) {
        flightRef.current = undefined
        setBusy(false)
      }
    }
  }, [send])

  useEffect(() => {
    const refresh = () => { if (!document.hidden) void request() }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 60000)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(timer)
      flightRef.current?.controller.abort()
      flightRef.current = undefined
    }
  }, [request])
  return { busy, request }
}
