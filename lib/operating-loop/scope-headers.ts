/**
 * Trusted request-path header written by proxy.ts so server layouts can resolve
 * the brand/account scope of the current request. Pathname only — never query
 * strings, which may carry sensitive values. Never an authorization input.
 */
export const AISO_PATHNAME_HEADER = 'x-aiso-pathname'
