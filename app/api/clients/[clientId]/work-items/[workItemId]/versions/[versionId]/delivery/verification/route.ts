import { getAuthenticatedDeliveryVerification, verifyAuthenticatedDelivery } from '@/lib/delivery/verification-service'

type Context = { params: Promise<{ clientId: string; workItemId: string; versionId: string }> }

export async function GET(_request: Request, { params }: Context) {
  const { clientId, workItemId, versionId } = await params
  return getAuthenticatedDeliveryVerification(clientId, workItemId, versionId)
}

export async function POST(request: Request, { params }: Context) {
  const { clientId, workItemId, versionId } = await params
  return verifyAuthenticatedDelivery(clientId, workItemId, versionId, request)
}
