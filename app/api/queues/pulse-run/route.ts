import { handleCallback } from '@vercel/queue'
import { advanceAcceptedPulse } from '@/lib/pulse/runs/continuation'
import { CONTINUATION_TOPIC, verifyPulseBatch } from '@/lib/pulse/runs/continuation-message'

const consume = handleCallback(async (message, metadata) => {
  if (metadata.topicName !== CONTINUATION_TOPIC) return
  const batch = verifyPulseBatch(message)
  if (!batch) return
  await advanceAcceptedPulse(batch, batch.batchNumber)
})

export async function POST(request: Request) {
  if (!process.env.VERCEL_DEPLOYMENT_ID) return new Response(null, { status: 404 })
  return consume(request)
}
