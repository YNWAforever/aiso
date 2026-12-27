import {mkdirSync,writeFileSync} from 'node:fs'
import type {Browser} from '@playwright/test'
import {demoUrl,scenarios,sourceBuild,samplePages,type Locale} from './scenarios'

const style=`
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#e7edf3;font-family:"Segoe UI","Microsoft JhengHei",sans-serif;color:#152e48;font-size:10.3pt;line-height:1.4}
section{width:210mm;height:296mm;background:#fff;position:relative;break-after:page;padding:13mm 15mm 17mm;margin:0 auto 6mm}
section:last-child{break-after:auto}
header,footer,.title,.bar{display:flex;justify-content:space-between;align-items:center;gap:8px}
header{padding:0 0 3mm;border-bottom:2px solid #08665b;font-size:9.2pt;font-weight:700;letter-spacing:.08em;color:#085f55}
footer{position:absolute;bottom:8mm;left:15mm;right:15mm;border-top:1px solid #c4d4e0;padding-top:3mm;color:#486279;font-size:9pt}
h1{font-size:22pt;line-height:1.14;letter-spacing:-.02em;margin:5mm 0 2mm}
h2{font-size:13pt;margin:0;line-height:1.25}
h3{font-size:11pt;margin:6mm 0 2mm}
p{margin:1.3mm 0}
main{margin-top:4mm}
.eyebrow{color:#466077;font-size:9.5pt}
.title{justify-content:flex-start;margin-bottom:1mm}
.title b{background:#13324d;border-radius:4px;color:#fff;padding:3px 8px;font-size:10.5pt}
.title em{font-style:normal;margin-left:auto;font-size:9.5pt;font-weight:700;color:#006459}
article{min-height:74mm;display:flex;flex-direction:column;gap:.55mm;border-top:1px solid #c2d2de;padding:3mm 0}
article:first-child{border-top:0;padding-top:0}
ol{margin:1mm 0 1.8mm;padding-left:5mm}
li{padding-left:1mm;margin-bottom:.7mm}
li::marker{color:#00675d;font-weight:700}
.expected,.box{background:#edf7f4;color:#174f46;border-radius:5px;padding:2.1mm 3mm}
.expected{font-size:10pt;line-height:1.36}
.choice{display:flex;align-items:center;flex-wrap:wrap;gap:3.5mm;margin:2mm 0 0;font-weight:600;font-size:9.1pt}
.choice label{display:inline-flex;align-items:center;gap:1.3mm}
input{width:3.4mm;height:3.4mm;vertical-align:middle;accent-color:#04695f;margin:0}
.field{border-bottom:1px solid #8fa3b7;min-height:7mm;flex:1;min-width:10mm;color:#113c59;font-weight:400;outline-color:#04695f;overflow-wrap:anywhere}
.sheet .field{font-size:9.5pt}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin:5mm 0}
.stats div{background:#edf3f8;border-radius:5px;display:grid;padding:3mm}
.stats b{font-size:16pt;color:#075f55}
.box{padding:4mm;margin:4mm 0}
.intro main,.sign main,.ops main{font-size:11pt;line-height:1.52}
.intro li{margin-bottom:2.4mm}
.sign .bar,.ops .bar{margin:3mm 0;align-items:end}
.check{display:flex;gap:3mm;align-items:baseline;padding:2.8mm 0;border-bottom:1px solid #d9e2ea}
.check input{flex-shrink:0}
.sign .choice,.ops .choice{font-size:11pt}
.sign .field,.ops .field{min-height:8mm}
@media print{body{background:white}section{margin:0}}
`

const field='<div class="field" contenteditable="true"></div>'
const row=(name:string)=>'<div class="bar"><b>'+name+'</b>'+field+'</div>'
const choice=(name:string)=>'<label><input type="checkbox">'+name+'</label>'
const checklist=(list:string[])=>list.map(item=>'<label class="check"><input type="checkbox"><span>'+item+'</span></label>').join('')

export async function createWorkbook(browser:Browser,folder:string) {
  const pages:string[]=[]
  for (const lang of ['en','zh-HK'] as Locale[]) {
    const t=(en:string,zh:string)=>lang==='en'?en:zh
    function page(type:string,title:string,sub:string,body:string) {
      pages.push(`<section class="${type}" lang="${lang}"><header><span>AISO × FIMMICK AIP</span><span>SPRINT 30　/　${lang==='en'?'ENGLISH':'繁體中文（香港）'}</span></header>
        <h1>${title}</h1><p class="eyebrow">${sub}</p><main>${body}</main>
        <footer><span>${t('Local acceptance • Providers off','本機驗收 • 供應商已停用')}　/　${sourceBuild}</span><b>${String(pages.length+1).padStart(2,'0')}　/　15</b></footer></section>`)
    }
    page('intro',t('Weekly review acceptance','每週檢視驗收'),t('Facilitator guide and blank test record · 15 cases · Allow 45 to 60 minutes per language','主持指南及空白記錄 · 15 個情境 · 每種語言預留 45 至 60 分鐘'),`
      <div class="box"><b>${t('Start the local session','啟動本機測試')}</b>
        <p>${t('Run Start UAT.cmd from the prepared checkout. Keep the terminal open. After the ready message, open the following address in Chrome or Edge on the same computer.','在已備妥的專案內執行 Start UAT.cmd，保持終端機開啟。看到就緒訊息後，在同一部電腦用 Chrome 或 Edge 開啟下列網址。')}</p>
        <b>${demoUrl}#${lang}/01</b></div>
      <h3>${t('How to run a case','測試方法')}</h3><ol>
        <li>${t('Use one tab and one tester at a time. Choose the language. Each case opens under the named sample role. No login or external account is needed.','每次只用一個分頁，由一名測試員操作。選擇語言後，各情境會使用指定的範例角色，無需登入或外部帳戶。')}</li>
        <li>${t('Follow the numbered steps and compare the actual screen with the expected result. Switching cases starts a separate sample. Reload keeps the current sample. Reset sample restores its starting state.','依次操作，將畫面與預期結果比較。切換情境會載入另一份範例。重新載入頁面可保留目前狀態。「重設範例」會還原起始狀態。')}</li>
        <li>${t('Use Record result or write on this sheet. Give each failure or blocker an issue ID, evidence filename, owner and retest date. Never enter real customer information.','選擇「記錄結果」或填寫本表。每個失敗或受阻項目均須記錄問題編號、佐證檔名、負責人及重測日期。切勿輸入真實客戶資料。')}</li>
        <li>${t('Export before closing or changing computers. Sign each language separately. Blank boxes are untested. Hold if any required case is incomplete.','關閉或轉換電腦前請匯出結果，兩種語言須獨立簽核。空白項目代表未測試。必測項目尚未完成時請暫緩驗收。')}</li>
      </ol>
      <h3>${t('Harbour Bags · approved sample week','海港手袋 · 已批核的範例星期')}</h3>
      <div class="stats"><div><b>480 / 12,000</b>${t('Clicks / impressions','點擊 / 曝光')}</div>
      <div><b>1,200 / 36</b>${t('Sessions / conversions','工作階段 / 轉換')}</div>
      <div><b>18 / 30 = 60%</b>${t('Mentions / classified answers','提及品牌 / 可判讀答案')}</div>
      <div><b>12 + 2</b>${t('No mention + unknown','未提及 + 未能判讀')}</div></div>
      <p><b>HKD · ${t('Copy one URL per line for case 01','情境 01 請每行輸入一個網址')}</b></p><p>${samplePages.join('<br>')}</p>
      <p class="eyebrow">${t('The reporting period is the previous complete Monday to Sunday in UTC. Sample answer excerpts are in English in both interfaces.','報告期間為上一個完整星期一至星期日（UTC）。兩種介面的範例答案摘錄均為英文。')}</p>`)
    const sections=[t('Access and totals','權限及數字'),t('Evidence and decisions','依據及決定'),t('Work and measurement','工作及量度'),t('Recovery and safeguards','改善及保障'),t('Coverage and renewal','後備安排及交接更新')]
    for(let i=0;i<sections.length;i++){
      const cases=scenarios.slice(i*3,i*3+3)
      page('sheet',sections[i],t('One result per case. Write the actual outcome and the issue ID or evidence filename.','每個情境選一項結果，記下實際結果及問題編號或佐證檔名。'),
        cases.map(s=>{
          const [title,initial,steps,expected]=s[lang]
          const role={manager:t('Manager','管理員'),editor:t('Editor · Alex Chan','編輯 · Alex Chan'),reviewer:t('Reviewer','審閱員')}[s.role]
          return `<article><div class="title"><b>${s.id}</b><h2>${title}</h2><em>${role}</em></div>
           <div class="eyebrow">${initial}</div><ol>${steps.map(step=>'<li>'+step+'</li>').join('')}</ol>
           <div class="expected"><b>${t('Expected','預期結果')}</b>　${expected}</div>
           <div class="choice">${[t('Pass','通過'),t('Fail','不通過'),t('Blocked','受阻')].map(choice).join('')}　${t('Actual / ID','實際結果 / 編號')}${field}</div></article>`
        }).join(''))
    }
    page('sign',t('Reviewer sign-off','審閱員簽核'),t('Complete after testing this language. No box is pre-approved.','完成此語言的測試後填寫。所有項目均未預先批准。'),`
      ${row(t('Reviewer and role','審閱員及角色'))}${row(t('Date and browser / device','日期、瀏覽器及裝置'))}
      <div class="choice">${t('Passed','通過')}${field}${t('Failed','不通過')}${field}${t('Blocked','受阻')}${field}${t('Untested','未測試')}${field}</div>
      <h3>${t('Verification checklist','核對清單')}</h3>${checklist([
        t('I completed all 15 cases and recorded actual results for this language.','我已完成此語言的 15 個情境並記錄實際結果。'),
        t('Labels, dates and error messages are clear. Keyboard and narrow-screen controls work.','標籤、日期和錯誤訊息清晰。鍵盤及窄屏幕操作正常。'),
        t('Totals match. Unknown answers stay separate. No conversion is attributed to AI.','數字吻合，未能判讀的答案分開顯示，轉換未歸因於 AI。'),
        t('Role limits and revocation work. Private drafts and decisions are absent in print.','角色限制及撤銷權限正常。列印時不含私人草稿或決定。'),
        t('I retested fixes. No unresolved blocker remains and no live service was used.','我已重測修正項目。沒有未解決的阻礙問題，亦沒有使用實際服務。')])}
      <h3>${t('Issue ID, owner, action and retest date','問題編號、負責人、行動及重測日期')}</h3>${field.repeat(3)}
      <div class="box">${t('Accept only when every case passes and every check is complete. A failure, blocked case or missing observation requires a hold. This decision covers offline testing only.','所有情境均通過且完成全部核對項目後，方可接受。若有失敗、受阻或欠缺觀察記錄，必須暫緩。此決定只適用於離線測試。')}</div>
      <div class="choice">${choice(t('Accept offline build','接受離線版本'))}${choice(t('Hold and retest','暫緩並重測'))}</div>
      ${row(t('Signature and date','簽署及日期'))}`)
  }
  pages.push(`<section class="ops"><header>AISO × FIMMICK AIP <span>SPRINT 30　/　${sourceBuild}</span></header>
    <h1>Joint review · 聯合覆核</h1>
    <p class="eyebrow">Operations and product leads · 營運及產品負責人</p>
    <main><div class="box">Both languages require separate signed records. Use this page for the joint decision. Provider access and deployment remain off.<br>兩種語言須有獨立簽核記錄。本頁供聯合決定使用。供應商連線及部署維持停用。</div>
    ${checklist([
      'English and zh-HK reviewers have accepted the offline build. All 30 results have evidence.<br>英文及繁體中文審閱員均已接受離線版本，30 項測試結果有佐證。',
      'Review the ranking rule. At least five changed pairs over two weeks and a 95% interval excluding 50% are needed for advice.<br>覆核排序規則。至少兩週內有五組配對次序改變，且 95% 區間不包含 50%，才會提供建議。',
      'Review the transfer tie-break. Each tied strategy needs five known outcomes. Confirm escalation ownership and response targets.<br>覆核改派平手規則。各策略需有五項已知結果。確認跟進負責人及回應目標。',
      'Review the one-claim adjustment after two same-direction misses under the same method. Managers retain the decision.<br>覆核同一方法連續兩次同方向偏差後調整一宗的規則。決定權屬管理員。',
      'QA has reviewed test gaps and rollback evidence. Critical issues are closed or retested.<br>品質保證人員已覆核測試缺口及回復證據，重大問題已解決或重測通過。'])}
    <h3>Evidence references and exceptions · 佐證編號及例外事項</h3>${field.repeat(2)}
    <div class="choice">${choice('Accept offline · 接受離線版本')}${choice('Hold · 暫緩')}</div>
    ${row('Operations · 營運簽署')}${row('Product / QA · 產品及品質簽署')}${row('Date · 日期')}</main>
    <footer><span>Offline only · 只限離線驗收</span><b>15　/　15</b></footer></section>`)
  const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Weekly review UAT • 每週檢視驗收</title><style>'+style+'</style><body>'+pages.join('')+'</body></html>'
  const base=folder+'/output/pdf'
  mkdirSync(base,{recursive:true})
  writeFileSync(folder+'/workbook.html',html)
  const page=await browser.newPage({offline:true})
  try{
    await page.setContent(html)
    await page.emulateMedia({media:'print'})
    const clipped=await page.locator('section').evaluateAll(nodes=>nodes.flatMap((node,i)=>{
      const end=node.querySelector('footer')!.getBoundingClientRect().top
      return node.querySelector('main')!.getBoundingClientRect().bottom>end-4?[i+1]:[]
    }))
    if(clipped.length) throw Error('Page content too tall '+clipped.join(','))
    await page.pdf({path:base+'/Weekly-review-UAT.pdf',preferCSSPageSize:true,printBackground:true})
  }finally{await page.close()}
}
