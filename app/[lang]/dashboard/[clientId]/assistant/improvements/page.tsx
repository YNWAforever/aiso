import { AssistantImprovementsScreen } from '@/components/conversation-studio/AssistantImprovementsScreen'

export default async function AssistantImprovementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{
    id?: string
    reviewUpdated?: string
    from?: string
    observation?: string
    history?: string
    new?: string
  }>
}) {
  return AssistantImprovementsScreen({ params, searchParams })
}
