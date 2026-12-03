export type OfferTermsComparison = { before: string; changed: string; after: string }

// Keep amounts, full words and individual Han characters intact when locating the change.
// Every token retains its original spelling, punctuation and whitespace for the evidence view.
function tokens(line: string): string[] {
  return (
    line.match(
      /(?:(?:HK|US|CA|AU|NZ|S)?\$|HKD|USD|GBP|CNY|EUR|港幣|港元|人民幣|[¥€£])\s*[\d,]+(?:\.\d+)?|\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}\p{M}])+|\s+|[^\s]/giu,
    ) ?? []
  )
}

export function compareOfferTerms(
  previous: string,
  latest: string,
): [OfferTermsComparison, OfferTermsComparison] {
  const oldTokens = tokens(previous)
  const newTokens = tokens(latest)
  const length = Math.min(oldTokens.length, newTokens.length)
  let prefix = 0
  while (prefix < length && oldTokens[prefix] === newTokens[prefix]) prefix++
  let suffix = 0
  while (suffix < length - prefix && oldTokens.at(-1 - suffix) === newTokens.at(-1 - suffix)) suffix++
  const parts = (words: string[]): OfferTermsComparison => ({
    before: words.slice(0, prefix).join(''),
    changed: words.slice(prefix, words.length - suffix).join(''),
    after: words.slice(words.length - suffix).join(''),
  })
  return [parts(oldTokens), parts(newTokens)]
}
