import type { ComponentPropsWithoutRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { href: string; prefetch?: boolean }) => {
    void prefetch
    return <a href={href} {...props}>{children}</a>
  },
}))
import { CollectionPausedNotice } from '@/components/operating/CollectionPausedNotice'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

describe.each(['en', 'zh-HK'] as const)('collection paused notice in %s', lang => {
  const copy = (lang === 'en' ? en : zh).operatingLoop.collectionPaused
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">
      <CollectionPausedNotice lang={lang} href={`/${lang}/dashboard/brand/actions`} />
    </NextIntlClientProvider>,
  )

  it('names the operational pause without hiding existing work', () => {
    expect(html).toContain(copy.title)
    expect(html).toContain(copy.body)
    expect(html).toContain(copy.action)
    expect(html).toContain(`href="/${lang}/dashboard/brand/actions"`)
  })
})
