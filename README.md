# Family Trip 2027 — 家族旅遊翻譯、AI 助手與分帳 PWA

專為家庭出國（支援日本 `JPY`、韓國 `KRW` 與台灣 `TWD`）打造的私人 Web App（PWA），全程託管於 **Cloudflare Workers + Hono + D1 + R2**，並整合 **Google Gemini API**（文字對話、拍照菜單翻譯／商品介紹／長收據拆帳、雙向語音翻譯與語音快記）。

---

## 核心特色

- **無密碼高安全架構**：僅限 **Passkey（Face ID / Touch ID）** 登入、無公開註冊入口；首次啟用後永久鎖定 Owner，僅能由管理員發放 **1 至 2 分鐘一次性限時邀請連結**＋人工核准加入。
- **日韓旅遊多幣別分帳**：支援 **平均分攤 / 按項目分開 / 按份數比例 / 指定各人金額** 4 種分帳方式、一鍵抓取即時匯率、事後修改匯率／手續費／刷卡回饋／免稅退稅，以及「直接填銀行帳單台幣反推匯率」。
- **角色視角與隱私隔離**：本人永遠顯示「我 / 我付的」，其他家人看到真實稱呼；個人私帳在資料庫與 R2 收據端嚴格隔離，僅自己可見。
- **最簡結算與花費回顧**：自動計算最少轉帳次數、**僅收款本人可標記已收到**、一鍵輸出 2 倍清晰 PNG 圖卡傳到 LINE 群組，並提供「整趟總覽 / 分天回顧」花費分析。
- **AI 隨行助手與語音**：整合拍照翻譯菜單、商品介紹、雙向語音翻譯＋免費系統語音朗讀、AI 禮貌自訂店員字卡、以及文字／語音一句話快記；支援由 **行程擁有者** 統一或按功能獨立選擇最新 Gemini 模型（Hydrogen / Helium / Neon，預設 Helium）。
- **響應式與長輩友善**：完整適配 iPhone、iPad、Mac 與 27 吋桌機，支援柔和淺色 / OLED 深色記憶、放大字級切換，以及 Spotlight 高亮新手導覽。

---

## 系統架構與儲存格式

```text
瀏覽器 / iPhone PWA (React 19 + Tailwind v4 + Code Splitting)
        │  HTTPS (Cloudflare X25519MLKEM768 後量子混合 TLS)
        ▼
Cloudflare Workers + Hono API (src/worker/)
  ├── Cloudflare D1 (SQLite)       ← 帳號、Passkey、Session 雜湊、帳本、消費、分帳、AI 用量
  ├── Cloudflare R2 (Private)      ← 壓縮後的收據原圖 (WebP / JPEG，不公開直連，經 Worker 驗權串流)
  ├── Google Gemini API            ← 文字／多模態圖片／原生音訊辨識（API Key 僅存 Worker Secret）
  └── 免費公開匯率來源 (雙備援)      ← 即時匯率查詢，Worker 記憶體快取 1 小時
```

### 資料儲存格式設計

| 儲存層 | 存放內容 | 格式與設計重點 |
| --- | --- | --- |
| **Cloudflare D1 (`expenses`, `expense_items`, `settlement_marks`, `trips`)** | 帳目金額、品項、備註與自訂字卡 | 金額一律採 **整數最小單位 (`INTEGER`)**、比例採 **基點 (`bps`，如 `150` = `1.5%`)**；所有敏感文字欄位（消費標題、商家、備註、細項名稱、翻譯名稱、收款備註、自訂字卡）在寫入 D1 前一律以 **`AES-256-GCM`（`HKDF-SHA512` 衍生金鑰＋隨機 96-bit IV＋AAD 欄位綁定）** 加密為 `enc:v1:...` 密文。 |
| **Cloudflare D1 (憑證類)** | `sessions`、`trip_invites`、`recovery_codes` | 資料庫**絕不存明文 Token**，一律以原生 Web Crypto **`HMAC-SHA512` + 伺服器端 Pepper (`SESSION_SECRET`)** 雜湊儲存。 |
| **Cloudflare R2** | 收據原圖 (`trips/{tripId}/{uuid}.webp`) | 前端上傳前自動縮放至長邊 `1600px`，優先轉成 **WebP (`q=0.80`)**（比 JPEG 省約 30%～40% 體積，舊瀏覽器自動降級 JPEG）；後端以 Magic Bytes 驗檔後，再以 **`AES-256-GCM`（`FENC\x01` 二進位密文封包）** 加密成 `application/octet-stream` 存入 R2，讀取時經 Worker 驗權即時解密串流。 |
| **瀏覽器 Cookie** | `__Host-ft_session` | `HttpOnly; Secure; SameSite=Lax; Path=/`，14 天滑動過期、24 小時背景自動輪替、敏感管理操作需 5 分鐘 Step-Up Face ID。 |
| **瀏覽器 `localStorage`** | 僅存非敏感 UI 偏好 | `ft_theme`（淺/深色）、`ft_elder_font`（放大字級）、`ft_tour_done_v1`（是否已完成新手導覽）。 |

---

## 檔案與程式目錄說明

### 根目錄設定檔
| 檔案 | 用途說明 |
| --- | --- |
| `package.json` | 專案依賴與所有開發、測試、重置本機資料庫、部署指令。 |
| `wrangler.jsonc` | Cloudflare Workers 設定（Static Assets 綁定、D1 資料庫、R2 儲存桶、預設模型環境變數）。 |
| `vite.config.ts` | Vite 建置設定，含 `vendor-react` / `vendor-webauthn` / `vendor-icons` 分塊快取與本機 `/api` 代理。 |
| `index.html` | PWA HTML 入口，宣告 manifest、iOS 主畫面圖示與安全區域 viewport。 |
| `public/manifest.webmanifest` | PWA 應用程式資訊（名稱、獨立視窗模式、主題色）。 |
| `public/icon-192.png` / `public/icon-dark-192.png` | 應用程式圖示（淺色／深色）。 |
| `.dev.vars.example` | 本機開發環境變數範本（複製為 `.dev.vars` 後填入 `SESSION_SECRET` 與 `GEMINI_API_KEY`）。 |

### 資料庫遷移 (`migrations/`)
| 檔案 | 用途說明 |
| --- | --- |
| `migrations/0001_init.sql` | 建立所有核心資料表：`users`、`webauthn_credentials`、`webauthn_challenges`、`sessions`、`recovery_codes`、`rate_limits`、`trips`、`trip_members`、`trip_invites`、`expenses`、`expense_items`、`expense_splits`、`settlement_marks`、`ai_usage_logs` 與索引。 |
| `migrations/0002_expense_pin.sql` | 為 `expenses` 新增 `is_pinned` 欄位與置頂排序索引，支援細項釘選功能。 |
| `migrations/0003_trip_context.sql` | 為 `trips` 新增 `destination`（旅遊地點）與 `home_country`（返程國家，預設「台灣」），供 AI 助手推薦地點與判斷海關檢疫規定。 |
| `migrations/0004_user_avatar.sql` | 為 `users` 新增 `avatar` 欄位，支援每位成員設定專屬色彩圖示或個人照片頭像。 |

### 前後端共用引擎 (`src/shared/`)
| 檔案 | 用途說明 |
| --- | --- |
| `src/shared/ledger-math.ts` | 純函式高精度帳務計算引擎：處理外幣換算、手續費、回饋、免稅退稅、實刷台幣反推匯率、4 種分帳演算法（最大餘數法確保加總零誤差）、最少轉帳結算、`trip_export_v1` JSON 與防公式注入 CSV 匯出。 |
| `src/shared/ledger-math.test.ts` | 帳務數學引擎的 8 組自動化單元測試。 |

### 後端 Cloudflare Worker API (`src/worker/`)
| 檔案 | 用途說明 |
| --- | --- |
| `src/worker/index.ts` | Worker 進入點，掛載 Hono App。 |
| `src/worker/types.ts` | Worker 環境綁定 (`Env`)、Session/User 型別與可注入依賴 (`AppDeps`) 定義。 |
| `src/worker/app.ts` | 主應用路由：全域安全標頭、CSRF 檢查、Owner 單次初始化、Passkey 登入、Step-Up 二次驗證、限時邀請／核准／撤銷／復原碼、多帳本建立與列表、即時匯率端點 `GET /api/fx/latest`、以及前端靜態資源轉發。 |
| `src/worker/security.ts` | `HMAC-SHA512` 雜湊、80-bit 復原碼產生、`__Host-` Cookie 組裝、`Origin`/`Sec-Fetch-Site` CSRF 驗證與 D1 滑動視窗限流。 |
| `src/worker/crypto.ts` | 應用層 **AES-256-GCM** 加解密模組（`HKDF-SHA512` 衍生 256-bit 金鑰、每筆獨立隨機 96-bit IV、AAD 紀錄防竄改綁定），負責 D1 敏感文字 (`enc:v1:`) 與 R2 收據圖片 (`FENC\x01`) 落地加密。 |
| `src/worker/session.ts` | Session 建立、驗證、24 小時自動無感輪替與 5 分鐘 Step-Up 權限檢查。 |
| `src/worker/webauthn.ts` | `@simplewebauthn/server` 驗證器封裝，處理 Passkey 註冊與登入挑戰。 |
| `src/worker/expenses-routes.ts` | 帳本規則與擁有者限定 AI 模型設定、消費 CRUD（以 `D1.batch` 原子寫入品項與分攤）、釘選、結算、收款本人限定確認標記、JSON/CSV 匯出。 |
| `src/worker/receipts-routes.ts` | R2 私人收據上傳（Magic Bytes 驗證）、私帳隔離圖片串流與 Step-Up 一鍵清空收據。 |
| `src/worker/ai-routes.ts` | Gemini API 代理：多模態對話（支援文字＋照片＋語音）、雙向文字與禮貌字卡翻譯、原生音訊語音翻譯、文字／語音一句話快記、長收據／菜單辨識、個人每分鐘與每日限流及用量紀錄。 |
| `src/worker/gemini.ts` | 呼叫 Google Gemini REST API 的薄封裝。 |
| `src/worker/fx.ts` | 免費多來源備援即時匯率查詢模組（含 1 小時記憶體快取）。 |
| `src/worker/test-utils/sqlite-d1.ts` | 以 Node 22 內建 `node:sqlite` 實作的記憶體 D1 轉接器（含 `batch` 交易與自動執行全部 `migrations/*.sql`）。 |
| `src/worker/app.security.test.ts` | 涵蓋認證、CSRF、邀請、撤銷、私帳隔離、R2、AI 模型權限、即時匯率與語音 API 的 9 大完整安全整合測試。 |

### 前端 React PWA (`src/client/`)
| 檔案 | 用途說明 |
| --- | --- |
| `src/client/main.tsx` | React 19 掛載入口。 |
| `src/client/index.css` | Tailwind v4 入口、柔和淺色 / OLED 深色 CSS 變數與 iOS 安全區域樣式。 |
| `src/client/types.ts` | 前端資料型別、外幣／台幣格式化、角色視角稱呼 (`formatMemberLabel`) 與日期時間格式化工具。 |
| `src/client/App.tsx` | 主外殼與狀態中心：iPhone 底部浮動導覽列／桌機左側欄、登入與首次帳本設定閘道、帳本首頁、一句話文字／語音快記彈窗、懸浮自動消失通知，以及 `React.lazy` 延遲載入各分頁與彈窗。 |
| `src/client/components/SwipeableExpenseRow.tsx` | 支援觸控與滑鼠拖曳的消費列表列（右滑釘選置頂、左滑拉出刪除、顯示時間與分帳摘要／缺項提示）。 |
| `src/client/components/ExpenseModal.tsx` | 新增／編輯消費彈窗：依帳本精簡幣別、右側淡灰「先付」選單、4 合 1 分帳下拉選單（平分／按項目／按份數／指定金額）、只選自己自動浮出私帳鎖頭、即時匯率抓取與「直接填帳單台幣」模式。 |
| `src/client/components/ExpenseDetailModal.tsx` | 消費詳情彈窗：日韓原文與中文品項對照、匯率手續費回饋退稅總覽、每人應付金額與底部收據縮圖放大檢視。 |
| `src/client/components/ReceiptCaptureModal.tsx` | 原地拍收據兩段式彈窗：選圖前只呈現相機／相簿兩鈕，選好後支援多張加選（最多 4 張）、補充提示詞、先存原圖或 AI 解析轉草稿。 |
| `src/client/components/TranslateTab.tsx` | AI 助手分頁：包含「推薦或詢問」（文字＋拍照翻譯菜單／介紹商品＋語音提問＋自動貼齊高度輸入框）與「翻譯字卡」（雙向文字與語音翻譯、免費語音朗讀、全螢幕店員字卡、AI 禮貌自訂字卡）。 |
| `src/client/components/SettleTab.tsx` | 結算與回顧分頁外殼：切換「結算轉帳」（收款本人限定確認、輸出 2x PNG 圖卡傳 LINE、JSON/CSV 匯出）與「花費回顧」。 |
| `src/client/components/TripReviewPanel.tsx` | 花費回顧儀表板：提供「整趟總覽」（4 大指標卡、可點擊每日趨勢圖、大家花費排行、分類比例）與「分天回顧」（每日外幣合計、當日大家花費與時間軸明細）。 |
| `src/client/components/FamilyTab.tsx` | 「設定」分頁：多帳本切換與新建、1～2 分鐘限時邀請與成員核准／重綁／撤銷、帳本預設匯率與分類、僅擁有者可見的「統一／按功能分開」AI 模型設定（含專屬語音模型）、清空 R2 收據與重播新手導覽。 |
| `src/client/components/TripSetupForm.tsx` | 共用新帳本初始設定表單與 `CreateTripModal`，讓首次啟用或建立新帳本時先配好幣別、即時匯率、手續費與分類再進入主畫面。 |
| `src/client/components/OnboardingTour.tsx` | Spotlight 聚光燈高亮新手導覽元件，支援 iPhone 與桌機版自動追蹤元素位置並可隨時重看。 |
| `src/client/components/MarkdownMessage.tsx` | 零依賴、防 XSS 的純 JSX Markdown 排版元件，將 AI 助手回覆渲染為標題、粗體、清單與程式碼樣式。 |
| `src/client/components/PhotoLightbox.tsx` | 全螢幕圖片放大檢視器，支援手機左右滑動切換多張照片、鍵盤切換與底部縮圖導覽。 |
| `src/client/components/BatchDraftsModal.tsx` | 多筆消費草稿批次確認彈窗：支援文字／語音一次說多筆或多張不同收據自動拆分，可逐筆微調或一鍵全部入帳。 |
| `src/client/components/MemberAvatar.tsx` | 成員專屬頭像元件：支援自訂壓縮方圖照片、10 色 × 17 種向量圖示／首字樣式與自動預設代表色。 |
| `src/client/components/AvatarPickerModal.tsx` | 專屬頭像選擇器彈窗：可上傳裁切個人照、挑代表色與向量圖示，僅限本人自行更換。 |
| `src/client/data/phrases.ts` | 內建日文與韓文常用禮貌快捷字卡（點餐、過敏、免稅、結帳等）。 |
| `src/client/lib/image-compress.ts` | 前端圖片縮放與 WebP（優先）／JPEG 壓縮工具。 |
| `src/client/lib/settlement-image.ts` | Canvas 2x Retina 結算圖卡生成器，供一鍵分享至 LINE 家族群組。 |
| `src/client/lib/speech.ts` | 跨瀏覽器麥克風錄音格式偵測（相容 iPhone Safari `audio/mp4` 與 Chrome `audio/webm`）與免費 `speechSynthesis` 語音朗讀工具。 |
| `src/client/lib/fx-client.ts` | 呼叫 `/api/fx/latest` 抓取即時匯率的前端封裝。 |
| `src/client/lib/env-detect.ts` | 偵測 LINE / IG / FB 內建瀏覽器與 WebAuthn 支援度。 |

---

## 效能最佳化摘要

1. **前端分塊與延遲載入**：透過 `React.lazy` 將 AI 助手、結算與回顧、設定分頁及各彈窗拆為按需載入區塊，並將 `react`、`@simplewebauthn/browser`、`lucide-react` 拆分獨立快取 chunk，降低手機漫遊首屏載入體積。
2. **D1 交易批次寫入 (`db.batch`)**：更新或新增消費明細與各成員分攤時，將所有 `DELETE` 與 `INSERT` 打包成單次 D1 原子批次請求，避免逐筆串行延遲並確保資料一致性。
3. **減少重複資料庫檢查**：`is_pinned` 欄位檢查以 `WeakSet` 快取於記憶體，每個資料庫實例僅檢查一次。
4. **圖片 WebP 壓縮與私有快取**：收據與菜單照片優先壓縮為 WebP 節省 30%～40% 上傳流量，讀取端搭配 `Cache-Control: private, max-age=3600` 減少重複下載。

---

## 常用指令

### 1. 自動化型別檢查與測試
```bash
npm run typecheck
npm test
```

### 2. 本機開發預覽（免 Cloudflare 帳號）
```bash
cp .dev.vars.example .dev.vars   # 填入 SESSION_SECRET、DATA_ENCRYPTION_KEY 與 GEMINI_API_KEY
npm run db:migrate:local
npm run preview                  # 開啟 http://localhost:8787
```

### 3. 一鍵清空本機測試資料重測
```bash
npm run db:reset:local && npm run preview
```

### 4. 部署到 Cloudflare（iPhone 實機驗證與正式上線）
```bash
npx wrangler login
npx wrangler d1 create family-trip-db          # 將 database_id 貼入 wrangler.jsonc
npx wrangler r2 bucket create family-trip-receipts
openssl rand -base64 36                        # 產生 SESSION_SECRET
npx wrangler secret put SESSION_SECRET
openssl rand -base64 36                        # 產生 DATA_ENCRYPTION_KEY（請務必妥善備份！）
npx wrangler secret put DATA_ENCRYPTION_KEY
npx wrangler secret put GEMINI_API_KEY
npm run db:migrate:remote
npm run deploy
```

> **重要備份提醒**：請務必將 `DATA_ENCRYPTION_KEY` 與 8 組管理員備用鑰匙一同存進密碼管理器（如 Apple 密碼 / 1Password）。D1 與 R2 落地皆為 AES-256-GCM 密文，若遺失這把金鑰將無法解密歷史帳目與收據圖片。

---

## 日後待升級清單（Roadmap）

- [ ] **iPhone PWA 隱私推播通知（Web Push + VAPID）**：部署到正式 Cloudflare HTTPS 網域後啟用；當有與本人相關的新分帳、收款確認或待核准家人時推播通用安全提醒（不將加密明細明文傳給外部推播伺服器），點開 App 解鎖後再看解密明細。
- [ ] **個人記帳本（Ledger）匯出格式最終對齊**：待確認個人 Ledger 實際欄位後，調整 `trip_export_v1` JSON / CSV 轉換器並實測匯入。
- [ ] **開放指定家人／共同管理員建立新帳本**：目前鎖定僅 Owner 可建帳本，日後可視需求加上權限開關讓共同管理員也能開新行程。
- [ ] **Cloudflare Cron Trigger 定期清理**：排程自動清除過期的 `sessions`、`webauthn_challenges` 與 `rate_limits` 紀錄。
- [ ] **不穩網路離線草稿保護**：若出國偶發無訊號時，記帳表單內容暫存於本機避免重打。

