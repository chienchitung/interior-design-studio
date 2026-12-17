# 住宅圖面模型

資料取自 [ResPlan](https://github.com/m-agour/ResPlan/tree/e2b78fe069aee1ab1e1828a612743f308e3c32a7) 發布者提供的 [CC BY 4.0 幾何標註與切分](https://github.com/m-agour/ResPlan/blob/e2b78fe069aee1ab1e1828a612743f308e3c32a7/LICENSE)。[授權條款](https://creativecommons.org/licenses/by/4.0/)。本專案將座標轉為匿名特徵後訓練回歸模型與決策樹。只發佈衍生權重。未使用住家上傳檔或原始房仲照片。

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
```

## 指標與限制

沿用原始 train/test ID，排除增強與驗證集。篩選後訓練 13,024 戶，測試 1,625 戶，另排除 3 戶特徵簽名重合的測試圖。相似戶型仍可能跨組。比例參考值為牆體長邊乘上登錄面積和 land 多邊形面積比的平方根。面積涵蓋範圍可能不同，這是近似標籤。

- 比例模型採對數回歸與穩健加權，特徵為正規化門寬中位數、門數及外框長寬比。符合門寬一致性條件的 12,935 戶訓練、1,610 戶測試。長邊相對誤差中位數，固定 7 m 為 45.13%，固定 85 cm 門寬為 7.54%，模型為 5.19%。模型平均絕對誤差仍為 96.07 cm。上傳端排除已知拉門及開放通道，優先使用清楚的標註與實測。
- 五類房間分類使用面積、長寬比及相對大小。訓練 104,547 間，測試 12,975 間，整體 81.70%。採用葉節點占比至少 60% 的 11,913 間時為 84.55%。實際產品也有書房、餐廳等訓練集以外的房間，建議可手動覆寫。
- 測試使用向量輪廓、已標記門框及面積代理值。圖像辨識失誤、不同地區、裝潢風格、遮擋與家具擺放效果都未涵蓋。這些數字不能當作相片到 3D 的準確率或施工保證。

## 線稿匯入測試

額外取官方測試集符合篩選條件且帶有門圖層的前 240 張，前 80 張用於調整匯入流程，後 160 張測試。此項實驗沿用資料集順序，未做額外相似戶型排除。將牆、窗渲染成 960 × 960 PNG，不提供門標籤、家具或比例。用 Chromium 執行產品的圖檔匯入函式。測試涵蓋開口擷取和比例推估。

在上述訓練步驟後執行以下指令。專案需先完成 npm ci。

```sh
npm install --prefix "$data" playwright@1.61.1
"$data/node_modules/.bin/playwright" install chromium
NODE_PATH="$data/node_modules" node scripts/learning/raster-test.cjs "$data/raster-test.json"
```

160 張均完成解析，117 張符合門寬推估條件。全體長邊相對誤差中位數由固定 7 m 的 47.24% 降至 15.86%。139 張有至少一個房間候選，其中 70 張需跨越牆線短缺口才找到候選，沒有新增實體牆。另 21 張仍需補畫區域。這是候選覆蓋率，未評估房間邊界是否正確。資料中不含真實室內影片、家具布局或臺灣住宅專用測量基準。
