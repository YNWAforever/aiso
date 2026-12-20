import { SampleReport } from '@/components/reports/SampleReport'
import { buildLocalizedMetadata } from '@/lib/seo'
import { isGuidedOperatingLoopGloballyEnabled } from '@/lib/flags'
type Props = { params: Promise<{ lang: string }> }
export async function generateMetadata({ params }: Props) {
  const { lang } = await params
  return buildLocalizedMetadata(lang, '/sample-report')
}
export default async function Page({ params }: Props) {
  const { lang } = await params
  return <SampleReport lang={lang} guided={isGuidedOperatingLoopGloballyEnabled()} />
}
