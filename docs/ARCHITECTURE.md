# Teaching Studio 架構說明

給老師用的網頁電子白板。主要裝置是 iPad + Apple Pencil（Safari 或加到主畫面的 PWA）。
書寫手感以 Goodnotes 為標竿；書寫輸入程式來自通過手感測試的原型，修改時以「手感不可退步」為第一原則。

## 原則

- **不用資料庫伺服器**。資料存在裝置本機（IndexedDB），之後同步到老師自己 Google 雲端硬碟的隱藏資料夾（`appDataFolder`），並提供匯出 PDF / 備份檔。
- **原始 PDF 只讀不寫**。筆跡永遠是獨立圖層，以頁面座標儲存，和解析度無關。
- **一份範本、多個班級**。備課範本只有一份；上課時的筆跡存在各班自己的圖層，可「存回範本」。

## 程式結構

```
index.html                 進入點（PWA manifest 由 vite-plugin-pwa 產生）
src/main.js                路由（#m-<id> 開教材，否則教材庫）、Service Worker 註冊
src/lib/db.js              IndexedDB 包裝（stores: materials / files / ink）
src/lib/store.js           備課檔的讀寫、PDF 匯入、刪除
src/lib/ids.js             全域唯一 id、筆畫 z 順序
src/pdf/pdf.js             PDF.js 包裝：開檔快取、整頁或區塊算繪
src/ink/stroke.js          筆畫幾何與繪製（原型移植：perfect-freehand 參數、螢光筆 multiply）
src/editor/editor.js       書寫畫面：輸入、手勢、翻頁、縮放、復原、PDF 圖層管理
src/editor/sidebar.js      頁面縮圖側欄：跳頁、長按拖曳排序
src/editor/pagepaint.js    空白頁格線、縮圖與封面算繪
src/library/library.js     教材庫：匯入 PDF、新增空白筆記、重新命名、刪除、匯出 PDF、備份／還原
src/export/pdfexport.js    匯出 PDF（pdf-lib，動態載入）
src/export/backup.js       完整備份檔的產生與還原
src/export/zip.js          不壓縮的 zip 寫入／讀取（備份檔格式）
src/ui/                    對話框、提示、圖示
scripts/copy-pdfjs.mjs     把 PDF.js 的 cmaps / 標準字型 / wasm 複製到 public/pdfjs（建置前自動執行）
```

## 座標系統

- 每一頁有自己的「世界座標」，原點在頁面左上角，單位是 **PDF point × 2**（`PT = 2`）。
  A4 橫式約 1684 × 1190，和書寫原型的 1600 × 1000 頁面尺度接近，筆的粗細手感一致。
- 空白頁預設 1600 × 1000；在某頁後面插入空白頁時，沿用該頁的尺寸。
- 筆畫點以世界座標存（小數兩位），與螢幕解析度、縮放無關。投影端、縮圖、匯出都直接用同一份資料重畫。

## 資料結構（IndexedDB `teaching-studio`，版本 2）

### `materials`：備課範本（keyPath `id`）

```js
{
  id, v: 1, kind: 'template',
  title, createdAt, updatedAt,
  pages: [
    { id, type: 'pdf',   fileId, index, w, h },          // PDF 的第 index 頁（0 起算）
    { id, type: 'blank', w, h, bg: 'blank'|'grid'|'lines' }, // 插入的空白頁
  ],
  fileIds: [fileId],        // 這份教材用到的原始檔
  lastPageId,               // 上次停留的頁面
  cover: Blob | null,       // 教材庫封面（第一頁縮圖），內容變動時清空、由教材庫重新產生
}
```

頁面有自己的 `id`，和在 PDF 中的位置無關，所以插入、刪除、調整順序都不影響筆跡的對應。

### `files`：原始檔（keyPath `id`，index `sha256`）

```js
{ id, name, type: 'application/pdf', size, sha256, pageCount, createdAt, blob }
```

同一份 PDF 匯入兩次會共用同一筆（以 sha256 判斷）。刪除教材時，只有不再被任何教材使用的檔案才會刪除。
之後同步到雲端硬碟時，投影端用 `sha256` / 雲端檔案 id 取得 PDF，不需要經過即時資料庫。

### `ink`：筆跡（keyPath `[materialId, layerId, pageId]`，index `materialId`）

```js
{ materialId, layerId, pageId, updatedAt, strokes: [
  { id, z, t: 'pen'|'hl', c: '#rrggbb', s: 粗細, p: [x, y, 壓力, x, y, 壓力, ...] },
] }
```

- 一頁、一個圖層一筆紀錄；寫完一筆約 0.4 秒後只存那一頁，存檔量小。
- 筆畫 `id` 是全域唯一字串、`z` 以時間為主並單調遞增，之後多裝置同步或即時投影時可以直接合併。
- **圖層 `layerId`**
  - `tpl`：範本本身的筆跡（本次實作的唯一圖層）
  - `lesson:<lessonId>`：某個班級上課時的筆跡
  - `private:<...>`：（之後）老師專用圖層，不送到投影端
  - 遮罩揭曉也會是一個圖層（遮罩形狀 + 是否已揭開）

### `classes`：班級（keyPath `id`，v2 新增）

```js
{ id, name, createdAt, updatedAt }
```

### `lessons`：上課紀錄（keyPath `id`，index `materialId`、`classId`，v2 新增）

```js
{ id, materialId, classId, createdAt, updatedAt, lastPageId,
  pages: [ { id, type: 'blank', w, h, bg, afterId } ] } // 只屬於這個班的頁，排在範本頁 afterId 之後（null = 最前面）
```

- **每班每份教材一筆**，下次上課接著寫（不依日期分開）。
- 上課畫面 = 範本頁（`materials.pages`）+ 本班加的頁（依 `afterId` 插入，`store.mergePages`）。
  範本筆跡 `tpl` 唯讀墊在下面，只寫入本班圖層 `lesson:<id>`；橡皮擦、套索只作用在本班圖層。
- 上課模式只能插入／刪除「本班加的頁」；範本頁的刪除與排序只能在備課模式做。
  範本頁被刪掉時，掛在它後面的本班頁會排到最後。
- **存回範本**（這一頁或全部頁面）：本班筆跡「移到」範本圖層（本班畫面看起來不變、不會重複疊兩份），
  本班加的頁會依原位置插入範本、成為所有班都看得到的頁。
- 刪除班級會一併刪除它在所有教材上的上課紀錄與筆跡；刪除教材也會刪除各班的上課紀錄。
- 路由：`#m-<教材id>` 備課、`#m-<教材id>/c-<班級id>` 上課。

## 匯出 PDF

- 用 pdf-lib（第一次匯出時才載入，也已預先快取，可離線）。
- PDF 頁：用 `copyPages` 把原檔頁面原封不動複製，文字仍是向量、可搜尋，檔案不會因重新算繪而變大或變糊。
- 空白頁：依頁面大小（世界座標 ÷ `PT`）建立新頁，重畫格線或橫線。
- 筆跡以向量畫在上面：原子筆是 perfect-freehand 算出的外框（與畫面同一組參數），填色；
  螢光筆是圓頭線條，50% 透明 + Multiply 混合，與畫面相同。順序也與畫面相同：先螢光筆、再原子筆。
- 座標：PDF.js 的 viewport transform `M` 把 PDF 使用者座標轉成畫面座標（含 `/Rotate` 與裁切），
  匯出時把世界座標 ÷ `PT` 後乘上 `M⁻¹`；`drawSvgPath` 本身會翻轉 y，矩陣中已抵消。
- 匯出範本：只有範本圖層。匯出某班：範本筆跡 + 本班筆跡，並包含本班加的頁面（依 `mergePages` 的順序）。

## 備份檔

一般的 zip（不壓縮；PDF 本身已壓縮過）：

```
backup.json     { format:'teaching-studio-backup', version:1, schema:2, exportedAt,
                  materials（不含封面）, classes, lessons, ink, files（不含內容） }
files/<id>.pdf  PDF 原檔
```

- 還原是「合併」：備份裡的紀錄依 id 寫入，同 id 以備份為準；這台裝置上其他資料不動。PDF 原檔已存在（同 id）就略過。
- 還原時封面設為 null，回到教材庫會重新產生。
- iPad 上存檔：產生完成後跳出對話框，按下按鈕才呼叫 `navigator.share({files})`（需要使用者的點擊），
  可存到「檔案」、iCloud、Google 雲端硬碟或 AirDrop；不支援分享檔案的瀏覽器改用下載。
- 上次備份時間存在 `localStorage['ts-last-backup']`，顯示在教材庫底部。
- 讀取器也支援 deflate 壓縮的 zip（`DecompressionStream`），之後若改成壓縮格式仍能讀舊檔。

## 之後的擴充（本次未實作，但資料結構已預留）

| 功能 | 規劃 |
| --- | --- |
| 雲端同步 | Google 登入後同步到 `appDataFolder`：教材 JSON、每頁筆跡 JSON、原始 PDF。以 `updatedAt` 和筆畫 id 合併。 |
| 投影端 | 乾淨的唯讀頁面，不顯示工具面板。Firebase Realtime Database 只傳「目前教材、頁面 id、筆畫增刪」；PDF 由投影端自己從雲端硬碟讀取。老師專用圖層不送出。 |
| 課堂工具 | 計時器、抽籤、分組：獨立模組，資料（學生名單）掛在 `classes`。 |

## 繪製與效能

- 雙層 canvas（原型設計）：`scene` 畫頁面底圖、PDF、已完成筆畫；`live` 用 `desynchronized` 低延遲 context，只畫正在書寫的筆畫、選取框、套索、橡皮擦游標。
- 書寫輸入：Pointer Events + `getCoalescedEvents`（不漏點）+ `getPredictedEvents`（降低延遲感）、壓力感、perfect-freehand 平滑化。
- PDF 清晰度：
  - **整頁基礎圖**：以「整頁大小 × 裝置像素比」算繪，快取最近 4 頁（目前頁與前後頁預先算好，翻頁時立即顯示）。
  - **放大清晰區塊**：放大超過基礎圖解析度時，停手約 0.16 秒後只算繪看得到的範圍（加一點邊界），疊在基礎圖上。縮放中先顯示放大的基礎圖，不會卡頓。
  - 注意 iPad Safari 的 canvas 限制：單張約 1670 萬像素、總記憶體有限，所以不用的 canvas 會立刻歸零釋放。
- 手勢：Pencil 書寫；單指在整頁大小時左右滑動翻頁（相鄰頁跟著滑入）、放大時拖動；雙指縮放；兩指點一下復原、三指點一下重做。
- 工具轉盤（C 形弧，仿 Apple Pencil 工具盤；上端是顏色與粗細，選到時在外圈展開第二層弧；預設在筆尖左側、可在設定改右側，靠邊自動翻面）：網頁收不到 Apple Pencil Pro 的按壓（squeeze）訊號，改為「筆尖點下後不動約 0.5 秒」叫出；往工具方向滑過去放開即切換，或原地放開後再點選。可在設定關閉。
- 復原/重做以「每一頁」為單位，切換頁面後回來仍可復原。

## PWA 與離線

- `vite-plugin-pwa` 產生 Service Worker，預先快取程式、PDF.js worker、中日韓字型對照表（cmaps）、標準字型與 wasm 解碼器，**教室沒有網路也能開 PDF**。
- 有新版本時不會自動重新整理（避免上課書寫到一半被刷新），而是顯示提示讓老師自己點更新。
- Safari 對一般網站的資料可能在 7 天未使用後清除；**加到主畫面**的 PWA 不受此限。匯入時會呼叫 `navigator.storage.persist()`。
