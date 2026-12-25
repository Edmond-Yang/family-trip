/**
 * 一次性「已登入裝置」與「通行密鑰平台」名稱重新填寫開關。
 *
 * - `true`：已登入使用者開啟網站時自動執行一次高精準偵測，
 *   將目前登入紀錄與推播裝置（`sessions.device_label` / `push_subscriptions.device_label`）填為純裝置機型（例：`iPhone 16/17 Pro Max`），
 *   並將對應 Passkey 通行密鑰平台（`webauthn_credentials.device_label`）填為鑰匙圈平台（`Apple iCloud` / `Google 密碼管理` / `Windows Hello`）；
 *   每個登入階段與每個平台皆嚴格僅執行一次。
 * - `false`：停用一次性重填路由，並自動清除瀏覽器 `localStorage` 標記與 D1 `system_settings` 追蹤紀錄。
 */
export const ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH = true;

export const DEVICE_LABEL_REFRESH_STORAGE_PREFIX = 'ft_device_label_refresh_';
export const DEVICE_LABEL_REFRESH_STORAGE_VERSION = 'v3';
export const DEVICE_LABEL_REFRESH_DB_PREFIX = 'device_label_refresh:';
export const DEVICE_LABEL_REFRESH_DB_VERSION_PREFIX =
  'device_label_refresh:v3:';
