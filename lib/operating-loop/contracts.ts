export type EvidenceState = 'measured' | 'partial' | 'not_measured' | 'unavailable'

export interface EvidenceSummary {
  state: EvidenceState
  asOf?: string
}
