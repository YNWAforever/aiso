import { createHash, timingSafeEqual } from 'node:crypto'

export function matchesCronSecret(header: string | null, expected: string): boolean {
  if (header === null || !expected) return false
  const receivedDigest = createHash('sha256').update(header).digest()
  const expectedDigest = createHash('sha256').update(expected).digest()
  return timingSafeEqual(receivedDigest, expectedDigest)
}
