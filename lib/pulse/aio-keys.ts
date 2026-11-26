/**
 * The two identifiers for Google AI Overviews, kept in a dependency-free module so
 * a pure caller (the Pulse manifest) can name the platform without importing the
 * collector, which is server-only.
 */

/** Runtime key of the platform (see lib/pulse/platforms.ts). */
export const AIO_PLATFORM = 'google-aio'
/** Ledger identifier for a collector that is not an OpenRouter model. */
export const AIO_MODEL = 'dataforseo-google-aio'
