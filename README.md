# Railway Live — Cloudflare Workers

## GitHub 自動部署
建立 railway-live Repository（建議 Private），將本專案解壓後的所有檔案及資料夾上傳至儲存庫根目錄，使用 main 分支。Cloudflare Workers & Pages 建立應用程式，連接該 Repository，部署指令 `npx wrangler deploy`，根目錄 `/`，Worker 名稱 `railway-live`。若 Git 整合要求建置指令，可留空或使用 `npm install`。亦可在電腦上 `npm install`、`npx wrangler login`、`npx wrangler deploy`。

## 更新及營運履歷
- 前端可見時每15秒請求 `/api/snapshot`，頁面隱藏時停止請求。多人共用單一 Durable Object；同一時間的抓取合併，上游相同 NowDateTime 不重複寫入。
- Cron 每分鐘觸發一次，用於無訪客時的班次追蹤。與前端請求共用節流；不設置持續 Alarm，也不執行地圖物理動畫。Cron 目前全天啟用，因此非完全按需模式。實際排程可能延遲。
- SQLite 保留最新快照、班次配對、營運履歷事件（始發、到站、離站、配對、觀測空窗、方向或編組變化）。事件保留7天；`/api/journeys?trainNo=222` 查詢最近24小時事件，最多500筆（查詢先取得最近4000筆，再篩選車次）。事件是依模型推估，非官方車門紀錄。長時間空窗不虛構到離站事件，可能漏記始發，不能保證班次配對無誤。
- 如需完全按需，將 wrangler.jsonc 的 triggers.crons 改成 []，重新部署。這會失去無訪客期間的追蹤。
- 班表採 TDX 2026-10-03 v41 快照；不自動更新。SERVICE_DAY 可設定 auto / holiday / weekday / sat。定位保留原有四線物理模型、車廂載重、準點顏色、動態缺失時班表推估及其他城市儀表板。未使用軌島。

## 注意
網站及 API 預設公開，公開前請確認麥臭魚允許請求及資料轉供，視需要加存取限制及限流。所有用量共用帳號額度；每分鐘 Cron 約43,200次/月（30天），另計使用者請求、DO 活躍時間及儲存。事件估算有取樣與模型誤差。未在 Cloudflare 真實環境部署驗證。
