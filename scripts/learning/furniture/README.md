# 公開平面圖家具辨識測試

2026-12-20 使用專案預設的 `gemini-4-hydrogen` 各辨識一次，7 次請求的 `totalTokenCount` 合計 137,099。這是推論與本機演算法測試，沒有微調 Gemini，也沒有將圖檔加入訓練集。測試只傳送下列公開圖面與本機產生的幾何索引。儲存庫保留手工標記、圖片來源、檔案雜湊和模型輸出的家具及房間座標，不含原圖、金鑰或使用者住宅圖。

## 如何解讀

只評量床、多人沙發、馬桶和爐台四類的平面外框。手工標記採用整件家具的外接矩形，含床頭、不含床頭櫃，L 型沙發算一件，上下舖共用一個投影。露台沙發也計入。依類別相同且交集面積除以聯集面積（IoU）至少 0.50 配對，先取重疊最高的配對，每個框最多計一次。誤報包含位置不合格的候選，該位置的標準答案同時記為漏件。

使用未手動校準的匯入結果。為了測試可供選取的建議，腳本模擬勾選全部通過幾何檢查的新增區域，並採用所有可用的 AI 建議。產品預設仍需逐項確認。檢查的是核對畫面上的外框，未量測 3D 碰撞避讓後的位置、實際公分數、物件高度、朝向、房間用途或牆線對錯。沒有可用比例時，3D 先使用家具目錄尺寸。

| 比對階段 | 命中 | 誤報 | 漏件 | 精確率 | 召回率 | 命中平均 IoU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| local，未校準的本機辨識 | 0 | 0 | 22 | 無候選 | 0% | — |
| raw，Gemini 原始外框 | 21 | 1 | 1 | 95.5% | 95.5% | 93.4% |
| existing，僅使用本機原有區域核對 Gemini | 3 | 1 | 19 | 75.0% | 13.6% | 94.3% |
| regions，補區域並按中心重新分配，未校正外框 | 17 | 1 | 5 | 94.4% | 77.3% | 92.9% |
| hybrid，補區域並在本機校正外框 | 18 | 0 | 4 | 100% | 81.8% | 93.1% |

各階段使用同一次模型回覆。原始框只需在圖片上對得上，核對階段還要能歸入有效區域並通過尺寸檢查。這些數字不能當成所有平面圖的預期表現。前三張來自同一平台。前五張用於開發和排錯，最後兩張在固定判定規則後才測試，僅有三件標記。人工標記有像素誤差，複核時依圖面線條修正了 rs1136 第二座馬桶橫向偏移的標記。

| 來源與樣式 | 標記件數 | Gemini 命中 | 混合核對命中 | 觀察 |
| --- | ---: | ---: | ---: | --- |
| [Studio Barák，淺色粗牆](https://www.roomsketcher.com/floor-plan-gallery/1001/studio-barak/spacious-2-bedroom-apartment/) | 5 | 5 | 5 | 本機原來只圈到兩個衛浴區域 |
| [Krisztina Kepecs，雙衛浴與露台](https://www.roomsketcher.com/floor-plan-gallery/1136/krisztina-kepecs/2-bed-2-bath-apartment-floor-plan/) | 7 | 6 | 6 | 本機排除白色牆帶後修正馬桶框。露台超出本機繪圖範圍，沙發未加入 |
| [Franziska Voigt，低對比粉彩](https://www.roomsketcher.com/floor-plan-gallery/3/franziska-voigt/2-bedroom-floor-plan-with-blush-decor/) | 5 | 5 | 5 | 本機未圈出房間，補區域後可供核對 |
| [Sweet Home 3D，木紋與文字](https://commons.wikimedia.org/wiki/File:Layout_sweet_home_3d.jpg) | 2 | 2 | 0 | 兩張沙發有位置，缺少可驗證的房間輪廓 |
| [空屋尺寸線稿](https://commons.wikimedia.org/wiki/File:Floor_plan_01.jpg) | 0 | 0 | 0 | 四類均無誤報 |
| [CyberThing，手繪臥室](https://commons.wikimedia.org/wiki/File:BedroomHandDrawnPlan.jpg) | 1 | 1 | 1 | 上下舖投影命中，但本機把部分家具當成房間，房間數不正確 |
| [FOCSA，黑白 AutoCAD](https://commons.wikimedia.org/wiki/File:Typical_apartment_floor_plan_FOCSA_Building.jpeg) | 2 | 2 | 1 | 馬桶通過。爐台旋轉後推估寬約 23 cm，低於爐櫃尺寸下限 30 cm，須先核對比例 |

## 重現

從專案根目錄執行。使用 Node 25、專案的 esbuild 和獨立安裝的 Playwright 1.61.1。預設重播已保存的模型觀察值，重新進行實際圖片解析、家具辨識與交叉比對。下載開關只抓取清單中尚未存在的圖片。原始檔的 SHA-256 必須與清單相同。

```sh
data=$(mktemp -d)
npm install --prefix "$data" playwright@1.61.1
"$data/node_modules/.bin/playwright" install chromium
export NODE_PATH="$data/node_modules"
node scripts/learning/furniture/benchmark.cjs "$data" --download
node scripts/learning/furniture/benchmark.cjs "$data"
```

需要重新呼叫 Gemini 時才加上 `--live`，將傳送七張已核對雜湊的公開圖，會使用 API 額度。使用專案當下預設模型，結果可能改變。此指令不覆寫已存的觀察值。

```sh
node --env-file=.env scripts/learning/furniture/benchmark.cjs "$data" --live
```

`plans.json` 的 size 是人工標記時的寬、高，labels 為該尺寸下的 [左、上、右、下]，單位是像素。`observations.json` 的 box 沿用模型回覆的全圖千分比 [上、左、下、右]。
