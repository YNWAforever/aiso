import { describe, it, expect } from 'vitest'
import { activeCapFor, parseOutreachFields } from '@/lib/outreach/caps'

describe('activeCapFor', () => {
  it('is 10 for both purposes', () => {
    expect(activeCapFor('monitor')).toBe(10)
    expect(activeCapFor('outreach')).toBe(10)
  })
})

describe('parseOutreachFields', () => {
  it('defaults to a monitor question with no shape', () => {
    expect(parseOutreachFields({})).toEqual({ purpose: 'monitor', outreachShape: null })
  })
  it('accepts an outreach question with a shape', () => {
    expect(parseOutreachFields({ purpose: 'outreach', outreachShape: 'versus' })).toEqual({ purpose: 'outreach', outreachShape: 'versus' })
  })
  it('requires a shape for outreach', () => {
    expect(parseOutreachFields({ purpose: 'outreach' })).toEqual({ error: 'SHAPE_REQUIRED' })
    expect(parseOutreachFields({ purpose: 'outreach', outreachShape: 'nope' })).toEqual({ error: 'SHAPE_REQUIRED' })
  })
  it('refuses a shape on a monitor question', () => {
    expect(parseOutreachFields({ purpose: 'monitor', outreachShape: 'versus' })).toEqual({ error: 'SHAPE_NOT_ALLOWED' })
    expect(parseOutreachFields({ outreachShape: 'versus' })).toEqual({ error: 'SHAPE_NOT_ALLOWED' })
  })
  it('refuses an unknown purpose', () => {
    expect(parseOutreachFields({ purpose: 'x' })).toEqual({ error: 'INVALID_PURPOSE' })
    expect(parseOutreachFields(null)).toEqual({ purpose: 'monitor', outreachShape: null })
  })
})
