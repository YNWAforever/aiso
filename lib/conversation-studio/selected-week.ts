import { weeklyFollowupFocus, type WeeklyFocus } from './weekly-view'

/** Explicitly selecting a report allows questions about its saved facts. Ordinary chat keeps its existing routing. */
export function selectedWeekFocus(prompt: string): WeeklyFocus | 'summary' | null {
  const implicit = weeklyFollowupFocus(prompt)
  if (implicit) return implicit
  const text = prompt.normalize('NFKC').toLowerCase().trim().replace(/[?!.。]+$/u, '').trim()
  if (/^(?:what changed|how did (?:our |the )?(?:answers|mentions) change|which (?:answers|mentions) (?:did we gain or lose|changed))(?: (?:that|this) week)?$/u.test(text) || /^(?:嗰週|這週|該週)?(?:有咩變化|有什麼變化|邊啲答案有變|哪些提及有變化)$/u.test(text)) return 'changes'
  if (text === 'based on saved pulse observations, what changed this week' || text === '根據已保存的 pulse 觀察,本週有甚麼改變') return 'summary'
  if (/^(?:which|what) (?:buying |customer )?question (?:was lost|did we lose)$/u.test(text) || /^(?:邊條|哪個)(?:購買|客戶)?問題(?:失去品牌提及|不再提及品牌)$/u.test(text)) return 'lost'
  if (/^(?:which|what) (?:buying |customer )?question (?:was gained|did we gain)$/u.test(text) || /^(?:邊條|哪個)(?:購買|客戶)?問題(?:新增品牌提及|開始提及品牌)$/u.test(text)) return 'gained'
  if (/^(?:which|what) (?:buying |customer )?question (?:was affected|was (?:the )?example)$/u.test(text) || /^(?:邊條|哪個)(?:購買|客戶)?問題(?:受影響|有變化)$/u.test(text)) return 'question'
  if (/^(?:(?:what|which) (?:action|step) (?:should|could) (?:we|i) take(?: next)?|how (?:can|should) (?:we|i) (?:improve|respond)(?: to (?:this|that))?)$/u.test(text) || /^(?:我哋|我們|我)?(?:可以|應該)(?:點|如何)(?:改善|跟進)$/u.test(text)) return 'action'
  if (/^(?:(?:show|summari[sz]e|compare)(?: me)? (?:the |our |this week.s |that week.s )?(?:weekly )?(?:figures|numbers|mentions|mention rate|results)|(?:what (?:was|were)|how (?:high|low) was) (?:our |the )?(?:mention rate|share of voice|weekly figures|weekly results)|how many (?:answers|queries|mentions) (?:were (?:recorded|there)|mentioned (?:us|the brand)))(?: (?:for |in )?(?:that|this) week)?$/u.test(text) || /^(?:嗰週|這週|該週|當週)?(?:嘅|的)?(?:提及率|品牌提及次數|提及次數|查詢數量|數字)(?:係幾多|是多少|有多少|有幾多)?$/u.test(text)) return 'figures'
  return null
}
