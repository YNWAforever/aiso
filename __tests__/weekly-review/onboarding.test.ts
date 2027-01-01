import {expect,it} from 'vitest'
import {onboardingBytes,onboardingPacket,verifyOnboarding} from '@/lib/integrations/weekly-review/onboarding'

const binding={packet:'example-1',acceptedAt:'2026-12-26T01:00:00Z',validUntil:'2026-12-27T00:00:00Z',
  reviewVersion:1,runVersion:2}
const now=Date.parse('2026-12-26T02:00:00Z')

it('round-trips only the approved offline examples and returns a verdict without packet details',()=>{
  const packet=onboardingPacket({...binding})
  const text=JSON.stringify(packet,null,2)
  expect(new TextEncoder().encode(text).length).toBeLessThan(onboardingBytes)
  const verdict=verifyOnboarding(text,binding,now)
  expect(verdict).toMatchObject({passed:true,status:'matched',vendorConnected:false,liveRelease:'blocked',externalSpend:0})
  expect(JSON.stringify(verdict)).not.toContain(binding.packet)
  expect(verifyOnboarding(text,{...binding,packet:'different'},now).status).toBe('evidence')
  expect(verifyOnboarding(text,binding,Date.parse(binding.validUntil)).passed).toBe(false)
  expect(verifyOnboarding(text,binding,Date.parse(binding.acceptedAt)-1).passed).toBe(false)
})

it('rejects live settings, altered samples and oversized or malformed content without echoing it',()=>{
  const packet=onboardingPacket(binding)
  for (const patch of [{endpoint:'private-url'},{externalSpend:1},{liveRelease:'approved'},
    {mode:'live'},{actions:{}},{session:{}},{recovery:{}},{contract:{...packet.contract,maxUnits:1}}]) {
    const verdict=verifyOnboarding(JSON.stringify({...packet,...patch}),binding,now)
    expect(verdict.passed).toBe(false)
    expect(JSON.stringify(verdict)).not.toContain('private-url')
  }
  expect(verifyOnboarding('{',binding,now).status).toBe('format')
  expect(verifyOnboarding('x'.repeat(onboardingBytes+1),binding,now).status).toBe('size')
})
