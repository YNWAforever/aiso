import { modelVariantsFor } from '@/lib/openrouter'
import { AIO_MODEL, AIO_PLATFORM } from './aio-keys'
import type { ModelVariant } from './runs/schema'

/**
 * The items a Pulse run creates for a set of runtime platforms.
 *
 * Every platform but one is an OpenRouter model, which `modelVariantsFor` resolves.
 * Google AI Overviews has no model, so it is appended by hand — and only when it was
 * actually requested, so a plan that does not grant it creates no item and spends
 * nothing.
 */
export function pulseManifestFor(platforms: readonly string[]): ModelVariant[] {
  const openRouter = modelVariantsFor(platforms)
  if (!platforms.includes(AIO_PLATFORM)) return openRouter
  return [...openRouter, { platform: AIO_PLATFORM, model: AIO_MODEL }]
}
