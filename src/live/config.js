// Firebase（投影用的即時通道）。設定步驟見 docs/FIREBASE_SETUP.md。
// apiKey 不是密碼：Firebase 網頁 App 本來就把它放在前端；資料由資料庫安全規則保護（只有同一個 Google 帳號能讀寫）。
export const FIREBASE = {
  apiKey: '',
  databaseURL: '',
};
