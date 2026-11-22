import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@/messages/en.json'

/**
 * Marketing share card. Serves the hand-authored still in
 * public/marketing/og-share.png. No database, no live customer result.
 */
export const alt = en.seo.share_image_alt
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function Image() {
  const png = readFileSync(join(process.cwd(), 'public/marketing/og-share.png'))
  return new Response(png, {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
