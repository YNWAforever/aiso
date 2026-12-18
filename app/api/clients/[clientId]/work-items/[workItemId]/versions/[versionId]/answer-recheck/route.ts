import {
  getAuthenticatedAnswerRecheck,
  startAuthenticatedAnswerRecheck,
} from '@/lib/pulse/recheck/service'

type Context = { params: Promise<{ clientId: string; workItemId: string; versionId: string }> }

export async function GET(_request: Request, { params }: Context) {
  const { clientId, workItemId, versionId } = await params
  return getAuthenticatedAnswerRecheck(clientId, workItemId, versionId)
}

export async function POST(request: Request, { params }: Context) {
  const { clientId, workItemId, versionId } = await params
  return startAuthenticatedAnswerRecheck(clientId, workItemId, versionId, request)
}
