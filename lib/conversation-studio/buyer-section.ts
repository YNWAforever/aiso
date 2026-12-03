export type OfferChoice = { url: string; label: string }
export type Placement = { heading: string; elementId?: string }
export type SectionProposal = {
  placement: Placement
  passages: string[]
  linkLabel: string
  reuseLink: boolean
  existingAnswer?: string
  linkEdit?: { oldLabel: string; markupHash: string; existingAnswer?: string }
  warning?: 'terms'
}
export type SectionDraft = { answer: string; linkLabel: string }
export type SectionCheck =
  'found' | 'answerOnly' | 'linkOnly' | 'missing' | 'placementMissing' | 'oldAnswerPresent' | 'linkConflict'
export type OfferReview =
  { state: 'current' | 'unavailable' | 'unresolved' } | { state: 'changed'; passages: string[] }

const escapeHtml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

/** Illustrative markup for a text-only rename. Site HTML is never copied into the example. */
export function linkLabelExample(source: string, label: string): string {
  return `<a href="${escapeHtml(source)}" class="cta"><span>${escapeHtml(label)}</span></a>`
}

export function publishedAnswer(proposal: SectionProposal) {
  return proposal.existingAnswer ?? proposal.linkEdit?.existingAnswer
}

export function insertionPlacementChanged(proposal: SectionProposal | undefined, check: SectionCheck | 'unavailable' | null) {
  return Boolean(proposal?.existingAnswer && (check === 'linkOnly' || check === 'missing' || check === 'placementMissing'))
}

export function sectionLocationKey(proposal: SectionProposal, replacement: boolean) {
  if (publishedAnswer(proposal)) return proposal.linkEdit ? 'linkEdit.location' : 'linkEdit.insertLocation'
  return replacement ? 'offerReview.replaceInCms' : 'section.placement'
}

/** Only include markup the owner needs to insert. */
export function sectionHtml(proposal: SectionProposal, draft: SectionDraft, source: string): string {
  const answer = `<p>${escapeHtml(draft.answer)}</p>`
  const link = `<a href="${escapeHtml(source)}">${escapeHtml(draft.linkLabel)}</a>`
  if (publishedAnswer(proposal)) return proposal.linkEdit || proposal.reuseLink ? '' : link
  if (proposal.reuseLink || proposal.linkEdit) return answer
  return `${answer}\n<p>${link}</p>`
}

const normalized = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
export function descriptiveLinkLabel(label: string): boolean {
  const words = normalized(label).replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '')
  return (
    words.length > 0 &&
    !/^(?:click here|here|more|read more|learn more|find out more|view details|details|more info(?:rmation)?|按此|點此|點擊這裡|詳情|詳細資料|更多|了解更多|查看更多|查看詳情|按此了解更多)$/i.test(words)
  )
}

const delivery = /deliver(?:y|ies)|shipping|postage|courier|freight|運費|送貨|配送|郵費|運送/i
const free = /\bfree\b|at no (?:cost|charge)|免費|免收費/i
const freeDelivery =
  /\bfree (?:standard )?(?:delivery|shipping|postage)\b|\b(?:shipping|delivery|postage) (?:is |are )?(?:free|complimentary)\b|免(?:收)?(?:運費|郵費)|免(?:費)?(?:送貨|配送)|(?:送貨|配送)免費/i
const currencies =
  /(?:hk\s*\$|hkd|港幣|港元|usd|us\s*\$|sgd|s\$|aud|a\$|cad|c\$|gbp|£|eur|€|rmb|cny|人民幣|\$)\s*\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:港元|港幣|美元|元|hkd|usd|sgd|gbp|eur|cny)/gi

function money(text: string): string[] {
  return [...normalized(text).matchAll(currencies)].map(([raw]) => {
    const value = Number(raw.match(/[\d,]+(?:\.\d+)?/)![0].replaceAll(',', ''))
    const unit = raw.replace(/[\d,.\s]/g, '')
    const currency = /^(?:hk\$|hkd|港元|港幣)$/.test(unit)
      ? 'hkd'
      : /^(?:usd|us\$|美元)$/.test(unit)
        ? 'usd'
        : unit
    return `${currency} ${value}`
  })
}

const membership = /\b(?:member(?:ship)?s?|subscribers?|registration|registered)\b|會員|登記|註冊|訂閱/i

// Qualifiers which materially change an offer. Each family supports the English and HK Chinese wording.
const qualifiers = [
  free,
  /\b(?:first|initial|new customers?|new members?)\b|首次|第一次|首[單次購盒包份]|新客|每戶(?:只限|限|僅限)?一次/i,
  /\b(?:households?|famil(?:y|ies))\b|每戶|每個家庭|同一家庭|一戶|每家庭/i,
  /\bper (?:customer|person)|one (?:per|each) person|每人|每位客戶/i,
  membership,
  /\b(?:minimum|min\.|at least)\b|最低|至少|最少|滿額/i,
  /\b(?:up to|maximum|at most)\b|最多|上限/i,
  /\b(?:advance|prior|pre[- ]?book)\b|預先|提前|事先/i,
  /\b(?:subject to availability|while (?:supplies|stocks?) last)\b|售完即止|額滿即止|視乎供應/i,
  /\b(?:non[- ]?refundable|no refunds?)\b|不設退款|不可退款|不獲退款/i,
  /\b(?:sf express|sf cold[- ]chain)\b|順豐/i,
  /cold[- ]chain|冷鏈/i,
  /welcome (?:points|credit|reward)|welcome [a-z]+points|迎新/i,
]
const conditional =
  /\b(?:unless|except|excluding|only if|provided that|depending on)\b|除非|除外|不適用|不包括|僅適用|只適用/i
const shippingClause = (s: string) =>
  normalized(s)
    .split(
      /[。；;!?！？\n]|\.(?=\s|$)|,(?!\d{3})|\b(?:and|but|plus)\s+(?=(?:delivery|shipping|postage|courier)\b)/,
    )
    .filter((part) => delivery.test(part))
const quantities: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  一: '1',
  二: '2',
  兩: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
  十: '10',
}
function normalizeQuantityWords(text: string): string {
  return text.replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b|[一二兩三四五六七八九十](?=[份盒包件人戶個天日週次分])/g,
    (word) => quantities[word],
  )
}

function quantitiesIn(text: string): string[] {
  const quantitiesOnly = text.replace(currencies, '').replace(
    /((?:first|initial) (?:trial|sample) (?:pack|box|bundle)(?: is)? free)[ ,]+(?:per|for each) (?:household|family)/g,
    '$1 one per household',
  ).replace(/(?:每戶|每個家庭)(?:只限|限|僅限)?首(?:包|份|盒)/g, '每戶1包')
  return normalizeQuantityWords(quantitiesOnly).match(/\d+(?:[.,]\d+)?/g) ?? []
}
const sameSet = (a: string[], b: string[]) =>
  a.every((value) => b.includes(value)) && b.every((value) => a.includes(value))

/** A missing or equivocal delivery charge must be clarified on the source before approval. */
export function unclearSectionTerms(passages: string[]): boolean {
  const text = passages.join(' ')
  const charges = passages.flatMap(shippingClause)
  const promisesDelivery =
    delivery.test(text) || (free.test(text) && /trial pack|sample pack|試食包|試用裝/i.test(text))
  if (!promisesDelivery) return false
  const fees = new Set(charges.flatMap(money))
  const noCharge = charges.some((line) => freeDelivery.test(line))
  const equivocal = charges.some((line) =>
    /\b(?:var(?:y|ies|iable)|may (?:apply|vary)|from|starting at|calculated at checkout|to be confirmed|depending on)\b|另議|有待確認|因.{1,8}而異|視乎|起跳|結帳時(?:計算|確認)/i.test(
      line,
    ),
  )
  return (
    equivocal ||
    fees.size > 1 ||
    (noCharge && fees.size > 0 && ![...fees].every((fee) => fee.endsWith(' 0'))) ||
    (!noCharge && fees.size === 0)
  )
}

/** Start in the selected language only when every source clause matches the supported offer.
 * Unknown conditions stay verbatim in source order so an editor can review the complete wording. */
export function initialSectionDraft(proposal: SectionProposal, locale: string): SectionDraft {
  const existing = publishedAnswer(proposal)
  if (existing) return { answer: existing, linkLabel: proposal.linkLabel }
  const fallback = {
    answer: proposal.passages.join(' '),
    linkLabel: proposal.linkLabel,
  }
  if (proposal.warning || (locale !== 'en' && locale !== 'zh-HK')) return fallback
  const clauses = fallback.answer
    .normalize('NFKC')
    .split(/[。;；!?！？·]|\.(?=\s|$)|,(?!\d{3})/)
    .map((s) => s.trim())
    .filter(Boolean)
  let firstPack = false
  let perHousehold = false
  let coldChain = false
  let price: string | undefined
  let benefit: { value: string; name: string } | undefined
  for (const clause of clauses) {
    if (/^(?:是的|yes)$/i.test(clause)) continue
    if (/^(?:(?:the|your) )?first (?:trial|sample) (?:pack|box|bundle) is free$/i.test(clause)) {
      firstPack = true
      continue
    }
    if (/^one (?:per|for each) (?:household|family)$/i.test(clause) || /^每戶限一份免費$/.test(clause)) {
      perHousehold = true
      continue
    }
    if (
      /^(?:(?:the|your) )?first (?:trial|sample) (?:pack|box|bundle) is free (?:per|for each) (?:household|family)$/i.test(
        clause,
      ) ||
      /^(?:每戶|每個家庭)首(?:份|包|盒)(?:試食(?:包|套餐)?)?免費$/.test(clause)
    ) {
      firstPack = true
      perHousehold = true
      continue
    }
    const delivery =
      /^(?:delivery|shipping|postage)(?: costs?| fees?| charge)?(?: is| of)?\s*:?\s*(HK\$|HKD)\s*(\d+(?:\.\d{1,2})?)$/i.exec(
        clause,
      ) ??
      /^(?:運費|送貨費|配送費)(?:為|是|收取)?\s*:?\s*(HK\$|HKD|港幣)\s*(\d+(?:\.\d{1,2})?)$/i.exec(clause) ??
      /^(?:你)?只需支付\s*(HK\$|HKD|港幣|\$)\s*(\d+(?:\.\d{1,2})?)\s*(順豐冷鏈)?運費$/i.exec(clause)
    if (delivery) {
      if (price !== undefined) return fallback
      price = `${delivery[1] === '$' ? '$' : 'HK$'}${delivery[2]}`
      coldChain ||= !!delivery[3]
      continue
    }
    if (/^順豐冷鏈配送$/.test(clause)) {
      coldChain = true
      continue
    }
    const welcome =
      /^(?:你將獲得|可獲)價值\s*((?:HK)?\$\s*\d+(?:\.\d{1,2})?)\s*的迎新\s*([A-Za-z][\w -]{0,40})$/i.exec(
        clause,
      )
    if (welcome && !benefit) {
      benefit = { value: welcome[1].replace(/\s/g, ''), name: welcome[2] }
      continue
    }
    return fallback
  }
  if (!firstPack || !perHousehold || !price) return fallback
  const answer =
    locale === 'en'
      ? `The first trial pack is free, one per household. ${coldChain ? 'SF Express cold-chain delivery' : 'Delivery'} costs ${price}.${benefit ? ` You also receive ${benefit.value} in welcome ${benefit.name}.` : ''}`
      : `每戶首份試食套餐免費，${coldChain ? '順豐冷鏈' : ''}運費 ${price}。${benefit ? `另送價值 ${benefit.value} 的迎新 ${benefit.name}。` : ''}`
  return { answer, linkLabel: proposal.linkLabel }
}

function membershipCondition(clause: string): string {
  // Normalize familiar equivalent phrasings. More detailed eligibility conditions stay verbatim.
  return clause
    .replace(/\bnot (?:required|mandatory|compulsory)\b/g, 'optional')
    .replace(/\b(?:mandatory|compulsory)\b/g, 'required')
    .replace(/\bonly for members\b/g, 'members only')
    .replace(/(?:不需要|不必|毋須|無需)(?=登記|註冊|成為會員)/g, '無須')
    .replace(/(?:必須|必需|需要)(?=登記|註冊|成為會員)/g, '必須')
    .replace(/^必須(?:登記|註冊)$/, 'registration is required')
    .replace(/^無須(?:登記|註冊)$/, 'registration is optional')
    .replace(/^必須成為會員$/, 'membership is required')
    .replace(/^無須成為會員$/, 'membership is optional')
}

function protectedConditions(text: string, multipleQuantities: boolean, multipleAmounts: boolean): string[] {
  return text.split(/[。；;!?！？]|\.(?=\s|$)/)
    .map((clause) => clause.trim())
    .filter((clause) =>
      membership.test(clause) ||
      (multipleQuantities && quantitiesIn(clause).length > 0) ||
      (multipleAmounts && money(clause).length > 0),
    )
    .map((clause) => normalizeQuantityWords(membershipCondition(clause))
      .replace(currencies, (amount) => money(amount)[0]))
}

/** Reject edits which drop known restrictions, change amounts or make an uncertain fee sound settled. */
export function validSectionWording(proposal: SectionProposal, answer: string): boolean {
  const original = normalized(proposal.passages.join(' '))
  const edited = normalized(answer)
  if (!original || !edited || proposal.warning || edited.length > 1200) return false
  if (original === edited) return true
  const amounts = money(original)
  const quantities = quantitiesIn(original)
  if (!sameSet(amounts, money(edited)) || !sameSet(quantities, quantitiesIn(edited))) return false
  // The same values can be assigned to different quantities, fees or benefits.
  const multipleQuantities = new Set(quantities).size > 1
  const multipleAmounts = new Set(amounts).size > 1
  // Inspection joins a material subheading and its body with ": ". A place or other condition
  // may have no recognisable numbers or qualifiers, so retain the complete labelled passage.
  const passages = proposal.passages.map(normalized)
  const labelledPassages = passages.filter((passage) => passage.includes(': '))
  const conditions = (text: string) => [
    ...protectedConditions(text, multipleQuantities, multipleAmounts),
    ...labelledPassages.filter((passage) => {
      const index = text.indexOf(passage)
      if (index < 0) return false
      const before = text.slice(0, index).trimEnd(), after = text.slice(index + passage.length).trimStart()
      // A CMS may join two unpunctuated passages. A partial heading or an extended condition is a different term.
      const starts = !before || /[.!?;。！？；]$/.test(before) || passages.some((p) => before.endsWith(p))
      const ends = !after || /[.!?;。！？；]$/.test(passage) || /^[.!?;。！？；]/.test(after) || passages.some((p) => after.startsWith(p))
      return starts && ends
    }),
  ]
  const editedConditions = conditions(edited)
  if (!sameSet(conditions(original), editedConditions)) {
    // The fixed translations are derived only from understood source clauses. Ignore any saved answer here.
    const sourceOnly: SectionProposal = {
      placement: proposal.placement, passages: proposal.passages, linkLabel: proposal.linkLabel, reuseLink: false,
    }
    const supportedTranslation = ['en', 'zh-HK'].some((locale) => {
      const translated = normalized(initialSectionDraft(sourceOnly, locale).answer)
      return sameSet(conditions(translated), editedConditions)
    })
    if (!supportedTranslation) return false
  }
  if (qualifiers.some((pattern) => pattern.test(original) !== pattern.test(edited))) return false
  if (
    delivery.test(original) !== delivery.test(edited) ||
    freeDelivery.test(original) !== freeDelivery.test(edited)
  )
    return false
  if (!sameSet(shippingClause(original).flatMap(money), shippingClause(edited).flatMap(money))) return false
  if (
    /\b(?:not|never) free\b|非免費|並非免費|不是免費/i.test(edited) !==
    /\b(?:not|never) free\b|非免費|並非免費|不是免費/i.test(original)
  )
    return false
  // Keep the actual exception, including its subject (e.g. the excluded district).
  return proposal.passages
    .flatMap((p) => normalized(p).split(/[。；;!?！？]|\.(?=\s|$)/))
    .filter((clause) => conditional.test(clause))
    .every((clause) => edited.includes(clause.trim()))
}
