import { CHECK_SLOTS } from '@/lib/result/view-model'

/** The POST returns one final result, so the waiting view can list scope but has no per-check progress. */
export const SCAN_CHECK_GROUPS = (['core', 'extended', 'geo'] as const).map(bucket => ({
  bucket,
  checks: CHECK_SLOTS.filter(slot => slot.bucket === bucket),
}))
