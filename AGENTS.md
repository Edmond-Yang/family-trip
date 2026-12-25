# Family Trip — Project Guide for AI Agents

家族旅遊分帳與隨行 AI 助手（Cloudflare Workers Hono + D1 + R2 + React 19 + Vite 6 + Tailwind CSS v4 + WebAuthn Passkey）。

## Verification Commands
```bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
npm run typecheck   # tsc -p tsconfig.client.json --noEmit && tsc -p tsconfig.worker.json --noEmit
npm run test        # vitest run (ledger-math + app.security)
npm run build       # vite build
```
修改完畢務必跑過 `typecheck && test && build`。

## Directory & File Map

### Shared (`src/shared/`)
- `ledger-math.ts` — 純函式分帳與結算核心（`equal` / `itemized` / `shares` / `exact`、實刷台幣反推匯率、手續費、回饋、外幣與台幣退稅、最少轉帳與單一收款中心結算、CSV / `trip_export_v1` 匯出）。
- `ledger-math.test.ts` — 分帳與結算單元測試。

### Backend Worker (`src/worker/`)
- `index.ts` — Worker 進入點。
- `app.ts` — Hono app 建立、安全標頭、CSRF 防護、Passkey 註冊／登入／Step-Up／復原碼、行程建立與列表、成員管理、邀請連結與即時同步狀態（`/api/trips/:tripId/sync-state`）。
- `expenses-routes.ts` — 行程設定（`PATCH /api/trips/:tripId/settings`）、消費 CRUD（`/api/trips/:tripId/expenses`）、結算與收款標記（`/api/trips/:tripId/settlement`）、匯出（`/api/trips/:tripId/export`）。
  - **權限規則**：修改與刪除消費僅限 `paid_by`、`created_by`、`owner` 或 `admin`；收款標記僅限收款本人；AI 模型設定與用量統計僅限 `owner`。
- `ai-routes.ts` — Gemini 多模態路由：旅遊對話 `/ai/chat`、文字與語音雙向翻譯 `/ai/translate` & `/ai/translate-audio`、一句話／語音快記 `/ai/parse-text`、菜單／多收據拍照解析 `/ai/parse-image`、商品約略計算機 `/ai/price-calc`、用量統計 `/ai/usage`。
- `receipts-routes.ts` — 私有 R2 收據上傳／加密儲存（`FENC\x01`）／讀取／Step-Up 清空。
- `crypto.ts` / `session.ts` / `security.ts` / `webauthn.ts` / `fx.ts` / `gemini.ts` — AES-256-GCM 欄位加密、Session 輪換、限流、WebAuthn 驗證、即時匯率快取、Gemini API 封裝。
- `app.security.test.ts` — 整合與安全測試（使用 `test-utils/sqlite-d1.ts` 離線模擬 D1）。

### Frontend Client (`src/client/`)
- `App.tsx` — 主殼層（4 分頁：`記帳` / `AI 助手` / `結算` / `設定`）、Hero 餘額卡、4 格快速操作（`拍收據` / `快記` / `比價算` / `新增`）、`全部明細` 與 `我先付` 對帳檢視、背景自動同步與 Modal 調度。
- `types.ts` — 前端共用型別與金額／時間格式化工具。
- `index.css` — 主題 CSS 變數（淺／深色）、安全區域間距與 AI 思考動畫（`@keyframes aiSoftHalo`）。
- `components/`：
  - `ExpenseModal.tsx` — 新增／編輯消費表單（Hero 金額＋稅金折扣＋實刷台幣反推匯率、5 種分法含個人私帳、收據翻譯明細內嵌編輯、折疊次要設定）。
  - `ExpenseDetailModal.tsx` — 消費詳情、明細中原文對照、收據縮圖燈箱、權限判斷編輯按鈕。
  - `SwipeableExpenseRow.tsx` — 消費列（右滑釘選、左滑刪除，依 `canEdit` 控制）。
  - `PriceCalcModal.tsx` — 商品約略計算機（本地即時算式換算 + 拍照／語音／自然語句 AI 估價 + 折扣／手續費／回饋／退稅試算 + 帶入記一筆）。
  - `ReceiptCaptureModal.tsx` / `BatchDraftsModal.tsx` — 多張收據拍攝與批次草稿確認。
  - `TranslateTab.tsx` — AI 旅遊對話、雙向口譯、禮貌字卡與語音翻譯。
  - `SettleTab.tsx` / `TripReviewPanel.tsx` — 結算轉帳、收款標記與花費回顧圖表。
  - `FamilyTab.tsx` / `TripSetupForm.tsx` — 行程設定、成員核准／撤銷、一次性 QR 邀請與換機重綁、同步偏好、AI 模型與用量（Owner 限定）。
  - `AiThinkingIndicator.tsx` / `MemberAvatar.tsx` / `AvatarPickerModal.tsx` / `PhotoLightbox.tsx` / `MarkdownMessage.tsx` / `OnboardingTour.tsx` — 共用 UI 元件。
- `lib/` — `speech.ts`（錄音格式偵測）、`image-compress.ts`、`fx-client.ts`、`receipt-draft.ts`、`settlement-image.ts`、`env-detect.ts`。

## Coding & UI Conventions
- **語言**：使用者面向文案一律使用自然台灣繁體中文，語氣精簡直覺。
- **幣別顯示**：不要用括弧包住幣別代號（如 `(NT$)`、`（原幣）`），改用輸入框內嵌淡色幣別標籤（`NT$` / `KRW` / `JPY`）或小型徽章。
- **敏感資料與安全**：D1 內的消費標題／備註／品項與 R2 收據圖檔皆經應用層加密；新增路由務必檢查 `authUser` 與 `getTripRole`。
- **效能**：大型分頁與 Modal 維持 `React.lazy` 拆分，避免拖慢手機首屏載入。
