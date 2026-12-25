# 列車即時追蹤系統 3.0beta1

此 ZIP 包是完整專案來源，可覆蓋原先 railway-live GitHub 專案根目錄。
原版 2.2.6 的 HTML 主程式保持原樣，只有結尾加入條件式 Beta 載入器。
不需拆成兩個 Worker，也不需把每分鐘的粒子運算移到 Cloudflare。

## 版本入口

- 原網址 / 或 /?v=2.2.6：原 2.2.6 捷運顯示。
- 原網址 /?v=3.0beta1：原捷運地圖疊加臺鐵列車、主線、列車清單、搜尋及粒子詳細資料。
- Beta 的臺鐵位置是依時刻表及 CTC 推估，不是車上 GPS。

## 第一次部署

1. 在原 GitHub repository 建立備份 branch 或 tag，例如 v2.2.6-backup。
2. 解壓縮 ZIP，將內部所有檔案與資料夾（含 public、src、wrangler.jsonc、package.json）覆蓋至原 repository 根目錄。保留原本 .github、CI、帳號設定和秘密。不要將整個 ZIP 當作唯一檔案上傳。
3. 原本 Cloudflare Worker 名稱保留 railway-live。若你實際 Worker 名稱不同，沿用原站的 name；若線上 wrangler 已經增加其他 migration，保留線上所有 migration 歷史，只追加 TraCache 的新 tag。
4. 在 Cloudflare Worker 的 Settings → Variables and Secrets，設定兩個 Secret（不是一般公開 vars）：TDX_CLIENT_ID、TDX_CLIENT_SECRET。
5. 按原先 GitHub 自動部署方式部署。如果採用本機 CLI，Node.js 22/24 環境執行：

    npm install
    npm test
    npx wrangler deploy --dry-run
    npx wrangler deploy

   如果需 CLI 設定 secret，部署後可執行：

    npx wrangler secret put TDX_CLIENT_ID
    npx wrangler secret put TDX_CLIENT_SECRET

   不要把金鑰寫進前端或 commit。
6. 確認 Cron 是 * * * * *，等下一次執行。檢查 /api/tra-snapshot 及 /api/tra-timetable 回傳 JSON；再用 ?v=3.0beta1 開啟。如果 TDX 尚未設定，會顯示等待資料，不會假造在線列車。
7. 若只想看原版，直接拿掉 URL 的 Beta 參數即可；Beta 後端 Cron 仍會運作。

TRA_TRACKER 是新 SQLite Durable Object；設定檔已包含 migration，沒有待填的 KV namespace ID。原 TRACKER 與原 watchdog 邏輯保留。Cloudflare 文件：https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/ 。

## API 和成本結構

- TDX OAuth token 快取（憑證只存 Cloudflare Secret）。
- TrainLiveBoard 全部資料，每分鐘一次，不帶 $top=30。30 天最多 43,200 次正常 LiveBoard 排程請求，另有 token / timetable 請求及可能失敗。實際 TDX 點數依帳戶計價，不在此假設。
- DailyTrainTimetable/TrainDate/{日期}，今日及昨日，六小時重取；失敗且無快取時才嘗試 GeneralTrainTimetable。
- /api/tra-snapshot：批次保存帶時間的 CTC 狀態；前端每分鐘讀取。
- /api/tra-timetable：瀏覽器依 timetable revision 重取，否則重用。
- 網路、軌道、物理、粒子與地圖更新均在用戶端；手機切背景暫停運算，返回前景重新同步並以固定步長補算。一次只展示追上目前時間的結果。
- Cloudflare 保存快取與紀錄；沒有在 Cloudflare 跑每秒 256 粒子。
- 未實測 Cloudflare 實際帳單，不能承諾費用一定為零。

## 主要實作

- 全島主線、山海線、成追、蘇澳、基隆；Beta 13 起另含內灣、六家、集集、沙崙、平溪、深澳線。
- 217 個車站與號誌資料點、218 個區間。保留原始 OSM、DTM 車站取樣、路線及限速建置腳本。17 個新抽取不連通區間使用先前保存的 OSM 路徑補回，沒有使用直線假裝實際鐵道。
- 軌道高程為站點 20m DTM 加約定修正，站間平均坡度。中央／菩安／枋野／古莊與泰安依使用者固定高度；中央隧道使用資料算出的實際路線長度，不強迫 8070m；最高175m，先 +2‰、後段坡度按實際長度反算。
- 估計彎道曲率、四類速度限制、超高及曲線阻力。並非營運主管機關公布的精密路線速限或軌面測量。
- 每列車 256 顆 TypedArray 粒子，物理步長 0.1 秒，Web Worker 每秒送出代表位置。
- 各粒子不同駕駛偏好、載重、煞車能力、OU 過程、加速/巡航/惰行/煞車/停站狀態機。提前建立減速包絡；終點以物理煞車停止。無法達成時刻者保留真實模擬誤差，不強制瞬移抵達。停車時刻控制目標早60秒內、晚30秒內，非硬保證。
- 新 CTC 事件以秒級通過時間（非停靠站普悠瑪 -40 秒、其他車種 -36 秒）為觀測，停靠站採表定出發加準誤點分鐘與截尾秒數分布。重複回報不重新定錨，倒退位置拒絕，允許跳過中間站。
- 有通過時間的粒子用 σ=15 秒 Gaussian likelihood，ESS 低於128時系統式重採樣；保留駕駛與模型後驗，使用觀測重新定錨並補算。沒有可用前次過站歷史則重新初始化。
- 延誤更新/新定錨直接跳點；代表粒子在 P35–P65 範圍保持，必要切換由 3 秒顯示過渡完成。模型本身不受顯示平滑影響。
- PP 113/119/130/130B/158/182 為 E1000，其餘 E500；554 特別編組；新自強、太魯閣、普悠瑪等映射。Beta 14 起不分日期啟用運用表中的普通數字車次候選組。未確認的區間車採多型候選，不聲稱已知道真實編組。
- 版本中未加入其他支線物理模型、未確認車型的完整原廠動力曲線，也未宣稱列車安全控制系統。僅作旅客資訊位置推估。

## 測試、重建

npm test：原捷運回歸測試、主線連通、車種、CTC 重複/倒退/跨日/支線、粒子停止、後端 TDX 模擬與 Cron 測試。

node tests/worker-runtime.mjs：在真實背景執行緒模擬瀏覽器 Web Worker 介面，驗證載入、定位和匯出。

逐秒/逐粒子離線輸出：

    node tools/simulate.mjs docs/special-train-20m.json output-20m --positions
    node tools/simulate.mjs docs/special-train-3h.json output-3h --positions

產生 positions.csv、particles.csv 和 percentiles.csv。14 組百分位為 P1/P5/P10/P20/P30/P40/P50/P60/P70/P80/P90/P95/P99/P100。時刻表檔是壓力測試人工給定的發/到時間，不是官方113次時刻。

來源資料在 data/inputs，不是公開靜態 assets。原始全臺 DEM 壓縮檔約263MB，沒有重複塞入部署 ZIP；保留實際讀出的車站像元值及取樣腳本。重建需要 Python + numpy + scipy、系統 Python osgeo：

    bash tools/rebuild-data.sh

OSM 來源：© OpenStreetMap contributors，ODbL https://www.openstreetmap.org/copyright 。

## 已知限制與未驗證項

- 本機 Node 測試與離線模擬已實際執行。TDX / Cloudflare 部署是真實帳號才能完成；此包未上架、未使用你的私密 TDX 金鑰。
- 執行環境的 Chromium 啟動器找不到實際瀏覽器程式，故瀏覽器/iPhone UI 實機測試未完成。tests/browser-smoke.py 是可在具備 Chromium/Playwright 環境執行的測試，並保留失敗日誌。
- 目前未重播使用者129次實乘的全部時間序列來重新擬合模型；普悠瑪40秒、其他車種36秒按使用者實際觀察採用。CTC 紀錄點與車頭中心差值並非各車站皆相同。
- 長時間初始補算及低階手機負載需要上線後量測；未保證所有手機的即時效能。
- 部分車型牽引、皮重、制動與載重仍為歷史近似值；DR3100 變矩器模型採近似扭矩、假設中間齒輪比，非原廠全曲線。特殊調度及後綴班次缺乏完整正式編組表。
- 原位移由 station-to-station 估計路徑構成，平行軌道、月台中心、實際號誌點與道岔可能偏差。不作行車控制、實體安全決策。
- Live 單列車系集匯出包含當前粒子與本次定錨後可得通過百分位；完整逐秒歷史由離線工具輸出，不在手機無限制累積。
