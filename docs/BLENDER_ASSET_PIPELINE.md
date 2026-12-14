# Blender 高寫實家具資產管線（Hybrid Three.js + GLB）

本專案採用與 IKEA Kreativ / Planner 5D 相同的**混合式 3D 架構**：

- **結構與系統櫃（Three.js 參數化建模）**：牆壁、門窗、廚具（`kitchen_*`）、衣櫃（`wardrobe`）、書櫃（`bookcase`）、浴櫃（`bath_vanity`）。使用者可自由調整寬深高，板厚與把手比例不會變形。
- **核心軟裝與寫實家具（Blender `.glb` 資產庫）**：沙發、雙人床、餐桌椅、茶几、浴缸、馬桶、落地燈、大型植栽。由離線 Blender 產出 Draco + WebP 壓縮 `.glb`，瀏覽器端透過內建 `/draco/` 解碼器載入（零伺服器成本、免 AI Token）。
- **無縫退回機制**：若 `public/models/furniture/manifest.json` 尚未收錄某個品項或處於離線狀態，系統會自動顯示既有的 Three.js 參數化家具，完全不會破圖或報錯。

---

## 一、免費且可商用的高品質模型來源（CC0 優先）

建議優先以 **CC0（免署名、可商用）** 模型作為基底，再微調材質與比例，避免從零純手工建模：

1. **Poly Haven**（https://polyhaven.com/models）— 全站 CC0，質感與拓樸極佳。
2. **BlenderKit（篩選 Free + CC0）** — 內建於 Blender 外掛，北歐沙發、床鋪、燈具與植栽最齊全。
3. **AmbientCG**（https://ambientcg.com）— CC0 PBR 布料、橡木、水磨石與石材貼圖。

### 建議優先替換的 8 件核心品項（`--kind` 對應鍵值）

| 優先順序 | `--kind` 鍵值 | 中文品名 | 建議參考寬度 (`--width-cm`) |
| :---: | :--- | :--- | :---: |
| 1 | `living_sofa` | 北歐布藝三人沙發 | `234` |
| 2 | `bedroom_bed` | 北歐實木雙人床（含蓬鬆被褥抱枕） | `180` |
| 3 | `dining_set` | 實木餐桌椅組 | `155` |
| 4 | `living_coffee_table` | 圓形實木茶几 | `95` |
| 5 | `bath_tub` | 獨立式橢圓浴缸 | `152` |
| 6 | `plant` | 大型落地琴葉榕／天堂鳥盆栽 | `58` |
| 7 | `floor_lamp` | 設計師落地燈 | `42` |
| 8 | `office_desk` | 北歐書桌與單椅 | `140` |

---

## 二、材質槽命名規範（讓 Blender 模型自動跟隨 App 風格換色）

在 Blender 中將材質球名稱改為以下前綴之一，匯入後當使用者在系統切換「北歐風／侘寂風／現代簡約／輕奢風」時，就會**即時自動換色**：

| Blender 材質名稱前綴 | 系統自動連動項目 | 適用部位 |
| :--- | :--- | :--- |
| `mat_fabric` | 風格主布料色（高粗糙度啞光） | 沙發本體、床頭軟包、餐椅布墊 |
| `mat_accent` | 風格點綴色 | 抱枕、蓋毯、局部滾邊 |
| `mat_wood` | 風格主木色 | 沙發腳、床架、餐桌實木板、茶几 |
| `mat_cabinet` | 系統櫃門片色（含「系統櫃門片」5 色切換） | 若有客製櫃體門片 |
| `mat_metal` | 風格金屬色（拉絲高光澤） | 燈桿、五金腳座、龍頭 |
| `mat_ceramic` | 啞光陶瓷／石材 | 浴缸、馬桶、洗手盆、花瓶 |
| `mat_foliage` | 植栽葉片自然霧綠 | 盆栽葉片 |

> **保留原始寫實貼圖**：只要材質名稱**不使用**上述前綴（例如命名為 `custom_leather` 或 `terrazzo_baked`），系統就會完整保留你在 Blender 烘焙好的貼圖與 PBR 參數。

---

## 三、一鍵自動化匯出指令（同時產出桌機高模＋手機輕量模）

在專案根目錄執行：

```bash
blender --background raw_sofa.blend --python scripts/blender_export_furniture.py -- \
  --kind living_sofa \
  --label "北歐布藝三人沙發" \
  --width-cm 234 \
  --license "CC0" \
  --source "Poly Haven"
```

腳本會自動完成：
1. 移除場景中多餘的攝影機與燈光，套用所有 Transform，將模型底面嚴格貼齊地面（`y = 0`）並置中於原點。
2. 依 `--width-cm` 等比縮放至真實公分尺寸（若原模型正面朝向不同，可加 `--yaw-deg 90` 或 `180` 校正）。
3. 匯出兩份 **Draco 網格壓縮＋WebP 貼圖** `.glb`：
   - `public/models/furniture/living_sofa.high.glb`（桌機高精細版，預設 ≤ 28,000 面）
   - `public/models/furniture/living_sofa.mobile.glb`（行動省電版，自動 Decimate ≤ 6,500 面）
4. 自動寫入／更新 `public/models/furniture/manifest.json`。重新整理網頁即可立刻在 3D 透視與第一人稱漫遊中看到高精度寫實家具！

---

## 四、檔案大小建議目標

- **高精細版（`*.high.glb`）**：建議控制在 **300 KB – 1.2 MB**（貼圖解析度 1024px WebP）。
- **省電流暢版（`*.mobile.glb`）**：建議控制在 **120 KB – 450 KB**（貼圖解析度 512px WebP）。
- 使用者可在 3D 畫面底部「**光影與材質 → 畫質與模型細節 (LOD)**」隨時切換「高精細（桌機）」與「省電流暢（行動）」，行動裝置預設會自動啟用省電模式。
