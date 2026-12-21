import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { PageHeader } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'

export default async function AuthorityUnavailablePage({
  params,
}: {
  params: Promise<{ lang: string }>
}) {
  const { lang } = await params
  const t = await getTranslations('unavailable')

  return (
    <main className="mx-auto min-w-0 max-w-lg px-4 py-24 text-center [overflow-wrap:anywhere] sm:px-6">
      <PageHeader title={t('title')} description={t('body')} />
      <Button asChild variant="outline" className="mt-6 h-auto min-h-11 whitespace-normal">
        <Link href={`/${lang}/dashboard`}>{t('back')}</Link>
      </Button>
    </main>
  )
}
