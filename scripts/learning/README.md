# 住宅圖面模型

資料取自 [ResPlan](https://github.com/m-agour/ResPlan/tree/e2b78fe069aee1ab1e1828a612743f308e3c32a7) 發布者提供的 [CC BY 4.0 幾何標註與切分](https://github.com/m-agour/ResPlan/blob/e2b78fe069aee1ab1e1828a612743f308e3c32a7/LICENSE)。[授權條款](https://creativecommons.org/licenses/by/4.0/)。本專案將座標轉為匿名特徵後訓練回歸模型與梯度提升決策樹。只發佈衍生權重。未使用住家上傳檔或原始房仲照片。

## 重現方式

在專案根目錄用 Python 3.11 執行以下指令。腳本先核對兩檔的 SHA-256，解碼時限用幾何與數值建構函式。

```sh
data=$(mktemp -d)
base=https://raw.githubusercontent.com/m-agour/ResPlan/e2b78fe069aee1ab1e1828a612743f308e3c32a7
curl -fLsS "$base/ResPlan.zip" -o "$data/res.zip"
curl -fLsS "$base/split.json" -o "$data/split.json"
python3.11 -m venv "$data/env"
"$data/env/bin/pip" install shapely==2.1.2 numpy==2.3.5 scikit-learn==1.7.2
"$data/env/bin/python" scripts/learning/train.py "$data"
node scripts/learning/check-rooms.mjs "$data/rooms-test.json" "$data/rooms-val.json"
```

## 指標與限制

沿用原始 train、test、val 的住宅 ID。僅使用 train 訓練，排除增強資料。移除與訓練集特徵簽名重合的測試及驗證案例後，訓練 13,024 戶，測試 1,625 戶，另有 1,621 戶供驗證。相似戶型仍可能跨組。比例參考值為牆體長邊乘上登錄面積和 land 多邊形面積比的平方根。面積涵蓋範圍可能不同，這是近似標籤。

- 比例模型採對數回歸與穩健加權，特徵為正規化門寬中位數、門數及外框長寬比。符合門寬一致性條件的 12,935 戶訓練、1,610 戶測試。長邊相對誤差中位數，固定 7 m 為 45.13%，固定 85 cm 門寬為 7.54%，模型為 5.19%。模型平均絕對誤差仍為 96.07 cm。上傳端排除已知拉門及開放通道，優先使用清楚的標註與實測。
- 房間分類使用面積、長寬比、相對面積、輪廓填滿外接矩形的比例、與外框距離、相對中心偏移及全屋長寬比。訓練涵蓋客廳、臥室、衛浴、廚房及陽台共 104,547 間。瀏覽器計算與外框距離時，沿牆中心線描出的區域會補計相應的半牆厚。使用者已指定的房間類型與本機家具符號優先。模型最高分未達 0.6 或推估為陽台時，自動配置預設保留該區。
- 測試使用向量輪廓、已標記門框及面積代理值。書房、獨立餐廳等不在五類之內。以下數字不能當作圖片到 3D 的準確率或施工保證。

| 已知輪廓的房間 | 全部分類正確 | 達 0.6 門檻 | 達門檻者的準確率 |
|---|---:|---:|---:|
| test | 12,130 / 12,975（93.49%） | 12,428 | 95.44% |
| val | 12,106 / 12,964（93.38%） | 12,472 | 95.10% |

舊版單棵決策樹在 test 為 81.70%。新版採用 scikit-learn 1.7.2 的 HistGradientBoostingClassifier，每輪每類輸出一棵樹。訓練程式讀取該版的內部節點格式，升級套件時請先檢查匯出。比例權重寫入 services/planWeights.ts，分類權重寫入 services/roomWeights.ts，開啟「重新設計空間」時才載入分類器。check-rooms.mjs 使用暫存的特徵逐項比對 Python 與 TypeScript 分數，容許誤差 1e-9。這項檢查只驗證分類推論，不包含從圖面擷取輪廓的步驟。

## 線稿匯入測試

將牆和窗渲染成 960 × 960 PNG，不提供門標籤、家具或比例。用 Chromium 執行產品的圖檔匯入函式。新版先在橫向和縱向找多條相鄰掃描線上持續出現的門洞，保留短門框線索，排除過薄的線條及過深的平行通道。這些缺口僅供估算比例，無法單憑缺口判定門的位置。圖面尺寸標註優先。沒有足夠資訊時以 7 公尺長邊建立草稿並提醒校正。

在上述訓練步驟後執行以下指令。專案需先完成 npm ci。

```sh
npm install --prefix "$data" playwright@1.61.1
"$data/node_modules/.bin/playwright" install chromium
NODE_PATH="$data/node_modules" node scripts/learning/raster-test.cjs "$data/raster-460.json"
NODE_PATH="$data/node_modules" node scripts/learning/raster-test.cjs "$data/raster-val.json"
```

以下與上一版 5916225 比較。test 沿用先前的順序，在符合條件且有門圖層的住宅中跳過前 80 張，取接下來的 460 張，未額外排除特徵相近的戶型。其中前 160 張（raster-test.json）曾用於本次調整。val 另外取排除特徵簽名重合後的前 200 張。兩批均來自 ResPlan。

| 圖片 | 長邊相對誤差中位數 | 誤差在 10% 內 | 可用門寬推估 | 至少一個房間候選 |
|---|---:|---:|---:|---:|
| test 460 張 | 16.27% → 7.47% | 147 → 288 | 330 → 427 | 389 → 412 |
| val 200 張 | 16.13% → 8.30% | 57 → 115 | 138 → 188 | 167 → 180 |

兩批均完成匯入，但有 29 張的誤差增加超過 10 個百分點，val 最大誤差約 150%。無標註時仍須核對實測距離。房間候選數只反映有無出現封閉區域，未驗證房間邊界、門窗或家具是否正確。這批線稿也未涵蓋實拍影片、臺灣住宅專用測量基準或不同繪圖風格。

## 家具辨識的誤判檢查

執行 `node --test tests/fixtureSymbols.test.mjs` 可檢查合成線稿的四種朝向、兩種解析度、容易混淆的輪廓、校正條件和桌椅模型尺寸。另可用以下指令在已匯入的空屋線稿檢查誤判。

```sh
NODE_PATH="$data/node_modules" node scripts/learning/raster-test.cjs "$data/raster-val.json" --check-fixtures
```

一般比例評測完成後，腳本才使用參考長度校正並執行家具辨識。200 張無家具線稿未出現新增的書桌椅、冰箱、水槽櫃或洗手台建議。部分圖面缺少可用房間或廚衛線索。這項測試無法衡量有家具圖面的辨識率，也未用這批圖訓練家具模型。
