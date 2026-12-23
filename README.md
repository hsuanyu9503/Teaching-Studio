# Teaching Studio

給老師用的網頁電子白板：教材展示、流暢書寫、課堂輔助工具。
主要裝置是 iPad + Apple Pencil，用 Safari 開啟或加到主畫面（PWA）使用。

## 目前功能

- 教材庫按「新增」建立教材，再用頁面欄的「＋」加入 PDF（勾選頁面）、圖片或空白頁；每一頁都能直接用 Apple Pencil 書寫，筆跡是獨立圖層，原始 PDF 不會被修改
- 原子筆 6 色、螢光筆 5 色、橡皮擦（整筆／局部）、套索選取（移動、複製、刪除、換色）
- 雷射筆：發光後自動淡掉、不留筆跡，投影端同步顯示（紅／綠／藍，軌跡或光點）
- 復原／重做（兩指點一下復原、三指點一下重做）
- 只有 Pencil 能寫，手指負責拖動、縮放與左右滑動翻頁
- 頁面縮圖側欄：跳頁、「＋」新增頁面（空白頁／圖片／PDF）、刪除頁面；手指滑動捲動清單，按住縮圖浮起來後拖曳調整順序（其他縮圖即時讓位）
- 放大後 PDF 與筆跡都維持清晰
- 備課檔存在裝置本機（IndexedDB），重新整理不會遺失；可離線使用
- 備課範本 + 班級上課紀錄：每班筆跡分開，上課加的頁只屬於該班，可「存回範本」
- 匯出 PDF：原檔頁面保持向量、筆跡以向量疊上；可匯出範本或某班的上課紀錄
- Google 雲端硬碟同步（隱藏的應用程式資料夾），多台裝置自動合併；設定見 [docs/GOOGLE_SETUP.md](docs/GOOGLE_SETUP.md)
- 隱私權政策：[privacy.html](https://hsuanyu9503.github.io/Teaching-Studio/privacy.html)（`public/privacy.html`，教材庫下方有連結）
- 投影端：教室電腦打開 `#projector`，即時顯示 iPad 目前的頁面與筆跡（Firebase）；設定見 [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md)
- 老師專用筆跡（眼睛按鈕）：只有 iPad 看得到，投影與匯出都不會出現；平常顯示為淡色＋紫色光暈
- 文字方塊：字級、顏色、外框或便利貼底色；可拖移、改寬度；切到老師專用時建立的文字方塊投影端看不到
- 每頁備註：分「文字」「網址」兩頁，只有 iPad 看得到；網址貼上後變成只顯示名稱的按鈕（名稱可改），每個網址可切換「App／Safari」：App是在 iPad 上疊一層打開、可以直接操作，不允許內嵌的網站切成 Safari（投影時，Safari 的網址在教室電腦開新視窗，iPad 關閉時自動關掉）；投影中一般網址預設「投影端和 iPad 都打開」（兩邊各自操作、不同步），也可選「在投影端顯示」（YouTube 自動播放並可從 iPad 遙控、Google 簡報等）或「在 iPad 上開啟」（搭配螢幕鏡像），關閉後回到白板
- 遮罩：備課時蓋住答案，上課時手指點一下掀開；每班各自記住掀開狀態，投影端看起來就是空白紙面，掀開時答案淡入
- 教材管理：資料夾（跟著同步，空資料夾也會）、搜尋、排序（最近修改／名稱／建立日期）、格狀或列表檢視、多選移動、匯出（PDF 或只含選取教材的備份檔）或刪除
- 學生書寫區：上課投影時在 iPad 拉出一塊範圍（可移動、拖四角改大小、關閉），學生在教室觸控螢幕的框內用四色筆書寫，橡皮擦只擦學生寫的；內容存進這班的上課紀錄
- 課堂工具：倒數計時（轉盤設定時間）、抽籤（輪流抽或每次隨機，排除缺席）、分組，結果同步顯示在投影端；每班一份學生名單
- 外觀：淺色、深色或跟著系統
- 介面字體：[芫荽](https://github.com/ButTaiwan/iansui)（SIL Open Font License 1.1），離線也能顯示
- 完整備份檔（zip）與還原，可存到「檔案」或雲端硬碟，換 iPad 時搬資料

## 開發

```bash
npm install
npm run dev      # 開發伺服器（--host，可用同網段的 iPad 連線測試）
npm run build    # 建置到 dist/
npm run preview  # 預覽建置結果
```

> iPad 測試 Service Worker 與 `crypto.subtle` 需要 https（或 localhost）。用 `npm run dev` 從 iPad 連區網 IP 時，
> PWA 與離線功能不會啟用，但書寫與 PDF 都可以測。

部署：推到 `main` 後由 GitHub Actions 建置並發布到 GitHub Pages（`.github/workflows/deploy.yml`）。

架構與資料結構說明請看 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
