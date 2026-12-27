import type {
  EmptyRoomFurnishingKey,
  EmptySpaceLayout,
  FloorPlanFurnitureTransform,
  FurnitureFinishPreset,
  FurnitureSurfaceType,
  RoomFurniture,
} from '../types';
import type {
  CabinetFinishPreset,
  FloorFinishPreset,
  SceneLightingPreset,
  SceneMaterialPrefs,
  WallFinishPreset,
} from './pbrMaterials';
import { kindOf } from './furnitureSize.ts';

export type SceneEditAction =
  | {
      type: 'add_furniture';
      kind: EmptyRoomFurnishingKey;
      roomQuery?: string;
      finishPreset?: FurnitureFinishPreset;
      customColorHex?: string;
      customSurface?: FurnitureSurfaceType;
      dimensions?: { width?: number; depth?: number; height?: number };
    }
  | {
      type: 'remove_furniture';
      kind: EmptyRoomFurnishingKey;
      roomQuery?: string;
    }
  | {
      type: 'update_furniture_finish';
      kind: EmptyRoomFurnishingKey;
      roomQuery?: string;
      finishPreset?: FurnitureFinishPreset;
      customColorHex?: string;
      customSurface?: FurnitureSurfaceType;
    }
  | {
      type: 'update_scene_materials';
      floorFinish?: FloorFinishPreset;
      wallFinish?: WallFinishPreset;
      cabinetFinish?: CabinetFinishPreset;
      lightingPreset?: SceneLightingPreset;
      roomQuery?: string;
    };

export interface ApplySceneActionsInput {
  layout: EmptySpaceLayout | null;
  roomFurniture: RoomFurniture;
  scenePrefs: SceneMaterialPrefs;
  selectedRoomId: string | null;
  focusedRoomId?: string | null;
}

export interface ApplySceneActionsResult {
  nextRoomFurniture: RoomFurniture;
  nextScenePrefs: SceneMaterialPrefs;
  appliedSummaries: string[];
  selectedKey: EmptyRoomFurnishingKey | null;
  selectedRoomId: string | null;
}

const VALID_FURNITURE_KINDS = new Set<string>([
  'living_sofa',
  'living_sofa_l',
  'lounge_chair',
  'living_coffee_table',
  'living_tv_console',
  'bedroom_bed',
  'single_bed',
  'bedroom_stands',
  'vanity_desk',
  'dining_set',
  'sideboard',
  'office_desk',
  'wardrobe',
  'shoe_cabinet',
  'entry_bench',
  'bookcase',
  'area_rug',
  'curtains',
  'floor_lamp',
  'table_lamp',
  'plant',
  'plant_monstera',
  'wall_art',
  'mirror',
  'vase',
  'diffuser',
  'bath_tub',
  'bath_toilet',
  'bath_vanity',
  'shower_screen',
  'washer_dryer',
  'kitchen_base',
  'kitchen_upper',
  'kitchen_sink',
  'kitchen_hob',
  'kitchen_hood',
  'kitchen_fridge',
  'kitchen_dishwasher',
  'kitchen_tall',
  'kitchen_island',
]);

const FURNITURE_LABELS: Record<string, string> = {
  living_sofa: '沙發',
  living_sofa_l: 'L 型轉角沙發',
  lounge_chair: '單人休閒椅組',
  living_coffee_table: '茶几',
  living_tv_console: '電視櫃',
  bedroom_bed: '雙人床',
  single_bed: '單人加大床（3.5 尺）',
  bedroom_stands: '床頭櫃',
  vanity_desk: '實木梳妝台',
  dining_set: '餐桌椅組',
  sideboard: '格柵餐邊櫃',
  office_desk: '書桌椅組',
  wardrobe: '衣櫃',
  shoe_cabinet: '玄關鞋櫃穿鞋椅',
  entry_bench: '玄關實木穿鞋椅',
  bookcase: '書櫃',
  area_rug: '地毯',
  curtains: '窗簾',
  floor_lamp: '落地燈',
  table_lamp: '檯燈',
  plant: '琴葉榕盆栽',
  plant_monstera: '龜背芋盆栽',
  wall_art: '掛畫',
  mirror: '全身鏡',
  vase: '花瓶',
  diffuser: '擴香瓶',
  bath_tub: '獨立浴缸',
  bath_toilet: '馬桶',
  bath_vanity: '浴櫃',
  shower_screen: '乾濕分離玻璃拉門',
  washer_dryer: '滾筒洗烘衣機',
  kitchen_island: '廚房中島',
};

const UPHOLSTERY_KINDS = new Set([
  'living_sofa',
  'living_sofa_l',
  'lounge_chair',
  'bedroom_bed',
  'single_bed',
  'area_rug',
  'curtains',
]);

const KIND_SYNONYMS: Array<{ kind: EmptyRoomFurnishingKey; re: RegExp }> = [
  { kind: 'living_coffee_table', re: /茶几|咖啡桌/i },
  { kind: 'living_tv_console', re: /電視櫃|电视柜|視聽櫃|视听柜|電視牆櫃/i },
  { kind: 'living_sofa_l', re: /L\s*型沙發|L\s*型沙发|轉角沙發|转角沙发|貴妃沙發|贵妃沙发|L\s*沙發|L\s*沙发/i },
  { kind: 'lounge_chair', re: /單人休閒椅|单人休闲椅|休閒椅|休闲椅|單人沙發|单人沙发|單椅|单椅|主人椅|腳凳|脚凳/i },
  { kind: 'living_sofa', re: /沙發|沙发|三人座|布藝沙發|皮沙發/i },
  { kind: 'bedroom_stands', re: /床頭櫃|床头柜|床邊櫃|床边柜/i },
  { kind: 'vanity_desk', re: /梳妝台|梳妆台|梳妝檯|梳妆台|化妝台|化妆台|化妝桌|化妆桌/i },
  { kind: 'single_bed', re: /單人加大床|单人加大床|單人床|单人床|3\.?5\s*尺床|兒童床|儿童床/i },
  { kind: 'bedroom_bed', re: /雙人床|双人床|大床|睡床|床組|床组|床鋪|床铺/i },
  { kind: 'sideboard', re: /餐邊櫃|餐边柜|備餐櫃|备餐柜|邊櫃|边柜|斗櫃|斗柜/i },
  { kind: 'dining_set', re: /餐桌椅|餐桌|飯桌|饭桌/i },
  { kind: 'office_desk', re: /書桌|书桌|辦公桌|办公桌|電腦桌|电脑桌|工作桌/i },
  { kind: 'entry_bench', re: /穿鞋椅|玄關椅|玄关椅|穿鞋凳/i },
  { kind: 'shoe_cabinet', re: /鞋櫃|鞋柜|玄關櫃|玄关柜/i },
  { kind: 'wardrobe', re: /衣櫃|衣柜|衣櫥|衣橱|系統櫃|系统柜/i },
  { kind: 'bookcase', re: /書櫃|书柜|書架|书架|展示櫃|展示柜|層架|层架/i },
  { kind: 'area_rug', re: /地毯|地墊|地垫/i },
  { kind: 'curtains', re: /窗簾|窗帘|紗簾|纱帘/i },
  { kind: 'floor_lamp', re: /落地燈|落地灯|立燈|立灯/i },
  { kind: 'table_lamp', re: /檯燈|台灯|桌燈|桌灯|床頭燈|床头灯/i },
  { kind: 'plant_monstera', re: /龜背芋|龟背芋|龜背竹|龟背竹/i },
  { kind: 'plant', re: /盆栽|琴葉榕|琴叶榕|植栽|植物|綠植|绿植/i },
  { kind: 'wall_art', re: /掛畫|挂画|畫框|画框|裝飾畫|装饰画/i },
  { kind: 'mirror', re: /全身鏡|全身镜|穿衣鏡|穿衣镜|鏡子|镜子/i },
  { kind: 'vase', re: /花瓶|花器/i },
  { kind: 'diffuser', re: /擴香|扩香|香氛/i },
  { kind: 'shower_screen', re: /乾濕分離|干湿分离|淋浴拉門|淋浴拉门|淋浴門|淋浴门|玻璃隔間|玻璃隔间/i },
  { kind: 'washer_dryer', re: /洗烘衣機|洗烘衣机|洗衣機|洗衣机|滾筒洗衣機|滚筒洗衣机/i },
  { kind: 'bath_tub', re: /浴缸|泡澡缸/i },
  { kind: 'bath_toilet', re: /馬桶|马桶/i },
  { kind: 'bath_vanity', re: /浴櫃|浴柜|洗手台|洗手檯|面盆/i },
  { kind: 'kitchen_island', re: /中島|中岛|吧台|吧檯/i },
];

const ROOM_QUERY_PATTERNS: Array<{ query: string; re: RegExp }> = [
  { query: '客廳', re: /客廳|客厅|起居室/i },
  { query: '餐廳', re: /餐廳|餐厅|餐廚|餐厨/i },
  { query: '主臥', re: /主臥|主卧|主臥室|主卧室/i },
  { query: '臥室', re: /次臥|次卧|臥室|卧室|房間|房间/i },
  { query: '書房', re: /書房|书房|工作室|辦公區|办公区/i },
  { query: '浴室', re: /浴室|衛浴|卫浴|廁所|厕所|洗手間|洗手间/i },
  { query: '廚房', re: /廚房|厨房/i },
  { query: '玄關', re: /玄關|玄关|入口/i },
];

type FinishMatch = {
  finishPreset?: FurnitureFinishPreset;
  customColorHex?: string;
  customSurface?: FurnitureSurfaceType;
  label: string;
};

const FINISH_MATCHERS: Array<{ re: RegExp; match: FinishMatch }> = [
  { re: /焦糖真皮|焦糖皮|焦糖色皮|棕皮|馬鞍皮|马鞍皮/i, match: { finishPreset: 'cognac_leather', label: '焦糖真皮' } },
  { re: /深咖皮|深棕皮|黑皮|深咖啡皮|espresso/i, match: { finishPreset: 'espresso_leather', label: '深咖皮革' } },
  { re: /真皮|皮革|皮質|皮质/i, match: { finishPreset: 'cognac_leather', label: '焦糖真皮' } },
  { re: /燕麥亞麻|燕麦亚麻|燕麥色|燕麦色|米白布|亞麻白|亚麻白|奶油布/i, match: { finishPreset: 'oat_linen', label: '燕麥亞麻' } },
  { re: /鼠尾草圈絨|鼠尾草绿|鼠尾草綠|淺綠布|浅绿布|抹茶綠|抹茶绿/i, match: { finishPreset: 'sage_boucle', label: '鼠尾草圈絨' } },
  { re: /暖灰亞麻|暖灰|淺灰布|浅灰布|米灰/i, match: { finishPreset: 'warm_taupe', label: '暖灰亞麻' } },
  { re: /赤陶|橘棕|磚紅|砖红|暖橘|南瓜色/i, match: { finishPreset: 'terracotta_weave', label: '赤陶粗織' } },
  { re: /深岩|深灰布|炭灰布|深灰色/i, match: { finishPreset: 'charcoal_weave', label: '深岩織布' } },
  { re: /霧面奶油白|雾面奶油白|奶油白|消光白|純白烤漆|纯白烤漆/i, match: { finishPreset: 'matte_cream', label: '霧面奶油白' } },
  { re: /霧面鼠尾草|雾面鼠尾草|灰綠烤漆|灰绿烤漆/i, match: { finishPreset: 'matte_sage', label: '霧面鼠尾草' } },
  { re: /霧面炭岩|霧面炭灰|雾面炭灰|深灰烤漆|霧黑|雾黑/i, match: { finishPreset: 'matte_graphite', label: '霧面炭岩灰' } },
  { re: /深胡桃|胡桃深木|胡桃木|深木色/i, match: { finishPreset: 'smoked_walnut', label: '胡桃深木' } },
  { re: /白蠟木|白蜡木|淺白木|浅白木|白橡木/i, match: { finishPreset: 'warm_ash', label: '溫潤白蠟' } },
  { re: /北歐淺橡|北欧浅橡|淺橡木|浅橡木|原木色/i, match: { finishPreset: 'nordic_oak', label: '北歐淺橡' } },
  // Rich custom colors outside the 13 curated presets
  { re: /霧霾藍|雾霾蓝|莫蘭迪藍|莫兰迪蓝|灰藍|灰蓝|牛仔藍|牛仔蓝|藍色|蓝色/i, match: { customColorHex: '#5f768c', customSurface: 'fabric', label: '霧霾藍' } },
  { re: /墨綠|墨绿|森林綠|森林绿|深綠|深绿|復古綠|复古绿/i, match: { customColorHex: '#355245', customSurface: 'fabric', label: '森林墨綠' } },
  { re: /奶油黃|奶油黄|鵝黃|鹅黄|芥末黃|芥末黄|薑黃|姜黄/i, match: { customColorHex: '#d8bc78', customSurface: 'fabric', label: '奶油暖黃' } },
  { re: /煙燻粉|烟熏粉|乾燥玫瑰|干燥玫瑰|柔粉|粉色/i, match: { customColorHex: '#c99b99', customSurface: 'fabric', label: '乾燥玫瑰粉' } },
  { re: /酒紅|酒红|勃根地|暗紅|暗红/i, match: { customColorHex: '#6e3438', customSurface: 'fabric', label: '勃根地酒紅' } },
];

const FLOOR_LABELS: Record<FloorFinishPreset, string> = {
  oak: '寬版淺橡木',
  parquet_square: '田字拼橡木',
  ash: '淺白栓木',
  herringbone: '橡木人字拼',
  walnut: '深胡桃木',
  terrazzo: '微水泥磚',
  marble: '爵士白石',
};

const WALL_LABELS: Record<WallFinishPreset, string> = {
  warm_white: '溫潤暖白',
  wabi_beige: '侘寂米杏',
  sage_green: '北歐鼠尾草',
  slate_gray: '霧面岩灰',
};

const LIGHTING_LABELS: Record<SceneLightingPreset, string> = {
  daylight: '自然日光',
  warm: '午後暖陽',
  evening: '夜晚氛圍燈',
};

function sanitizeAction(raw: unknown): SceneEditAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const type = typeof r.type === 'string' ? r.type : '';
  const roomQuery = typeof r.roomQuery === 'string' && r.roomQuery.trim() ? r.roomQuery.trim() : undefined;
  const finishPreset = typeof r.finishPreset === 'string' ? (r.finishPreset as FurnitureFinishPreset) : undefined;
  const customColorHex =
    typeof r.customColorHex === 'string' && /^#[0-9a-f]{6}$/i.test(r.customColorHex.trim())
      ? r.customColorHex.trim().toLowerCase()
      : undefined;
  const customSurface =
    r.customSurface === 'fabric' ||
    r.customSurface === 'leather' ||
    r.customSurface === 'wood' ||
    r.customSurface === 'matte'
      ? r.customSurface
      : undefined;

  if (type === 'add_furniture' || type === 'remove_furniture' || type === 'update_furniture_finish') {
    const kind = typeof r.kind === 'string' ? r.kind.trim() : '';
    if (!VALID_FURNITURE_KINDS.has(kind)) return null;
    if (type === 'remove_furniture') {
      return { type, kind: kind as EmptyRoomFurnishingKey, roomQuery };
    }
    if (type === 'update_furniture_finish') {
      if (!finishPreset && !customColorHex) return null;
      return {
        type,
        kind: kind as EmptyRoomFurnishingKey,
        roomQuery,
        finishPreset,
        customColorHex,
        customSurface,
      };
    }
    const rawDims = r.dimensions && typeof r.dimensions === 'object' ? (r.dimensions as Record<string, unknown>) : undefined;
    const dimensions = rawDims
      ? {
          width: typeof rawDims.width === 'number' && rawDims.width >= 20 && rawDims.width <= 500 ? rawDims.width : undefined,
          depth: typeof rawDims.depth === 'number' && rawDims.depth >= 20 && rawDims.depth <= 500 ? rawDims.depth : undefined,
          height: typeof rawDims.height === 'number' && rawDims.height >= 15 && rawDims.height <= 320 ? rawDims.height : undefined,
        }
      : undefined;
    return {
      type: 'add_furniture',
      kind: kind as EmptyRoomFurnishingKey,
      roomQuery,
      finishPreset,
      customColorHex,
      customSurface,
      dimensions: dimensions && (dimensions.width || dimensions.depth || dimensions.height) ? dimensions : undefined,
    };
  }

  if (type === 'update_scene_materials') {
    const floorFinish = typeof r.floorFinish === 'string' && r.floorFinish in FLOOR_LABELS
      ? (r.floorFinish as FloorFinishPreset)
      : undefined;
    const wallFinish = typeof r.wallFinish === 'string' && r.wallFinish in WALL_LABELS
      ? (r.wallFinish as WallFinishPreset)
      : undefined;
    const cabinetFinish =
      r.cabinetFinish === 'style' ||
      r.cabinetFinish === 'nordic_oak' ||
      r.cabinetFinish === 'cream_white' ||
      r.cabinetFinish === 'sage_green' ||
      r.cabinetFinish === 'charcoal'
        ? r.cabinetFinish
        : undefined;
    const lightingPreset = typeof r.lightingPreset === 'string' && r.lightingPreset in LIGHTING_LABELS
      ? (r.lightingPreset as SceneLightingPreset)
      : undefined;
    if (!floorFinish && !wallFinish && !cabinetFinish && !lightingPreset) return null;
    return { type: 'update_scene_materials', floorFinish, wallFinish, cabinetFinish, lightingPreset, roomQuery };
  }

  return null;
}

/**
 * Extracts structured `[空間指令: [...]]` actions from an AI Interior Designer response.
 */
export function extractSceneActionsFromAIText(text: string): SceneEditAction[] {
  const match = text.match(/\[空間指令:\s*(\[[\s\S]*?\])\s*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeAction).filter((a): a is SceneEditAction => a !== null);
  } catch {
    return [];
  }
}

export function stripSceneActionTag(text: string): string {
  return text.replace(/\n?\[空間指令:\s*\[[\s\S]*?\]\s*\]/g, '').trim();
}

function detectRoomQuery(clause: string): string | undefined {
  for (const item of ROOM_QUERY_PATTERNS) {
    if (item.re.test(clause)) return item.query;
  }
  return undefined;
}

function detectFinish(clause: string, kind: EmptyRoomFurnishingKey): FinishMatch | null {
  for (const item of FINISH_MATCHERS) {
    if (item.re.test(clause)) {
      const m = { ...item.match };
      if (m.customColorHex && !m.customSurface) {
        m.customSurface = UPHOLSTERY_KINDS.has(kind) ? 'fabric' : 'matte';
      }
      return m;
    }
  }
  return null;
}

/**
 * Deterministic natural-language parser for direct Chinese 3D scene commands
 * (works locally at zero API latency & zero token cost for both typing and voice dictation).
 */
export function parseLocalSceneActions(text: string): { actions: SceneEditAction[]; isDirectCommand: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { actions: [], isDirectCommand: false };

  // Conversational / advisory questions should still go to Gemini AI Designer
  const looksAdvisory =
    /[？?]|為什麼|为什么|怎麼|怎么|建議|建议|推薦|推荐|預算|预算|整理|分析|可以嗎|可以吗|適合|适合|風格|风格/.test(trimmed) &&
    !/幫我加|帮我加|幫我放|帮我放|幫我換|帮我换|幫我改|帮我改|新增|移除|刪除|删除/.test(trimmed);

  const clauses = trimmed.split(/[，,。；;\n]+/).map((c) => c.trim()).filter(Boolean);
  const actions: SceneEditAction[] = [];
  let inheritedRoom: string | undefined = detectRoomQuery(trimmed);

  for (const clause of clauses) {
    const clauseRoom = detectRoomQuery(clause) ?? inheritedRoom;
    if (clauseRoom) inheritedRoom = clauseRoom;

    // 1. Check scene-level material/lighting edits (floor, wall, cabinet, lighting)
    const matUpdate: Extract<SceneEditAction, { type: 'update_scene_materials' }> = {
      type: 'update_scene_materials',
      roomQuery: clauseRoom,
    };
    if (/地板|地面|木地板/.test(clause)) {
      if (/田字拼/.test(clause)) matUpdate.floorFinish = 'parquet_square';
      else if (/人字拼/.test(clause)) matUpdate.floorFinish = 'herringbone';
      else if (/深胡桃|胡桃木/.test(clause)) matUpdate.floorFinish = 'walnut';
      else if (/白栓木|淺白木/.test(clause)) matUpdate.floorFinish = 'ash';
      else if (/微水泥|水泥磚|磨石子/.test(clause)) matUpdate.floorFinish = 'terrazzo';
      else if (/大理石|爵士白/.test(clause)) matUpdate.floorFinish = 'marble';
      else if (/橡木|淺橡|原木/.test(clause)) matUpdate.floorFinish = 'oak';
    }
    if (/牆面|墙面|牆壁|墙壁|油漆|壁面/.test(clause)) {
      if (/鼠尾草|淺綠|浅绿|綠牆|绿墙/.test(clause)) matUpdate.wallFinish = 'sage_green';
      else if (/岩灰|深灰|灰色/.test(clause)) matUpdate.wallFinish = 'slate_gray';
      else if (/侘寂|米杏|米色|奶茶/.test(clause)) matUpdate.wallFinish = 'wabi_beige';
      else if (/暖白|白色|純白/.test(clause)) matUpdate.wallFinish = 'warm_white';
    }
    if (/全屋櫃體|所有櫃體|系統櫃門板|門板/.test(clause)) {
      if (/奶油白|白色/.test(clause)) matUpdate.cabinetFinish = 'cream_white';
      else if (/鼠尾草|淺綠/.test(clause)) matUpdate.cabinetFinish = 'sage_green';
      else if (/深灰|炭灰|黑色/.test(clause)) matUpdate.cabinetFinish = 'charcoal';
      else if (/橡木|原木/.test(clause)) matUpdate.cabinetFinish = 'nordic_oak';
    }
    if (/夜晚|夜燈|夜灯|晚上|暖燈|暖灯|氣氛燈|气氛灯/.test(clause)) {
      matUpdate.lightingPreset = 'evening';
    } else if (/午後|午后|暖陽|暖阳|黃昏|黄昏/.test(clause)) {
      matUpdate.lightingPreset = 'warm';
    } else if (/自然日光|日光|白天|晨光/.test(clause)) {
      matUpdate.lightingPreset = 'daylight';
    }
    if (matUpdate.floorFinish || matUpdate.wallFinish || matUpdate.cabinetFinish || matUpdate.lightingPreset) {
      actions.push(matUpdate);
    }

    // 2. Check furniture add / remove / finish change within the clause
    const matchedKinds: EmptyRoomFurnishingKey[] = [];
    let remainingClause = clause;
    for (const entry of KIND_SYNONYMS) {
      if (entry.re.test(remainingClause) && !matchedKinds.includes(entry.kind)) {
        matchedKinds.push(entry.kind);
        remainingClause = remainingClause.replace(new RegExp(entry.re.source, 'gi'), ' ');
      }
    }
    if (matchedKinds.length === 0) continue;

    const isRemove = /移除|刪除|删除|拿掉|去掉|不要/.test(clause);
    const isAdd =
      /新增|加上|加入|放入|擺放|摆放|添購|添购|補一|补一|(?:加|放|擺|摆)(?=[一兩二三張张座盞盏盆個个組组套台檯把L\u4e00-\u9fff])/.test(
        clause,
      );
    const isChange = /換成|换成|改成|改為|改为|換為|换为|變成|变成|調成|调成|設成|设成/.test(clause);

    // Optional inline width dimension (e.g. "180cm", "220 公分")
    const dimMatch = clause.match(/(\d{2,3})\s*(?:cm|公分|厘米)/i);
    const widthCm = dimMatch ? Number(dimMatch[1]) : undefined;

    for (const kind of matchedKinds) {
      const finish = detectFinish(clause, kind);
      if (isRemove) {
        actions.push({ type: 'remove_furniture', kind, roomQuery: clauseRoom });
      } else if (isAdd) {
        actions.push({
          type: 'add_furniture',
          kind,
          roomQuery: clauseRoom,
          finishPreset: finish?.finishPreset,
          customColorHex: finish?.customColorHex,
          customSurface: finish?.customSurface,
          dimensions: widthCm && widthCm >= 30 && widthCm <= 420 ? { width: widthCm } : undefined,
        });
      } else if (isChange && finish) {
        actions.push({
          type: 'update_furniture_finish',
          kind,
          roomQuery: clauseRoom,
          finishPreset: finish.finishPreset,
          customColorHex: finish.customColorHex,
          customSurface: finish.customSurface,
        });
      }
    }
  }

  return {
    actions,
    isDirectCommand: !looksAdvisory && actions.length > 0 && trimmed.length <= 120,
  };
}

function defaultRoomKeywordsForKind(kind: EmptyRoomFurnishingKey): RegExp {
  const base = kindOf(kind);
  if (['bedroom_bed', 'bedroom_stands', 'wardrobe', 'vanity_desk'].includes(base)) return /主臥|臥室|卧|bed/i;
  if (['bath_tub', 'bath_toilet', 'bath_vanity'].includes(base)) return /浴|衛|卫|bath/i;
  if (base.startsWith('kitchen_')) return /廚|厨|餐|kitchen/i;
  if (base === 'office_desk') return /書房|书房|辦公|办公|study|office|客/i;
  if (base === 'dining_set' || base === 'sideboard') return /餐|客|dining|living/i;
  if (base === 'shoe_cabinet') return /玄關|玄关|入口|客|entry|living/i;
  return /客|起居|living/i;
}

function resolveTargetRoomId(
  layout: EmptySpaceLayout | null,
  roomQuery: string | undefined,
  kind: EmptyRoomFurnishingKey | undefined,
  selectedRoomId: string | null,
  roomFurniture: RoomFurniture,
  preferExistingKind = false,
): string | null {
  const rooms = layout?.rooms ?? [];
  if (rooms.length === 0) return null;

  // 1. Explicit room name mentioned by the user/AI
  if (roomQuery) {
    const q = roomQuery.toLowerCase();
    const exact = rooms.find((r) => r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
    if (exact) return exact.id;
    // Broaden Chinese aliases (e.g., "客廳" matches "客餐廚空間", "浴室" matches "主衛浴")
    const aliasChecks: Array<[RegExp, RegExp]> = [
      [/客廳|客厅/, /客|living/i],
      [/餐廳|餐厅/, /餐|客|dining/i],
      [/主臥|主卧/, /主臥|主卧|主房|master|bed/i],
      [/臥室|卧室|次臥|次卧/, /臥|卧|bed/i],
      [/書房|书房/, /書|书|office|study|次臥|次卧/i],
      [/浴室|衛浴|卫浴/, /浴|衛|卫|bath/i],
      [/廚房|厨房/, /廚|厨|kitchen/i],
    ];
    for (const [qRe, rRe] of aliasChecks) {
      if (qRe.test(roomQuery)) {
        const match = rooms.find((r) => rRe.test(r.name));
        if (match) return match.id;
      }
    }
  }

  // 2. For finish updates / removals, locate whichever room actually contains this furniture kind!
  if (preferExistingKind && kind) {
    const base = kindOf(kind);
    for (const [scope, entry] of Object.entries(roomFurniture)) {
      if (entry.items.some((item) => kindOf(item) === base)) {
        return scope === 'whole' ? null : scope;
      }
    }
  }

  // 3. Semantic default room for this furniture kind
  if (kind) {
    const semRe = defaultRoomKeywordsForKind(kind);
    const semMatch = rooms.find((r) => semRe.test(r.name));
    if (semMatch) return semMatch.id;
  }

  // 4. Fallback to selected room or first room
  if (selectedRoomId && rooms.some((r) => r.id === selectedRoomId)) return selectedRoomId;
  return rooms[0]?.id ?? null;
}

function nextIndexedKey(existingItems: EmptyRoomFurnishingKey[], baseKind: EmptyRoomFurnishingKey): EmptyRoomFurnishingKey {
  if (!existingItems.includes(baseKind)) return baseKind;
  let n = 2;
  while (existingItems.includes(`${baseKind}#${n}` as EmptyRoomFurnishingKey)) n += 1;
  return `${baseKind}#${n}` as EmptyRoomFurnishingKey;
}

/**
 * Pure state executor that applies natural-language or Style-Proposal-synced 3D actions
 * cleanly onto `roomFurniture` and `scenePrefs` (fully Undo/Redo compatible).
 */
export function applySceneActionsToState(
  actions: SceneEditAction[],
  input: ApplySceneActionsInput,
): ApplySceneActionsResult {
  const nextRoomFurniture: RoomFurniture = {};
  for (const [scope, entry] of Object.entries(input.roomFurniture)) {
    nextRoomFurniture[scope] = {
      items: [...entry.items],
      transforms: { ...entry.transforms },
    };
  }
  const nextScenePrefs: SceneMaterialPrefs = {
    ...input.scenePrefs,
    roomFloorFinishes: { ...input.scenePrefs.roomFloorFinishes },
    roomWallFinishes: { ...(input.scenePrefs.roomWallFinishes ?? {}) },
  };
  const appliedSummaries: string[] = [];
  let selectedKey: EmptyRoomFurnishingKey | null = null;
  const effectiveDefaultRoomId = input.focusedRoomId ?? input.selectedRoomId;
  let selectedRoomId: string | null = effectiveDefaultRoomId;

  const roomNameOf = (roomId: string | null): string => {
    if (!roomId) return '全室';
    return input.layout?.rooms.find((r) => r.id === roomId)?.name ?? '空間';
  };

  for (const action of actions) {
    if (action.type === 'update_scene_materials') {
      const materialRoomId = action.roomQuery && input.layout?.rooms.length
        ? resolveTargetRoomId(input.layout, action.roomQuery, undefined, effectiveDefaultRoomId, nextRoomFurniture)
        : input.focusedRoomId && input.layout?.rooms.some((r) => r.id === input.focusedRoomId)
          ? input.focusedRoomId
          : null;

      if (action.floorFinish) {
        if (materialRoomId) {
          nextScenePrefs.roomFloorFinishes[materialRoomId] = action.floorFinish;
          appliedSummaries.push(`${roomNameOf(materialRoomId)}地板改為${FLOOR_LABELS[action.floorFinish]}`);
        } else {
          nextScenePrefs.floorFinish = action.floorFinish;
          appliedSummaries.push(`地板改為${FLOOR_LABELS[action.floorFinish]}`);
        }
      }
      if (action.wallFinish) {
        if (materialRoomId) {
          nextScenePrefs.roomWallFinishes = {
            ...(nextScenePrefs.roomWallFinishes ?? {}),
            [materialRoomId]: action.wallFinish,
          };
          appliedSummaries.push(`${roomNameOf(materialRoomId)}牆面改為${WALL_LABELS[action.wallFinish]}`);
        } else {
          nextScenePrefs.wallFinish = action.wallFinish;
          appliedSummaries.push(`牆面改為${WALL_LABELS[action.wallFinish]}`);
        }
      }
      if (action.cabinetFinish) {
        nextScenePrefs.cabinetFinish = action.cabinetFinish;
        appliedSummaries.push('更新櫃體門板色調');
      }
      if (action.lightingPreset) {
        nextScenePrefs.lightingPreset = action.lightingPreset;
        appliedSummaries.push(`採光切換為${LIGHTING_LABELS[action.lightingPreset]}`);
      }
      continue;
    }

    if (action.type === 'add_furniture') {
      const targetRoomId = !action.roomQuery && input.focusedRoomId && input.layout?.rooms.some((r) => r.id === input.focusedRoomId)
        ? input.focusedRoomId
        : resolveTargetRoomId(
            input.layout,
            action.roomQuery,
            action.kind,
            effectiveDefaultRoomId,
            nextRoomFurniture,
            false,
          );
      const scope = targetRoomId ?? 'whole';
      const bucket = nextRoomFurniture[scope] ?? { items: [], transforms: {} };
      const newKey = nextIndexedKey(bucket.items, action.kind);
      const duplicateOffset = newKey.includes('#') ? (Number(newKey.split('#')[1]) - 1) * 45 : 0;
      const transform: FloorPlanFurnitureTransform = {
        offsetXcm: duplicateOffset,
        offsetZcm: duplicateOffset ? 25 : 0,
        rotationDeg: 0,
        scale: 1,
        ...(action.finishPreset ? { finishPreset: action.finishPreset } : {}),
        ...(action.customColorHex ? { customColorHex: action.customColorHex, customSurface: action.customSurface } : {}),
        ...(action.dimensions ? { dimensions: action.dimensions, sizeLocked: true } : {}),
      };
      nextRoomFurniture[scope] = {
        items: [...bucket.items, newKey],
        transforms: { ...bucket.transforms, [newKey]: transform },
      };
      selectedKey = newKey;
      selectedRoomId = targetRoomId;
      appliedSummaries.push(`於${roomNameOf(targetRoomId)}新增${FURNITURE_LABELS[action.kind] ?? action.kind}`);
      continue;
    }

    if (action.type === 'remove_furniture') {
      const targetRoomId = resolveTargetRoomId(
        input.layout,
        action.roomQuery,
        action.kind,
        input.selectedRoomId,
        nextRoomFurniture,
        true,
      );
      const scope = targetRoomId ?? 'whole';
      const bucket = nextRoomFurniture[scope];
      if (!bucket) continue;
      const base = kindOf(action.kind);
      const targetKey = [...bucket.items].reverse().find((item) => kindOf(item) === base);
      if (!targetKey) continue;
      const nextTransforms = { ...bucket.transforms };
      delete nextTransforms[targetKey];
      nextRoomFurniture[scope] = {
        items: bucket.items.filter((i) => i !== targetKey),
        transforms: nextTransforms,
      };
      appliedSummaries.push(`已從${roomNameOf(targetRoomId)}移除${FURNITURE_LABELS[base] ?? base}`);
      continue;
    }

    if (action.type === 'update_furniture_finish') {
      const targetRoomId = resolveTargetRoomId(
        input.layout,
        action.roomQuery,
        action.kind,
        input.selectedRoomId,
        nextRoomFurniture,
        true,
      );
      const scope = targetRoomId ?? 'whole';
      const bucket = nextRoomFurniture[scope];
      if (!bucket) continue;
      const base = kindOf(action.kind);
      const matchedKeys = bucket.items.filter((item) => kindOf(item) === base);
      if (matchedKeys.length === 0) continue;
      const nextTransforms = { ...bucket.transforms };
      for (const key of matchedKeys) {
        const prev = nextTransforms[key] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
        nextTransforms[key] = {
          ...prev,
          finishPreset: action.finishPreset,
          customColorHex: action.finishPreset ? undefined : action.customColorHex,
          customSurface: action.finishPreset ? undefined : action.customSurface,
        };
      }
      nextRoomFurniture[scope] = { ...bucket, transforms: nextTransforms };
      selectedKey = matchedKeys[0];
      selectedRoomId = targetRoomId;
      appliedSummaries.push(`更新${roomNameOf(targetRoomId)}${FURNITURE_LABELS[base] ?? base}材質色調`);
    }
  }

  return {
    nextRoomFurniture,
    nextScenePrefs,
    appliedSummaries,
    selectedKey,
    selectedRoomId,
  };
}
