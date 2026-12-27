export const sourceBuild='S30-RC1'
// Keep the walkthrough separate from the original UAT server and its browser records.
export const demoUrl='http://127.0.0.1:41930/'
export const samplePages=['https://example.com/bags','https://example.com/travel']
export type Locale='en'|'zh-HK'
export type Screen='access'|'report'|'work'|'customers'
export type Actor='manager'|'reviewer'|'editor'
type Stage='fresh'|'granted'|'draft'|'accepted'|'work'|'assigned'|'outcome'|'escalated'|'unapproved'|'standby'|'expired'|'renewal'
export type Scenario={
  id:string; role:Actor; view:Screen; stage:Stage
  en:readonly [string,string,string[],string]; 'zh-HK':readonly [string,string,string[],string]
}
export const scenarios:Scenario[]=[
  {id:'01',role:'manager',view:'access',stage:'fresh',
    en:['Enable local review','An approved report exists. Harbour Bags has no permission.',[
      'Enter both sample URLs below, one per line. Keep HKD and leave offline simulation unchecked.',
      'Choose Enable for 30 days. Reload this page.',
    ],'Local only, the manager and the expiry appear. Both URLs and HKD persist. No provider receives data.'],
    'zh-HK':['啟用平台內檢視','海港手袋已有獲批報告，尚未授權。',[
      '將下方兩個範例網址分行輸入，保留 HKD，不要勾選離線模擬。',
      '選擇「啟用 30 日」，然後重新載入頁面。',
    ],'畫面顯示「僅限平台內」、管理員及到期日。兩個網址和 HKD 均已保留，沒有資料傳送至供應商。']},
  {id:'02',role:'editor',view:'access',stage:'granted',
    en:['Check editor permissions','Alex Chan is an editor. The manager has enabled local review.',[
      'Try to edit the pages, currency and simulation checkbox.',
      'Look for Replace permission and Revoke access. Open Report.',
    ],'Settings are read-only. Both management buttons are absent. Alex can read the approved report.'],
    'zh-HK':['檢查編輯權限','Alex Chan 是編輯，管理員已啟用平台內檢視。',[
      '嘗試修改網址、貨幣及離線模擬選項。',
      '查看有沒有「更新權限」和「撤銷權限」，然後開啟「報告」。',
    ],'設定只供查閱，沒有兩個管理按鈕。Alex 可查閱已批核的報告。']},
  {id:'03',role:'editor',view:'report',stage:'granted',
    en:['Verify the weekly figures','The last full UTC week has seven days of evidence, including a zero-activity day.',[
      'Compare search, analytics and answer counts with the sample figures.',
      'Choose Prepare recommendation. Reload the page and check the recommendation again.',
    ],'480 clicks, 12,000 impressions, 1,200 sessions and 36 conversions. 18 of 30 classified answers mention the brand (60%). Two are unknown. One recommendation concerns the 12 omissions. No conversion is credited to AI.'],
    'zh-HK':['核對每週數字','上一個完整星期（UTC）有七日資料，包括一天零活動。',[
      '按下方範例核對搜尋、網站分析及答案數字。',
      '選擇「準備建議」，重新載入並再次查看建議。',
    ],'點擊 480 次、曝光 12,000 次、工作階段 1,200 次、轉換 36 次。30 個可判讀答案中有 18 個提及品牌（60%），另有 2 個未能判讀。只有一項建議，涉及 12 個未提及品牌的答案。轉換未歸因於 AI。']},
  {id:'04',role:'reviewer',view:'report',stage:'draft',
    en:['Inspect evidence and print','A local recommendation is awaiting a reviewer.',[
      'Use Tab and Space to open Answer excerpts. Inspect both pages of No mention, then Unknown.',
      'Follow View report evidence. Open print preview and cancel without printing.',
    ],'Six omissions per page, two unknown answers in a separate group. Report evidence shows 60%. Print preview contains the executive report only, with no private excerpts or decisions.'],
    'zh-HK':['查閱依據及列印預覽','一項平台內建議正等候審閱。',[
      '用 Tab 和空白鍵開啟「答案摘錄」。查看「未提及」的兩頁，再查看「未能判讀」。',
      '選擇「查看報告依據」。開啟列印預覽，然後取消列印。',
    ],'每頁有 6 個未提及品牌的答案，另有 2 個未能判讀的答案。報告依據顯示 60%。預覽只包含管理層報告，沒有私人摘錄或決定。']},
  {id:'05',role:'reviewer',view:'report',stage:'draft',
    en:['Review and verify history','The draft has no prior decisions.',[
      'Choose Return, wait for the history entry, then reload. Repeat with Dismiss.',
      'Choose Accept for review and reload. Look at the order of all three entries.',
    ],'Newest first — Accepted for review, Dismissed, Returned. The current choice is disabled. No work is automatically created or published.'],
    'zh-HK':['審閱及核對記錄','草稿未有審閱記錄。',[
      '選擇「退回」，待記錄出現後重新載入。再選擇「不採納」並重複操作。',
      '選擇「接受並交由審閱」，重新載入，查看三項記錄的次序。',
    ],'由新至舊為「已接受並交由審閱」、「不採納」、「已退回」。目前的選項不能重複選取。系統不會自動建立工作或發佈內容。']},
  {id:'06',role:'manager',view:'report',stage:'accepted',
    en:['Create one work item','The reviewer accepted the recommendation. No work exists yet.',[
      'Choose Create work item. Reload the report.',
      'Choose Open work item and inspect the work queue.',
    ],'The create button is replaced by a link. One pending item has a manager and a UTC deadline. Reloading did not create a duplicate.'],
    'zh-HK':['建立單一工作項目','審閱員已接受建議，尚未建立工作。',[
      '選擇「建立工作項目」，重新載入報告。',
      '選擇「查看工作項目」，檢查工作清單。',
    ],'建立按鈕已變為連結。清單只有一項待辦工作，負責人是管理員，並有 UTC 限期。重新載入不會重複建立。']},
  {id:'07',role:'manager',view:'work',stage:'work',
    en:['Assign the review','A single pending review belongs to the manager.',[
      'In the work card, choose Change owner or deadline. Select Alex Chan and keep the date.',
      'Save assignment. Reload and expand Assignment and escalation history.',
    ],'Alex Chan is the new owner. The date is unchanged and the history shows one transfer from the manager.'],
    'zh-HK':['安排負責人','管理員有一項待辦覆核。',[
      '在工作卡選擇「更改負責人或限期」。選取 Alex Chan，保留原定日期。',
      '選擇「儲存安排」。重新載入後展開「工作安排及跟進記錄」。',
    ],'負責人已改為 Alex Chan，日期不變，記錄顯示由管理員改派一次。']},
  {id:'08',role:'editor',view:'work',stage:'assigned',
    en:['Complete work safely','Alex owns one review. No eligible follow-up week exists.',[
      'Choose Start review, then Mark review complete.',
      'Choose Check for a later report. Reload and check the work status.',
    ],'Completion persists. The app says there is no eligible later report. No zero or invented result appears.'],
    'zh-HK':['完成檢視並處理未有結果的情況','Alex 負責一項檢視，暫時沒有符合條件的後續星期。',[
      '選擇「開始檢視」，再選擇「標記檢視為已完成」。',
      '選擇「查找後續報告」，重新載入並檢查狀態。',
    ],'完成狀態已保存。系統提示暫未有合適的後續報告，沒有把未知結果當作零或虛構成效。']},
  {id:'09',role:'manager',view:'work',stage:'outcome',
    en:['Measure a later week','A historical review was completed before this report week. Its starting point was 15 of 30 mentions.',[
      'Choose Check for a later report and inspect Observed changes.',
      'Reload. Try Check for another week.',
    ],'Mention rate moves from 50% to 60% (+10 percentage points), clicks from 420 to 480 and sessions from 1,100 to 1,200. One comparison persists. No second week is invented.'],
    'zh-HK':['量度後續星期','一項歷史檢視在本報告週前已完成，起點為 30 個答案中有 15 個提及品牌。',[
      '選擇「查找後續報告」並查看成效變化。',
      '重新載入，再嘗試查找另一個星期。',
    ],'提及率由 50% 升至 60%（增加 10 個百分點）。點擊由 420 增至 480 次，工作階段由 1,100 增至 1,200 次。保留一項比較，沒有虛構第二週資料。']},
  {id:'10',role:'manager',view:'customers',stage:'escalated',
    en:['Check customer health','Harbour Bags has one escalation. Trail Essentials is disconnected.',[
      'Find Harbour Bags and choose Start recovery. Recheck health without resolving the escalation.',
      'Save weekly snapshot twice. In Work, choose Acknowledge. Return to Customers and recheck health.',
    ],'An unchanged same-day check adds no record. Only one snapshot is saved. After acknowledgement, escalations drop from one to zero and recovery is confirmed. Trail Essentials stays disconnected.'],
    'zh-HK':['檢查客戶狀況','海港手袋有一項待跟進工作，行山用品尚未連接。',[
      '找到海港手袋，選擇「開始改善計劃」。不要處理待跟進事項，直接重新檢查狀況。',
      '連續兩次選擇「儲存每週快照」。到「工作」選擇「確認跟進」，返回「客戶」重新檢查狀況。',
    ],'同日狀況不變，不會新增檢查記錄。只儲存一個快照。確認跟進後，待跟進項目由一項減至零，系統確認已改善。「行山用品」維持未連接。']},
  {id:'11',role:'manager',view:'report',stage:'unapproved',
    en:['Hold an unapproved report','The sample report has no approval. Its grant is active.',[
      'Read the weekly panel and look for a preparation or decision button.',
      'Reload the page.',
    ],'An approval warning remains. No draft, answer excerpts, work link or decision controls appear.'],
    'zh-HK':['攔截未獲批核的報告','範例報告未獲批核，授權仍然有效。',[
      '查看每週檢視區，尋找準備建議或審閱按鈕。',
      '重新載入頁面。',
    ],'仍顯示批核提示，沒有草稿、答案摘錄、工作連結或審閱按鈕。']},
  {id:'12',role:'manager',view:'access',stage:'accepted',
    en:['Cancel, then revoke access','An approved report and a previously accepted private draft exist.',[
      'Focus Revoke access with Tab. Press Enter, then Escape. Check that access is still active.',
      'Revoke again and confirm. Open Report and reload.',
    ],'Cancel is focused first. Escape returns focus to Revoke access. After confirmation, the private history and answers disappear. The approved report remains readable.'],
    'zh-HK':['取消後再撤銷權限','已有批核報告及已接受的私人草稿。',[
      '用 Tab 移至「撤銷權限」，按 Enter 再按 Escape。確認授權仍有效。',
      '再次撤銷並確認，然後開啟「報告」並重新載入。',
    ],'焦點先落在「取消」。按 Escape 後焦點返回「撤銷權限」。確認撤銷後，私人記錄及答案消失，已批核報告仍可查閱。']},
  {id:'13',role:'manager',view:'customers',stage:'standby',
    en:['Check backup coverage','You are the backup on a pending review.',[
      'Select My reminders. Check the coverage message and your role.',
      'Download the operations report and check the counts and sign-off states.',
    ],'One covered entry. Backup duty grants no review authority. The report has no names and both languages are pending.'],
    'zh-HK':['核對後備安排','你是待覆核記錄的後備人選。',[
      '勾選「我的提醒」，核對覆核安排和自己的角色。',
      '下載營運報告，核對數量和簽核狀態。',
    ],'一項已有後備的記錄。後備人選尚無覆核權限。報告不含姓名，兩種語言均待簽核。']},
  {id:'14',role:'manager',view:'customers',stage:'expired',
    en:['Claim an overdue item','One overdue entry has no operational owner.',[
      'Take ownership. Refresh the reminders and check that the item is still yours.',
      'Release ownership and check the overdue count.',
    ],'One overdue item remains. The owner count returns to zero. The deadline stays unchanged.'],
    'zh-HK':['認領逾期事項','一項逾期記錄尚未認領。',[
      '認領逾期事項。重新載入提醒，確認仍由自己負責。',
      '解除認領並核對逾期數量。',
    ],'仍有一項逾期記錄，負責人數回到零，期限不變。']},
  {id:'15',role:'manager',view:'customers',stage:'renewal',
    en:['Start handover renewal','You own an expired entry with two findings.',[
      'Start renewal and cancel once. Reopen the confirmation and confirm renewal.',
      'Refresh the reminders. Download the operations report.',
    ],'One renewal, two findings. The old deadline stays expired. A fresh validation and comparison are required. The pilot is held.'],
    'zh-HK':['開始更新交接','你負責一項已逾期的記錄，尚有兩項問題。',[
      '開始更新，先取消一次，再重新開啟確認畫面並確認更新。',
      '重新載入提醒，下載營運報告。',
    ],'一項更新中，兩項問題未解決。原期限仍已過，須重新驗證及比對檔案。暫緩試行。']},
]
