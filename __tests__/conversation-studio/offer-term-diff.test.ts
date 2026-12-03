import { expect, it } from 'vitest'
import { compareOfferTerms } from '@/lib/conversation-studio/offer-term-diff'

it.each([
  [
    'The first pack is free. Delivery is HK$40.',
    'The first pack is free. Delivery is HK$60.',
    'HK$40',
    'HK$60',
  ],
  ['每戶首份試食免費，運費 HK$40。', '每戶首份試食免費，運費 HK$60。', 'HK$40', 'HK$60'],
  ['試食首份免費。', '試食兩份免費。', '首', '兩'],
  ['The first pack is free.', 'The first package is free.', 'pack', 'package'],
  ['Delivery included.', 'Local delivery included.', 'Delivery', 'Local delivery'],
  ['每戶一份。', '每戶限一份。', '', '限'],
  ['Delivery  fee HK$1,000.00 today.', 'Delivery  fee HK$1,200.00 today.', 'HK$1,000.00', 'HK$1,200.00'],
  ['Offer $40', 'Offer $40', '', ''],
])(
  'marks the differing terms and preserves the original passages (%#)',
  (previous, latest, oldSpan, newSpan) => {
    const [prior, current] = compareOfferTerms(previous, latest)
    expect(prior.changed).toBe(oldSpan)
    expect(current.changed).toBe(newSpan)
    expect(prior.before + prior.changed + prior.after).toBe(previous)
    expect(current.before + current.changed + current.after).toBe(latest)
  },
)
