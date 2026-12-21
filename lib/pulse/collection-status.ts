export function isPulseCollectionPaused(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.PULSE_COLLECTION_PAUSED === '1'
}
