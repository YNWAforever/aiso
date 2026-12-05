import type { KeyboardEvent } from 'react'

export function closeThreadMenu(element: HTMLElement) {
  const details = element.closest('details')
  if (!details?.open) return
  details.open = false
  details.querySelector('summary')?.focus()
}

export function dismissThreadMenu(event: KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== 'Escape' || !event.currentTarget.open) return
  event.preventDefault()
  event.stopPropagation()
  closeThreadMenu(event.currentTarget)
}
