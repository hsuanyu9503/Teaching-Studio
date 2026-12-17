# 設定投影用的 Firebase

投影端（教室電腦打開 `https://hsuanyu9503.github.io/Teaching-Studio/#projector`）透過 Firebase Realtime Database
即時接收老師 iPad 的目前頁面與筆跡。只傳筆跡和頁碼，資料量很小，免費方案（Spark）就夠用。
PDF 不經過 Firebase，投影端從你的 Google 雲端硬碟讀。

Firebase 要加到**之前建立 Google 用戶端 ID 的同一個 Google Cloud 專案**（Teaching Studio），登入才會通。大約 10 分鐘。

## 步驟

1. 打開 <https://console.firebase.google.com/>，用同一個 Google 帳號登入。
2. **把 Firebase 加到現有專案**：「建立專案」（或「新增專案」）→ 在輸入名稱的畫面下方選
   **「將 Firebase 新增至 Google Cloud 專案」**→ 選 `Teaching Studio` → 一路「繼續」。
   Google Analytics 可以關閉 →「新增 Firebase」。
3. **啟用 Google 登入**：左側「建構」→ **Authentication** →「開始使用」→「登入方式」分頁 → **Google** → 啟用，
   專案支援電子郵件選你自己 →「儲存」。
   再到 Authentication 的「設定」分頁 →「授權網域」→「新增網域」→ `hsuanyu9503.github.io`。
4. **建立資料庫**：左側「建構」→ **Realtime Database** →「建立資料庫」：
   - 位置：**新加坡（asia-southeast1）**（離台灣最近）
   - 安全性規則：「以**鎖定模式**啟動」→「啟用」
5. **設定安全規則**：Realtime Database 的「規則」分頁，整個換成下面這段 →「發布」：

   ```json
   {
     "rules": {
       "rooms": {
         "$uid": {
           ".read": "auth != null && auth.uid === $uid",
           ".write": "auth != null && auth.uid === $uid"
         }
       }
     }
   }
   ```

   意思是：每個 Google 帳號只能讀寫自己的投影資料，別人（包含知道網址的人）都讀不到。
6. **取得設定值**：左上角齒輪 →「專案設定」→「一般」→ 最下面「你的應用程式」→ 點網頁圖示 `</>` →
   暱稱填 `Teaching Studio`（不用勾 Hosting）→「註冊應用程式」。
   畫面上的 `firebaseConfig` 裡有兩個值要給 Claude：
   - `apiKey`（像 `AIzaSy...`）
   - `databaseURL`（像 `https://teaching-studio-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app`）

   如果 `firebaseConfig` 裡沒有 `databaseURL`，到 Realtime Database 頁面最上方複製網址（`https://…firebasedatabase.app`）。
   這兩個值不是密碼，Firebase 網頁 App 本來就放在前端；資料由第 5 步的規則保護。

## 使用方式

1. iPad 書寫畫面右上的 **投影** 按鈕（螢幕圖示）→ 第一次會要求 Google 登入 → 按鈕變綠色就是投影中。
2. 教室電腦用 Chrome / Edge 打開 `https://hsuanyu9503.github.io/Teaching-Studio/#projector`
   （或打開首頁，點頁尾的「教室電腦：開啟投影畫面」）
   → 「用 Google 帳號登入」（同一個帳號）→ 按右上「全螢幕」。
   這台電腦之後打開會自動連線，不用再登入。
3. 投影端只顯示頁面與筆跡，跟著老師翻頁、放大；老師寫字時同步顯示。
4. 再按一次 iPad 的投影按鈕 →「停止投影」，投影端回到等待畫面。

## 常見問題

- **投影端顯示「需要重新連線 Google 雲端硬碟」**：投影端要從雲端硬碟下載這份教材的 PDF，
  但 Google 的雲端硬碟權杖一小時就會過期。點一下按鈕即可。下載過的 PDF 會留在這台電腦，下次不用再下載。
- **投影端顯示「這份 PDF 還沒上傳到雲端硬碟」**：iPad 剛匯入的 PDF 要先同步上去；確認 iPad 有網路，
  投影開始時會自動上傳，投影端也會自動重試。
- **登入時出現「Firebase 不接受這個 Google 登入」**：Firebase 不在同一個 Google Cloud 專案。
  可以在 Authentication → 登入方式 → Google → 展開「將外部專案的用戶端 ID 加入許可清單」，
  貼上 `719169406522-cb6pf6lcdfjs8d2tsdtpukfbshq262re.apps.googleusercontent.com`。
- **投影端右上角的小圓點**：綠色＝已連線；紅色＝斷線，會自動重連。
