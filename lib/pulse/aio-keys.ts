/**
 * The two identifiers for Google AI Overviews, kept in a dependency-free module so
 * a pure caller (the Pulse manifest) can name the platform without importing the
 * collector, which is server-only.
 */

/** Runtime key of the platform (see lib/pulse/platforms.ts). */
export const AIO_PLATFORM = 'google-aio'
/** Ledger identifier for a collector that is not an OpenRouter model. */
export const AIO_MODEL = 'dataforseo-google-aio'

// DataForSEO Google SERP country location codes and supported Pulse languages.
export const AIO_LOCATIONS: Readonly<Record<string, number>> = {HK:2344,TW:2158,SG:2702,JP:2392,KR:2410,US:2840,UK:2826,AU:2036,CA:2124}
export const AIO_LANGUAGES: Readonly<Record<string, string>> = {en:'en','zh-HK':'zh-TW'}
export type AioContext = {locationCode:number;languageCode:string}
export function isSupportedAioContext(context: AioContext|null|undefined): context is AioContext {
  return !!context && Object.values(AIO_LOCATIONS).includes(context.locationCode) && Object.values(AIO_LANGUAGES).includes(context.languageCode)
}
export function aioContextFor(snapshot: {language:string|null;market:string|null}): AioContext | null {
  const locationCode = snapshot.market && Object.hasOwn(AIO_LOCATIONS,snapshot.market) ? AIO_LOCATIONS[snapshot.market] : null
  const languageCode = snapshot.language && Object.hasOwn(AIO_LANGUAGES,snapshot.language) ? AIO_LANGUAGES[snapshot.language] : null
  return locationCode && languageCode ? {locationCode,languageCode} : null
}
