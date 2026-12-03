import { useEffect } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { OwnerPage, type FixturePage } from './buyer-section-page'
import '@/app/globals.css'
import '@/components/dashboard/conversation-studio.css'

const data: FixturePage = JSON.parse(document.getElementById('page-data')!.textContent!)

async function submit(previous: string, form: FormData): Promise<string> {
  const response = await fetch('/fixture-action', {
    method: 'POST',
    body: JSON.stringify({ previous, fields: [...form.entries()] }),
    headers: { 'Content-Type': 'application/json' },
  })
  if (!response.ok && response.status !== 422) throw new Error(await response.text())
  const { redirect, error } = await response.json()
  if (redirect) location.assign(redirect)
  return error ?? ''
}

function BrowserPage() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true'
  }, [])
  return <OwnerPage data={data} submit={submit} />
}

hydrateRoot(document.getElementById('aiso-studio')!, <BrowserPage />, {
  onRecoverableError(error) {
    throw error
  },
})
