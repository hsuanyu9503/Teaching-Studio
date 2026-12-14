# Teaching Studio

給老師用的網頁電子白板：教材展示、流暢書寫、課堂輔助工具。
主要裝置是 iPad + Apple Pencil，用 Safari 開啟或加到主畫面（PWA）使用。

## 目前功能

- 匯入 PDF 教材，每一頁都能直接用 Apple Pencil 書寫；筆跡是獨立圖層，原始 PDF 不會被修改
- 原子筆 6 色、螢光筆 5 色、橡皮擦（整筆／局部）、套索選取（移動、複製、刪除、換色）
- 復原／重做（兩指點一下復原、三指點一下重做）
- 只有 Pencil 能寫，手指負責拖動、縮放與左右滑動翻頁
- 頁面縮圖側欄：跳頁、插入空白頁、刪除頁面、長按拖曳調整順序
- 放大後 PDF 與筆跡都維持清晰
- 一份備課範本、多個班級：各班上課的筆跡存在自己的圖層，不會改到範本；可把班級筆跡「存回範本」
- 備課檔存在裝置本機（IndexedDB），重新整理不會遺失；可離線使用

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
