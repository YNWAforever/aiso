import { pulseManifestFor } from '@/lib/pulse/manifest'
import { PULSE_PLATFORM_BUDGET, runtimePlatformsFor } from '@/lib/pulse/platforms'
import type { ModelVariant } from '@/lib/pulse/runs/schema'

const OUTREACH_PLATFORMS: ReadonlySet<string> = new Set(runtimePlatformsFor(PULSE_PLATFORM_BUDGET))

/**
 * The items an outreach run creates for a brand's allowed runtime platforms.
 *
 * Identical in members to `pulseManifestFor` restricted to `PULSE_PLATFORM_BUDGET`,
 * but it is the searched-only manifest: every member either searches by itself
 * (Perplexity Sonar, Google AI Overviews) or is always asked to search by the
 * outreach collector. An outreach answer is never a training-data answer, so the
 * collector can rely on this list and never needs an unsearched fallback.
 */
export function outreachManifestFor(allowedPlatforms: readonly string[]): ModelVariant[] {
  return pulseManifestFor(allowedPlatforms.filter(platform => OUTREACH_PLATFORMS.has(platform)))
}

/** True when every variant belongs to the searched-only outreach set. */
export function isOutreachManifest(manifest: readonly ModelVariant[]): boolean {
  return manifest.every(variant => OUTREACH_PLATFORMS.has(variant.platform))
}
