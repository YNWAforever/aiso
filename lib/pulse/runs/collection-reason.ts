import type { AioFailure } from '../aio'

export const aioErrorCodes = {
  credentials_missing:'PROVIDER_NOT_CONFIGURED', authentication:'AIO_AUTHENTICATION', balance:'PROVIDER_BALANCE_LOW',
  followup_unavailable:'AIO_FOLLOWUP_UNAVAILABLE', cost_limit:'AIO_COST_LIMIT', rate_limit:'PROVIDER_RATE_LIMITED', provider_unavailable:'AIO_PROVIDER_UNAVAILABLE',
  malformed:'AIO_MALFORMED_RESPONSE', timeout:'AIO_TIMEOUT_OUTCOME_UNKNOWN', transport:'AIO_TRANSPORT_OUTCOME_UNKNOWN',
  invalid_request:'AIO_REQUEST_REJECTED',
} as const satisfies Record<AioFailure,string>
const reasons = {
  PROVIDER_RATE_LIMITED:'provider_rate_limited', PROVIDER_NOT_CONFIGURED:'provider_not_configured', PLAN_HAS_NO_PLATFORMS:'entitlement_changed',
  PROVIDER_BALANCE_LOW:'provider_balance_low', AIO_COST_LIMIT:'provider_cost_limit', AIO_AUTHENTICATION:'provider_authentication',
  AIO_PROVIDER_UNAVAILABLE:'provider_unavailable', AIO_FOLLOWUP_UNAVAILABLE:'provider_unavailable', AIO_MALFORMED_RESPONSE:'provider_malformed', AIO_REQUEST_REJECTED:'provider_rejected',
  PULSE_CONTEXT_UNCONFIRMED:'provider_context', AIO_CONTEXT_UNSUPPORTED:'provider_context', TIME_BUDGET_EXHAUSTED:'collection_deadline',
  AIO_TIMEOUT_OUTCOME_UNKNOWN:'provider_timeout_unknown', AIO_TRANSPORT_OUTCOME_UNKNOWN:'provider_transport_unknown',
} as const
export const collectionReasons = new Set<string>([...Object.values(reasons),'outcome_unknown','collection_failed'])
export function collectionReason(code:string) {
  return Object.hasOwn(reasons,code) ? reasons[code as keyof typeof reasons] : code.includes('OUTCOME_UNKNOWN') ? 'outcome_unknown' : 'collection_failed'
}
export function aioRetryable(reason:AioFailure) { return reason === 'rate_limit' || reason === 'provider_unavailable' }
