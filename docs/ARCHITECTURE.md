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
src/main.js                路由（#m-<id> 開教材、#projector 投影端，否則教材庫）、Service Worker 註冊
src/lib/db.js              IndexedDB 包裝（stores: materials / files / ink / classes / lessons / sync）
src/lib/store.js           備課檔的讀寫、PDF 匯入、刪除
src/lib/ids.js             全域唯一 id、筆畫 z 順序
src/pdf/pdf.js             PDF.js 包裝：開檔快取、整頁或區塊算繪
src/ink/stroke.js          筆畫幾何與繪製（原型移植：perfect-freehand 參數、螢光筆 multiply）
src/editor/editor.js       書寫畫面：輸入、手勢、翻頁、縮放、復原、PDF 圖層管理
src/editor/sidebar.js      頁面縮圖側欄：跳頁、手指滑動捲動、按住 0.3 秒浮起後拖曳排序（其他縮圖即時讓位、邊緣自動捲動）
src/editor/notes.js        每頁備註（文字／網址兩頁）；網址點一下打開（投影中在投影端打開）
src/editor/addpages.js     用圖片或 PDF 新增頁面（圖片轉成一頁 PDF；PDF 勾選頁面）
src/editor/pagepaint.js    空白頁格線、縮圖與封面算繪
src/library/library.js     教材庫：新增教材、重新命名、刪除、匯出 PDF、備份／還原（桌機可把 PDF 拖進來建立教材）
src/export/pdfexport.js    匯出 PDF（pdf-lib，動態載入）
src/export/backup.js       完整備份檔的產生與還原
src/export/zip.js          不壓縮的 zip 寫入／讀取（備份檔格式）
src/sync/auth.js           Google 登入（GIS token 模式，只要求 drive.appdata）
src/sync/drive.js          Drive API v3（appDataFolder 的列出、上傳、下載、刪除）
src/sync/sync.js           同步引擎：比對、上傳、下載、合併
src/sync/config.js         Google OAuth 用戶端 ID（設定見 docs/GOOGLE_SETUP.md）
src/live/fb.js             Firebase 登入（REST）、Realtime Database 寫入佇列與即時讀取（SSE）
src/live/cast.js           老師端：把目前頁面的差異送到投影端
src/live/config.js         Firebase 設定（設定見 docs/FIREBASE_SETUP.md）
src/projector/projector.js 投影端畫面（#projector）
src/tools/tools.js         課堂工具：倒數計時、抽籤、分組、學生名單
src/ui/                    對話框、提示、圖示、外觀（theme.js：淺色／深色／系統）
scripts/copy-pdfjs.mjs     把 PDF.js 的 cmaps / 標準字型 / wasm 複製到 public/pdfjs（建置前自動執行）
```

## 座標系統

- 每一頁有自己的「世界座標」，原點在頁面左上角，單位是 **PDF point × 2**（`PT = 2`）。
  A4 橫式約 1684 × 1190，和書寫原型的 1600 × 1000 頁面尺度接近，筆的粗細手感一致。
- 空白頁預設 1600 × 1000；在某頁後面插入空白頁時，沿用該頁的尺寸。
- 筆畫點以世界座標存（小數兩位），與螢幕解析度、縮放無關。投影端、縮圖、匯出都直接用同一份資料重畫。

## 資料結構（IndexedDB `teaching-studio`，版本 3）

### `materials`：備課範本（keyPath `id`）

```js
{
  id, v: 1, kind: 'template',
  title, createdAt, updatedAt,
  pages: [
    { id, type: 'pdf',   fileId, index, w, h },          // PDF 的第 index 頁（0 起算）
    { id, type: 'blank', w, h, bg: 'blank'|'grid'|'lines' }, // 插入的空白頁
  ],
  // 用圖片或其他 PDF 新增的頁面也是 type:'pdf'，指向另一個 fileId（見「用圖片或 PDF 新增頁面」）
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
  { id, z, t: 'text', r: [x0, y0, x1, y1], s: '文字', c: '#rrggbb', f: 字級, b: ''|'line'|'y'|'b'|'p'|'g' },
] }
```

- 文字方塊（`t:'text'`）和筆畫放在同一個圖層，所以復原、同步合併、投影、存回範本、老師專用都不用另外處理。
  `r` 的高度依內容自動算好存下來；`b` 是樣式：無、外框、黃／藍／粉／綠便利貼。

- 一頁、一個圖層一筆紀錄；寫完一筆約 0.4 秒後只存那一頁，存檔量小。
- 筆畫 `id` 是全域唯一字串、`z` 以時間為主並單調遞增，之後多裝置同步或即時投影時可以直接合併。
- **圖層 `layerId`**
  - `tpl`：範本本身的筆跡
  - `lesson:<lessonId>`：某個班級上課時的筆跡
  - `priv:tpl`／`priv:lesson:<lessonId>`：老師專用筆跡（只有 iPad 看得到；不送到投影端、不匯出到 PDF）。
    備課時寫的跟著範本，上課時寫的只屬於那個班，規則和一般筆跡相同
  - `mask`：遮罩，紀錄格式 `{ id, z, t:'mask', r:[x0,y0,x1,y1], c, l }`（`l` 是標籤），只能在備課時建立、移動、刪除
  - `note`：每頁備註，紀錄格式 `{ id, z, t:'note', s, k:[{ id, u, l }] }`（每頁最多一筆；`s` 文字、`k` 網址與顯示名稱）。跟著範本，備課、上課都能改；只有 iPad 看得到，不投影、不匯出

### 老師專用筆跡與遮罩

- 工具列的眼睛按鈕切換「老師專用」：開啟時原子筆、螢光筆、橡皮擦、套索都只作用在老師專用圖層，
  頁面外圍出現紫色虛線框。顯示方式（保留原本顏色）：平常老師專用筆跡約 30% 不透明度並加一圈紫色光暈，
  一眼就知道投影看不到；開啟老師專用時反過來，一般筆跡變淡（40%）、老師專用筆跡清楚顯示，光暈變淺。
- 遮罩工具：備課時拖空白處畫新遮罩、拖遮罩移動、點遮罩選取（掀開預覽／標籤／刪除，工具列可換顏色）。
  建立、移動、改色、刪除都可以復原。
- 掀開／蓋回：手指點一下遮罩（任何工具），或用遮罩工具點。上課時的掀開狀態存在 `lessons.open = { <maskId>: 1 }`，
  每班各自記住、會同步；備課時掀開只是預覽，不存檔。班級選單有「遮罩全部蓋回（整份教材）」，遮罩工具列有本頁「全掀開／全蓋上」。
- iPad 上蓋著的遮罩半透明（老師看得到底下），掀開後只剩虛線框；投影端蓋著時畫成和紙面一樣（空白頁延續格線或橫線，PDF 頁取遮罩邊緣最常見的紙面顏色），學生看不出那裡有東西；掀開時答案淡入。
- 存回範本：本班一般筆跡 → `tpl`，本班老師專用 → `priv:tpl`。清空本班筆跡也包含本班老師專用。

### `classes`：班級（keyPath `id`，v2 新增）

```js
{ id, name, createdAt, updatedAt,
  roster: [{ n, name }],              // 學生名單（n = 座號）
  absent: { d: 'YYYY-MM-DD', n: [] }, // 今天缺席的座號（換日自動失效）
  picked: [n] }                       // 輪流抽：這一輪已抽過的座號
```

名單、缺席、抽過的人都會跟著班級同步到雲端硬碟。

### `lessons`：上課紀錄（keyPath `id`，index `materialId`、`classId`，v2 新增）

```js
{ id, materialId, classId, createdAt, updatedAt, lastPageId,
  pages: [ { id, type: 'blank', w, h, bg, afterId } ] } // 只屬於這個班的頁，排在範本頁 afterId 之後（null = 最前面）
```

- **每班每份教材一筆**，下次上課接著寫（不依日期分開）。
- `open`：這班已掀開的遮罩 `{ <maskId>: 1 }`。
- 上課畫面 = 範本頁（`materials.pages`）+ 本班加的頁（依 `afterId` 插入，`store.mergePages`）。
  範本筆跡 `tpl` 唯讀墊在下面，只寫入本班圖層 `lesson:<id>`；橡皮擦、套索只作用在本班圖層。
- 上課模式只能插入／刪除「本班加的頁」；範本頁的刪除與排序只能在備課模式做。
  範本頁被刪掉時，掛在它後面的本班頁會排到最後。
- **存回範本**（這一頁或全部頁面）：本班筆跡「移到」範本圖層（本班畫面看起來不變、不會重複疊兩份），
  本班加的頁會依原位置插入範本、成為所有班都看得到的頁。
- 刪除班級會一併刪除它在所有教材上的上課紀錄與筆跡；刪除教材也會刪除各班的上課紀錄。
- 路由：`#m-<教材id>` 備課、`#m-<教材id>/c-<班級id>` 上課。

### `sync`：雲端同步記錄（keyPath `key`，v3 新增）

每個同步項目一筆：`{ key, remoteId, version, hash?, ids?, pids? }`，另有 `{ key:'_account', email }`。見下方「雲端同步」。

## 雲端同步（Google 雲端硬碟 appDataFolder）

- 登入：Google Identity Services 的 token 模式，範圍只有 `drive.appdata`。權杖 1 小時失效，網頁無法在背景續期，
  失效後教材庫的雲端按鈕顯示「重新連線」，點一下（使用者點擊才能開登入視窗）就會續期並同步。
- 雲端一個項目一個檔案：

  | 檔名 | 內容 |
  | --- | --- |
  | `f-<id>.pdf` | PDF 原檔（不會改；檔案資訊放在 Drive 的 description） |
  | `c-<id>.json.gz` | 班級 |
  | `m-<id>.json.gz` | 教材（頁面清單）+ 範本筆跡 `ink`，有用到時加上 `priv`（範本的老師專用）、`mask`（遮罩）、`note`（備註） |
  | `l-<id>.json.gz` | 上課紀錄（班級專屬頁、`open`）+ 本班筆跡 `ink`，有用到時加上 `priv` |

  `priv`、`mask` 和 `ink` 一樣以 id 三方合併；沒有用到時不放這兩個欄位，內容和以前完全相同（不會重新上傳）。

  封面、`lastPageId`（上次看到第幾頁）是每台裝置自己的，不同步。
- `sync` store 記下每個項目上次同步時的雲端版本（Drive `version`）、內容 SHA-256、所有筆畫 id 與頁面 id。

  | 本機 | 雲端 | 做法 |
  | --- | --- | --- |
  | 有改 | 沒改 | 上傳 |
  | 沒改 | 有改 | 下載覆蓋本機 |
  | 有改 | 有改 | 合併後寫入本機並上傳 |
  | 沒改 | 被刪 | 本機也刪 |
  | 被刪 | 沒改 | 雲端也刪 |
  | 有改 | 被刪 | 保留並重新上傳 |
  | 被刪 | 有改 | 從雲端下載回來 |

- 合併：以上次同步的筆畫 id 做三方合併。兩邊新增的筆畫都保留；任一邊刪掉（或擦掉）的筆畫不會被救回來；
  同一筆畫兩邊都改（移動、換色）時以 `updatedAt` 較新的一邊為準。頁面清單也是三方合併。
- 順序：PDF 原檔 → 班級 → 教材 → 上課紀錄；PDF 的刪除放最後，仍被任何教材使用就不刪。
- 安全措施：換 Google 帳號或「中斷連線」會清掉同步記錄（之後重新連線視為第一次，與雲端做聯集合併，不刪任何東西）；
  雲端資料夾整個是空的但本機有同步記錄（例如在雲端硬碟設定刪除了 App 資料）時，同樣視為第一次、全部重新上傳。
- 何時同步：開啟教材庫、按雲端按鈕、恢復網路連線時；書寫中停筆 8 秒後只上傳正在編輯的教材／上課紀錄
  （雲端若有其他裝置的變更，等回到教材庫再合併，不會覆蓋畫面上正在寫的內容）。
- 上傳：4 MB 以下用 multipart，以上用可續傳上傳（resumable）。

## 投影（Firebase Realtime Database）

- 投影端是同一個網頁 App 的 `#projector` 路由，在教室電腦用老師的 Google 帳號登入。
- 登入：Google 存取權杖（另外要求 `openid email`）→ Firebase `accounts:signInWithIdp` 換成 Firebase 帳號。
  Firebase 的 refresh token 長期有效，ID token 過期會在背景自動換新，所以投影電腦登入一次就能一直連線。
  不載入 Firebase SDK，全部用 REST：寫入用 multi-path `PATCH`，讀取用 Server-Sent Events。
- 資料：`/rooms/<uid>`，安全規則限定只有同一個帳號能讀寫。

  ```
  on: true                         投影中
  page: { id, type, fileId, index, w, h, bg, mid, lid,
          b: { <strokeId>: stroke },   範本筆跡（上課模式墊在下面）
          s: { <strokeId>: stroke },   目前圖層筆跡（不含老師專用）
          k: { <maskId>: { r, c, l, o } } }  遮罩（o = 已掀開）
  live: { t, c, s, p } | null      正在畫的筆畫（每 70ms 最多一次）
  view: [x0, y0, x1, y1] | null    老師放大時看到的範圍（世界座標）
  link: { id, u, l,                老師從備註打開的網址（投影端整個畫面內嵌顯示）
          q?: { <n>: { a, v? } },  iPad 的 YouTube 遙控指令（依 n 順序執行）
          st?: { id, q, t, d, p, m, v } } | null   投影端回報的影片狀態
  tool: { timer: { run, ms, done } | null,   課堂工具（沒有在用時為 null）
          show: { k:'pick', id, who, pool } | { k:'groups', id, groups } | null }
  area: { pid, r:[x0,y0,x1,y1] } | null   學生書寫區（老師在 iPad 拉出的範圍，世界座標）
  stu: { add: { <strokeId>: stroke + pid },   投影端學生寫完的筆畫，等 iPad 收下
         del: { <strokeId>: pid } }           投影端學生擦掉的筆畫，等 iPad 刪除
  ```

- 老師端在編輯畫面的每一幀比對「已送出」與目前狀態，只送差異：換頁送整頁、之後只送新增／刪除的筆畫
  （以物件參照比對，移動與換色都會產生新物件）。網路工作都在 requestAnimationFrame 裡，不在筆的事件裡，
  書寫手感不受影響。寫入佇列同時只送一個請求，等待中的更新合併成一次，網路慢時不會堆積，順序也有保證。
- 投影端：PDF 從本機（IndexedDB）讀，沒有就從雲端硬碟下載那一個 `f-<id>.pdf`（不同步整個教材庫）。
  老師放大時投影端跟著顯示同一範圍，PDF 重新算繪成清晰的點陣圖。全螢幕、游標自動隱藏、Wake Lock 防止休眠。
- 老師專用筆跡完全不送（切到老師專用時，正在畫的筆畫也不送）。
- 全螢幕：只用投影端右上角的「全螢幕」按鈕手動切換，開始／停止投影都不會自動進出全螢幕，畫面上也不顯示提示。
  瀏覽器規定全螢幕必須在那台電腦上點擊才能進入，所以 iPad 沒辦法遠端切換。
  投影中不會因為新版本而自動重新載入（等停止投影後才更新）。
- 投影電腦建議把網頁安裝成應用程式（Chrome 網址列的安裝圖示）：影片可以有聲音自動播放，
  之後從桌面圖示打開會直接進投影畫面（這台裝置打開過 `#projector` 就會記住，`localStorage['ts-device']`）。

## 文字方塊

- 工具列的「T」：點空白處新增（拖一下可以決定寬度），直接打字；點外面或按 Esc 結束。iPad 上也可以用 Apple Pencil 的「隨手寫」直接寫進輸入框。
- 點文字方塊選取：可以拖移、拖右下角圓點改寬度（高度自動），上方有「編輯文字／複製／刪除」；選取中再點一次也是編輯。
- 工具列：顏色、字級（小／中／大）、樣式按鈕（字級與無／外框／便利貼底色）；改的是正在編輯或選取的方塊，也成為之後新方塊的預設。
  iPad 直向時字級按鈕收進樣式按鈕裡，工具列才不會換行。
- 繪製順序：文字方塊在最下面，可以在上面用筆圈畫。橡皮擦不會擦到文字方塊（要刪請選取後按刪除）；套索可以一起選取、移動、複製、換色。
- 老師專用開著時新增的文字方塊在老師專用圖層：投影端、匯出都看不到。
- 介面字體依字元分段載入：畫文字前用 `document.fonts.check/load` 確認字形，載入後發出 `ts-font` 事件讓畫面、投影端重畫；縮圖、匯出會先等字形載入。
- 匯出 PDF：中文字型無法直接嵌入，文字方塊以 3 倍解析度的 PNG 疊在頁面上（不能搜尋文字，但與畫面一模一樣）。

## 用圖片或 PDF 新增頁面（`src/editor/addpages.js`）

- 教材庫只有「新增」（建立一份只有一張空白頁的教材），PDF、圖片都從書寫畫面加入。
- 側欄下方只有「＋」和「刪除」。「＋」打開小選單：空白頁、圖片、PDF。圖片和 PDF 是包著 `<input type=file>` 的 `<label>`，
  點下去當下就打開選檔（iPad 要在使用者點擊的當下才能開），選單稍後自己收起；點選單外面也會收起。
- 教材只有一頁、而且是沒寫過任何東西（各圖層都空、沒有復原紀錄）的空白頁時，加進來的圖片／PDF 頁直接取代它，
  所以「新增 → 加 PDF」的結果和以前的「匯入 PDF」一樣，不會多一張空白頁。
- 圖片：可一次選多張，依序插在目前頁後面。每張縮到長邊 2400 像素、轉成 JPEG，用 pdf-lib 包成一頁的 PDF（長邊 = A4 長邊）存進 `files`。
  之後就是一般的 PDF 頁：同步（`f-<id>.pdf`）、投影端從雲端硬碟讀、匯出、備份都不用另外處理。
- PDF：開一個縮圖對話框（看得到的才算繪），預設全選，可以全選／全不選／點選，選好的頁依原順序插在目前頁後面。
  原檔整份存進 `files`（內容相同就共用），頁面只引用選到的 `index`。
- 上課時加的圖片／PDF 頁只屬於本班（`lesson.pages`，和空白頁一樣有 `afterId`），但檔案一律記在教材的 `fileIds`，才會被同步並保留。

## 備註與網址（`src/editor/notes.js`）

- 左下角「備註」按鈕開這一頁的備註（有備註時按鈕旁有紫色小點）。自動儲存，換頁時顯示該頁的備註。
- 面板分「文字」「網址」兩頁（記住上次停在哪一頁）。網址頁貼上網址按「加入」（沒有 `https://` 會自動補上，一次貼好幾個也可以），
  就變成只顯示名稱的按鈕；名稱預設是「YouTube 影片」「Google 簡報」或網站名稱，鉛筆圖示可以改名稱，垃圾桶刪除。
- 舊版把網址寫在文字裡的備註：打開網址頁時自動列出來（文字保留不動），之後改動就以新格式存。
- 網址按鈕點一下就打開：沒有投影時在 iPad 開新分頁；投影中在投影端整個畫面打開，
  iPad 下方出現「投影端正在顯示…［關閉，回到白板］」，按下去投影端就回到原本的頁面。
- 投影端用 iframe 內嵌：YouTube 轉成 `youtube-nocookie.com/embed`（自動播放、保留 `t=` 起始時間），
  Google 文件／試算表轉 `/preview`、簡報轉 `/embed`、雲端硬碟檔案轉 `/preview`、Vimeo 轉 player。
  其他網站直接內嵌；不允許被內嵌的網站，投影端上方有「點這裡在新分頁開啟」可在教室電腦上點。
- 自動播放：YouTube 內嵌帶 `autoplay=1&enablejsapi=1`。Chrome 要投影頁被點過一次（例如按「全螢幕」）才允許有聲音的自動播放，
  若 3.5 秒後播放器還沒回報「播放中」（被瀏覽器擋住），就用 postMessage 改成靜音播放（不顯示提示；要聲音就點影片上的喇叭）。
  投影電腦安裝成應用程式後不受這個限制。
- YouTube 影片可以從 iPad 遙控：iPad 下方的控制列有播放／暫停、倒退／快轉 10 秒、進度條、靜音、音量（iPad mini 直向沒有音量滑桿）、從頭播放。
  - 指令：iPad 寫 `link/q/<n> = { a, v }`（`a` = play、pause、seek、restart、mute、unmute、vol），投影端依 `n` 的順序用 postMessage 呼叫播放器
    （`playVideo`、`pauseVideo`、`seekTo`、`mute`、`unMute`、`setVolume`）。打開連結時已經存在的指令不會重做。
  - 狀態：投影端從播放器的 `infoDelivery` 取得目前秒數、長度、播放狀態、靜音、音量，寫到 `link/st`；
    只在狀態改變、時間跳動或每 10 秒寫一次，iPad 自己依收到的時間往前推算顯示。
    `st.q` 是投影端已執行到的指令編號，iPad 收到比自己最新指令還舊的狀態就先忽略，連按快轉不會被舊狀態蓋掉。
  - 在教室電腦直接操作影片（例如點影片暫停），iPad 的控制列也會跟著更新。
  - 舊版的 `link/cmd = { id, a, n }` 投影端仍然支援。

## 學生書寫區（投影端觸控螢幕）

- 只能在班級上課時使用（學生寫的存到這班的上課紀錄）。投影中點 iPad 的投影按鈕 →「在這一頁拉出學生書寫區」，
  用筆或手指拖出範圍；之後拖框移動、拖四角改大小，點框外面或「完成」結束調整。框上的「關閉」或停止投影、
  離開書寫畫面都會關掉書寫區（學生寫的內容留著）。書寫區只屬於拉出它的那一頁，換頁後投影端不接受書寫，回到那頁又會出現。
- 投影端：綠色虛線框＋框下方的工具列（黑、藍、紅、綠筆和橡皮擦，按鈕 60px 方便在觸控螢幕上點）。
  只有在框內按下才開始寫，寫出框外的點夾在框邊；多指同時書寫各自一筆。沒有復原、全部清除。
  橡皮擦只擦學生的筆畫（`by:'s'`），整筆擦除。
- 傳遞：學生寫完一筆，投影端寫 `stu/add/<id>`（`{ id, z, t:'pen', c, s, p, by:'s', pid }`），在 iPad 確認前先用本機暫存顯示。
  iPad 在上課投影時監聽 `stu`，把筆畫加進本班圖層（保留 `by:'s'`）、存檔，再把 `stu/add/<id>` 設成 null 當作確認；
  之後這筆就跟一般筆畫一樣隨著 `page.s` 送回投影端。擦除走 `stu/del/<id>`，同樣由 iPad 刪除後確認。
  iPad 沒開著時這些筆畫留在資料庫，下次 iPad 開啟這班上課時再收下。
- 學生筆畫在 iPad 上就是一般筆畫：同步、匯出、備份都包含；老師可以擦掉、移動或留著（移動、部分擦除都保留 `by:'s'`），
  不進老師的復原紀錄。

## 課堂工具（`src/tools/tools.js`）

- 右下角「工具」按鈕開面板，分「計時／抽籤／分組」三頁；備課時可選班級，上課時固定是這一班。
- 計時：倒數計時，用轉盤設定時間（分 0–90、秒以 5 秒為一格，捲動或點一格），也有 1／3／5／10 分鐘快捷鍵；
  開始後轉盤換成大字時間與暫停／重設。時間到 iPad 嗶聲＋震動。計時狀態在模組裡，離開書寫畫面也繼續跑。
  投影端以收到時間為基準自己數，不需要每秒傳資料；最後 10 秒變紅，時間到顯示「時間到」。
- 學生名單：班級選單「學生名單」或工具面板貼上，一行一位；開頭是數字就當座號，否則依序編號。
- 抽籤：「輪流抽」這一輪抽過的不再抽，全班抽完自動開新一輪；「每次隨機」每次從全部人抽。缺席的同學不會被抽到。
  投影端名字快速輪轉後停在抽中的人。
- 分組：指定組數或每組人數，隨機分配（扣掉缺席），每組依座號排列，投影端顯示所有組別。
- 投影端的分組卡片（組名與名單）置中顯示。
- 抽籤與分組結果用「收起投影畫面」關掉；計時器按「重設」才消失。

## 匯出 PDF

- 用 pdf-lib（第一次匯出時才載入，也已預先快取，可離線）。
- PDF 頁：用 `copyPages` 把原檔頁面原封不動複製，文字仍是向量、可搜尋，檔案不會因重新算繪而變大或變糊。
- 空白頁：依頁面大小（世界座標 ÷ `PT`）建立新頁，重畫格線或橫線。
- 筆跡以向量畫在上面：原子筆是 perfect-freehand 算出的外框（與畫面同一組參數），填色；
  螢光筆是圓頭線條，50% 透明 + Multiply 混合，與畫面相同。順序也與畫面相同：先螢光筆、再原子筆。
- 座標：PDF.js 的 viewport transform `M` 把 PDF 使用者座標轉成畫面座標（含 `/Rotate` 與裁切），
  匯出時把世界座標 ÷ `PT` 後乘上 `M⁻¹`；`drawSvgPath` 本身會翻轉 y，矩陣中已抵消。
- 老師專用筆跡與遮罩不會匯出。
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

## 外觀

- 淺色／深色／系統（跟著 iPad 的設定），在教材庫的外觀按鈕或書寫畫面的設定裡切換，每台裝置自己記（`localStorage['ts-theme']`）。
- 顏色都用 CSS `light-dark()`，切換只是改 `color-scheme`；書寫的紙面一律白色，投影端一律深色背景。

## PWA 與離線

- `vite-plugin-pwa` 產生 Service Worker，預先快取程式、PDF.js worker、中日韓字型對照表（cmaps）、標準字型與 wasm 解碼器，**教室沒有網路也能開 PDF**。
- 介面字體是芫荽（Iansui，SIL OFL 1.1，`@fontsource/iansui`），用完整的繁體中文字型檔（約 1.7 MB）一起預先快取，離線也能顯示。
- 有新版本時不會自動重新整理（避免上課書寫到一半被刷新），而是顯示提示讓老師自己點更新。
- Safari 對一般網站的資料可能在 7 天未使用後清除；**加到主畫面**的 PWA 不受此限。匯入時會呼叫 `navigator.storage.persist()`。
