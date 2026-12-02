import type {IndustryCode} from '@/lib/types'
export const INDUSTRY_CODES:readonly IndustryCode[]=['finance','medical','legal','technology','retail_ecommerce','travel_hospitality','education','real_estate','manufacturing','media_entertainment','energy_utilities','general_b2b','general_b2c']
const legacy:Record<string,IndustryCode>={'Marketing & Advertising':'general_b2b',Technology:'technology','Finance & Banking':'finance',Healthcare:'medical','Retail & E-commerce':'retail_ecommerce','Real Estate':'real_estate',Education:'education',Other:'general_b2c'}
export function readIndustry(value: unknown): IndustryCode | null {
  if (typeof value !== 'string') return null
  return INDUSTRY_CODES.find(code => code === value) ?? (Object.hasOwn(legacy, value) ? legacy[value]! : null)
}

const labels:Record<IndustryCode,readonly [string,string]>={"finance":["Finance & Banking","金融及銀行"],"medical":["Healthcare","醫療保健"],"legal":["Legal","法律"],"technology":["Technology","科技"],"retail_ecommerce":["Retail & E-commerce","零售及電商"],"travel_hospitality":["Travel & Hospitality","旅遊及酒店"],"education":["Education","教育"],"real_estate":["Real Estate","地產"],"manufacturing":["Manufacturing","製造業"],"media_entertainment":["Media & Entertainment","媒體及娛樂"],"energy_utilities":["Energy & Utilities","能源及公用事業"],"general_b2b":["General B2B","一般 B2B"],"general_b2c":["General B2C","一般 B2C"]}
export function industryLabel(value:string|null,lang:string):string {const code=readIndustry(value);return code?labels[code][lang==='zh-HK'?1:0]:lang==='zh-HK'?'行業未確認':'Industry unconfirmed'}
