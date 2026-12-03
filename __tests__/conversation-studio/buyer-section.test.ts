import { describe, expect, it, vi } from 'vitest'
import {
  comparePages,
  createSection,
  handoff,
  inspectHtml,
  matchesChange,
  offerChoices,
  placementCurrent,
  planSection,
  replacementProposal,
  sectionCheck,
  sourceCurrent,
} from '@/lib/conversation-studio/page-inspection'
import {
  initialSectionDraft,
  linkLabelExample,
  sectionHtml,
  validSectionWording,
  type SectionDraft,
  type SectionProposal,
} from '@/lib/conversation-studio/buyer-section'

vi.mock('server-only', () => ({}))

const target = 'https://food.example/'
const source = target + 'trial-pack'
const question = 'How do I order my first trial pack?'
const terms = 'The first trial pack is free, one per household.'
const fee = 'Delivery costs HK$40.'
const inspect = (html: string, url = target, intent = question) => inspectHtml(html, url, intent)
const menu = '<nav><a href="/trial-pack">Trial pack</a></nav>'
const landing = `<main><h1>Fresh food for dogs</h1><section id="get-started"><h2>Start your trial</h2><p>Choose a pack.</p></section></main>`
const offer = `<main><h1>Trial pack</h1><p>${terms}</p><p>${fee}</p></main>`
const proposal = (home = landing, facts = offer) =>
  createSection(inspect(home), inspect(facts, source), question)!
const draft: SectionDraft = {
  answer: `${terms} ${fee}`,
  linkLabel: 'See the trial pack',
}
const answer = `<p>${draft.answer}</p>`
const cta = `<a href="/trial-pack">${draft.linkLabel}</a>`
const placed = (insert: string) => landing.replace('</section>', `${insert}</section>`)

describe('owned offer discovery', () => {
  it('chooses the unique best HTTPS page and deduplicates the same destination', () => {
    const page = inspect(
      menu +
        `<h1>Meals</h1><a href="/trial-pack">Order your trial pack</a><a href="/trial-class">Trial class</a>
      <a href="https://outside.example/trial-pack">Order your trial pack</a><a href="http://food.example/trial-pack">Order your trial pack</a>
      <a href="/trial-pack.pdf">Order your trial pack</a><a href="/trial-pack?coupon=1">Order your trial pack</a>
      <a hidden href="/trial-secret">Order your trial pack</a>`,
    )
    expect(offerChoices(page, 'food.example', question)).toEqual([
      { url: source, label: 'Order your trial pack' },
    ])
  })

  it('returns up to three equally relevant choices and an empty list for an unrelated page', () => {
    const links = ['a', 'b', 'c', 'd'].map((id) => `<a href="/offer-${id}">Trial pack</a>`).join('')
    expect(offerChoices(inspect(links), 'food.example', question).map((c) => c.url)).toEqual(
      ['a', 'b', 'c'].map((id) => target + 'offer-' + id),
    )
    expect(offerChoices(inspect('<a href="/privacy">Privacy policy</a>'), 'food.example', question)).toEqual(
      [],
    )
    expect(
      offerChoices(
        inspect('<base href="https://elsewhere.example/"><a href="trial">Trial pack</a>'),
        'food.example',
        question,
      ),
    ).toEqual([])
  })
})

describe('source passages and placement', () => {
  it('keeps the neighbouring fee and anchors to the unique semantic section', () => {
    const section = proposal(menu + landing)
    expect(section).toEqual({
      placement: { heading: 'Start your trial', elementId: 'get-started' },
      passages: [terms, fee],
      linkLabel: 'Trial pack',
      reuseLink: false,
    })
    expect(sourceCurrent(inspect(offer, source), section)).toBe(true)
    expect(sourceCurrent(inspect(offer.replace('HK$40', 'HK$50'), source), section)).toBe(false)
    expect(
      sourceCurrent(
        inspect(offer.replace('</main>', '<p>Only for registered members.</p></main>'), source),
        section,
      ),
    ).toBe(false)
    expect(
      sourceCurrent(
        inspect(offer.replace(`<p>${fee}</p>`, `<h2>Other product</h2><p>${fee}</p>`), source),
        section,
      ),
    ).toBe(false)
  })

  it('keeps an offer current when the editor combines its paragraphs without changing the terms', () => {
    const section = proposal()
    const combined = (s: string) => inspect(`<main><h1>Trial pack</h1><p>${s}</p></main>`, source)
    expect(sourceCurrent(combined(`${terms} <em>${fee}</em>`), section)).toBe(true)
    expect(sourceCurrent(combined(`${terms} Delivery costs HK$60.`), section)).toBe(false)
    expect(sourceCurrent(combined(`${fee} ${terms}`), section)).toBe(false)
  })

  it('reuses a local CTA, and detects a removed or relabelled CTA before approval', () => {
    const section = proposal(placed(cta))
    expect(section).toMatchObject({
      linkLabel: draft.linkLabel,
      reuseLink: true,
    })
    expect(sectionHtml(section, draft, source)).toBe(answer)
    expect(placementCurrent(inspect(placed(cta)), section, source)).toBe(true)
    expect(placementCurrent(inspect(landing), section, source)).toBe(false)
    expect(placementCurrent(inspect(placed(cta.replace(draft.linkLabel, 'Details'))), section, source)).toBe(
      false,
    )
    expect(placementCurrent(inspect(placed(cta)), proposal(), source)).toBe(false)
  })

  it('keeps the section local to an enquiry and leaves unrelated fee terms behind', () => {
    const intent = 'How do I request a quote for a workshop?'
    const home = inspect(
      '<h1>Ceramics</h1><h2>Workshop enquiries</h2><p>Request a quote.</p>',
      target,
      intent,
    )
    const enquiry = inspect(
      '<h1>Workshop quote</h1><p>Request a quote by email for your group.</p><h2>Gift shop</h2><p>Delivery costs vary.</p>',
      target + 'enquiry',
      intent,
    )
    expect(createSection(home, enquiry, intent)).toEqual({
      placement: { heading: 'Workshop enquiries' },
      passages: ['Request a quote by email for your group.'],
      linkLabel: 'Workshop quote',
      reuseLink: false,
    })
  })

  it.each([
    'Delivery fees vary by area.',
    'Delivery is calculated at checkout.',
    'Delivery costs HK$40. Delivery costs HK$80.',
    '',
  ])('flags uncertain or missing fresh-food fees (%s)', (extra) => {
    expect(proposal(landing, offer.replace(fee, extra)).warning).toBe('terms')
  })

  it('recognizes stated free delivery and handles an unrelated or ambiguous source', () => {
    expect(proposal(landing, offer.replace(fee, 'Standard delivery is free.')).warning).toBeUndefined()
    expect(
      createSection(
        inspect(landing),
        inspect('<h1>About</h1><p>Our company began in Hong Kong.</p>', source),
        question,
      ),
    ).toBeNull()
    expect(
      createSection(
        inspect(landing),
        inspect(
          `<h1>Choose</h1><h2>Trial pack A</h2><p>${terms}</p><h2>Trial pack B</h2><p>${terms}</p>`,
          source,
        ),
        question,
      ),
    ).toBeNull()
  })
})

describe('editing the label of an existing offer link', () => {
  const generic = (label = 'Learn more') => `<a class="cta" data-track="trial" href="/trial-pack"><span>${label}</span><svg aria-hidden="true"></svg></a>`

  it.each(['Learn more', '按此', '了解更多'])('renames %s without duplicating a published answer or rewriting its anchor markup', (label) => {
    const html = menu + placed(`<p>${terms}</p><p>${fee}</p>` + generic(label))
    const section = proposal(html)
    expect(section.linkEdit).toMatchObject({ oldLabel: label, existingAnswer: draft.answer, markupHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(initialSectionDraft(section, 'zh-HK').answer).toBe(draft.answer)
    expect(sectionHtml(section, draft, source)).toBe('')
    expect(placementCurrent(inspect(html), section, source)).toBe(true)
    expect(placementCurrent(inspect(html.replace(fee, 'Delivery costs HK$50.')), section, source)).toBe(false)
    expect(placementCurrent(inspect(html.replace(generic(label), generic('Details'))), section, source)).toBe(false)
    expect(placementCurrent(inspect(html.replace(generic(label), generic(label).replace('/trial-pack', '/other'))), section, source)).toBe(false)
    expect(sectionCheck(inspect(html.replace(generic(label), generic(draft.linkLabel))), section, draft, source)).toBe('found')
  })

  it('combines a new paragraph with a rename and detects a false publication that appended a second link', () => {
    const section = proposal(placed(generic()))
    expect(section.linkEdit?.oldLabel).toBe('Learn more')
    expect(section.linkEdit?.existingAnswer).toBeUndefined()
    expect(sectionHtml(section, draft, source)).toBe(answer)
    expect(sectionCheck(inspect(placed(answer + generic())), section, draft, source)).toBe('answerOnly')
    expect(sectionCheck(inspect(placed(answer + generic() + cta)), section, draft, source)).toBe('linkConflict')
    expect(sectionCheck(inspect(placed(answer + cta + cta)), section, draft, source)).toBe('linkConflict')
    expect(sectionCheck(inspect(placed(generic(draft.linkLabel))), section, draft, source)).toBe('linkOnly')
    expect(sectionCheck(inspect(placed(answer + generic(draft.linkLabel)) + `<footer>${generic()}</footer>`), section, draft, source)).toBe('found')
  })

  it('requires the original destination, attributes and nested markup on a label-only publication', () => {
    const section = proposal(placed(answer + generic()))
    const published = generic(draft.linkLabel)
    const check = (link: string) => sectionCheck(inspect(placed(answer + link)), section, draft, source)
    expect(check(published.replace('data-track="trial"', 'data-track="other"'))).toBe('linkConflict')
    expect(check(published.replace('<span>', '<strong>').replace('</span>', '</strong>'))).toBe('linkConflict')
    expect(check(published.replace('/trial-pack', '/another-pack'))).toBe('answerOnly')
    expect(check(published.replace('/trial-pack', source).replace('class="cta" data-track="trial"', 'data-track="trial" class="cta"'))).toBe('found')
    const refresh = (link: string) => replacementProposal(inspect(placed(answer + link)), section, source, [terms, fee], draft.linkLabel)
    expect(refresh('')).toBe('ambiguousLink')
    expect(refresh(generic('Another CTA'))).toBe('ambiguousLink')
    expect(refresh(generic(draft.linkLabel))).toMatchObject({ reuseLink: true, linkLabel: draft.linkLabel })
    expect(check(cta)).toBe('linkConflict')
    expect(check(published.replace(`<span>${draft.linkLabel}</span>`, `<span></span>${draft.linkLabel}`))).toBe('linkConflict')
  })

  it('prints a text-only example with escaped label and destination values', () => {
    expect(linkLabelExample('https://food.example/?a=1&b=2', '<view "trial">')).toBe(
      '<a href="https://food.example/?a=1&amp;b=2" class="cta"><span>&lt;view &quot;trial&quot;&gt;</span></a>',
    )
  })

  it('asks for reinspection when generic links are ambiguous or have no visible text', () => {
    for (const links of [generic() + cta, generic() + generic('Details'), '<a href="/trial-pack" aria-label="Learn more"><svg/></a>']) {
      expect(planSection(inspect(placed(links)), inspect(offer, source), question)).toBe('ambiguousLink')
      expect(replacementProposal(inspect(placed(links)), proposal(), source, [terms, fee], 'Trial pack')).toBe('ambiguousLink')
    }
    expect(proposal(placed(`<nav>${generic()}</nav><span hidden>${generic()}</span>`)).linkEdit).toBeUndefined()
  })

  it('replans the label from the live heading when the offer changes and keeps legacy approval checks intact', () => {
    const page = inspect(placed(answer + generic('Details')))
    const updated = replacementProposal(page, proposal(), source, [terms, 'Delivery costs HK$65.'], 'Trial pack')
    expect(updated).toMatchObject({ linkEdit: { oldLabel: 'Details' }, linkLabel: 'Trial pack' })
    expect(sectionCheck(inspect(placed(answer + cta + generic())), proposal(), draft, source)).toBe('found')
  })
})

describe('published section checks', () => {
  it.each([
    [placed(answer + cta), 'found'],
    [placed(`<p>${terms}</p><p>${fee}</p>` + cta), 'found'],
    [placed(answer), 'answerOnly'],
    [placed(cta), 'linkOnly'],
    [landing, 'missing'],
    [placed(answer) + `<section><h2>Elsewhere</h2>${cta}</section>`, 'answerOnly'],
    [placed(cta) + answer, 'linkOnly'],
    [placed(`${answer}<a href="/elsewhere">${draft.linkLabel}</a>`), 'answerOnly'],
    [placed(`${answer}<a href="/trial-pack">Another label</a>`), 'answerOnly'],
    [placed(`<div hidden>${answer}</div><nav>${cta}</nav>`), 'missing'],
    [placed(`<p>${draft.answer} The terms have changed.</p>${cta}`), 'linkOnly'],
    [placed(answer + cta).replace('id="get-started"', 'id="changed"'), 'placementMissing'],
  ] as const)(
    'recognizes only the approved answer and destination under the saved heading (%#)',
    (html, status) => {
      expect(sectionCheck(inspect(html), proposal(), draft, source)).toBe(status)
    },
  )

  it('recognizes the exact answer when a CMS places the approved CTA at the end of its paragraph', () => {
    const section = proposal()
    const check = (html: string) => sectionCheck(inspect(placed(html)), section, draft, source)
    expect(check(`<p>${draft.answer} ${cta}</p>`)).toBe('found')
    expect(check(`<p>${terms}</p><p>${fee} ${cta}</p>`)).toBe('found')
    expect(check(`<p>${draft.answer} Members only. ${cta}</p>`)).toBe('linkOnly')
    expect(check(`<p>${draft.answer} ${cta} Members only.</p>`)).toBe('linkOnly')
    expect(check(`<p>${draft.answer} ${draft.linkLabel}</p>${cta}`)).toBe('linkOnly')
    const generic = '<a href="/trial-pack">Learn more</a>'
    const plan = proposal(placed(`<p>${draft.answer} ${generic}</p>`))
    expect(plan.linkEdit?.existingAnswer).toBe(draft.answer)
    expect(sectionHtml(plan, draft, source)).toBe('')
  })

  it.each(['nav', 'footer', 'div hidden'])('invalidates a saved placement when an earlier %s element takes its HTML id', (tag) => {
    const duplicate = `<${tag} id="get-started">Jump to this section</${tag.split(' ')[0]}>`
    const published = inspect(duplicate + placed(answer + cta))
    expect(sectionCheck(published, proposal(), draft, source)).toBe('placementMissing')
  })

  it('detects a second visible copy outside the approved heading, including when the correction extends the original answer', () => {
    const revised = {
      ...draft,
      answer: `${draft.answer} Members must register.`,
    }
    const corrected = placed(`<p>${revised.answer}</p>${cta}`)
    const verify = (page: string) => sectionCheck(inspect(page), proposal(), revised, source, draft.answer)
    expect(verify(corrected)).toBe('found')
    expect(verify(corrected + `<aside><h2>Offer details</h2><p>${terms}</p><p>${fee}</p></aside>`)).toBe(
      'oldAnswerPresent',
    )
    expect(verify(corrected + `<footer>${answer}</footer>`)).toBe('oldAnswerPresent')
    expect(
      verify(corrected + `<dialog>${answer}</dialog><footer aria-hidden="true">${answer}</footer>`),
    ).toBe('found')
    expect(verify(corrected + `<template>${answer}</template>`)).toBe('found')
  })

  it.each(['li', 'div'])('keeps the parent order CTA outside the four headed %s cards', (tag) => {
    const headings = ['AI 獸醫諮詢', '度身訂製餐單', '定期自動送貨', '冷鏈送貨']
    const home = (cardAnswer: string, url: string, sectionAnswer = '') => `<section>
      <div><p>如何訂購</p><h2 id="howH">訂購鮮食簡單方便</h2></div>
      <${tag === 'li' ? 'ol' : 'div'}>${headings.map((heading, index) => `<${tag}><div><span>${index + 1}</span></div><div><h3>${heading}</h3><p>步驟說明。</p>${index === 3 ? cardAnswer : ''}</div></${tag}>`).join('')}</${tag === 'li' ? 'ol' : 'div'}>
      <div>${sectionAnswer}<a href="${url}">立即免費試食</a></div></section>`
    const intent = '如何訂購鮮食試食套餐？ trial pack'
    const section = createSection(inspect(home('', '#dga-plan')), inspect(offer, source), intent)!
    expect(section.placement).toEqual({
      heading: '訂購鮮食簡單方便',
      elementId: 'howH',
    })
    expect(section.reuseLink).toBe(false)
    const posted = { ...draft, linkLabel: '立即免費試食' }
    expect(sectionCheck(inspect(home(answer, source)), section, posted, source)).toBe('linkOnly')
    expect(sectionCheck(inspect(home('', source, answer)), section, posted, source)).toBe('found')
  })

  it('fails closed for duplicated headings or IDs, and ignores an unrelated identical heading with a different ID', () => {
    const section = proposal()
    const second = '<section id="get-started"><h2>Start your trial</h2></section>'
    expect(sectionCheck(inspect(placed(answer + cta) + second), section, draft, source)).toBe(
      'placementMissing',
    )
    expect(
      sectionCheck(
        inspect(placed(answer + cta) + second.replace('get-started', 'other')),
        section,
        draft,
        source,
      ),
    ).toBe('found')
    const withoutId: SectionProposal = {
      ...section,
      placement: { heading: section.placement.heading },
    }
    expect(sectionCheck(inspect(placed(answer + cta) + second), withoutId, draft, source)).toBe(
      'placementMissing',
    )
  })

  it('checks the browser-resolved destination of legacy links when an editor specifies a document base', () => {
    const finding = { kind: 'link' as const, before: '', suggested: draft.linkLabel }
    const base = '<head><base href="https://food.example/shop/"></head>'
    const live = (href: string) => inspect(base + placed(`<a href="${href}">${draft.linkLabel}</a>`))
    expect(matchesChange(live('trial-pack'), finding, draft.linkLabel, source)).toBe(false)
    expect(matchesChange(live('../trial-pack'), finding, draft.linkLabel, source)).toBe(true)
    expect(comparePages(live('trial-pack'), inspect(offer, source)).findings).toContainEqual(
      expect.objectContaining({ kind: 'link' }),
    )
  })

  it('preserves legacy single-field findings and HTML handoffs', () => {
    const page = inspect(landing),
      facts = inspect(offer, source)
    const old = comparePages(page, facts).findings.find((f) => f.kind === 'link')!
    expect(handoff(old, draft.linkLabel, source)).toContain(`<a href="${source}">`)
    expect(matchesChange(inspect(placed(cta)), old, draft.linkLabel, source)).toBe(true)
  })
})

describe('editable handoff', () => {
  it.each(['en', 'zh-HK'])(
    'writes the published Dogalicious terms in %s, preserving the SF fee and separate welcome credit',
    (locale) => {
      const faq =
        '是的。每戶首份試食套餐免費，你只需支付 HK$40 順豐冷鏈運費。每戶限一份免費。你將獲得價值 $100 的迎新 DogaPoints。'
      const intent = `${question} 試食 試用 首次 trial sample`
      const exact = `<h1>免費試食 Dogalicious 鮮食</h1><p>只需支付 $40 運費 · 每戶首份免費 · 順豐冷鏈配送</p><h2>為你的毛孩揀選寵物鮮食試食套餐</h2><p>5 包 50g 鮮食</p><h2>寵物鮮食試食 — 常見問題</h2><details><summary>寵物鮮食試食真的免費嗎？</summary><p>${faq}</p></details>`
      const section = createSection(inspect(landing), inspect(exact, source, intent), intent)!
      expect(section.passages).toEqual([faq])
      expect(section.warning).toBeUndefined()
      const initial = initialSectionDraft(section, locale)
      expect(initial.answer).toContain(
        locale === 'en'
          ? 'one per household. SF Express cold-chain delivery costs HK$40.'
          : '每戶首份試食套餐免費，順豐冷鏈運費 HK$40。',
      )
      expect(initial.answer).toContain('$100')
      expect(initial.answer).toContain('DogaPoints')
      expect(validSectionWording(section, initial.answer)).toBe(true)
      expect(
        validSectionWording(section, initial.answer.replace(/SF Express cold-chain |順豐冷鏈/g, '')),
      ).toBe(false)
    },
  )

  it('retains every unrecognised term, including negatives and later-pack charges', () => {
    for (const line of [
      terms.replace('is free', 'is not free'),
      terms.replace('first', 'second'),
      `${terms} Islands are excluded.`,
    ]) {
      const section = { ...proposal(), passages: [line, fee] }
      expect(initialSectionDraft(section, 'zh-HK').answer).toBe(`${line} ${fee}`)
    }
  })

  it('does not suppress other missing facts when the first-ranked one is covered', () => {
    const page = inspect('<h1>Your trial</h1><p>Your trial pack comes in a box.</p>')
    const offered = inspect(
      '<h1>Your trial</h1><p>Your trial pack comes in a box.</p><p>Trial delivery costs HK$40.</p>',
      source,
    )
    expect(comparePages(page, offered).findings).toContainEqual(
      expect.objectContaining({
        kind: 'content',
        suggested: 'Trial delivery costs HK$40.',
      }),
    )
  })

  it('escapes owner-provided wording, the link label and the source attribute', () => {
    expect(
      sectionHtml(proposal(), { answer: '<script> & "', linkLabel: 'A & B' }, source + '?q="a"&b=1'),
    ).toBe(
      `<p>&lt;script&gt; &amp; &quot;</p>\n<p><a href="${source}?q=&quot;a&quot;&amp;b=1">A &amp; B</a></p>`,
    )
  })

  it.each([
    ['Membership is required.', 'Membership is optional.', 'Membership is mandatory.'],
    ['Registration is optional.', 'Registration is required.', 'Registration is not required.'],
    ['Members only.', 'Members and non-members welcome.', 'Only for members.'],
    ['必須登記。', '無須登記。', '需要登記。'],
    ['Registration is required.', 'Registration is optional.', '必須登記。'],
    ['Membership is optional.', 'Membership is required.', '無須成為會員。'],
    ['只限已登記會員。', '已登記及未登記會員均可。', '只限已登記會員。'],
  ])('preserves the membership condition in %s', (condition, reversed, equivalent) => {
    const section = { ...proposal(), passages: [terms, condition, fee] }
    expect(validSectionWording(section, `${terms} ${reversed} ${fee}`)).toBe(false)
    expect(validSectionWording(section, `${equivalent} ${terms} ${fee}`)).toBe(true)
  })

  it.each([
    ['A minimum order of 2 boxes earns 3 points.', 'A minimum order of 3 boxes earns 2 points.', 'A minimum order of two boxes earns three points.'],
    ['最少訂購2盒可獲3分。', '最少訂購3盒可獲2分。', '最少訂購兩盒可獲三分。'],
    ['The deposit is HK$100. The balance is HK$200.', 'The deposit is HK$200. The balance is HK$100.', 'The balance is HK$200. The deposit is HK$100.'],
    ['Allow 2 days for collection. Keep for 3 days.', 'Allow 3 days for collection. Keep for 2 days.', 'Keep for 3 days. Allow two days for collection.'],
  ])('keeps each quantity with its published condition in %s', (published, swapped, equivalent) => {
    const section = { ...proposal(), passages: [published, fee] }
    expect(validSectionWording(section, `${swapped} ${fee}`)).toBe(false)
    expect(validSectionWording(section, `${fee} ${equivalent}`)).toBe(true)
  })

  it('preserves the full heading and condition from inspected offer subsections during approval', () => {
    const facts = offer.replace('</main>', '<h2>Eligibility</h2><p>Hong Kong residents only.</p><h3>Age</h3><p>18 or older.</p></main>')
    const section = proposal(landing, facts)
    const residency = 'Eligibility: Hong Kong residents only.'
    const age = 'Age: 18 or older.'
    expect(section.passages).toEqual([terms, fee, residency, age])
    const approved = initialSectionDraft(section, 'en').answer
    expect(validSectionWording(section, `${age} ${terms} ${residency} ${fee}`)).toBe(true)
    for (const altered of [
      approved.replace(residency, ''),
      approved.replace('Hong Kong', 'Kowloon'),
      approved.replace('Eligibility:', 'Example:'),
      approved.replace('Eligibility:', 'Ineligibility:'),
      approved.replace('18 or older', '18 or younger'),
    ]) expect(validSectionWording(section, altered)).toBe(false)

    const multiParagraph = proposal(landing, facts.replace('<h3>Age</h3>', '<p>Proof of address applies.</p><h3>Age</h3>'))
    const grouped = initialSectionDraft(multiParagraph, 'en').answer
    expect(validSectionWording(multiParagraph, grouped.replace('Proof of address applies.', ''))).toBe(false)

    const unpunctuated = proposal(landing, facts.replace('residents only.', 'residents only'))
    const reformat = `${fee} Eligibility: Hong Kong residents only ${age} ${terms}`
    expect(validSectionWording(unpunctuated, reformat)).toBe(true)
    expect(validSectionWording(unpunctuated, reformat.replace('only', 'only on weekdays'))).toBe(false)
  })

  it('accepts an equivalent bilingual wording and catches missing eligibility, amounts and unconfirmed terms', () => {
    const section = proposal()
    expect(validSectionWording(section, draft.answer)).toBe(true)
    expect(validSectionWording(section, '每戶首包試食免費，運費 HK$40。')).toBe(true)
    for (const changed of [
      terms,
      `${terms} Delivery is free.`,
      `The first pack is free. ${fee}`,
      draft.answer.replace('HK$40', 'US$40'),
      draft.answer.replace('HK$40', 'HK$400'),
    ]) {
      expect(validSectionWording(section, changed)).toBe(false)
    }
    expect(validSectionWording({ ...section, warning: 'terms' }, draft.answer)).toBe(false)
  })
})
