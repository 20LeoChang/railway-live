# Railway Live 3.0 Beta 18 驗收版

網站路徑為 `/?v=3.0beta18`。原有 Beta 2 至 Beta 17 的連結也會載入 Beta 18。正式入口 `/` 仍使用 v2.2.6，舊版臺鐵入口為 `/?v=3.0beta1`。

## Cloudflare

1. 使用 Node.js 24 執行 `npm install` 和 `npm test`。
2. 在目標 Worker 設定既有 TDX 秘密 `TDX_CLIENT_ID`、`TDX_CLIENT_SECRET`，以及新增的 `TRA_POSITION_TOKEN`。回傳權杖用一組獨立的隨機長字串，Mac 端使用同一組。可用 `npx wrangler secret put TRA_POSITION_TOKEN` 互動設定。
3. 執行 `npm run deploy`。等候每分鐘的 Cron 填入臺鐵快取。
4. `GET /api/tra-positions` 是 SSE 連線。Mac 透過同一路徑的 POST 上傳位置。Cloudflare 驗證上傳權杖、發送順序與有效時間。

## Mac mini

安裝 Node.js 24，在解壓縮的目錄執行。把網站 HTTPS 網址放到 `TRA_ORIGIN`，並由程序的環境提供 `TRA_POSITION_TOKEN`。

```sh
export TRA_ORIGIN=https://your-worker.example
npm run tra:mac
```

單獨啟動臺鐵程序。程序以降低的排程優先權啟動背景執行緒，每列車使用 256 顆粒子及 0.1 秒步長，每秒發布一次。上傳逾時或失敗時會自動嘗試傳送下一個最新畫面。Mac 讀取 Cloudflare 的快取，TDX 仍由 Cloudflare 每分鐘輪詢。正式長期運作時，使用獨立的 launchd 服務管理此命令，並在啟用自動啟動前量測地震警報延遲。

## 驗收

- `npm test` 執行捷運回歸、臺鐵資料與物理、背景執行緒及 SSE 測試。
- `python tests/browser-smoke.py` 需要 Python Playwright 與 Chromium。它在本機模擬即時資料，啟動 Node 運算程序，測試上傳失敗後恢復、網頁地圖、搜尋、臺鐵時刻表及 GPS 最近五站。
- 實機驗收包含真實 TDX 的 5226、4738、273，Mac mini 與地震警報同機負載、Cloudflare 上的 SSE 持續性、手機 60 FPS／10 Hz，以及各系統車站和詳情操作。
- 本版已接通臺鐵地圖、搜尋、時刻表、定位資料匯出。全系統共用詳情、完整粒子診斷與全系統速度顯示頻率仍待完成。

## 臺鐵管理員

在 Cloudflare Worker 設定 Secret `TRA_ADMIN_PASSWORD`（至少 20 字元，建議使用密碼管理器產生），例如執行 `npx wrangler secret put TRA_ADMIN_PASSWORD` 後在提示中輸入。帳號預設為 `admin`，可用 Worker 的 `TRA_ADMIN_USERNAME` 變數自訂。由 Beta 詳情介面的「更多 → 臺鐵車次管理」登入。保留空白表示沿用原資料，「還原此車次」可清除當天的全部修改。

可調整當日班次及仍在運行的跨夜班次的車種名稱、動力車型、前後車頭、分型號的車廂節數、編組與總車輛數。修改以營運日和車次識別，跨夜班次結束後失效。選擇動力車型會切換到專案既有的物理參數；前後車頭、各型號車廂節數、編組與總車輛數用於顯示。初次部署這項功能後，請從同版本目錄重啟 Mac 的臺鐵運算程序。
