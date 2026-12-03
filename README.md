# 《超人再起》公益包場｜電影票登記系統

華南實驗國小公益包場（115/12/13）電影票實名登記與取票統計。

| 頁面 | 使用者 | 功能 |
|---|---|---|
| `index.html` | 家長 | 即時剩餘名額（60 席座位圖）、登記、查詢狀態、用手機末四碼取消 |
| `index.html#admin`（登記頁最下方「主任登入」） | 主任（Google 登入＋白名單） | 統計儀表板、各年級票數、名單篩選搜尋、遞補候補、取消／恢復、匯出 CSV、列印領票簽收單 |

## 登記規則（由 Firestore 安全規則強制執行，前端無法竄改）

- 總票數 60 張，依登記先後；額滿後自動轉為**候補**。只要有人在候補，後來者一律候補（不插隊）。
- 每位學生 1 或 2 張（本人＋1 名陪同家長）；同「年級＋姓名」只能有一筆有效登記。
- 家長可用手機末四碼自行取消（至 12/12 止），釋出的名額由主任在後台按「依序遞補候補」。
- 報名截止 115/12/05 16:00，時間到規則自動拒收。
- 家長個資（姓名、手機）只有白名單管理者讀得到；一般人只能查單筆狀態。

---

## 部署步驟（約 15 分鐘）

### 1. 建立 Firebase 專案
1. 到 <https://console.firebase.google.com> →「新增專案」，名稱例如 `superman-rises`，Google Analytics 可關閉。
2. 左側「建構 → Firestore Database」→「建立資料庫」→ 位置選 **asia-east1（台灣）** →「以正式版模式啟動」。
3. 進入「規則」分頁，把本機的 `firestore.rules` 全部內容貼上 →「發布」（此檔含管理者 Email，未上傳 GitHub）。
4. 左側「建構 → Authentication」→「開始使用」→「登入方式」→ 啟用 **Google**。
5. 專案設定（齒輪）→「一般」→ 下方「您的應用程式」→ 點 `</>` 新增網頁應用程式 → 複製 `firebaseConfig`，貼到 [`js/config.js`](js/config.js) 取代「請貼上」那些值。

> `apiKey` 公開在前端是正常的，資料安全靠的是安全規則。

### 2. 上傳 GitHub 並開啟 GitHub Pages
```powershell
git init
git add .
git commit -m "超人再起取票登記系統"
gh repo create superman-rises-tickets --public --source . --push
```
到 GitHub 該 repo →「Settings → Pages」→ Source 選 **Deploy from a branch**、Branch 選 `main` / `(root)` → Save。
約 1 分鐘後網址為 `https://<您的帳號>.github.io/superman-rises-tickets/`。

### 3. 授權網域
Firebase「Authentication → 設定 → 授權網域」→ 新增 `<您的帳號>.github.io`（否則主任後台無法 Google 登入）。

### 4. 開放登記
1. 開啟 `…/#admin`（或登記頁最下方「主任登入」），用白名單帳號登入。
2. 第一次會看到「尚未建立統計計數器」→ 按「**立即開放登記**」。
3. 把首頁網址（`…/`）貼到班級群組即可。

---

## 常見調整

| 要改什麼 | 改哪裡 |
|---|---|
| 管理者帳號 | `firestore.rules` 的 `isAdmin()` 清單 → 重新發布規則 |
| 年級選項 | `js/config.js` 的 `grades` |
| 名額、截止時間 | `js/config.js` **以及** `firestore.rules`（`capacity()`、`regOpen()`、`cancelOpen()`，時間為 Unix 毫秒） |

> 注意：`firestore.rules` 含管理者 Email，已列入 `.gitignore` 不上傳；正本保存在本機與 Firebase 主控台。

## 後台使用小提示
- **依序遞補候補**：依登記時間，把候補者逐一轉正取，直到名額不足為止。
- **重新校正統計**：若畫面顯示「統計不一致」，按此依名單重新計算。
- **列印領票簽收單**：只列正取者，依年級排序，附簽名欄，當天接待桌使用。
- **匯出 Excel (CSV)**：全部名單（含已取消），手機欄位保留開頭 0。

## 本機預覽
未填 `firebaseConfig` 時會自動進入**預覽模式**（示範資料、不寫入資料庫）：
```powershell
python -m http.server 5173
```
開啟 <http://localhost:5173/>，後台為 <http://localhost:5173/#admin>（舊的 `admin.html` 會自動轉址）。

## 規則自動化測試（需 Java 21＋firebase-tools）
```powershell
npm i -g firebase-tools
npm --prefix tests install
firebase emulators:exec --only firestore --project demo-superman "npm --prefix tests test"
```
