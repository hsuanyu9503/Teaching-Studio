# 設定 Google 雲端硬碟同步

Teaching Studio 把資料同步到你自己 Google 雲端硬碟的「應用程式資料」隱藏資料夾（appDataFolder）。
這個資料夾只有 Teaching Studio 讀得到，Teaching Studio 也只讀得到這個資料夾，看不到你的其他檔案。
它不佔用你看得到的檔案清單，但會計入雲端硬碟容量。

要讓網頁能用 Google 登入，需要一個 **OAuth 用戶端 ID**。這是免費的，大約 10 分鐘。

## 步驟

1. 用電腦打開 <https://console.cloud.google.com/>，用你的 Google 帳號登入。
2. **建立專案**：左上角專案選單 →「新增專案」→ 名稱填 `Teaching Studio` →「建立」，完成後確認左上角已切換到這個專案。
3. **啟用 Google Drive API**：上方搜尋「Google Drive API」→ 點進去 →「啟用」。
4. **設定 OAuth 同意畫面**（選單「API 和服務」→「OAuth 同意畫面」，新版介面叫「Google Auth Platform」）：
   - 「開始」：應用程式名稱 `Teaching Studio`，使用者支援電子郵件選你自己。
   - 目標對象選 **外部**。
   - 聯絡資訊填你的 Email，同意政策後「建立」。
5. **加入測試使用者**：「目標對象」（Audience）→「測試使用者」→「新增使用者」→ 填你自己的 Gmail（之後要同步的帳號）→ 儲存。
   - 發布狀態維持 **測試中** 即可，不需要送審。
6. **加入權限範圍**：「資料存取」（Data access）→「新增或移除範圍」→ 搜尋 `drive.appdata`，
   勾選 `.../auth/drive.appdata`（查看、建立及刪除 Google 雲端硬碟中的這個應用程式設定資料）→「更新」→「儲存」。
7. **建立用戶端 ID**：「用戶端」（Clients）→「建立用戶端」：
   - 應用程式類型：**網頁應用程式**
   - 名稱：`Teaching Studio`
   - 已授權的 JavaScript 來源 →「新增 URI」：`https://hsuanyu9503.github.io`
     （只填到網域，**不要**加 `/Teaching-Studio/`，結尾也不要斜線）
   - 「已授權的重新導向 URI」留空 →「建立」。
8. 畫面會顯示 **用戶端 ID**，長得像 `123456789012-xxxxxxxx.apps.googleusercontent.com`。
   把它傳給 Claude（或自己填進 `src/sync/config.js` 的 `GOOGLE_CLIENT_ID`）。
   用戶端 ID 不是密碼，可以放在網頁程式裡；**用戶端密碼（client secret）不需要，也不要提供**。

## 開放給其他人使用（發布為正式版）

測試中的 App 只有「測試使用者」名單上的帳號能登入。要讓朋友直接用自己的 Google 帳號登入，就發布成正式版。
`drive.appdata` 屬於「非敏感」權限，不需要 Google 的完整審查。

1. 「品牌宣傳」（Branding）：
   - 應用程式首頁：`https://hsuanyu9503.github.io/Teaching-Studio/`
   - 應用程式隱私權政策連結：`https://hsuanyu9503.github.io/Teaching-Studio/privacy.html`
   - 已授權網域：`hsuanyu9503.github.io`
   - 不要上傳應用程式標誌（上傳標誌就需要送審）→「儲存」。
2. 「目標對象」（Audience）→ 發布狀態「發布應用程式」→ 確認。狀態變成「實際運作中」（In production）。
3. 若畫面要求驗證網域擁有權，依指示到 Google Search Console 驗證 `https://hsuanyu9503.github.io/Teaching-Studio/`。

發布後每個人用自己的 Google 帳號登入，資料各自分開：教材在各自的裝置與雲端硬碟，投影資料在 Firebase 各自帳號的位置。
投影使用的 Firebase 免費方案同時最多 100 個連線。

## 第一次連接時會看到

- 「Google 尚未驗證這個應用程式」：因為是你自己建立、測試中的 App。點「繼續」。
- 權限畫面請**勾選**雲端硬碟應用程式資料那一項，否則無法同步。

## 常見問題

- **登入視窗出現 `origin_mismatch` / `redirect_uri_mismatch`**：第 7 步的 JavaScript 來源要剛好是 `https://hsuanyu9503.github.io`。
- **`access_denied`**：第 5 步沒有把這個 Gmail 加成測試使用者。
- **換 iPad 或多一台裝置**：用同一個 Google 帳號連接就會自動下載。
- **想清空雲端資料**：雲端硬碟網頁版 → 設定 →「管理應用程式」→ Teaching Studio →「刪除隱藏的應用程式資料」。
  本機資料不受影響，下次同步會重新上傳。
