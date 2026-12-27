import { PlanStart, type PlanIntent } from './components/PlanStart';
import { KitchenOptions } from './components/KitchenOptions';
import { isKitchen, type KitchenShape } from './services/kitchen';
import { duplicateFurniture, kindOf, type SizePreview } from './services/furnitureSize';
import type { FurnitureSizes } from './types';
import {
  selectedModel,
  selectedImageModel,
  MODEL_SETTING,
  IMAGE_MODEL_SETTING,
  TEXT_MODEL_OPTIONS,
  IMAGE_MODEL_OPTIONS,
} from './services/aiModels';
import { localAI, aiUsage, hasAI, getStoredApiKey, USER_API_KEY_STORAGE_KEY } from './services/geminiService';
import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { Video, Wand2, Download, Maximize2, RefreshCw, Key, ChevronRight, ChevronDown, CheckCircle2, Sparkles, Send, Armchair, X, Undo2, Redo2, RotateCcw, History, Eye, EyeOff, Box, SlidersHorizontal, ClipboardCheck, AlertTriangle, CircleDashed, ScanLine, Star, Columns2, SplitSquareHorizontal, Home, Brush, PanelLeftClose, PanelLeftOpen, Type } from 'lucide-react';
import ImageUpload from './components/ImageUpload';
import { ProposalViewer } from './components/ProposalViewer';
import { comparisonSources, proposalReferences } from './services/proposalComparison';
import Button from './components/Button';
import AIDesignerSidebar from './components/AIDesignerSidebar';
import { ThemeToggle } from './components/StudioTheme';
import { BrandLogo } from './components/BrandMark';
import { PlanRecognition } from './components/PlanRecognition';
import { FloorPlanAnalysisWorkbench } from './components/FloorPlanAnalysisWorkbench';
import { FloorPlanFurnishingPanel } from './components/FloorPlanFurnishingPanel';
import { MaskCanvasOverlay } from './components/MaskCanvasOverlay';
import { StudioSelect } from './components/StudioSelect';
import { buildSpatialOrientationBrief } from './services/spatialBrief';
import { DesignConfig, DesignStyle, RoomType, ROOM_TYPE_LABELS, DESIGN_STYLE_LABELS, DesignVersionRecord, ProjectBrief, EmptySpaceLayout, EmptyRoomFurnishingKey, EmptySpaceRoom, RoomFurniture, FloorPlanFurnitureTransform } from './types';
import { DESIGN_STYLES, ROOM_TYPES } from './constants';
import { generateDesign, editDesignImage, extractSpatialContextForRendering, evaluateDesignChecklist, detectFloorPlanOpenings, extractFloorPlanLayoutAI, extractSceneSyncFromDesignImage } from './services/geminiService';
import { applySceneActionsToState, type SceneEditAction } from './services/studioSceneActions';
import { analyzeFloorPlanForEmptySpace, refineEmptySpaceOpenings, rescaleEmptySpaceLayout } from './services/floorPlanLayoutService';
import {
  deleteSavedProject,
  duplicateSavedProject,
  exportProjectToJson,
  listSavedProjects,
  loadProjectById,
  loadProjectSnapshot,
  parseImportedProjectJson,
  renameSavedProject,
  saveProjectSnapshot,
  type RestoredProject,
  type SavedProjectMeta,
} from './services/projectStorage';
import { createSampleApartmentData, createSampleApartmentFloorPlanFile } from './services/sampleFloorPlan';
import { createSingleRoomLayout } from './services/singleRoomLayout';
import type { PersistedCustomGlb } from './services/customGlbLoader';
import {
  IMAGE_TO_3D_PROVIDERS,
  clearImageTo3DKey,
  getImageTo3DSettings,
  saveImageTo3DSettings,
  type ImageTo3DProvider,
} from './services/imageTo3DService';
import { DEFAULT_SCENE_PREFS, type SceneMaterialPrefs } from './services/pbrMaterials';
import {
  areScenePrefsEqual,
  classifySnapshotChange,
  shouldCoalesceHistoryPush,
  type PlanSnapshot,
  type SnapshotChangeKind,
} from './services/historyCoalesce';

const AutoLayout = lazy(() => import('./components/AutoLayout').then(m => ({ default: m.AutoLayout })));
const VideoPlanWizard = lazy(() => import('./components/VideoPlanWizard').then(m => ({default:m.VideoPlanWizard})));
const FloorPlanEmptyViewer = lazy(() =>
  import('./components/FloorPlanEmptyViewer').then(m => ({ default: m.FloorPlanEmptyViewer }))
);

class ThreeViewerErrorBoundary extends React.Component<
  { children: React.ReactNode; onEdit: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onEdit: () => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err?.message || '' };
  }
  componentDidCatch(err: Error) { console.error('[ThreeRoomViewer]', err); }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center gap-4 text-muted h-full">
          <div className="max-w-sm p-5 bg-panel border border-line rounded-xl text-center space-y-3">
            <p className="text-sm font-bold text-ink">3D 場景暫時中斷</p>
            <p className="text-xs text-muted">
              可能是瀏覽器 GPU 資源切換或 WebGL 暫時重設所致，點擊下方即可立即恢復。
            </p>
            {this.state.message && (
              <p className="truncate rounded bg-canvas px-2 py-1 font-mono text-xs text-subtle" title={this.state.message}>
                {this.state.message}
              </p>
            )}
            <button
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 bg-primary text-on-primary text-xs font-semibold rounded-lg hover:bg-primary-hover transition-colors"
            >
              重新載入 3D 畫面
            </button>
            <button className="block w-full py-2 text-sm text-teal-200 light:text-teal-900" onClick={this.props.onEdit}>返回格局編輯</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const REFINE_PRESETS_BY_ROOM: Record<string, { label: string; prompt: string }[]> = {
  [RoomType.LIVING_ROOM]: [
    { label: "換棕色皮革沙發", prompt: "將主沙發更換為溫潤色澤的頂級棕色皮革沙發，增添空間沉穩感與奢華質感" },
    { label: "改寬版淺橡木地板", prompt: "將地板全數鋪設為北歐 IKEA 風格的霧面寬版淺橡木木地板，營造明亮溫潤的自然空間感" },
    { label: "加柔和暖光氣氛", prompt: "在角落或天花板邊緣導入柔和的暖黃色落日落地燈與隱藏式線性光源" },
    { label: "增角落綠植", prompt: "在房間光照良好的角落佈置高大的琴葉榕盆栽與部分蔓綠絨垂吊綠植，營造生命氣息" },
    { label: "牆面掛極簡畫作", prompt: "在主牆面懸掛一幅以黑、白、金為主軸的現代極簡手繪幾何抽象藝術畫作" },
    { label: "電視牆改清水模", prompt: "將電視迎光面的背牆材質改為乾淨、優雅的清水混凝土模板牆，呈現侘寂風格" },
  ],
  [RoomType.BEDROOM]: [
    { label: "亞麻圓弧床頭板", prompt: "將床頭板更換為柔軟圓弧形的亞麻布包覆床頭板，增添臥室溫柔層次" },
    { label: "半透明白色紗簾", prompt: "將窗簾更換為半透明白色雪紡飄逸窗簾，讓晨光柔和灑入空間" },
    { label: "北歐原木床邊燈", prompt: "在床的兩側各擺放一盞線條簡約的北歐原木床頭燈，增添暖意" },
    { label: "奶油色亞麻寢具", prompt: "將床組更換為奶油白亞麻質感被套與抱枕組合，提升整體清新質感" },
    { label: "床頭水彩掛畫", prompt: "在床頭牆面掛上一組粉彩水彩風格的植物或山水插畫，增添臥室療癒感" },
    { label: "窗台植栽點綴", prompt: "在窗台或床頭櫃上佈置幾株無土小型植物與苔球，自然清新" },
  ],
  [RoomType.KITCHEN]: [
    { label: "幾何花磚防濺牆", prompt: "將廚房料理台上方牆面貼上鮮豔對比的義式手繪幾何花磚，提升視覺焦點" },
    { label: "中島黃銅吊燈", prompt: "在廚房中島或料理台上方加入一排復古黃銅吊燈，增添輕奢氛圍" },
    { label: "深灰石英石檯面", prompt: "將廚房檯面更換為沉穩低調的深灰色石英石或大理石材，提升高級質感" },
    { label: "霧面黑色五金", prompt: "將所有把手、水龍頭更換為統一的黑色霧面金屬五金，現代感倍增" },
    { label: "玻璃門吊櫃", prompt: "將部分上吊櫃門更換為透明玻璃門，展示精美器皿並讓空間更通透" },
    { label: "窗台香草盆栽", prompt: "在窗台旁設置羅勒、迷迭香等香草植物小盆栽牆，實用且充滿生活感" },
  ],
  [RoomType.BATHROOM]: [
    { label: "獨立式橢圓浴缸", prompt: "在浴室角落或窗邊加入一個白色橢圓形獨立浴缸，提升奢華感" },
    { label: "米白大理石牆面", prompt: "將淋浴區牆面更換為米白色天然大理石磚，呈現高端 spa 質感" },
    { label: "鏡前暖白燈帶", prompt: "在洗手台鏡子四周加入柔和的暖白色 LED 燈帶，提供均勻美妝照明" },
    { label: "拉絲黃銅五金", prompt: "將所有水龍頭更換為優雅復古的拉絲黃銅款式，提升整體精緻度" },
    { label: "耐濕蕨類綠植", prompt: "在浴室窗邊擺放喜濕的蕨類植物與白鶴芋盆栽，增添自然氣息" },
    { label: "橡木壁掛置物架", prompt: "加入一組竹製或橡木製的壁掛置物架，收納毛巾與保養品兼具美觀" },
  ],
  [RoomType.DINING_ROOM]: [
    { label: "原木絨布餐椅", prompt: "將餐椅更換為北歐風格原木椅腳搭配天鵝絨坐墊，色彩可跳色對比" },
    { label: "餐桌幾何吊燈", prompt: "在餐桌正上方加入一盞造型獨特的幾何鐵件吊燈，成為視覺焦點" },
    { label: "極簡花藝擺件", prompt: "在餐桌中央置入一個插著新鮮花卉的極簡花器作為餐桌中心擺件" },
    { label: "側牆放大掛鏡", prompt: "在餐廳側牆加入一面大型圓形或方形裝飾鏡，視覺放大空間感" },
    { label: "木質酒櫃展示牆", prompt: "在餐廳背牆設計一組木質開放式酒瓶展示架，兼具展示與收納功能" },
    { label: "主牆藝術壁畫", prompt: "在主要牆面貼上一幅大型風景或抽象手繪壁畫，豐富空間層次" },
  ],
  [RoomType.OFFICE]: [
    { label: "頂天立地書牆", prompt: "沿辦公室主牆設計一整面頂天立地的開放式書架，展示書籍與收藏品" },
    { label: "北歐護眼檯燈", prompt: "在書桌角落加入一盞可調色溫的設計感北歐風工作檯燈，兼具美感與功能" },
    { label: "角落垂吊綠植", prompt: "在辦公區角落吊掛多盆垂吊綠植如黃金葛或鐵線蕨，增加自然活力" },
    { label: "黑板靈感牆", prompt: "在工作區一面牆改為黑板漆牆，方便記錄靈感與日程" },
    { label: "組合藝術掛畫", prompt: "在辦公室牆面設計一組多幅不同尺寸的藝術裝飾畫組合，提升空間品味" },
    { label: "高背人體工學椅", prompt: "將辦公椅更換為符合人體工學設計的高背皮質辦公椅，提升舒適度" },
  ],
  [RoomType.STUDIO]: [
    { label: "模組化沙發床", prompt: "將主臥區沙發更換為可折疊展開的高質感模組化沙發床，兼顧睡眠與起居" },
    { label: "鐵件玻璃隔屏", prompt: "加入一組半透明鐵件玻璃隔屏，在不阻隔光線的前提下區分睡眠與客廳空間" },
    { label: "懸浮木質層板", prompt: "沿主牆設計一排懸浮式木質層板與收納格，提升垂直空間利用率" },
    { label: "玄關落地全身鏡", prompt: "在靠近門口的牆面加入一面全身落地鏡，視覺放大整體空間感" },
    { label: "黑色軌道燈照明", prompt: "天花板導入可旋轉調向的黑色軌道燈組，靈活照亮不同生活區域" },
    { label: "窗邊植栽展示架", prompt: "在窗邊或角落設計一組多層次的植栽展示架，引入自然生命感" },
  ],
};

const normalizeDimensionsToCm = (dimensions: { length: string; width: string; height: string }) => {
  const normalize = (value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return value;
    // Snapshots created before the centimetre migration stored metres (e.g. 5, 4, 2.8).
    return String(parsed <= 20 ? Math.round(parsed * 100) : parsed);
  };
  return {
    length: normalize(dimensions.length),
    width: normalize(dimensions.width),
    height: normalize(dimensions.height),
  };
};

// Convert API-returned base64 data URL to a Blob URL to save JS heap memory.
// Each generated image is ~1–2 MB as base64; a Blob URL is just a short reference.
const dataUrlToBlob = (dataUrl: string) => {
  const [header, data] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] ?? 'image/png';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

const base64ToBlobUrl = (dataUrl: string) =>
  dataUrl.startsWith('blob:') ? dataUrl : URL.createObjectURL(dataUrlToBlob(dataUrl));

const inferRoomType = (value: string | undefined, fallback: RoomType): RoomType => {
  const normalized = value?.toLowerCase().replace(/[\s-]+/g, '_') ?? '';
  if (/浴|bath/.test(normalized)) return RoomType.BATHROOM;
  if (/廚|kitchen/.test(normalized)) return RoomType.KITCHEN;
  if (/餐|dining/.test(normalized)) return RoomType.DINING_ROOM;
  if (/書房|辦公|office|study/.test(normalized)) return RoomType.OFFICE;
  if (/套房|studio/.test(normalized)) return RoomType.STUDIO;
  if (/臥|房|bedroom/.test(normalized)) return RoomType.BEDROOM;
  if (/客廳|起居|living/.test(normalized)) return RoomType.LIVING_ROOM;
  return fallback;
};

const inferDesignStyle = (value: string | undefined, fallback: DesignStyle): DesignStyle => {
  const normalized = value?.toLowerCase() ?? '';
  if (/侘寂|日式|japandi|wabi/.test(normalized)) return DesignStyle.JAPANDI;
  if (/北歐|scandinavian|nordic/.test(normalized)) return DesignStyle.SCANDINAVIAN;
  if (/工業|industrial/.test(normalized)) return DesignStyle.INDUSTRIAL;
  if (/中世紀|mid.?century/.test(normalized)) return DesignStyle.MID_CENTURY_MODERN;
  if (/波西米亞|bohemian|boho/.test(normalized)) return DesignStyle.BOHEMIAN;
  if (/海岸|coastal/.test(normalized)) return DesignStyle.COASTAL;
  if (/奢華|輕奢|luxury/.test(normalized)) return DesignStyle.LUXURY;
  if (/極簡|minimal/.test(normalized)) return DesignStyle.MINIMALIST;
  if (/現代|modern/.test(normalized)) return DesignStyle.MODERN;
  return fallback;
};

const updateLayoutAfterWallChange = (
  layout: EmptySpaceLayout,
  walls: EmptySpaceLayout['walls'],
): EmptySpaceLayout => {
  const points = walls.flatMap(wall => [
    { x: wall.x1, y: wall.y1 },
    { x: wall.x2, y: wall.y2 },
    ...(wall.controlPoints ?? []),
  ]);
  const bounds = points.length > 0
    ? {
        minX: Math.min(...points.map(point => point.x)),
        minY: Math.min(...points.map(point => point.y)),
        maxX: Math.max(...points.map(point => point.x)),
        maxY: Math.max(...points.map(point => point.y)),
      }
    : layout.bounds;
  const wallIds = new Set(walls.map(wall => wall.id));
  const openings = layout.openings.filter(opening => !opening.hostWallId || wallIds.has(opening.hostWallId));
  const openingIds = new Set(openings.map(opening => opening.id));
  const averageWallConfidence = walls.reduce((sum, wall) => sum + (wall.confidence ?? 0), 0) / Math.max(1, walls.length);
  return {
    ...layout,
    generatedAt: Date.now(),
    walls,
    openings,
    rooms: layout.rooms.map(room=>({...room,reviewStatus:'pending'})),
    bounds,
    issues: [
      ...layout.issues.filter(issue =>
        issue.targetType !== 'room'
        && (issue.targetType !== 'wall' || !issue.targetId || wallIds.has(issue.targetId))
        && (issue.targetType !== 'opening' || !issue.targetId || openingIds.has(issue.targetId)),
      ),
      {
        id: 'rooms-review',
        severity: 'info',
        targetType: 'room',
        title: '房間範圍待重新確認',
        detail: '牆線已變更，已保留房間與家具，請核對邊界及配置位置。',
      },
    ],
    diagnostics: { ...layout.diagnostics, averageWallConfidence },
  };
};

const EMPTY_FURNITURE: RoomFurniture[string] = {items:[],transforms:{}};

const App: React.FC = () => {
  const [textModel, setTextModel] = useState(selectedModel);
  const [imageModel, setImageModel] = useState(selectedImageModel);
  const [maskEditMode, setMaskEditMode] = useState(false);
  const [maskDataUrl, setMaskDataUrl] = useState<string | null>(null);
  const [maskBrushSizePx, setMaskBrushSizePx] = useState(42);
  const [maskClearTrigger, setMaskClearTrigger] = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const generatingRef = useRef(false);
  const editingRef = useRef(false);
  const spatialContextCache = useRef<Map<string, string>>(new Map());
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const projectHydratedRef = useRef(false);
  const projectStorageAvailableRef = useRef(true);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  // Revoke all Blob URLs on unmount to prevent memory leaks
  useEffect(() => {
    return () => { blobUrlsRef.current.forEach(url => URL.revokeObjectURL(url)); };
  }, []);

  type VersionRecordDraft = Omit<DesignVersionRecord, 'id' | 'imageUrl' | 'createdAt' | 'checklist' | 'checklistStatus'>;

  const createVersionRecord = (imageUrl: string, draft: VersionRecordDraft): DesignVersionRecord => ({
    id: globalThis.crypto?.randomUUID?.() ?? `version-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    imageUrl,
    createdAt: Date.now(),
    checklistStatus: 'idle',
    ...draft,
  });

  const appendDesignVersion = (imageSource: string, draft: VersionRecordDraft) => {
    const blobUrl = base64ToBlobUrl(imageSource);
    blobUrlsRef.current.add(blobUrl);
    const record = createVersionRecord(blobUrl, draft);
    const nextIndex = history.length;
    setHistory(prev => [...prev, blobUrl]);
    setHistoryIndex(nextIndex);
    setVersionRecords(prev => [...prev, record]);
    setCompareVersionIndex(null);
    setViewMode('2d');
    setActiveWorkflowStep(3);
    runDesignChecklist(record);
  };

  const clearDesignHistory = () => {
    blobUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    blobUrlsRef.current.clear();
    setHistory([]);
    setVersionRecords([]);
    setHistoryIndex(-1);
    setAppliedRefinements([]);
    setIsComparing(false);
    setCompareVersionIndex(null);
  };

  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [showVideoPlan, setShowVideoPlan] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(getStoredApiKey);
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [imageTo3DProvider, setImageTo3DProvider] = useState<ImageTo3DProvider>(() => getImageTo3DSettings().provider);
  const [imageTo3DKeyInput, setImageTo3DKeyInput] = useState<string>(() => getImageTo3DSettings().apiKey);
  const [showImageTo3DKey, setShowImageTo3DKey] = useState(false);
  const [expandImageTo3DSettings, setExpandImageTo3DSettings] = useState(false);
  const [sidebarMode, setSidebarMode] = useState<'manual' | 'ai'>('manual');

  // Lighting time-of-day for render quality
  type LightingTime = 'morning' | 'afternoon' | 'evening';
  const LIGHTING_OPTIONS: { key: LightingTime; label: string; desc: string }[] = [
    { key: 'morning',   label: '晨光', desc: 'soft golden morning light from the east' },
    { key: 'afternoon', label: '日光', desc: 'bright neutral daylight' },
    { key: 'evening',   label: '暮光', desc: 'warm amber sunset lighting' },
  ];
  const [lightingTime, setLightingTime] = useState<LightingTime>('afternoon');

  // View mode & Refinement state for Solution A (3D Sandbox)
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [threeDSpaceSource, setThreeDSpaceSource] = useState<'floor_plan' | null>(null);
  const [activeWorkflowStep, setActiveWorkflowStep] = useState<1 | 2 | 3 | 4>(1);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const capture3DSnapshotRef = useRef<(() => Promise<File | null>) | null>(null);
  const [focusedFloorPlanRoomId, setFocusedFloorPlanRoomId] = useState<string | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProjectMeta[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('default-plan-a');
  const [activeProjectName, setActiveProjectName] = useState<string>('方案 A · 我的住宅');
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [showResultDetails, setShowResultDetails] = useState(false);
  const [resultInfoTab, setResultInfoTab] = useState<'version' | 'check'>('check');
  const [uiScale, setUiScale] = useState<'standard' | 'comfortable'>(() => {
    try {
      return localStorage.getItem('interior-design-studio.uiScale') === 'comfortable' ? 'comfortable' : 'standard';
    } catch {
      return 'standard';
    }
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.fontSize = uiScale === 'comfortable' ? '18px' : '16px';
    try {
      localStorage.setItem('interior-design-studio.uiScale', uiScale);
    } catch {
      // Apply the text size for this session only.
    }
    return () => {
      document.documentElement.style.fontSize = '';
    };
  }, [uiScale]);

  useEffect(() => {
    if (!showResultDetails) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResultDetails(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showResultDetails]);

  const [appliedRefinements, setAppliedRefinements] = useState<string[]>([]);

  // History State for Undo/Redo
  const [history, setHistory] = useState<string[]>([]);
  const [versionRecords, setVersionRecords] = useState<DesignVersionRecord[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isComparing, setIsComparing] = useState(false);

  // Clear local brush mask when switching versions so strokes never leak onto another image
  useEffect(() => {
    setMaskEditMode(false);
    setMaskDataUrl(null);
    setMaskClearTrigger(n => n + 1);
  }, [historyIndex]);
  const [compareVersionIndex, setCompareVersionIndex] = useState<number | null>(null);
  const [currentProjectBrief, setCurrentProjectBrief] = useState<ProjectBrief | null>(null);

  // Optional room dimensions injected into the render prompt
  const [roomDimensions, setRoomDimensions] = useState({ length: '', width: '', height: '' });
  const [kitchenShape,setKitchenShape]=useState<KitchenShape>('corner');
  const [includeIsland,setIncludeIsland]=useState(false);
  const [singleRoomDraft, setSingleRoomDraft] = useState({
    roomType: RoomType.LIVING_ROOM,
    widthCm: '420',
    lengthCm: '380',
    heightCm: '280',
  });

  const singleSpec = React.useMemo(()=>({
    roomType:singleRoomDraft.roomType,
    widthCm:Number(singleRoomDraft.widthCm),
    lengthCm:Number(singleRoomDraft.lengthCm),
    heightCm:Number(singleRoomDraft.heightCm),
    kitchenShape, island:includeIsland,
  }),[singleRoomDraft,kitchenShape,includeIsland]);
  const validRoom=singleSpec.widthCm>=200 && singleSpec.widthCm<=1200 &&
    singleSpec.lengthCm>=200 && singleSpec.lengthCm<=1200 && singleSpec.heightCm>=200 && singleSpec.heightCm<=450;
  const kitchenPreview=React.useMemo(()=>{
    if(!validRoom||singleSpec.roomType!==RoomType.KITCHEN)return;
    return createSingleRoomLayout(singleSpec).kitchenPlan;
  },[singleSpec,validRoom]);

  // Synchronize activeWorkflowStep with viewMode and display state
  useEffect(() => {
    if (viewMode === '3d') {
      setActiveWorkflowStep(4);
    } else if (viewMode === '2d') {
      if (history.length > 0) {
        setActiveWorkflowStep(3);
      } else if (sidebarMode === 'ai') {
        setActiveWorkflowStep(2);
      } else {
        setActiveWorkflowStep(1);
      }
    }
  }, [viewMode, history, sidebarMode]);

  useEffect(() => {
    if (viewMode === '3d' && threeDSpaceSource && sidebarMode !== 'ai') setIsSidebarCollapsed(true);
  }, [threeDSpaceSource, viewMode, sidebarMode]);

  const [editPrompt, setEditPrompt] = useState("");
  const [isSyncingStyleTo3D, setIsSyncingStyleTo3D] = useState(false);
  const [sceneSyncNotice, setSceneSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLightbox, setShowLightbox] = useState<'single' | 'compare' | null>(null);

  // Determine which image to show (Current or Previous for comparison)
  const displayImage = isComparing && historyIndex > 0
    ? history[historyIndex - 1]
    : (historyIndex >= 0 ? history[historyIndex] : null);

  const [config, setConfig] = useState<DesignConfig>({
    style: DesignStyle.SCANDINAVIAN,
    roomType: RoomType.LIVING_ROOM,
    prompt: '',
    floorPlan: null,
    realScenes: []
  });
  const [floorPlanLayout, setFloorPlanLayout] = useState<EmptySpaceLayout | null>(null);
  const [isAnalyzingFloorPlan, setIsAnalyzingFloorPlan] = useState(false);
  const [floorPlanAnalysisStage, setFloorPlanAnalysisStage] = useState<'idle' | 'walls' | 'fallback' | 'finalizing'>('idle');
  const [isAIDetectingDoors, setIsAIDetectingDoors] = useState(false);
  const [floorPlanLayoutError, setFloorPlanLayoutError] = useState<string | null>(null);
  const [studioHost, setStudioHost] = useState<HTMLDivElement | null>(null);
  const [studioRailHost, setStudioRailHost] = useState<HTMLDivElement | null>(null);
  const [studioBottomHost, setStudioBottomHost] = useState<HTMLDivElement | null>(null);
  const quickFloorPlanUploadRef = useRef<HTMLInputElement | null>(null);
  // Authorize one recognition only, for the exact file chosen in PlanStart.
  const [precisionFile, setPrecisionFile] = useState<File | null>(null);
  const [planFlow, setPlanFlow] = useState<'choose' | PlanIntent | null>(null);
  const [workbenchTab, setWorkbenchTab] = useState<'analysis' | '3d'>('analysis');
  const [showFloorPlanFurnishingPanel, setShowFloorPlanFurnishingPanel] = useState(false);
  const [measurements,setMeasurements]=useState<FurnitureSizes>({});
  const [sizePreview,setSizePreview]=useState<SizePreview|null>(null);
  const [roomFurniture, setRoomFurniture] = useState<RoomFurniture>({});
  const [customGlbs, setCustomGlbs] = useState<PersistedCustomGlb[]>([]);
  const [scenePrefs, setScenePrefs] = useState<SceneMaterialPrefs>(DEFAULT_SCENE_PREFS);
  const [selectedFloorPlanFurnitureKey, setSelectedFloorPlanFurnitureKey] = useState<EmptyRoomFurnishingKey | null>(null);
  const [selectedFloorPlanRoomId, setSelectedFloorPlanRoomId] = useState<string | null>(null);
  const activeRoom = floorPlanLayout?.rooms.find(room => room.id === selectedFloorPlanRoomId);
  const furnitureScope = activeRoom?.id ?? 'whole';
  const currentFurniture = roomFurniture[furnitureScope] ?? EMPTY_FURNITURE;
  const floorPlanFurnishings = currentFurniture.items;
  const floorPlanFurnitureTransforms = currentFurniture.transforms;
  const floorPlanUndoRef = useRef<PlanSnapshot[]>([]);
  const floorPlanRedoRef = useRef<PlanSnapshot[]>([]);
  const previousFloorPlanLayoutRef = useRef<PlanSnapshot | null>(null);
  const initial3DBaselineRef = useRef<PlanSnapshot | null>(null);
  const lastHistoryPushRef = useRef<{ at: number; kind: SnapshotChangeKind }>({ at: 0, kind: 'none' });
  const skipFloorPlanHistoryRef = useRef(false);
  const [floorPlanHistoryRevision, setFloorPlanHistoryRevision] = useState(0);
  const [justReset3D, setJustReset3D] = useState(false);
  const reset3DTimerRef = useRef<number | null>(null);
  const floorPlanAnalysisRevisionRef = useRef(0);
  const [projectSaveStatus, setProjectSaveStatus] = useState<'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  useEffect(() => {
    return () => {
      if (reset3DTimerRef.current !== null) window.clearTimeout(reset3DTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (selectedFloorPlanFurnitureKey && !floorPlanFurnishings.includes(selectedFloorPlanFurnitureKey)) {
      setSelectedFloorPlanFurnitureKey(null);
    }
  }, [floorPlanFurnishings, selectedFloorPlanFurnitureKey]);

  const resetFloorPlanHistory = (baseline: PlanSnapshot) => {
    floorPlanUndoRef.current = [];
    floorPlanRedoRef.current = [];
    initial3DBaselineRef.current = baseline;
    previousFloorPlanLayoutRef.current = baseline;
    lastHistoryPushRef.current = { at: 0, kind: 'none' };
    skipFloorPlanHistoryRef.current = true;
    setFloorPlanHistoryRevision(value => value + 1);
  };

  useEffect(() => {
    if (!floorPlanLayout) {
      previousFloorPlanLayoutRef.current = null;
      initial3DBaselineRef.current = null;
      floorPlanUndoRef.current = [];
      floorPlanRedoRef.current = [];
      lastHistoryPushRef.current = { at: 0, kind: 'none' };
      setFloorPlanHistoryRevision(value => value + 1);
      return;
    }
    const currentSnapshot: PlanSnapshot = {
      layout: floorPlanLayout,
      furniture: roomFurniture,
      scenePrefs,
      heightCm: roomDimensions.height,
    };
    if (!initial3DBaselineRef.current) {
      initial3DBaselineRef.current = currentSnapshot;
    }
    if (skipFloorPlanHistoryRef.current) {
      skipFloorPlanHistoryRef.current = false;
      previousFloorPlanLayoutRef.current = currentSnapshot;
      return;
    }
    const previous = previousFloorPlanLayoutRef.current;
    if (previous) {
      const changeKind = classifySnapshotChange(previous, currentSnapshot);
      if (changeKind !== 'none') {
        const now = Date.now();
        const shouldCoalesce = shouldCoalesceHistoryPush({
          prevKind: lastHistoryPushRef.current.kind,
          prevTimestamp: lastHistoryPushRef.current.at,
          now,
          nextKind: changeKind,
        });
        if (!shouldCoalesce) {
          floorPlanUndoRef.current = [...floorPlanUndoRef.current.slice(-39), previous];
        }
        floorPlanRedoRef.current = [];
        lastHistoryPushRef.current = { at: now, kind: changeKind };
        setFloorPlanHistoryRevision(value => value + 1);
      }
    }
    previousFloorPlanLayoutRef.current = currentSnapshot;
  }, [floorPlanLayout, roomFurniture, scenePrefs, roomDimensions.height]);

  const applyPlanSnapshot = (snapshot: PlanSnapshot) => {
    skipFloorPlanHistoryRef.current = true;
    lastHistoryPushRef.current = { at: 0, kind: 'none' };
    setFloorPlanLayout(snapshot.layout);
    setRoomFurniture(snapshot.furniture);
    setScenePrefs({
      ...DEFAULT_SCENE_PREFS,
      ...snapshot.scenePrefs,
      roomFloorFinishes: { ...(snapshot.scenePrefs.roomFloorFinishes ?? {}) },
    });
    setRoomDimensions(prev => (prev.height === snapshot.heightCm ? prev : { ...prev, height: snapshot.heightCm }));
    setFloorPlanHistoryRevision(value => value + 1);
  };

  const handleUndoFloorPlanLayout = () => {
    if (!floorPlanLayout || floorPlanUndoRef.current.length === 0) return;
    const previous = floorPlanUndoRef.current[floorPlanUndoRef.current.length - 1];
    floorPlanUndoRef.current = floorPlanUndoRef.current.slice(0, -1);
    floorPlanRedoRef.current = [
      ...floorPlanRedoRef.current,
      { layout: floorPlanLayout, furniture: roomFurniture, scenePrefs, heightCm: roomDimensions.height },
    ];
    applyPlanSnapshot(previous);
  };

  const handleRedoFloorPlanLayout = () => {
    if (!floorPlanLayout || floorPlanRedoRef.current.length === 0) return;
    const next = floorPlanRedoRef.current[floorPlanRedoRef.current.length - 1];
    floorPlanRedoRef.current = floorPlanRedoRef.current.slice(0, -1);
    floorPlanUndoRef.current = [
      ...floorPlanUndoRef.current,
      { layout: floorPlanLayout, furniture: roomFurniture, scenePrefs, heightCm: roomDimensions.height },
    ];
    applyPlanSnapshot(next);
  };

  const handleReset3DToDefault = () => {
    if (!floorPlanLayout) return;
    const isSample = floorPlanLayout.imageName.includes('示範戶型');
    let target: PlanSnapshot | null = null;
    if (isSample) {
      setPlanFlow(null);
    const sample = createSampleApartmentData();
      target = {
        layout: sample.layout,
        furniture: sample.roomFurniture,
        scenePrefs: { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} },
        heightCm: String(sample.heightCm),
      };
    } else if (initial3DBaselineRef.current) {
      target = {
        layout: initial3DBaselineRef.current.layout,
        furniture: initial3DBaselineRef.current.furniture,
        scenePrefs: { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} },
        heightCm: initial3DBaselineRef.current.heightCm,
      };
    }
    if (!target) return;

    const currentSnapshot: PlanSnapshot = {
      layout: floorPlanLayout,
      furniture: roomFurniture,
      scenePrefs,
      heightCm: roomDimensions.height,
    };
    const isAlreadyDefault =
      classifySnapshotChange(currentSnapshot, target) === 'none' &&
      customGlbs.length === 0;
    if (!isAlreadyDefault) {
      floorPlanUndoRef.current = [...floorPlanUndoRef.current.slice(-39), currentSnapshot];
      floorPlanRedoRef.current = [];
    }
    setCustomGlbs([]);
    setSelectedFloorPlanFurnitureKey(null);
    if (isSample) {
      setSelectedFloorPlanRoomId('sample-living');
    } else if (target.layout.rooms.length > 0 && !target.layout.rooms.some(r => r.id === selectedFloorPlanRoomId)) {
      setSelectedFloorPlanRoomId(target.layout.rooms[0].id);
    }
    applyPlanSnapshot(target);
    setJustReset3D(true);
    if (reset3DTimerRef.current !== null) window.clearTimeout(reset3DTimerRef.current);
    reset3DTimerRef.current = window.setTimeout(() => setJustReset3D(false), 2200);
  };

  const canReset3DToDefault = Boolean(
    floorPlanLayout &&
    (floorPlanLayout.imageName.includes('示範戶型') ||
      floorPlanUndoRef.current.length > 0 ||
      !areScenePrefsEqual(scenePrefs, DEFAULT_SCENE_PREFS) ||
      customGlbs.length > 0)
  );

  const undoActionRef = useRef<() => void>(() => {});
  const redoActionRef = useRef<() => void>(() => {});
  undoActionRef.current = () => {
    if (viewMode === '3d') {
      if (workbenchTab === 'analysis' && floorPlanLayout?.locked) return;
      handleUndoFloorPlanLayout();
    } else if (historyIndex > 0) {
      setHistoryIndex(prev => prev - 1);
      setIsComparing(false);
    }
  };
  redoActionRef.current = () => {
    if (viewMode === '3d') {
      if (workbenchTab === 'analysis' && floorPlanLayout?.locked) return;
      handleRedoFloorPlanLayout();
    } else if (historyIndex < history.length - 1) {
      setHistoryIndex(prev => prev + 1);
      setIsComparing(false);
    }
  };

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.target instanceof Element && e.target.closest('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (showApiKeyModal) {
          e.preventDefault();
          setShowApiKeyModal(false);
          return;
        }
        if (showLightbox) {
          e.preventDefault();
          setShowLightbox(null);
          return;
        }
        return;
      }

      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (showApiKeyModal || showLightbox) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoActionRef.current();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoActionRef.current();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [showApiKeyModal, showLightbox]);

  const applyRestoredProject = useCallback((restored: RestoredProject) => {
    restored.history.forEach(url => blobUrlsRef.current.add(url));
    const normalizedDims = normalizeDimensionsToCm(restored.roomDimensions);
    const restoredFurniture = restored.roomFurniture ?? {
      [restored.selectedFloorPlanRoomId ?? 'whole']: {
        items: restored.floorPlanFurnishings,
        transforms: restored.floorPlanFurnitureTransforms,
      },
    };
    const restoredScenePrefs: SceneMaterialPrefs = restored.scenePrefs
      ? {
          ...DEFAULT_SCENE_PREFS,
          ...restored.scenePrefs,
          roomFloorFinishes: { ...(restored.scenePrefs.roomFloorFinishes ?? {}) },
          roomWallFinishes: { ...(restored.scenePrefs.roomWallFinishes ?? {}) },
        }
      : { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {}, roomWallFinishes: {} };
    setConfig(restored.config);
    setHistory(restored.history);
    setVersionRecords(restored.versionRecords);
    setHistoryIndex(restored.historyIndex);
    setCurrentProjectBrief(restored.currentProjectBrief);
    setRoomDimensions(normalizedDims);
    setLightingTime(restored.lightingTime);
    if (restored.floorPlanLayout) {
      resetFloorPlanHistory({
        layout: restored.floorPlanLayout,
        furniture: restoredFurniture,
        scenePrefs: restoredScenePrefs,
        heightCm: normalizedDims.height,
      });
    }
    setFloorPlanLayout(restored.floorPlanLayout);
    setRoomFurniture(restoredFurniture);
    setCustomGlbs(restored.customGlbs ?? []);
    setScenePrefs(restoredScenePrefs);
    setSelectedFloorPlanRoomId(restored.selectedFloorPlanRoomId);
    setSelectedFloorPlanFurnitureKey(null);
    setFocusedFloorPlanRoomId(null);
    if (restored.projectId) setActiveProjectId(restored.projectId);
    if (restored.projectName) setActiveProjectName(restored.projectName);
  }, []);

  const refreshSavedProjectsList = useCallback(async () => {
    try {
      const list = await listSavedProjects();
      setSavedProjects(list.items);
      if (list.activeId) {
        setActiveProjectId(list.activeId);
        const current = list.items.find((item) => item.id === list.activeId);
        if (current) setActiveProjectName(current.name);
      }
    } catch {
      // Ignore IndexedDB listing errors on restricted browsers
    }
  }, []);

  useEffect(() => {
    let active = true;
    const restoreProject = async () => {
      try {
        const restored = await loadProjectSnapshot();
        if (!active) return;
        if (restored) {
          applyRestoredProject(restored);
        }
        await refreshSavedProjectsList();
        projectHydratedRef.current = true;
        setProjectSaveStatus('saved');
        setLastSavedAt(new Date());
      } catch (storageError) {
        console.error('Project restore failed:', storageError);
        projectStorageAvailableRef.current = false;
        setProjectSaveStatus('error');
      }
    };
    restoreProject();
    return () => { active = false; };
  }, [applyRestoredProject, refreshSavedProjectsList]);

  useEffect(() => {
    if (!projectHydratedRef.current || !projectStorageAvailableRef.current) return;
    setProjectSaveStatus('saving');
    const timer = window.setTimeout(() => {
      const snapshot = {
        config,
        versionRecords,
        historyIndex,
        currentProjectBrief,
        roomDimensions,
        lightingTime,
        floorPlanLayout,
        roomFurniture,
        floorPlanFurnishings,
        floorPlanFurnitureTransforms,
        selectedFloorPlanRoomId,
        customGlbs,
        scenePrefs,
      };
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(() => saveProjectSnapshot(snapshot, { projectId: activeProjectId, projectName: activeProjectName }))
        .then(async () => {
          await refreshSavedProjectsList();
          setProjectSaveStatus('saved');
          setLastSavedAt(new Date());
        })
        .catch(storageError => {
          console.error('Project save failed:', storageError);
          setProjectSaveStatus('error');
        });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [config, versionRecords, historyIndex, currentProjectBrief, roomDimensions, lightingTime, floorPlanLayout, roomFurniture, floorPlanFurnishings, floorPlanFurnitureTransforms, selectedFloorPlanRoomId, customGlbs, scenePrefs, activeProjectId, activeProjectName, refreshSavedProjectsList]);

  const handleSwitchProject = useCallback(async (projectId: string) => {
    try {
      const restored = await loadProjectById(projectId);
      if (!restored) return;
      applyRestoredProject(restored);
      await refreshSavedProjectsList();
      setSceneSyncNotice(`已切換至「${restored.projectName || '設計方案'}」`);
    } catch {
      setError('切換方案失敗，請稍後再試。');
    }
  }, [applyRestoredProject, refreshSavedProjectsList]);

  const handleDuplicateProject = useCallback(async () => {
    try {
      // Flush current state first so the copy reflects every latest edit
      await saveProjectSnapshot(
        {
          config,
          versionRecords,
          historyIndex,
          currentProjectBrief,
          roomDimensions,
          lightingTime,
          floorPlanLayout,
          roomFurniture,
          floorPlanFurnishings,
          floorPlanFurnitureTransforms,
          selectedFloorPlanRoomId,
          customGlbs,
          scenePrefs,
        },
        { projectId: activeProjectId, projectName: activeProjectName },
      );
      const res = await duplicateSavedProject(activeProjectId);
      if (!res) return;
      applyRestoredProject(res.restored);
      await refreshSavedProjectsList();
      setSceneSyncNotice(`已複製為「${res.meta.name}」，可安心嘗試不同風格與擺設`);
    } catch {
      setError('複製方案失敗，請稍後再試。');
    }
  }, [config, versionRecords, historyIndex, currentProjectBrief, roomDimensions, lightingTime, floorPlanLayout, roomFurniture, floorPlanFurnishings, floorPlanFurnitureTransforms, selectedFloorPlanRoomId, customGlbs, scenePrefs, activeProjectId, activeProjectName, applyRestoredProject, refreshSavedProjectsList]);

  const handleRenameProject = useCallback(async (projectId: string, name: string) => {
    try {
      const items = await renameSavedProject(projectId, name);
      setSavedProjects(items);
      if (projectId === activeProjectId) setActiveProjectName(name.trim() || activeProjectName);
    } catch {
      // Ignore rename error
    }
  }, [activeProjectId, activeProjectName]);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    try {
      const res = await deleteSavedProject(projectId);
      setSavedProjects(res.items);
      setActiveProjectId(res.activeId);
      if (res.switchedProject) {
        applyRestoredProject(res.switchedProject);
      }
      const nextCurrent = res.items.find((i) => i.id === res.activeId);
      if (nextCurrent) setActiveProjectName(nextCurrent.name);
      setSceneSyncNotice('已刪除舊方案');
    } catch {
      setError('刪除方案失敗。');
    }
  }, [applyRestoredProject]);

  const handleExportProjectJson = useCallback(async () => {
    try {
      const json = await exportProjectToJson(
        {
          config,
          versionRecords,
          historyIndex,
          currentProjectBrief,
          roomDimensions,
          lightingTime,
          floorPlanLayout,
          roomFurniture,
          floorPlanFurnishings,
          floorPlanFurnitureTransforms,
          selectedFloorPlanRoomId,
          customGlbs,
          scenePrefs,
        },
        activeProjectName,
      );
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (activeProjectName || floorPlanLayout?.imageName || 'roomwise-project')
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\u4e00-\u9fff-]+/g, '_');
      a.href = url;
      a.download = `${safeName}.roomwise.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      setSceneSyncNotice(`已匯出「${safeName}.roomwise.json」備份檔`);
    } catch {
      setError('匯出專案備份失敗，請重試。');
    }
  }, [config, versionRecords, historyIndex, currentProjectBrief, roomDimensions, lightingTime, floorPlanLayout, roomFurniture, floorPlanFurnishings, floorPlanFurnitureTransforms, selectedFloorPlanRoomId, customGlbs, scenePrefs, activeProjectName]);

  const handleImportProjectJson = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const { name, project } = parseImportedProjectJson(text);
      applyRestoredProject(project);
      await saveProjectSnapshot(project, { projectId: project.projectId, projectName: name });
      await refreshSavedProjectsList();
      setViewMode('3d');
      setThreeDSpaceSource('floor_plan');
      setSceneSyncNotice(`已匯入「${name}」專案備份`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '匯入專案備份失敗。');
    }
  }, [applyRestoredProject, refreshSavedProjectsList]);

  const hasSpaceReference = Boolean(config.floorPlan || config.realScenes.length > 0);
  const hasBrief = Boolean(currentProjectBrief?.summary || config.prompt.trim());
  const hasTargetRoom = Boolean(config.roomType);
  const setupChecklist = [
    { label: '現況照片或平面圖', done: hasSpaceReference },
    { label: '裝修需求', done: hasBrief },
    { label: '目標空間', done: hasTargetRoom },
  ];
  const readyCount = setupChecklist.filter(item => item.done).length;
  const remainingSetupItems = setupChecklist.filter(item => !item.done).map(item => item.label);
  const emptyStateTitle = remainingSetupItems.length > 0
    ? `下一步：補上${remainingSetupItems[0]}`
    : '下一步：產生第一版設計方案';
  const emptyStateDescription = remainingSetupItems.length > 0
    ? `目前已完成 ${readyCount}/3 項。補上${remainingSetupItems.join('、')}後，就能產生較貼近現況的第一版設計圖。`
    : '空間資料、生活需求與目標空間都已備妥，請按左側「產生第一版方案」。';
  const briefFacts = [
    currentProjectBrief?.area,
    currentProjectBrief?.household,
    currentProjectBrief?.budget,
    currentProjectBrief?.stylePreference,
    currentProjectBrief?.targetRoom,
  ].filter(Boolean);

  const [floorPlanPlacementWarnings, setFloorPlanPlacementWarnings] = useState<string[]>([]);

  const displayedVersionIndex = isComparing && historyIndex > 0 ? historyIndex - 1 : historyIndex;
  const currentVersion = displayedVersionIndex >= 0 ? versionRecords[displayedVersionIndex] : null;
  const comparisonOptions = React.useMemo(
    () => comparisonSources(versionRecords, historyIndex, config, compareVersionIndex),
    [versionRecords, historyIndex, config, compareVersionIndex],
  );
  const sourceLabels: Record<DesignVersionRecord['source'], string> = {
    manual_generate: '手動生成',
    ai_generate: 'AI 訪談生成',
    import: '匯入圖',
    magic_edit: '局部微調',
  };

  const runDesignChecklist = async (record: DesignVersionRecord) => {
    setVersionRecords(prev => prev.map(item =>
      item.id === record.id ? { ...item, checklistStatus: 'checking' } : item
    ));

    try {
      const checklist = await evaluateDesignChecklist(record.imageUrl, {
        roomType: record.roomType,
        style: record.style,
        prompt: record.prompt,
        projectBrief: record.projectBrief,
      });

      setVersionRecords(prev => prev.map(item =>
        item.id === record.id ? { ...item, checklist, checklistStatus: 'done' } : item
      ));
    } catch {
      setVersionRecords(prev => prev.map(item =>
        item.id === record.id ? { ...item, checklistStatus: 'error' } : item
      ));
    }
  };

  const handleSelectKey = async (expandPhoto3D?: unknown) => {
    setApiKeyInput(getStoredApiKey());
    const img3d = getImageTo3DSettings();
    setImageTo3DProvider(img3d.provider);
    setImageTo3DKeyInput(img3d.apiKey);
    setExpandImageTo3DSettings(expandPhoto3D === true);
    setError(null);
    setShowApiKeyModal(true);
  };

  const handleSaveApiKey = () => {
    const nextKey = apiKeyInput.trim();
    const nextImg3DKey = imageTo3DKeyInput.trim();
    if (!nextKey && !nextImg3DKey && !localAI && !getStoredApiKey()) {
      setError("請輸入 Gemini API Key 或圖片轉 3D API Key。");
      return;
    }

    if (nextKey) {
      localStorage.setItem(USER_API_KEY_STORAGE_KEY, nextKey);
    }
    saveImageTo3DSettings({ provider: imageTo3DProvider, apiKey: nextImg3DKey });
    setShowApiKeyModal(false);
    setShowApiKeyInput(false);
    setShowImageTo3DKey(false);
    setError(null);
  };

  const handleClearApiKey = () => {
    localStorage.removeItem(USER_API_KEY_STORAGE_KEY);
    clearImageTo3DKey();
    setApiKeyInput('');
    setImageTo3DKeyInput('');
    setError('已清除瀏覽器儲存的金鑰。');
  };

  const handleCancelApiKey = () => {
    setApiKeyInput(getStoredApiKey());
    const img3d = getImageTo3DSettings();
    setImageTo3DProvider(img3d.provider);
    setImageTo3DKeyInput(img3d.apiKey);
    setShowApiKeyInput(false);
    setShowImageTo3DKey(false);
    setShowApiKeyModal(false);
    setError(null);
  };

  const handleError = (err: any) => {
      console.error("Operation failed:", err);
      let msg = "An unexpected error occurred.";
      const errorString = err.toString();
      const errorMessage = err.message || JSON.stringify(err);

      if (
        errorMessage.includes("403") ||
        errorString.includes("403") ||
        errorMessage.includes("permission") ||
        errorMessage.includes("Requested entity was not found")
      ) {
          msg = "權限被拒絕。此 API Key 所屬專案沒有存取 Gemini 圖像模型的權限，請確認已啟用付費方案並選擇正確的 API Key。";
          setTimeout(() => setShowApiKeyModal(true), 100);
      } else if (
        errorMessage.includes("500") ||
        errorString.includes("500") ||
        errorMessage.includes("Internal error")
      ) {
          msg = "AI 模型發生暫時性內部錯誤（500）。請簡化需求描述或稍後再試。";
      } else {
          msg = err.message || msg;
      }
      setError(msg);
  };

  const handleFloorPlanFileChange = (file: File | null) => {
    floorPlanAnalysisRevisionRef.current += 1;
    setIsAnalyzingFloorPlan(false);
    setFloorPlanAnalysisStage('idle');
    setConfig(prev => ({ ...prev, floorPlan: file }));
    setPrecisionFile(null);
    setPlanFlow(file ? 'choose' : null);
    setFloorPlanLayout(null);
    setSelectedFloorPlanFurnitureKey(null);
    setShowFloorPlanFurnishingPanel(false);
    setRoomFurniture({});
    setCustomGlbs([]);
    setSelectedFloorPlanRoomId(null);
    setFloorPlanLayoutError(null);
  };

  const startPlanEditor = (layout: EmptySpaceLayout, intent: PlanIntent, precise = false) => {
    const canScan = precise && intent === 'restore' && layout.walls.length > 0;
    setPrecisionFile(canScan ? config.floorPlan : null);
    const needsRooms = intent !== 'manual' && !layout.rooms.length && !canScan;
    setPlanFlow(intent === 'manual' ? null : intent);
    setWorkbenchTab(!layout.walls.length || needsRooms ? 'analysis' : '3d');
    setShowFloorPlanFurnishingPanel(intent === 'manual');
    if (needsRooms && layout.walls.length) {
      setFloorPlanLayoutError('尚未辨識到房間。先補畫房間範圍，再按「查看 3D 模型」繼續。');
    }
  };

  const handleAnalyzeFloorPlanLayout = async (allowAI = false, intent?: PlanIntent, precise = false) => {
    const floorPlanFile = config.floorPlan;
    if (!floorPlanFile || isAnalyzingFloorPlan) return;
    setPlanFlow(intent ?? null);

    const analysisRevision = ++floorPlanAnalysisRevisionRef.current;

    setIsAnalyzingFloorPlan(true);
    setFloorPlanAnalysisStage('walls');
    setFloorPlanLayoutError(null);
    setWorkbenchTab('analysis');

    let layout: EmptySpaceLayout | null = null;
    let warnMsg: string | null = null;
    let usedAI = false;

    // Start from deterministic geometry. AI door detection stays opt-in because furniture
    // symbols and dimension marks are easy to mistake for openings.
    try {
      layout = await analyzeFloorPlanForEmptySpace(floorPlanFile);
      warnMsg = layout.openings.length > 0
        ? `已標出 ${layout.openings.length} 個開口候選，可在格局編輯器核對。`
        : '牆線已完成解析。門窗請手動標記，或在工作台視需要啟用 AI 輔助偵測。';
    } catch (pixelErr: any) {
      if (analysisRevision !== floorPlanAnalysisRevisionRef.current) return;
      if (!allowAI) {
        setFloorPlanLayoutError('本機解析未成功，請換用清楚的線稿，或選擇下方的 AI 備援解析。');
        setIsAnalyzingFloorPlan(false);
        setFloorPlanAnalysisStage('idle');
        return;
      }
      // Fallback: AI can still rescue unusual drawings that are not clean black-line plans.
      try {
        setFloorPlanAnalysisStage('fallback');
        layout = await extractFloorPlanLayoutAI(floorPlanFile);
        usedAI = true;
        warnMsg = `已改用 AI 全圖解析。若混入家具或標註線，請在工作台刪除多餘牆線。（${pixelErr?.message ?? ''}）`;
      } catch (aiErr: any) {
        if (analysisRevision !== floorPlanAnalysisRevisionRef.current) return;
        setFloorPlanLayoutError(aiErr?.message || pixelErr?.message || '平面圖解析失敗，請換一張更清楚的圖。');
        setIsAnalyzingFloorPlan(false);
        setFloorPlanAnalysisStage('idle');
        return;
      }
    }

    if (analysisRevision !== floorPlanAnalysisRevisionRef.current) return;
    setFloorPlanAnalysisStage('finalizing');
    layout = {
      ...layout,
      openings: usedAI ? refineEmptySpaceOpenings(layout, layout.openings, { source: 'ai', allowUnmatched: true }) : layout.openings,
    };
    const defaultScene: SceneMaterialPrefs = { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} };
    resetFloorPlanHistory({
      layout,
      furniture: {},
      scenePrefs: defaultScene,
      heightCm: roomDimensions.height,
    });
    setFloorPlanLayout(layout);
    setShowFloorPlanFurnishingPanel(false);
    setRoomFurniture({});
    setScenePrefs(defaultScene);
    setCustomGlbs([]);
    setSelectedFloorPlanRoomId(null);
    setSelectedFloorPlanFurnitureKey(null);
    if (!layout.walls.length) setFloorPlanLayoutError('未辨識到牆線，請在原圖補畫牆面或換圖。');
    else if (usedAI || !layout.rooms.length) setFloorPlanLayoutError(warnMsg);
    if (intent) startPlanEditor(layout, intent, precise);
    else if (!floorPlanLayout) setPlanFlow('choose');
    setIsAnalyzingFloorPlan(false);
    setFloorPlanAnalysisStage('idle');
  };

  const openFloorPlanModel = () => {
    setViewMode('3d');
    setThreeDSpaceSource('floor_plan');
    setIsSidebarCollapsed(true);
    if (floorPlanLayout) setWorkbenchTab(floorPlanLayout.walls.length ? '3d' : 'analysis');
    else if (config.floorPlan && !isAnalyzingFloorPlan) setPlanFlow('choose');
  };

  const choosePlanIntent = (intent: PlanIntent, precise = false) => {
    setViewMode('3d');
    setThreeDSpaceSource('floor_plan');
    setIsSidebarCollapsed(true);
    if (floorPlanLayout) startPlanEditor(floorPlanLayout, intent, precise);
    else void handleAnalyzeFloorPlanLayout(false, intent, precise);
  };

  const leavePlanStudio = () => {
    floorPlanAnalysisRevisionRef.current++;
    setIsAnalyzingFloorPlan(false);
    setFloorPlanAnalysisStage('idle');
    setPlanFlow(null);
    setThreeDSpaceSource(null);
  };

  const handleLoadSampleApartment = async () => {
    setPlanFlow(null);
    const sample = createSampleApartmentData();
    const floorPlanFile = await createSampleApartmentFloorPlanFile(sample.layout);
    const defaultScene: SceneMaterialPrefs = { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} };
    const heightCm = String(sample.heightCm);
    resetFloorPlanHistory({
      layout: sample.layout,
      furniture: sample.roomFurniture,
      scenePrefs: defaultScene,
      heightCm,
    });
    setConfig(prev => ({
      ...prev,
      floorPlan: floorPlanFile,
      style: DesignStyle.SCANDINAVIAN,
      roomType: RoomType.LIVING_ROOM,
    }));
    setRoomDimensions({ length: '840', width: '700', height: heightCm });
    setFloorPlanLayout(sample.layout);
    setRoomFurniture(sample.roomFurniture);
    setScenePrefs(defaultScene);
    setCustomGlbs([]);
    setSelectedFloorPlanRoomId('sample-living');
    setSelectedFloorPlanFurnitureKey(null);
    setFloorPlanLayoutError(null);
    setShowFloorPlanFurnishingPanel(false);
    setViewMode('3d');
    setThreeDSpaceSource('floor_plan');
    setWorkbenchTab('3d');
    setIsSidebarCollapsed(true);
  };

  const applyVideoPlan = (layout:EmptySpaceLayout, file:File, height:number) => {
    floorPlanAnalysisRevisionRef.current++;
    setPlanFlow(null);
    setIsAnalyzingFloorPlan(false);
    setFloorPlanAnalysisStage('idle');
    const defaultScene: SceneMaterialPrefs = { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} };
    resetFloorPlanHistory({layout, furniture:{}, scenePrefs:defaultScene, heightCm:String(height)});
    setScenePrefs(defaultScene);
    setConfig(prev => ({ ...prev, floorPlan:file }));
    setRoomDimensions({
      width:String(Math.round(layout.bounds.maxX-layout.bounds.minX)),
      length:String(Math.round(layout.bounds.maxY-layout.bounds.minY)),
      height:String(height),
    });
    setFloorPlanLayout(layout);
    setRoomFurniture({});
    setCustomGlbs([]);
    setSelectedFloorPlanRoomId(null);
    setSelectedFloorPlanFurnitureKey(null);
    setShowFloorPlanFurnishingPanel(false);
    setFloorPlanLayoutError(layout.scale.confidence==='estimated'
      ? '影片草稿尚未校正。請點選直牆並輸入實測長度，再核對房間與門窗。'
      : '影片草稿已依一段實測長度縮放。請至「調整格局與尺寸」逐間核對牆線和門窗。');
    setThreeDSpaceSource('floor_plan');
    setWorkbenchTab('3d');
    setIsSidebarCollapsed(true);
    setShowVideoPlan(false);
  };

  const handleCreateSingleRoom = async () => {
    if(!validRoom)return;
    setPlanFlow(null);
    const built = createSingleRoomLayout(singleSpec);
    const floorPlanFile = await createSampleApartmentFloorPlanFile(built.layout);
    const defaultScene: SceneMaterialPrefs = { ...DEFAULT_SCENE_PREFS, roomFloorFinishes: {} };
    const heightCm = String(built.heightCm);
    resetFloorPlanHistory({
      layout: built.layout,
      furniture: built.roomFurniture,
      scenePrefs: defaultScene,
      heightCm,
    });
    setConfig(prev => ({
      ...prev,
      floorPlan: floorPlanFile,
      roomType: singleRoomDraft.roomType,
    }));
    setRoomDimensions({
      width: String(Math.round(built.layout.bounds.maxX - built.layout.bounds.minX)),
      length: String(Math.round(built.layout.bounds.maxY - built.layout.bounds.minY)),
      height: heightCm,
    });
    setFloorPlanLayout(built.layout);
    setRoomFurniture(built.roomFurniture);
    setScenePrefs(defaultScene);
    setCustomGlbs([]);
    setSelectedFloorPlanRoomId(built.layout.rooms[0]?.id ?? null);
    setSelectedFloorPlanFurnitureKey(null);
    setFloorPlanLayoutError(null);
    setShowFloorPlanFurnishingPanel(false);
    setViewMode('3d');
    setThreeDSpaceSource('floor_plan');
    setWorkbenchTab('3d');
    setIsSidebarCollapsed(true);
  };

  const handleCalibrateFloorPlanScale = (wallId: string, actualLengthCm: number) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      const wall = prev.walls.find(item => item.id === wallId);
      if (!wall) return prev;
      const estimatedLength = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
      if (!Number.isFinite(actualLengthCm) || actualLengthCm <= 0 || estimatedLength <= 0) return prev;
      return rescaleEmptySpaceLayout(prev, actualLengthCm / estimatedLength);
    });
  };

  const handleCalibrateFloorPlanByPixelDistance = (pixelDistance: number, actualLengthCm: number) => {
    setFloorPlanLayout(prev => {
      if (!prev || !Number.isFinite(pixelDistance) || pixelDistance <= 0 || !Number.isFinite(actualLengthCm) || actualLengthCm <= 0) return prev;
      const estimatedLengthCm = pixelDistance * prev.scale.cmPerPixel;
      if (estimatedLengthCm <= 0) return prev;
      return rescaleEmptySpaceLayout(prev, actualLengthCm / estimatedLengthCm);
    });
  };

  const handleRemoveFloorPlanWall = (wallId: string) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      const walls = prev.walls.filter(wall => wall.id !== wallId);
      return updateLayoutAfterWallChange(prev, walls);
    });
  };

  const handleUpdateFloorPlanWall = (
    wallId: string,
    pixel: { x1: number; y1: number; x2: number; y2: number; controlPoints?: { x: number; y: number }[] },
  ) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      const walls = prev.walls.map(w => {
          if (w.id !== wallId || !w.pixel) return w;
          const cpp = prev.scale.cmPerPixel;
          const { drawingBoundsPx } = prev.sourceImage;
          const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
          const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
          return {
            ...w,
            pixel: { ...w.pixel, ...pixel },
            x1: (pixel.x1 - cx) * cpp,
            y1: (pixel.y1 - cy) * cpp,
            x2: (pixel.x2 - cx) * cpp,
            y2: (pixel.y2 - cy) * cpp,
            controlPoints: pixel.controlPoints?.map(pt => ({
              x: (pt.x - cx) * cpp,
              y: (pt.y - cy) * cpp,
            })),
          };
        });
      return updateLayoutAfterWallChange(prev, walls);
    });
  };

  const handleRemoveFloorPlanOpening = (openingId: string) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        openings: prev.openings.filter(op => op.id !== openingId),
        issues: prev.issues.filter(issue => !(issue.targetType === 'opening' && issue.targetId === openingId)),
      };
    });
  };

  const handleClearDetectedFloorPlanOpenings = () => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      openings: prev.openings.filter(opening => opening.confidence === 1),
      issues: prev.issues.filter(issue => issue.targetType !== 'opening'),
    } : prev);
  };

  const handleAddFloorPlanOpening = (opening: Omit<import('./types').EmptySpaceOpening, 'id'>) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      const newId = `op-manual-${Date.now()}`;
      const { drawingBoundsPx } = prev.sourceImage;
      const centerX = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2 + opening.x / prev.scale.cmPerPixel;
      const centerY = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2 + opening.y / prev.scale.cmPerPixel;
      return {
        ...prev,
        openings: [...prev.openings, {
          ...opening,
          id: newId,
          reviewStatus: 'confirmed',
          pixel: { centerX, centerY, spanPx: opening.widthCm / prev.scale.cmPerPixel },
        }],
      };
    });
  };

  const handleAddFloorPlanWall = (wall: Omit<import('./types').EmptySpaceWall, 'id'>) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      const newId = `w-manual-${Date.now()}`;
      const walls = [...prev.walls, { ...wall, id: newId, reviewStatus: 'confirmed' as const }];
      return updateLayoutAfterWallChange(prev, walls);
    });
  };

  const handleAddFloorPlanRoom = (room: Omit<EmptySpaceRoom, 'id'>) => {
    const id = `room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      rooms: [...prev.rooms, { ...room, id }],
      issues: prev.issues.filter(issue => issue.id !== 'room-boundary-required'),
    } : prev);
    setSelectedFloorPlanRoomId(id);
  };

  const handleRemoveFloorPlanRoom = (roomId: string) => {
    setFloorPlanLayout(prev => prev ? { ...prev, rooms: prev.rooms.filter(room => room.id !== roomId) } : prev);
    setSelectedFloorPlanRoomId(prev => prev === roomId ? null : prev);
  };

  const handleUpdateFloorPlanOpening = (
    openingId: string,
    updates: Partial<Pick<import('./types').EmptySpaceOpening, 'type' | 'x' | 'y' | 'hostWallId' | 'rotation' | 'widthCm' | 'openingStyle' | 'swingDirection' | 'swingSide' | 'heightCm' | 'sillHeightCm'>>,
  ) => {
    setFloorPlanLayout(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        openings: prev.openings.map(op => {
          if (op.id !== openingId) return op;
          const { drawingBoundsPx } = prev.sourceImage;
          const nextX = updates.x ?? op.x;
          const nextY = updates.y ?? op.y;
          const centerX = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2 + nextX / prev.scale.cmPerPixel;
          const centerY = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2 + nextY / prev.scale.cmPerPixel;
          return {
            ...op,
            ...updates,
            panelSplit: undefined,
            pixel: {
              centerX,
              centerY,
              spanPx: updates.widthCm ? updates.widthCm / prev.scale.cmPerPixel : (op.pixel?.spanPx ?? op.widthCm / prev.scale.cmPerPixel),
            },
          };
        }),
      };
    });
  };

  const handleReviewFloorPlanWall = (wallId: string) => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      walls: prev.walls.map(wall => wall.id === wallId ? { ...wall, reviewStatus: 'confirmed' as const } : wall),
      issues: prev.issues.filter(issue => !(issue.targetType === 'wall' && issue.targetId === wallId)),
    } : prev);
  };

  const handleReviewFloorPlanOpening = (openingId: string) => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      openings: prev.openings.map(opening => opening.id === openingId ? { ...opening, reviewStatus: 'confirmed' as const } : opening),
      issues: prev.issues.filter(issue => !(issue.targetType === 'opening' && issue.targetId === openingId)),
    } : prev);
  };

  const handleConfirmAllFloorPlanWalls = () => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      walls: prev.walls.map(wall => ({ ...wall, reviewStatus: 'confirmed' as const })),
      issues: prev.issues.filter(issue => issue.targetType !== 'wall'),
    } : prev);
  };

  const handleConfirmAllFloorPlanOpenings = () => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      openings: prev.openings.map(opening => ({ ...opening, reviewStatus: 'confirmed' as const })),
      issues: prev.issues.filter(issue => issue.targetType !== 'opening'),
    } : prev);
  };

  const handleSetFloorPlanLocked = (locked: boolean) => {
    setFloorPlanLayout(prev => prev ? {
      ...prev,
      locked,
      lockedAt: locked ? Date.now() : undefined,
      issues: locked ? prev.issues.filter(issue => issue.id !== 'rooms-review') : prev.issues,
    } : prev);
  };

  const handleAIDetectFloorPlanOpenings = async () => {
    if (!config.floorPlan || !floorPlanLayout || isAIDetectingDoors) return;
    setIsAIDetectingDoors(true);
    setFloorPlanLayoutError(null);
    try {
      const detected = refineEmptySpaceOpenings(
        floorPlanLayout,
        await detectFloorPlanOpenings(config.floorPlan, floorPlanLayout),
        { source: 'ai' },
      );
      if (detected.length === 0) {
        setFloorPlanLayoutError('AI 未找到可信的門窗候選；請改用手動標記。');
        return;
      }
      setFloorPlanLayout(prev => prev ? {
        ...prev,
        openings: refineEmptySpaceOpenings(prev, [...prev.openings, ...detected], { source: 'scan' }),
      } : prev);
      setFloorPlanLayoutError(`AI 新增 ${detected.length} 個門窗候選，請在圖上逐一核對位置。`);
    } catch (detectError: any) {
      setFloorPlanLayoutError(detectError?.message || 'AI 門窗偵測失敗，請改用手動標記。');
    } finally {
      setIsAIDetectingDoors(false);
    }
  };

  const handleConfirmFloorPlanLayout = () => {
    if (!floorPlanLayout) return;
    const matchedRoom = floorPlanLayout.rooms.find(room => room.id === selectedFloorPlanRoomId)
      ?? floorPlanLayout.rooms.find(room => room.type === config.roomType)
      ?? floorPlanLayout.rooms[0];
    const dimensionBounds = matchedRoom?.polygon?.length
      ? {
          minX: Math.min(...matchedRoom.polygon.map(point => point.x)),
          maxX: Math.max(...matchedRoom.polygon.map(point => point.x)),
          minY: Math.min(...matchedRoom.polygon.map(point => point.y)),
          maxY: Math.max(...matchedRoom.polygon.map(point => point.y)),
        }
      : floorPlanLayout.bounds;
    const widthCm = dimensionBounds.maxX - dimensionBounds.minX;
    const depthCm = dimensionBounds.maxY - dimensionBounds.minY;
    setRoomDimensions(prev => ({
      ...prev,
      length: String(Math.round(widthCm)),
      width: String(Math.round(depthCm)),
    }));
    setSelectedFloorPlanRoomId(matchedRoom?.id ?? null);
    setThreeDSpaceSource('floor_plan');
    setShowFloorPlanFurnishingPanel(!planFlow && Boolean(matchedRoom));
    setWorkbenchTab('3d');
  };

  const handleToggleFloorPlanFurnishing = (key: EmptyRoomFurnishingKey) => {
    setRoomFurniture(prev => {
      const current = prev[furnitureScope] ?? EMPTY_FURNITURE;
      const items = current.items.includes(key) ? current.items.filter(k => k!==key) : [...current.items,key];
      const transforms = {...current.transforms};
      delete transforms[key];
      return {...prev,[furnitureScope]:{items,transforms}};
    });
  };

  const handleFloorPlanFurnitureTransformChange = (
    key: EmptyRoomFurnishingKey,
    transform: FloorPlanFurnitureTransform,
    roomIdOverride?: string | null,
  ) => {
    setRoomFurniture(prev => {
      const scope = roomIdOverride !== undefined ? (roomIdOverride ?? 'whole') : furnitureScope;
      const current = prev[scope];
      if (!current?.items.includes(key)) return prev;
      return { ...prev, [scope]: { ...current, transforms: { ...current.transforms, [key]: transform } } };
    });
  };

  const prepareGenerationConfig = async (baseConfig: DesignConfig, prompt: string): Promise<DesignConfig> => {
    const lightingDesc = LIGHTING_OPTIONS.find(option => option.key === lightingTime)?.desc ?? '';
    const { length, width, height } = roomDimensions;
    const dimensionTag = length && width && height
      ? `Room dimensions: ${length}cm × ${width}cm, ceiling height ${height}cm.`
      : length && width
        ? `Room dimensions: ${length}cm × ${width}cm.`
        : '';
    const contextTags = [dimensionTag, `Lighting: ${lightingDesc}.`].filter(Boolean).join(' ');
    const resolvedWallHeightCm = Number(roomDimensions.height) > 0 ? Number(roomDimensions.height) : 260;
    const spatialLayoutBrief = buildSpatialOrientationBrief(
      floorPlanLayout,
      roomFurniture,
      baseConfig.roomType,
      resolvedWallHeightCm,
      selectedFloorPlanRoomId,
    );
    const reference3DSnapshot =
      floorPlanLayout && capture3DSnapshotRef.current
        ? await capture3DSnapshotRef.current().catch(() => null)
        : null;
    let enrichedConfig: DesignConfig = {
      ...baseConfig,
      prompt: prompt ? `${prompt}\n${contextTags}` : contextTags,
      ...(reference3DSnapshot ? { reference3DSnapshot } : {}),
      ...(spatialLayoutBrief ? { spatialLayoutBrief } : {}),
    };

    if (!baseConfig.floorPlan) return enrichedConfig;

    try {
      const sceneIdentity = baseConfig.realScenes
        .map(file => `${file.name}:${file.size}:${file.lastModified}`)
        .join('|');
      const floorPlanIdentity = `${baseConfig.floorPlan.name}:${baseConfig.floorPlan.size}:${baseConfig.floorPlan.lastModified}`;
      const cacheKey = `${floorPlanIdentity}|${baseConfig.roomType}|${sceneIdentity}`;
      let spatialContext = spatialContextCache.current.get(cacheKey);
      if (!spatialContext) {
        spatialContext = await extractSpatialContextForRendering(
          baseConfig.floorPlan,
          baseConfig.roomType,
          baseConfig.realScenes.length > 0 ? baseConfig.realScenes : undefined,
        );
        if (spatialContext) spatialContextCache.current.set(cacheKey, spatialContext);
      }
      if (spatialContext) {
        enrichedConfig = {
          ...enrichedConfig,
          prompt: `${enrichedConfig.prompt}\n\n[平面圖空間語境: ${spatialContext}]`,
        };
      }
    } catch {
      // Spatial analysis is helpful context; deterministic spatialLayoutBrief & 3D snapshot still anchor orientation.
    }

    return enrichedConfig;
  };

  const handleGenerate = async () => {
    if (generatingRef.current || isGenerating) return;

    if (!config.floorPlan && config.realScenes.length === 0) {
      setError("請至少上傳一張平面配置圖或實景照片，才能開始生成。");
      return;
    }

    generatingRef.current = true;
    setIsGenerating(true);
    setError(null);

    try {
      const enrichedConfig = await prepareGenerationConfig(config, config.prompt);

      const resultImage = await generateDesign(enrichedConfig);
      // Keep every successful direction so the homeowner can compare alternatives later.
      appendDesignVersion(resultImage, {
        source: 'manual_generate',
        references: proposalReferences(enrichedConfig),
        title: '手動設定生成',
        prompt: enrichedConfig.prompt,
        style: enrichedConfig.style,
        roomType: enrichedConfig.roomType,
        changeReason: `以${ROOM_TYPE_LABELS[enrichedConfig.roomType]}與${DESIGN_STYLE_LABELS[enrichedConfig.style]}作為視覺定調。`,
        aiSummary: currentProjectBrief?.summary,
        projectBrief: currentProjectBrief,
      });
      setViewMode('2d');
      setEditPrompt("");
      setIsComparing(false);
      setAppliedRefinements([]);
    } catch (err: any) {
      handleError(err);
    } finally {
      generatingRef.current = false;
      setIsGenerating(false);
    }
  };

  const handleImportDesign = (file: File | null) => {
    if (!file) return;
    // Use Blob URL directly — no base64 roundtrip needed for imported files
    const blobUrl = URL.createObjectURL(file);
    appendDesignVersion(blobUrl, {
      source: 'import',
      references: proposalReferences(config),
      title: '匯入既有設計圖',
      prompt: file.name,
      style: config.style,
      roomType: config.roomType,
      changeReason: '以既有圖片作為版本起點，便於後續局部微調與檢核。',
      aiSummary: currentProjectBrief?.summary,
      projectBrief: currentProjectBrief,
    });
    setIsComparing(false);
    setEditPrompt("");
    setError(null);
    setAppliedRefinements([]);
  };

  const handleMagicEdit = async () => {
    if (editingRef.current || isEditing) return;
    if (!displayImage || !editPrompt.trim()) return;

    editingRef.current = true;
    setIsEditing(true);
    setError(null);

    try {
      // Always edit based on the CURRENT (latest) image in the stack
      const sourceImage = history[historyIndex];
      const usedMask = Boolean(maskDataUrl);
      const newImage = await editDesignImage(sourceImage, editPrompt, maskDataUrl ?? undefined);
      const sourceVersion = versionRecords[historyIndex];
      appendDesignVersion(newImage, {
        source: 'magic_edit',
        references: { ...(sourceVersion?.references ?? proposalReferences(config)), parentId: sourceVersion?.id },
        title: `${usedMask ? '遮罩局部修圖' : '局部微調'} V${history.length + 1}`,
        prompt: editPrompt,
        style: sourceVersion?.style ?? config.style,
        roomType: sourceVersion?.roomType ?? config.roomType,
        changeReason: usedMask ? `局部塗抹指定區域：${editPrompt}` : editPrompt,
        aiSummary: currentProjectBrief?.summary,
        projectBrief: currentProjectBrief,
      });

      // Record 3D refinement sync
      if (!appliedRefinements.includes(editPrompt)) {
        setAppliedRefinements(prev => [...prev, editPrompt]);
      }

      setEditPrompt(""); // Clear prompt after success
      if (usedMask || maskEditMode) {
        setMaskEditMode(false);
        setMaskDataUrl(null);
        setMaskClearTrigger(n => n + 1);
      }
    } catch (err) {
      handleError(err);
    } finally {
      editingRef.current = false;
      setIsEditing(false);
    }
  };

  const focusedRoomName = focusedFloorPlanRoomId
    ? floorPlanLayout?.rooms.find((r) => r.id === focusedFloorPlanRoomId)?.name ?? null
    : null;

  const live3DSceneSummary = floorPlanLayout
    ? [
        ...(focusedRoomName ? [`【目前單房專注模式】：${focusedRoomName}（未指定其他房間時，請預設套用於此空間）`] : []),
        ...floorPlanLayout.rooms.map((room) => {
          const items = roomFurniture[room.id]?.items ?? [];
          return `${room.name}：${items.length > 0 ? items.map((k) => kindOf(k)).join(', ') : '尚無家具'}`;
        }),
      ].join('\n')
    : undefined;

  const handleApplySceneActions = useCallback(
    (actions: SceneEditAction[]) => {
      if (!floorPlanLayout || actions.length === 0) return { appliedSummaries: [] };
      const res = applySceneActionsToState(actions, {
        layout: floorPlanLayout,
        roomFurniture,
        scenePrefs,
        selectedRoomId: selectedFloorPlanRoomId,
        focusedRoomId: focusedFloorPlanRoomId,
      });
      if (res.appliedSummaries.length > 0) {
        setRoomFurniture(res.nextRoomFurniture);
        setScenePrefs(res.nextScenePrefs);
        if (res.selectedRoomId !== undefined) {
          setSelectedFloorPlanRoomId(res.selectedRoomId);
        }
        if (res.selectedKey) {
          setSelectedFloorPlanFurnitureKey(res.selectedKey);
        }
        if (viewMode !== '3d') {
          setViewMode('3d');
        }
        setSceneSyncNotice(res.appliedSummaries.join(' · '));
      }
      return { appliedSummaries: res.appliedSummaries };
    },
    [floorPlanLayout, roomFurniture, scenePrefs, selectedFloorPlanRoomId, focusedFloorPlanRoomId, viewMode],
  );

  const handleRenderFocusedRoom = useCallback(
    async (roomId: string, roomName: string) => {
      if (!hasAI()) {
        setSceneSyncNotice(`生成「${roomName}」寫實效果圖需要先設定 Gemini API Key（3D 佈置與方案管理皆免費）`);
        void handleSelectKey(false);
        return;
      }
      if (generatingRef.current || isGenerating || !floorPlanLayout) return;
      const roomObj = floorPlanLayout.rooms.find((r) => r.id === roomId);
      const mappedRoomType =
        roomObj?.type && roomObj.type in ROOM_TYPE_LABELS ? (roomObj.type as RoomType) : config.roomType;
      generatingRef.current = true;
      setIsGenerating(true);
      setError(null);
      try {
        const roomPrompt = `${config.prompt ? `${config.prompt}；` : ''}請忠實依照目前 3D 畫面中的「${roomName}」格局、家具擺設位置與色調，生成自然採光的寫實室內設計效果圖。`;
        const nextConfig = {
          ...config,
          style: scenePrefs.furnitureStyle ?? config.style,
          roomType: mappedRoomType,
        };
        const enrichedConfig = await prepareGenerationConfig(nextConfig, roomPrompt);
        const resultImage = await generateDesign(enrichedConfig);
        appendDesignVersion(resultImage, {
          source: 'manual_generate',
          references: proposalReferences(enrichedConfig),
          title: `單房寫實 · ${roomName}`,
          prompt: enrichedConfig.prompt,
          style: enrichedConfig.style,
          roomType: enrichedConfig.roomType,
          changeReason: `由 3D 單房專注模式「${roomName}」直接生成寫實效果圖。`,
          aiSummary: currentProjectBrief?.summary,
          projectBrief: currentProjectBrief,
        });
        setViewMode('2d');
        setEditPrompt('');
        setIsComparing(false);
        setAppliedRefinements([]);
      } catch (err: any) {
        handleError(err);
      } finally {
        generatingRef.current = false;
        setIsGenerating(false);
      }
    },
    [config, floorPlanLayout, isGenerating, scenePrefs.furnitureStyle, currentProjectBrief],
  );

  const handleSyncDesignImageTo3D = async () => {
    if (!displayImage || !floorPlanLayout || isSyncingStyleTo3D) return;
    setIsSyncingStyleTo3D(true);
    setError(null);
    try {
      const roomNames = floorPlanLayout.rooms.map((r) => r.name);
      const existingKinds = Array.from(
        new Set(
          Object.values(roomFurniture).flatMap((bucket) => bucket.items.map((k) => kindOf(k))),
        ),
      );
      const targetRoomName =
        floorPlanLayout.rooms.find((r) => r.id === selectedFloorPlanRoomId)?.name ??
        ROOM_TYPE_LABELS[config.roomType];
      const syncResult = await extractSceneSyncFromDesignImage(displayImage, {
        roomNames,
        existingKinds,
        targetRoomName,
      });
      handleApplySceneActions(syncResult.actions);
      setSceneSyncNotice(syncResult.summary);
      setViewMode('3d');
    } catch (err) {
      handleError(err);
    } finally {
      setIsSyncingStyleTo3D(false);
    }
  };

  const handleUndo = () => {
    if (historyIndex > 0) {
      setHistoryIndex(prev => prev - 1);
    }
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      setHistoryIndex(prev => prev + 1);
    }
  };

  const downloadImage = () => {
    if (history[historyIndex]) {
      const link = document.createElement('a');
      link.href = history[historyIndex];
      link.download = `interior-design-v${historyIndex + 1}-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const exportProjectSummary = () => {
    const brief = currentProjectBrief;
    const lines = [
      '# RoomWise 居家空間專案摘要', '',
      `匯出時間：${new Date().toLocaleString('zh-TW')}`, '',
      '## 目前需求', '',
      `- 空間：${brief?.targetRoom || ROOM_TYPE_LABELS[config.roomType]}`,
      `- 風格：${brief?.stylePreference || DESIGN_STYLE_LABELS[config.style]}`,
      `- 居住成員：${brief?.household || '待確認'}`,
      `- 面積：${brief?.area || '待確認'}`,
      `- 預算：${brief?.budget || '待確認'}`,
      `- 痛點：${brief?.painPoints || config.prompt || '待確認'}`,
      `- 收納：${brief?.storageNeeds || '待確認'}`,
      `- 施工限制：${brief?.constructionLimits || '待確認'}`, '',
      '## 空間尺寸', '',
      `- 寬 × 長 × 高：${roomDimensions.width || '？'} × ${roomDimensions.length || '？'} × ${roomDimensions.height || '？'} cm`, '',
      '## 方案版本', '',
      ...versionRecords.map((version, index) => `${index + 1}. ${version.favorite ? '★ ' : ''}${version.title}（${sourceLabels[version.source]}）— ${version.changeReason}`), '',
      '> AI 圖像與檢核為設計討論參考；施工尺寸、法規與報價仍需由專業人員現場確認。',
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `roomwise-project-${Date.now()}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col lg:flex-row h-dvh w-screen bg-canvas text-ink overflow-hidden font-sans">

      {planFlow === 'choose' && config.floorPlan && !showApiKeyModal && (
        <PlanStart file={config.floorPlan} inStudio={viewMode === '3d'}
          existing={customGlbs.length > 0 || Object.values(roomFurniture).some(room => room.items.length > 0)}
          settings={handleSelectKey} choose={choosePlanIntent} close={() => setPlanFlow(null)} />
      )}
      {showVideoPlan && <Suspense fallback={<div className="fixed inset-0 z-[250] grid place-items-center bg-black/80 text-white">載入影片工具…</div>}>
        <VideoPlanWizard close={()=>setShowVideoPlan(false)} settings={handleSelectKey}
          existing={!!config.floorPlan || !!floorPlanLayout || customGlbs.length>0 || Object.keys(roomFurniture).length>0}
          apply={applyVideoPlan}/>
      </Suspense>}
      {/* API Key Settings Modal */}
      {showApiKeyModal && (
        <div
          className="fixed inset-0 z-[300] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={handleCancelApiKey}
        >
          <div
            role="dialog" aria-label="AI 設定" className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-panel border border-line rounded-2xl shadow-2xl p-6 animate-in zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center gap-3 mb-5">
              <div className="w-11 h-11 bg-sage/15 rounded-xl flex items-center justify-center flex-shrink-0">
                <Key size={20} className="text-accent" />
              </div>
              <div>
                <h2 className="text-base font-bold text-ink leading-tight">AI 設定</h2>
                <p className="text-xs text-subtle mt-0.5">逛 3D、排家具、算預算都完全免費，不需要填金鑰</p>
              </div>
            </div>

            {/* Error / Info */}
            {error && (
              <div className="mb-4 p-3 bg-red-500/10 border border-red-900/50 rounded-lg text-xs text-red-200 light:text-red-900 leading-relaxed">
                {error}
              </div>
            )}

            {/* Primary Simple Input: Google Gemini API Key */}
            <div className="space-y-2 mb-4">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-ink">
                  Google AI 金鑰（用於 AI 室內風格圖與看圖辨識）
                </label>
                <span className="rounded-full bg-sage/15 px-2 py-0.5 text-[10px] font-semibold text-accent flex-shrink-0">
                  {getStoredApiKey() ? '已設定' : localAI ? '伺服器已就緒' : '尚未設定'}
                </span>
              </div>
              <div className="relative">
                <input
                  type={showApiKeyInput ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={e => setApiKeyInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSaveApiKey()}
                  placeholder="AIzaSy..."
                  autoFocus={!expandImageTo3DSettings}
                  className="w-full bg-control border border-edge rounded-lg px-3 py-2.5 pr-10 text-sm text-ink placeholder:text-subtle focus:ring-2 focus:ring-tint/20 focus:border-tint/50 outline-none transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKeyInput(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-subtle hover:text-ink transition-colors"
                  tabIndex={-1}
                >
                  {showApiKeyInput ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <div className="flex items-center justify-between mt-1">
                <p className="text-[11px] text-subtle leading-relaxed">
                  金鑰只存在你自己的瀏覽器，不會上傳到其他伺服器。
                </p>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-medium text-accent hover:underline whitespace-nowrap ml-2"
                >
                  免費取得金鑰 →
                </a>
              </div>
            </div>

            {/* Collapsible Advanced: Model Selection & Usage */}
            <details className="mb-3 rounded-xl border border-line bg-canvas text-xs group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 font-semibold text-ink select-none">
                <span>進階：調整 AI 模型與查看用量</span>
                <ChevronDown size={14} className="text-muted transition-transform group-open:rotate-180" />
              </summary>
              <div className="border-t border-line/80 px-3.5 py-3 space-y-3 leading-relaxed text-body">
                {/* Text & Multimodal Model */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="roomwise-text-model" className="font-semibold text-ink">
                      對話與看圖分析模型
                    </label>
                    <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-300 light:text-indigo-900">
                      {TEXT_MODEL_OPTIONS.find(m => m.id === textModel)?.badge ?? '最新'}
                    </span>
                  </div>
                  <div className="relative">
                    <select
                      id="roomwise-text-model"
                      className="w-full appearance-none truncate rounded-lg border border-edge bg-panel py-2 pl-2.5 pr-8 text-xs font-medium text-ink outline-none focus:border-indigo-400"
                      value={textModel}
                      onChange={event => {
                        localStorage.setItem(MODEL_SETTING, event.target.value);
                        setTextModel(event.target.value);
                      }}
                    >
                      {TEXT_MODEL_OPTIONS.map(model => (
                        <option key={model.id} value={model.id}>
                          {model.label} ({model.id})
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  </div>
                  <p className="text-[11px] text-muted">
                    {TEXT_MODEL_OPTIONS.find(m => m.id === textModel)?.description}
                  </p>
                </div>

                <div className="border-t border-line/80 pt-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="roomwise-image-model" className="font-semibold text-ink">
                      圖片生成與修圖模型
                    </label>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 light:text-emerald-900">
                      {IMAGE_MODEL_OPTIONS.find(m => m.id === imageModel)?.badge ?? '最新'}
                    </span>
                  </div>
                  <div className="relative">
                    <select
                      id="roomwise-image-model"
                      className="w-full appearance-none truncate rounded-lg border border-edge bg-panel py-2 pl-2.5 pr-8 text-xs font-medium text-ink outline-none focus:border-indigo-400"
                      value={imageModel}
                      onChange={event => {
                        localStorage.setItem(IMAGE_MODEL_SETTING, event.target.value);
                        setImageModel(event.target.value);
                      }}
                    >
                      {IMAGE_MODEL_OPTIONS.map(model => (
                        <option key={model.id} value={model.id}>
                          {model.label} ({model.id})
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  </div>
                  <p className="text-[11px] text-muted">
                    {IMAGE_MODEL_OPTIONS.find(m => m.id === imageModel)?.description}
                  </p>
                </div>

                <div className="border-t border-line/80 pt-2.5 space-y-1 text-[11px] text-muted">
                  <p>本次使用紀錄 · 成功 {aiUsage.requests} 次 · {aiUsage.tokens.toLocaleString()} tokens{aiUsage.lastModel ? ` · ${aiUsage.lastModel}` : ''}</p>
                  <p className="text-amber-200 light:text-amber-900">模型切換立即生效。呼叫 AI 時會將相關圖片與文字送往 Google，可能依方案計費。</p>
                </div>
              </div>
            </details>

            {/* Collapsible Optional: Photo-to-3D Furniture */}
            <details open={expandImageTo3DSettings} className="mb-5 rounded-xl border border-line bg-canvas text-xs group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 select-none">
                <span className="flex items-center gap-1.5 font-semibold text-ink">
                  <Box size={14} className="text-accent" />
                  <span>選配：用家具照片做 3D 模型</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="rounded-full bg-sage/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
                    {imageTo3DKeyInput.trim() ? '已啟用' : '選配'}
                  </span>
                  <ChevronDown size={14} className="text-muted transition-transform group-open:rotate-180" />
                </span>
              </summary>
              <div className="border-t border-line/80 px-3.5 py-3 space-y-2.5">
                <p className="text-[11px] leading-relaxed text-muted">
                  系統已內建 24 款免費 3D 家具；如果想把自己拍的特殊單椅或吊燈照片做成 3D 放進房間，可在此填入服務金鑰。
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {IMAGE_TO_3D_PROVIDERS.map(provider => {
                    const active = imageTo3DProvider === provider.id;
                    return (
                      <button
                        key={provider.id}
                        type="button"
                        onClick={() => setImageTo3DProvider(provider.id)}
                        className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'border-sage bg-sage/15 text-ink'
                            : 'border-edge bg-panel text-muted hover:text-ink'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold truncate">{provider.label.split('（')[0]}</span>
                          <span className="text-[9px] text-accent flex-shrink-0">{provider.badge}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-subtle truncate">{provider.costHint}</div>
                      </button>
                    );
                  })}
                </div>
                <div className="relative">
                  <input
                    type={showImageTo3DKey ? 'text' : 'password'}
                    value={imageTo3DKeyInput}
                    onChange={e => setImageTo3DKeyInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSaveApiKey()}
                    placeholder={IMAGE_TO_3D_PROVIDERS.find(p => p.id === imageTo3DProvider)?.keyPlaceholder ?? 'API Key'}
                    aria-label="圖片轉 3D API Key"
                    className="w-full bg-control border border-edge rounded-lg px-3 py-2 pr-10 text-xs text-ink placeholder:text-subtle focus:ring-2 focus:ring-tint/20 focus:border-tint/50 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowImageTo3DKey(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-subtle hover:text-ink transition-colors"
                    tabIndex={-1}
                  >
                    {showImageTo3DKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[10px] text-subtle">
                  <span>僅存於此瀏覽器，生成時直連所選服務商。</span>
                  <a
                    href={IMAGE_TO_3D_PROVIDERS.find(p => p.id === imageTo3DProvider)?.docsUrl ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent hover:underline whitespace-nowrap ml-2"
                  >
                    取得金鑰 →
                  </a>
                </div>
              </div>
            </details>

            {/* Actions */}
            <div className="flex items-center gap-2">
              <button
                onClick={handleSaveApiKey}
                className="flex-1 py-2.5 bg-primary hover:bg-primary-hover text-on-primary text-sm font-semibold rounded-lg transition-all active:scale-[0.97]"
              >
                儲存設定
              </button>
              <button
                onClick={handleCancelApiKey}
                className="flex-1 py-2.5 bg-control hover:bg-control-hover text-ink text-sm font-medium rounded-lg transition-all active:scale-[0.97]"
              >
                關閉
              </button>
              <button
                onClick={handleClearApiKey}
                className="py-2.5 px-4 bg-transparent hover:bg-red-500/10 text-red-500 light:text-red-700 hover:text-red-400 light:hover:text-red-900 border border-edge hover:border-red-800 text-sm font-medium rounded-lg transition-all active:scale-[0.97]"
                title="清除已儲存的 API Key"
              >
                清除
              </button>
            </div>
          </div>
        </div>
      )}

      {showLightbox && history[historyIndex] && (
        <ProposalViewer
          key={historyIndex}
          image={history[historyIndex]}
          label={versionRecords[historyIndex]?.source === 'import' ? `匯入圖 V${historyIndex + 1}` : `AI 重設計 V${historyIndex + 1}`}
          sources={comparisonOptions}
          compare={showLightbox === 'compare'}
          onClose={() => setShowLightbox(null)}
          onDownload={downloadImage}
        />
      )}

      {/* Sidebar Controls */}
      <aside className={`flex-shrink-0 bg-panel flex flex-col overflow-y-auto z-10 transition-all duration-300 ${
        isSidebarCollapsed
          ? 'w-full lg:w-0 h-0 lg:h-full opacity-0 pointer-events-none border-b-0 lg:border-r-0 overflow-hidden'
          : 'w-full lg:w-[296px] xl:w-[324px] 2xl:w-[368px] h-[42%] lg:h-full border-b lg:border-b-0 lg:border-r border-line opacity-100'
      }`}>
	        <div className="px-4 xl:px-5 py-2 lg:py-3.5 border-b border-line lg:sticky top-0 bg-panel/95 backdrop-blur-md z-10">
	          <div className="flex items-center justify-between gap-2">
	            <BrandLogo className="brand-logo--sidebar" />
	          </div>
	          {/* Mode toggle */}
	          <div className="flex items-center gap-1 mt-1 lg:mt-3 bg-tint/[0.05] p-1 rounded-full">
	            <button
	              onClick={() => setSidebarMode('manual')}
	              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-semibold transition-all ${sidebarMode === 'manual' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'}`}
	            >
	              <SlidersHorizontal size={13} />
	              空間設定
	            </button>
	            <button
	              onClick={() => setSidebarMode('ai')}
	              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-semibold transition-all ${sidebarMode === 'ai' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'}`}
	            >
              <Sparkles size={13} />
	              AI 室內設計師
	            </button>
	          </div>
	        </div>

        {/* AI Designer mode — always mounted (CSS hidden when inactive) to preserve chat state */}
        <div className={`flex-1 min-h-0 p-4 flex flex-col overflow-hidden ${sidebarMode === 'ai' ? '' : 'hidden'}`}>
            <AIDesignerSidebar
              isActive={sidebarMode === 'ai'}
              floorPlan={config.floorPlan}
              realScenes={config.realScenes}
              has3DScene={!!floorPlanLayout}
              onApplySceneActions={handleApplySceneActions}
              onUndo3D={handleUndoFloorPlanLayout}
              canUndo3D={floorPlanUndoRef.current.length > 0}
              context={{
                style: config.style,
                roomType: config.roomType,
                hasFloorPlan: !!config.floorPlan,
                hasRealScene: config.realScenes.length > 0,
                sceneSummary: live3DSceneSummary,
              }}
              onProjectBriefChange={(brief) => {
                setCurrentProjectBrief(brief);
                if (!brief) return;
                setConfig(prev => ({
                  ...prev,
                  prompt: brief.summary || prev.prompt,
                  roomType: inferRoomType(brief.targetRoom, prev.roomType),
                  style: inferDesignStyle(brief.stylePreference, prev.style),
                }));
              }}
              onGenerate={async (aiPrompt, projectBrief, aiSummary, selection) => {
                if (generatingRef.current || isGenerating) return;

                // Generate using images from config + AI-collected prompt
                // Does NOT modify config.prompt — fully isolated
                if (!config.floorPlan && config.realScenes.length === 0) {
                  setError('請先上傳平面配置圖或實景照片。');
                  return;
                }
                generatingRef.current = true;
                setIsGenerating(true);
                setError(null);
                setEditPrompt('');
                setIsComparing(false);
                setAppliedRefinements([]);
                try {
                  if (projectBrief) setCurrentProjectBrief(projectBrief);
                  const promptForGeneration = aiPrompt || config.prompt;
                  const alignedConfig: DesignConfig = {
                    ...config,
                    roomType: inferRoomType(selection?.roomKey || projectBrief?.targetRoom, config.roomType),
                    style: inferDesignStyle(projectBrief?.stylePreference, config.style),
                  };
                  setConfig(prev => ({
                    ...prev,
                    roomType: alignedConfig.roomType,
                    style: alignedConfig.style,
                    prompt: projectBrief?.summary || prev.prompt,
                  }));
                  const enrichedConfig = await prepareGenerationConfig(alignedConfig, promptForGeneration);
                  const resultImage = await generateDesign(enrichedConfig);
                  appendDesignVersion(resultImage, {
                    source: 'ai_generate',
                    references: proposalReferences(enrichedConfig),
                    title: 'AI 引導生成',
                    prompt: enrichedConfig.prompt,
                    style: enrichedConfig.style,
                    roomType: enrichedConfig.roomType,
                    changeReason: '依 AI 引導整理出的空間需求與渲染指令產生版本。',
                    aiSummary,
                    projectBrief: projectBrief ?? currentProjectBrief,
                  });
                } catch (err: any) {
                  handleError(err);
                } finally {
                  generatingRef.current = false;
                  setIsGenerating(false);
                }
              }}
              isGenerating={isGenerating}
            />
          </div>

	        {/* Manual mode — calm, borderless, tonal hierarchy */}
	        <div className={`px-4 xl:px-5 py-4 xl:py-5 space-y-5 flex-1 flex flex-col ${sidebarMode === 'manual' ? '' : 'hidden'}`}>

	          {/* Step 1: Space Assets */}
	          <div className="space-y-3">
	            <div className="flex items-center justify-between">
	              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-muted uppercase">空間素材</h2>
	              <label className="cursor-pointer text-xs text-muted transition-colors hover:text-ink">
	                匯入既有設計圖
	                <input
	                  type="file"
	                  accept="image/png, image/jpeg, image/webp"
	                  className="hidden"
	                  onChange={(e) => {
	                    const picked = e.target.files?.[0] ?? null;
	                    if (picked) handleImportDesign(picked);
	                    e.target.value = '';
	                  }}
	                />
	              </label>
	            </div>

	            <ImageUpload
	              label="平面圖"
	              description="選填"
	              file={config.floorPlan}
	              onFileChange={handleFloorPlanFileChange}
	            />

	            {config.floorPlan && (
	              <button
	                onClick={openFloorPlanModel}
	                className="w-full rounded-full bg-tint/[0.08] py-2.5 text-[0.8125rem] font-semibold text-ink transition-colors hover:bg-tint/[0.14]"
	              >
	                {floorPlanLayout ? '開啟 3D 空間配置' : '從平面圖建立 3D 模型'}
	              </button>
	            )}

	            <ImageUpload
	              label="現場照片"
	              description="選填 · 最多 3 張"
	              compact={config.realScenes.length === 0}
	              multiple={true}
	              maxFiles={3}
	              files={config.realScenes}
	              onFilesChange={(files) => setConfig(prev => ({ ...prev, realScenes: files }))}
	            />
	          </div>

	          <div className="h-px bg-tint/[0.06]" />

	          {/* Step 2: Style & Needs */}
	          <div className="space-y-3.5 pb-3">
	            <h2 className="text-[11px] font-semibold tracking-[0.1em] text-muted uppercase">風格與需求</h2>

	            <div className="grid grid-cols-2 gap-2.5">
	              <div className="space-y-1 min-w-0">
	                <label className="text-[11px] text-subtle">空間</label>
	                <StudioSelect
	                  ariaLabel="空間類型"
	                  value={config.roomType}
	                  options={ROOM_TYPES.map((t) => ({
	                    value: t as RoomType,
	                    label: (ROOM_TYPE_LABELS[t as RoomType] || t).split(' (')[0],
	                  }))}
	                  onChange={(value) => setConfig((prev) => ({ ...prev, roomType: value }))}
	                />
	              </div>

	              <div className="space-y-1 min-w-0">
	                <label className="text-[11px] text-subtle">風格</label>
	                <StudioSelect
	                  ariaLabel="設計風格"
	                  value={config.style}
	                  options={DESIGN_STYLES.map((s) => ({
	                    value: s as DesignStyle,
	                    label: (DESIGN_STYLE_LABELS[s as DesignStyle] || s).split(' (')[0],
	                  }))}
	                  onChange={(value) => setConfig((prev) => ({ ...prev, style: value }))}
	                />
	              </div>
	            </div>

	            <textarea
	              className="w-full bg-tint/[0.05] focus:bg-tint/[0.075] rounded-xl px-3.5 py-2.5 text-[0.8125rem] text-ink focus:ring-1 focus:ring-sage/70 outline-none min-h-[76px] resize-y placeholder:text-subtle transition-colors leading-relaxed"
	              placeholder="補充想法（選填），例如：明亮、淺木色、收納充足…"
	              value={config.prompt}
	              onChange={(e) => setConfig(prev => ({ ...prev, prompt: e.target.value }))}
	            />

	            {/* Collapsible Advanced: Dimensions + Lighting */}
	            <div className="rounded-xl bg-tint/[0.035]">
	              <button
	                type="button"
	                onClick={() => setShowAdvancedOptions(v => !v)}
	                aria-expanded={showAdvancedOptions}
	                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-xs text-muted transition-colors hover:text-ink"
	              >
	                <span className="min-w-0 truncate">
	                  尺寸與光線 ·{' '}
	                  <span className="text-ink font-medium">
	                    {roomDimensions.length && roomDimensions.width
	                      ? `${roomDimensions.length}×${roomDimensions.width}cm`
	                      : '自動'}
	                    {' · '}
	                    {LIGHTING_OPTIONS.find(o => o.key === lightingTime)?.label}
	                  </span>
	                </span>
	                <ChevronDown size={14} className={`flex-shrink-0 transition-transform ${showAdvancedOptions ? 'rotate-180' : ''}`} />
	              </button>

	              {showAdvancedOptions && (
	                <div className="space-y-3 border-t border-line px-3.5 py-3">
	                  <div className="space-y-1">
	                    <label className="text-[11px] text-muted">空間尺寸（選填・cm）</label>
	                    <div className="grid grid-cols-3 gap-2">
	                      {(['length', 'width', 'height'] as const).map((dim, i) => (
	                        <div key={dim} className="space-y-0.5">
	                          <span className="text-[11px] text-subtle">{['長', '寬', '高'][i]}</span>
	                          <input
	                            type="number"
	                            min="0"
	                            step="10"
	                            placeholder={['500', '400', '280'][i]}
	                            value={roomDimensions[dim]}
	                            onChange={e => setRoomDimensions(prev => ({ ...prev, [dim]: e.target.value }))}
	                            className="no-spinner w-full bg-canvas/80 rounded-lg px-2.5 py-1.5 text-xs tabular-nums text-ink placeholder:text-subtle focus:ring-1 focus:ring-sage outline-none"
	                          />
	                        </div>
	                      ))}
	                    </div>
	                  </div>

	                  <div className="space-y-1.5">
	                    <label className="text-[11px] text-muted">光線時段</label>
	                    <div className="grid grid-cols-3 gap-1.5">
	                      {LIGHTING_OPTIONS.map(o => (
	                        <button
	                          key={o.key}
	                          type="button"
	                          onClick={() => setLightingTime(o.key)}
	                          className={`py-1.5 rounded-full text-xs font-medium transition-colors ${
	                            lightingTime === o.key
	                              ? 'bg-primary text-on-primary font-semibold'
	                              : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
	                          }`}
	                        >
	                          {o.label}
	                        </button>
	                      ))}
	                    </div>
	                  </div>
	                </div>
	              )}
	            </div>
	          </div>

	          {/* Primary CTA */}
	          <div className="sticky bottom-0 z-20 mt-auto -mx-4 xl:-mx-5 border-t border-line bg-panel/95 px-4 xl:px-5 py-2 lg:pb-4 lg:pt-3.5 backdrop-blur-md">
	            {error && (
	              <div className="w-full mb-3 p-2.5 bg-red-500/10 rounded-xl text-xs text-red-200 light:text-red-900">
	                {error}
	              </div>
	            )}
	            <button
	              onClick={() => hasAI() ? handleGenerate() : handleSelectKey()}
	              disabled={isGenerating}
	              className="w-full py-3 rounded-full bg-primary hover:bg-primary-hover disabled:bg-tint/[0.08] disabled:text-subtle text-on-primary font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] select-none shadow-sm"
	            >
	              {isGenerating ? (
	                <>
	                  <span className="w-3.5 h-3.5 border-2 border-on-primary/20 border-t-on-primary rounded-full animate-spin flex-shrink-0" />
	                  產生方案中…
	                </>
	              ) : (
	                <>
	                  <Sparkles size={15} className="flex-shrink-0" />
	                  {hasAI() ? (displayImage ? '重新產生方案' : '產生風格提案') : '設定 AI 金鑰以產圖'}
	                </>
	              )}
	            </button>
	          </div>
	        </div>
      </aside>

      {/* Main Workspace / Preview */}
      <main className="flex-1 min-w-0 min-h-0 bg-canvas relative overflow-hidden flex flex-col">
        {/* Single Calm Studio Header (52px) */}
        <header className="studio-toolbar h-[52px] flex-shrink-0 border-b border-line flex items-center justify-between px-1.5 sm:px-3.5 md:px-5 bg-canvas/90 backdrop-blur-md z-15 relative gap-1 sm:gap-3">
          <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="p-1.5 rounded-full text-muted hover:text-ink hover:bg-tint/[0.07] transition-colors cursor-pointer"
              title={isSidebarCollapsed ? "展開左側面板" : "收合左側面板"}
              aria-label={isSidebarCollapsed ? "展開左側面板" : "收合左側面板"}
            >
              {isSidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>

            <div className="hidden sm:block h-4 w-px bg-tint/[0.08]" />

            {/* Core 2-Mode Switcher */}
            <div className="flex items-center bg-tint/[0.05] p-0.5 rounded-full flex-shrink-0">
              <button
                onClick={() => setViewMode('2d')}
                className={`px-2 sm:px-3.5 py-1.5 text-xs whitespace-nowrap rounded-full font-semibold select-none flex items-center gap-1.5 transition-all ${
                  viewMode === '2d' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                <Eye size={13} className="hidden sm:block" />
                風格提案
              </button>
              <button
                onClick={() => { setViewMode('3d'); if(window.innerWidth<1024) setIsSidebarCollapsed(true); }}
                className={`px-2 sm:px-3.5 py-1.5 text-xs whitespace-nowrap rounded-full font-semibold select-none flex items-center gap-1.5 transition-all ${
                  viewMode === '3d' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                <Box size={13} className="hidden sm:block" />
                空間配置
              </button>
            </div>
            {(isSidebarCollapsed || sidebarMode !== 'ai') && (
              <button
                type="button"
                onClick={() => {
                  setSidebarMode('ai');
                  setIsSidebarCollapsed(false);
                }}
                className="toolbar-assistant items-center gap-1.5 rounded-full bg-sage/15 px-3 py-1.5 text-xs font-medium text-accent ring-1 ring-sage/35 transition-colors hover:bg-sage/25 hover:text-ink"
                title="開啟 AI 室內設計師（支援打字與語音口述直接新增家具、更換配色）"
              >
                <Sparkles size={12} />
                AI 室內設計師
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <span
              className={`toolbar-save items-center gap-1.5 px-2 text-xs ${
                projectSaveStatus === 'error' ? 'text-warning' : 'text-subtle'
              }`}
              title={projectSaveStatus === 'error' ? '瀏覽器無法使用本機專案儲存' : '需求、附件、格局與方案會自動保存在此瀏覽器'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${
                projectSaveStatus === 'saving' || projectSaveStatus === 'loading'
                  ? 'bg-primary animate-pulse'
                  : projectSaveStatus === 'error'
                    ? 'bg-[#d9b166]'
                    : 'bg-sage'
              }`} />
              {projectSaveStatus === 'loading'
                ? '載入中'
                : projectSaveStatus === 'saving'
                  ? '儲存中'
                  : projectSaveStatus === 'error'
                    ? '無法自動儲存'
                    : lastSavedAt
                      ? `已儲存 ${lastSavedAt.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`
                      : '已自動儲存'}
            </span>

            <ThemeToggle />

            {/* Display Density / UI Scale Toggle */}
            <button
              type="button"
              onClick={() => setUiScale(prev => (prev === 'standard' ? 'comfortable' : 'standard'))}
              className={`toolbar-scale items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                uiScale === 'comfortable'
                  ? 'bg-sage/20 text-accent'
                  : 'text-muted hover:bg-tint/[0.07] hover:text-ink'
              }`}
              title="切換介面字體比例：標準（適合筆電） / 舒適大字（適合外接雙螢幕）"
            >
              <Type size={13} />
              <span>{uiScale === 'comfortable' ? '舒適大字' : '標準字體'}</span>
            </button>

            <button
              type="button"
              onClick={handleSelectKey}
              className="inline-flex items-center gap-1.5 rounded-full bg-tint/[0.06] hover:bg-tint/[0.11] px-2.5 sm:px-3 h-9 text-xs font-medium text-ink transition-colors"
              aria-label="AI 設定"
              title="設定 Gemini API 金鑰與模型"
            >
              <Key size={14} />
              <span className="hidden sm:inline">AI 設定</span>
            </button>

            {displayImage && (
              <button
                type="button"
                onClick={clearDesignHistory}
                title="清除本次設計結果"
                className="p-1.5 rounded-full text-muted hover:text-ink hover:bg-tint/[0.07] transition-colors"
              >
                <RefreshCw size={14} />
              </button>
            )}
          </div>
        </header>

        {/* Canvas Area */}
        <div className="flex-1 flex flex-col items-center justify-center p-2.5 md:p-4 overflow-hidden relative min-h-0 min-w-0">
          {sceneSyncNotice && (
            <div className="absolute top-16 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 items-center gap-2.5 rounded-full bg-panel/95 px-4 py-2 text-xs text-ink shadow-floating ring-1 ring-sage/45 backdrop-blur-xl">
              <Sparkles size={13} className="shrink-0 text-accent" />
              <span className="truncate">{sceneSyncNotice}</span>
              {floorPlanUndoRef.current.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    handleUndoFloorPlanLayout();
                    setSceneSyncNotice(null);
                  }}
                  className="shrink-0 rounded-full bg-tint/[0.1] px-2.5 py-0.5 text-[11px] font-medium text-ink hover:bg-tint/[0.18]"
                >
                  復原
                </button>
              )}
              <button
                type="button"
                onClick={() => setSceneSyncNotice(null)}
                aria-label="關閉同步提示"
                className="shrink-0 text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            </div>
          )}
          {viewMode === '3d' ? (
             <div className="w-full h-full animate-in fade-in duration-500 min-h-0">
                <input
                  ref={quickFloorPlanUploadRef}
                  type="file"
                  accept="image/png, image/jpeg, image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] ?? null;
                    if (picked) {
                      handleFloorPlanFileChange(picked);
                      setThreeDSpaceSource('floor_plan');
                    }
                    e.target.value = '';
                  }}
                />
                {!threeDSpaceSource ? (
                  <div className="h-full w-full flex items-center justify-center p-4">
                    <div className="max-h-full w-full max-w-3xl overflow-y-auto p-2 sm:p-6">
                      <div className="mb-7 text-center">
                        <h2 className="text-xl font-semibold tracking-tight text-ink">把你家變成 3D，走進去看看</h2>
                        <p className="mt-1.5 text-xs sm:text-sm text-muted">上傳平面圖或輸入房間尺寸，就能自由擺家具、換顏色、算預算</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowVideoPlan(true)}
                        className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-sage/25 bg-panel p-4 text-left transition-colors hover:border-sage/50 hover:bg-surface"
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sage/15 text-accent">
                          <Video size={20} />
                        </div>
                        <span className="flex-1">
                          <strong className="block text-sm font-semibold text-ink">用手機拍片建出平面圖</strong>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                            手邊沒有平面圖？繞家裡拍一段影片，幫你整理成空間格局。
                          </span>
                        </span>
                        <ChevronRight className="shrink-0 text-muted" size={18} />
                      </button>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {/* Path 1: Whole-home floor plan (+ upload new + sample apartment quick start) */}
                        <div className="flex flex-col justify-between rounded-2xl bg-panel p-6 text-left shadow-sm ring-1 ring-line transition-colors hover:ring-sage">
                          <div>
                            <div className="mb-4 flex items-center justify-between text-xs text-muted">
                              <ScanLine size={20} className="text-accent" />
                              <span>最推薦 · 整間房子</span>
                            </div>
                            <p className="text-base font-semibold text-ink">上傳平面圖變 3D</p>
                            <p className="mt-1.5 text-xs leading-relaxed text-muted">
                              放上建商或仲介給的格局圖，馬上就能在裡面擺家具、走進去逛。
                            </p>
                          </div>
                          <div className="mt-6 space-y-2">
                            <button
                              type="button"
                              onClick={openFloorPlanModel}
                              className="w-full rounded-full bg-primary py-2.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover"
                            >
                              {floorPlanLayout ? '繼續編輯我的平面圖' : config.floorPlan ? '開始轉換這張平面圖' : '上傳平面圖建立 3D'}
                            </button>
                            {(floorPlanLayout || config.floorPlan) && (
                              <button
                                type="button"
                                onClick={() => quickFloorPlanUploadRef.current?.click()}
                                className="flex w-full items-center justify-center gap-1.5 rounded-full bg-sage/20 py-2.5 text-xs font-semibold text-accent transition-colors hover:bg-sage/30"
                              >
                                <ScanLine size={13} />
                                上傳新平面圖
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleLoadSampleApartment()}
                              className="flex w-full items-center justify-center gap-1.5 rounded-full bg-tint/[0.06] py-2.5 text-xs font-medium text-ink transition-colors hover:bg-tint/[0.11] hover:text-ink"
                            >
                              <Home size={13} className="text-accent" />
                              {floorPlanLayout ? '載入 17.8 坪示範戶型' : '沒有圖？先體驗 17.8 坪示範戶型'}
                            </button>
                          </div>
                        </div>

                        {/* Path 2: Single-room quick parametric builder */}
                        <div className="flex flex-col justify-between rounded-2xl bg-panel p-6 text-left shadow-sm ring-1 ring-line transition-colors hover:ring-sage">
                          <div>
                            <div className="mb-4 flex items-center justify-between text-xs text-muted">
                              <Box size={20} className="text-body" />
                              <span>免平面圖 · 快速試擺</span>
                            </div>
                            <p className="text-base font-semibold text-ink">輸入長寬高建一間房</p>
                            <p className="mt-1.5 text-xs leading-relaxed text-muted">
                              量一下房間長寬高就能馬上建立 3D 房間，直接試擺家具、換地板跟牆色。
                            </p>
                            <div className="mt-4 space-y-2.5">
                              <div className="relative">
                                <select
                                  aria-label="單房空間類型"
                                  value={singleRoomDraft.roomType}
                                  onChange={(e) => setSingleRoomDraft(prev => ({ ...prev, roomType: e.target.value as RoomType }))}
                                  className="w-full appearance-none truncate rounded-xl bg-canvas/80 pl-3 pr-8 py-2 text-xs font-medium text-ink outline-none focus:ring-1 focus:ring-sage cursor-pointer"
                                >
                                  {ROOM_TYPES.map(t => <option key={t} value={t} className="bg-panel text-ink">{ROOM_TYPE_LABELS[t as RoomType] || t}</option>)}
                                </select>
                                <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
                              </div>
                              <div className="grid grid-cols-3 gap-2">
                                {([
                                  { key: 'widthCm', label: '寬 cm' },
                                  { key: 'lengthCm', label: '長 cm' },
                                  { key: 'heightCm', label: '高 cm' },
                                ] as const).map(field => (
                                  <label key={field.key} className="space-y-1">
                                    <span className="block text-[11px] text-subtle">{field.label}</span>
                                    <input
                                      type="number"
                                      min="200"
                                      max={field.key==='heightCm'?450:1200}
                                      step="1"
                                      value={singleRoomDraft[field.key]}
                                      onChange={(e) => setSingleRoomDraft(prev => ({ ...prev, [field.key]: e.target.value }))}
                                      className="no-spinner w-full rounded-xl bg-canvas/80 px-2.5 py-1.5 text-xs tabular-nums text-ink outline-none focus:ring-1 focus:ring-sage"
                                    />
                                  </label>
                                ))}
                              </div>
                              {!validRoom&&<p role="alert" className="text-xs text-warning">寬、長請輸入 200 至 1200 公分，高度 200 至 450 公分。</p>}
                              {singleRoomDraft.roomType===RoomType.KITCHEN&&<KitchenOptions shape={kitchenShape} setShape={setKitchenShape} island={includeIsland} setIsland={setIncludeIsland} plan={kitchenPreview}/>}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={!validRoom}
                            onClick={() => void handleCreateSingleRoom()}
                            className="mt-5 w-full rounded-full bg-tint/[0.1] hover:bg-tint/[0.16] disabled:opacity-35 py-2.5 text-xs font-semibold text-ink transition-colors"
                          >
                            建立單房 3D 模型
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : floorPlanLayout ? (
                    <div className="flex h-full w-full flex-col gap-2">
                      {isAnalyzingFloorPlan && <p role="status" className="text-xs text-accent">重新解析中，完成後將更新格局…</p>}
                      {workbenchTab === 'analysis' ? (
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <button onClick={() => setWorkbenchTab('3d')} className="rounded-full bg-primary px-4 py-1.5 font-semibold text-on-primary shadow-sm transition-colors hover:bg-primary-hover">查看 3D 模型</button>
                          <span className="min-w-0 flex-1 truncate text-muted">{floorPlanLayout.imageName}</span>
                          <button onClick={leavePlanStudio} className="shrink-0 rounded-full px-3 py-1.5 text-muted transition-colors hover:bg-tint/[0.07] hover:text-ink">更換來源</button>
                        </div>
                      ) : (
                        <>
                          <div className="relative flex shrink-0 flex-wrap items-center gap-1.5 rounded-2xl bg-panel px-2.5 py-1.5">
                            <div ref={setStudioHost} className="flex min-w-0 flex-1" />
                            <div className="flex items-center gap-0.5 border-l border-line pl-1.5">
                              <button
                                title="復原上一步 (Ctrl+Z / ⌘Z) — 包含家具、位置角度、材質與牆高"
                                aria-label="復原配置"
                                disabled={!floorPlanUndoRef.current.length}
                                className="rounded-full p-1.5 text-body hover:bg-tint/[0.08] hover:text-ink disabled:opacity-30 transition-colors"
                                onClick={handleUndoFloorPlanLayout}
                              >
                                <Undo2 size={14} />
                              </button>
                              <button
                                title="重做下一步 (Ctrl+Y / Ctrl+Shift+Z / ⌘⇧Z)"
                                aria-label="重做配置"
                                disabled={!floorPlanRedoRef.current.length}
                                className="rounded-full p-1.5 text-body hover:bg-tint/[0.08] hover:text-ink disabled:opacity-30 transition-colors"
                                onClick={handleRedoFloorPlanLayout}
                              >
                                <Redo2 size={14} />
                              </button>
                              <button
                                type="button"
                                title="還原此空間的預設家具、牆高與地板／牆面／光線設定（仍可按復原取消）"
                                aria-label="還原預設"
                                disabled={!canReset3DToDefault}
                                className={`flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-30 ${
                                  justReset3D
                                    ? 'bg-sage/20 text-accent'
                                    : 'text-body hover:bg-tint/[0.08] hover:text-ink'
                                }`}
                                onClick={handleReset3DToDefault}
                              >
                                <RotateCcw size={12} />
                                <span className="hidden xl:inline">{justReset3D ? '已還原' : '還原預設'}</span>
                              </button>
                            </div>
                          </div>
                          {planFlow === 'design' && !!floorPlanLayout.rooms.length && !isAnalyzingFloorPlan && (
                            <Suspense fallback={<div role="status" className="fixed inset-0 z-[250] grid place-items-center bg-black/80 text-white">載入空間配置工具…</div>}>
                              <AutoLayout layout={floorPlanLayout} furniture={roomFurniture} file={config.floorPlan}
                                height={Number(roomDimensions.height) > 0 ? Number(roomDimensions.height) : 260}
                                style={scenePrefs.furnitureStyle ?? config.style} custom={customGlbs.length > 0}
                                focusRoomId={focusedFloorPlanRoomId}
                                close={() => setPlanFlow(null)} back={() => setPlanFlow('choose')}
                                apply={(furniture, furnitureStyle, updated) => {
                                  setFloorPlanLayout(updated);
                                  setRoomFurniture(furniture);
                                  setScenePrefs(prev=>({...prev,furnitureStyle}));
                                  setSelectedFloorPlanFurnitureKey(null);
                                  if (!focusedFloorPlanRoomId) setSelectedFloorPlanRoomId(null);
                                  setShowFloorPlanFurnishingPanel(false);
                                  setFloorPlanLayoutError(null);
                                }}
                              />
                            </Suspense>
                          )}
                          {planFlow === 'restore' && config.floorPlan && !!floorPlanLayout.walls.length && !isAnalyzingFloorPlan && (
                            <PlanRecognition
                              layout={floorPlanLayout}
                              file={config.floorPlan}
                              furniture={roomFurniture}
                              close={() => setPlanFlow(null)} back={() => setPlanFlow('choose')}
                              startAI={precisionFile === config.floorPlan}
                              consumeAI={() => setPrecisionFile(null)}
                              onApply={({ layout, furniture }) => {
                                setFloorPlanLayoutError(null);
                                setFloorPlanLayout(layout);
                                setRoomFurniture(furniture);
                                setSelectedFloorPlanFurnitureKey(null);
                                setSelectedFloorPlanRoomId(null);
                                setShowFloorPlanFurnishingPanel(false);
                              }}
                            />
                          )}
                        </>
                      )}
                      {/* AI detection warning (non-blocking) */}
                      {floorPlanLayoutError && (
                        <div className="flex flex-shrink-0 items-start justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 light:text-amber-900">
                          <span>{floorPlanLayoutError}</span>
                          <button onClick={() => setFloorPlanLayoutError(null)} className="flex-shrink-0 text-amber-400 light:text-amber-900 hover:text-amber-200 light:hover:text-amber-900">✕</button>
                        </div>
                      )}

                      {/* Tab content */}
                      <div className="min-h-0 flex-1">
                        {workbenchTab === 'analysis' ? (
                          config.floorPlan && (
                            <FloorPlanAnalysisWorkbench
                              wallHeightCm={Number(roomDimensions.height) > 0 ? Number(roomDimensions.height) : 260}
                              floorPlan={config.floorPlan}
                              layout={floorPlanLayout}
                              isAnalyzing={isAnalyzingFloorPlan}
                              isAIDetectingDoors={isAIDetectingDoors}
                              onCalibrateScale={handleCalibrateFloorPlanScale}
                              onCalibrateByPixelDistance={handleCalibrateFloorPlanByPixelDistance}
                              onRemoveWall={handleRemoveFloorPlanWall}
                              onRemoveOpening={handleRemoveFloorPlanOpening}
                              onClearDetectedOpenings={handleClearDetectedFloorPlanOpenings}
                              onAddOpening={handleAddFloorPlanOpening}
                              onAddWall={handleAddFloorPlanWall}
                              onUpdateRoom={(id, updates) => setFloorPlanLayout(prev => prev && !prev.locked ? {
                                ...prev,rooms:prev.rooms.map(room=>room.id===id ? {...room,...updates}:room),
                              } : prev)}
                              onAddRoom={handleAddFloorPlanRoom}
                              onRemoveRoom={handleRemoveFloorPlanRoom}
                              defaultRoomType={config.roomType}
                              onAIDetectOpenings={handleAIDetectFloorPlanOpenings}
                              onUpdateWall={handleUpdateFloorPlanWall}
                              onAccessChange={setFloorPlanLayout}
                              onUpdateOpening={handleUpdateFloorPlanOpening}
                              onReanalyze={() => {
                                if (window.confirm('重新解析成功後會取代目前格局與家具。若本機解析失敗，將傳送圖片給 AI 解析。繼續嗎？')) {
                                  void handleAnalyzeFloorPlanLayout(true);
                                }
                              }}
                              onConfirmLayout={handleConfirmFloorPlanLayout}
                              onSetLocked={handleSetFloorPlanLocked}
                              onReviewWall={handleReviewFloorPlanWall}
                              onReviewOpening={handleReviewFloorPlanOpening}
                              onConfirmAllWalls={handleConfirmAllFloorPlanWalls}
                              onConfirmAllOpenings={handleConfirmAllFloorPlanOpenings}
                              onUndo={handleUndoFloorPlanLayout}
                              onRedo={handleRedoFloorPlanLayout}
                              canUndo={floorPlanHistoryRevision >= 0 && floorPlanUndoRef.current.length > 0}
                              canRedo={floorPlanHistoryRevision >= 0 && floorPlanRedoRef.current.length > 0}
                            />
                          )
                        ) : (
                          <div className="flex h-full min-h-0 flex-col gap-2">
                            <div className="flex min-h-0 flex-1 flex-col gap-2 sm:flex-row">
                              <div ref={setStudioRailHost} className="order-2 flex-shrink-0 sm:order-1" />
                              <div className={`order-1 relative grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-2.5 sm:order-2 ${
                                showFloorPlanFurnishingPanel ? 'grid-rows-2 lg:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_336px]' : ''
                              }`}>
                                <ThreeViewerErrorBoundary onEdit={() => setWorkbenchTab('analysis')}>
                                <Suspense fallback={
                                  <div className="flex h-full min-h-[360px] items-center justify-center gap-3 rounded-2xl bg-panel text-sm text-subtle">
                                    <div className="w-4 h-4 border-2 border-subtle/50 border-t-white rounded-full animate-spin" />
                                    載入 3D 空間...
                                  </div>
                                }>
                                  <FloorPlanEmptyViewer
                                    controls={{
                                      host: studioHost,
                                      railHost: studioRailHost,
                                      bottomHost: studioBottomHost,
                                      furnitureOpen: showFloorPlanFurnishingPanel,
                                      toggleFurniture: () => setShowFloorPlanFurnishingPanel(value => !value),
                                      openFurniture: () => setShowFloorPlanFurnishingPanel(true),
                                      edit: () => setWorkbenchTab('analysis'),
                                      design: () => choosePlanIntent('design'),
                                      reselect: config.floorPlan && !isAnalyzingFloorPlan ? () => setPlanFlow('choose') : undefined,
                                      uploadFloorPlan: () => quickFloorPlanUploadRef.current?.click(),
                                      changeSource: leavePlanStudio,
                                      dimensions: <>
                                        <label className="flex items-center gap-1 text-[11px] text-muted">
                                          牆高
                                          <input
                                            type="number"
                                            min="1"
                                            placeholder="260"
                                            value={roomDimensions.height}
                                            onChange={e => setRoomDimensions(prev => ({ ...prev, height: e.target.value }))}
                                            className="no-spinner w-11 rounded-md bg-tint/[0.06] px-1.5 py-0.5 text-right font-semibold tabular-nums text-ink outline-none focus:ring-1 focus:ring-sage"
                                          />
                                          <span className="text-subtle">cm</span>
                                        </label>
                                        {floorPlanLayout.dimensionHint && !floorPlanLayout.locked && floorPlanLayout.scale.confidence === 'estimated' && (
                                          <button
                                            className="rounded-full bg-sage/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent hover:bg-sage/30 transition-colors"
                                            onClick={() => setFloorPlanLayout(prev => prev && rescaleEmptySpaceLayout(prev, 1))}
                                          >
                                            確認標註 {floorPlanLayout.dimensionHint.lengths.join('+')} cm
                                          </button>
                                        )}
                                      </>,
                                      reset: null,
                                    }}
                                    onMeasurements={setMeasurements}
                                    onOpenAISettings={() => void handleSelectKey(true)}
                                    sizePreview={showFloorPlanFurnishingPanel ? sizePreview : null}
                                    onPlacementWarnings={setFloorPlanPlacementWarnings}
                                    onCalibrate={handleCalibrateFloorPlanScale}
                                    heightCm={Number(roomDimensions.height) > 0 ? Number(roomDimensions.height) : 260}
                                    layout={floorPlanLayout}
                                    roomFurniture={roomFurniture}
                                    furnitureTransforms={floorPlanFurnitureTransforms}
                                    style={scenePrefs.furnitureStyle ?? config.style}
                                    targetRoomId={activeRoom?.id ?? null}
                                    selectedFurnishing={selectedFloorPlanFurnitureKey}
                                    realScenes={config.realScenes}
                                    persistedCustomGlbs={customGlbs}
                                    onCustomGlbsChange={setCustomGlbs}
                                    scenePrefs={scenePrefs}
                                    onScenePrefsChange={setScenePrefs}
                                    onRegisterSnapshotCapture={(fn) => {
                                      capture3DSnapshotRef.current = fn;
                                    }}
                                    onDeleteFurnishing={(key) => {
                                      handleToggleFloorPlanFurnishing(key);
                                      setSelectedFloorPlanFurnitureKey(null);
                                    }}
                                    onSaveWalkCapture={(imageDataUrl, styleLabel, originalView) => {
                                      const blobUrl = base64ToBlobUrl(imageDataUrl);
                                      blobUrlsRef.current.add(blobUrl);
                                      const record = createVersionRecord(blobUrl, {
                                        source: 'ai_generate',
                                        references: { photos: [], plan: null, snapshot: dataUrlToBlob(originalView) },
                                        title: `3D 漫遊寫實 · ${activeRoom?.name ?? ROOM_TYPE_LABELS[config.roomType]}`,
                                        prompt: `3D 漫遊視角寫實化（${styleLabel}）`,
                                        style: scenePrefs.furnitureStyle ?? config.style,
                                        roomType: config.roomType,
                                        changeReason: '由 3D 漫遊視角寫實化匯入',
                                        projectBrief: currentProjectBrief,
                                      });
                                      setHistory(prev => {
                                        const next = [...prev, blobUrl];
                                        setHistoryIndex(next.length - 1);
                                        return next;
                                      });
                                      setVersionRecords(prev => [...prev, record]);
                                    }}
                                    onSelectRoom={(roomId) => {
                                      setSelectedFloorPlanRoomId(roomId);
                                    }}
                                    onFocusRoomChange={setFocusedFloorPlanRoomId}
                                    onRenderFocusedRoom={handleRenderFocusedRoom}
                                    projectManager={{
                                      activeId: activeProjectId,
                                      activeName: activeProjectName,
                                      items: savedProjects,
                                      onSwitch: handleSwitchProject,
                                      onDuplicate: handleDuplicateProject,
                                      onRename: handleRenameProject,
                                      onDelete: handleDeleteProject,
                                      onExportJson: handleExportProjectJson,
                                      onImportJson: handleImportProjectJson,
                                    }}
                                    onSelectFurnishing={(key, roomId) => {
                                      if (key === null) {
                                        setSelectedFloorPlanFurnitureKey(null);
                                        return;
                                      }
                                      setSelectedFloorPlanRoomId(roomId);
                                      setSelectedFloorPlanFurnitureKey(key);
                                    }}
                                    onFurnitureTransformChange={handleFloorPlanFurnitureTransformChange}
                                  />
                                </Suspense>
                                </ThreeViewerErrorBoundary>
                                {showFloorPlanFurnishingPanel && (
                                  <FloorPlanFurnishingPanel
                                    layout={floorPlanLayout}
                                    heightCm={Number(roomDimensions.height)||260}
                                    sharedObjects={!!roomFurniture.whole?.items.length || !!customGlbs.length}
                                    onKitchen={furniture=>{
                                      if(!activeRoom)return;
                                      const onlyKitchen = currentFurniture.items.every((key) => isKitchen(kindOf(key)));
                                      if (!onlyKitchen) return;
                                      setRoomFurniture(prev=>({...prev,[activeRoom.id]:furniture}));
                                      setSelectedFloorPlanFurnitureKey(null);
                                    }}
                                    measurements={measurements}
                                    onPreview={setSizePreview}
                                    onDuplicate={key=>{
                                      const {id,room}=duplicateFurniture(currentFurniture,key,measurements,floorPlanLayout,activeRoom?.id??null);
                                      setRoomFurniture(prev=>({...prev,[furnitureScope]:room}));
                                      setSelectedFloorPlanFurnitureKey(id);
                                    }}
                                    selected={floorPlanFurnishings}
                                    style={scenePrefs.furnitureStyle ?? config.style}
                                    wallCount={floorPlanLayout.walls.length}
                                    openingCount={floorPlanLayout.openings.length}
                                    rooms={floorPlanLayout.rooms}
                                    selectedRoomId={activeRoom?.id ?? null}
                                    furnitureTransforms={floorPlanFurnitureTransforms}
                                    placementWarnings={floorPlanPlacementWarnings}
                                    selectedFurnitureKey={selectedFloorPlanFurnitureKey}
                                    onFurnitureSelect={setSelectedFloorPlanFurnitureKey}
                                    onRoomChange={roomId => {
                                      setSelectedFloorPlanRoomId(roomId);
                                      setSelectedFloorPlanFurnitureKey(null);
                                    }}
                                    onToggle={handleToggleFloorPlanFurnishing}
                                    onTransformChange={handleFloorPlanFurnitureTransformChange}
                                    onClear={() => {
                                      setRoomFurniture(prev => ({...prev,[furnitureScope]:EMPTY_FURNITURE}));
                                      setSelectedFloorPlanFurnitureKey(null);
                                    }}
                                    onClose={() => setShowFloorPlanFurnishingPanel(false)}
                                  />
                                )}
                              </div>
                            </div>
                            <div ref={setStudioBottomHost} className="flex-shrink-0" />
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="h-full w-full flex items-center justify-center">
                      <div className="w-full max-w-lg rounded-2xl border border-line bg-canvas/80 p-4 shadow-floating">
                        <div className="mb-4 flex items-start justify-between gap-4">
                          <div>
                            <p className="text-sm font-bold text-ink">上傳平面圖建立 3D</p>
                            <p className="mt-1 text-xs leading-relaxed text-subtle">
                              {config.floorPlan
                                ? '已選取平面圖，可選擇如何建立 3D 空間。'
                                : '上傳後可還原原始設計、重新設計空間，或自己動手設計。'}
                            </p>
                          </div>
                          <button
                            onClick={leavePlanStudio}
                            className="rounded-full px-2.5 py-1 text-[11px] font-bold text-subtle hover:bg-panel hover:text-ink transition-colors"
                          >
                            返回
                          </button>
                        </div>
                        <ImageUpload
                          compact
                          label="平面圖或格局圖"
                          description="支援 PNG、JPG 或 WebP，最大 15 MB"
                          file={config.floorPlan}
                          onFileChange={handleFloorPlanFileChange}
                        />
                        {floorPlanLayoutError && (
                          <p className="mt-3 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-200 light:text-red-900">
                            {floorPlanLayoutError}
                          </p>
                        )}

                        {isAnalyzingFloorPlan && (
                          <div className="mt-3 rounded-lg border border-line bg-panel/60 p-3 text-xs text-muted">
                            <div className="flex items-center gap-2">
                              <div className="h-3 w-3 flex-shrink-0 animate-spin rounded-full border-2 border-subtle/50 border-t-white" />
                              {floorPlanAnalysisStage === 'walls' && '辨識主要牆線與圖面範圍…'}
                              {floorPlanAnalysisStage === 'fallback' && '一般解析不適用，改用 AI 讀取特殊圖面…'}
                              {floorPlanAnalysisStage === 'finalizing' && '整理可編輯的牆線與開口候選…'}
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-1" aria-hidden="true">
                              {['walls', 'fallback', 'finalizing'].map((stage, index) => {
                                const activeIndex = floorPlanAnalysisStage === 'walls' ? 0 : floorPlanAnalysisStage === 'fallback' ? 1 : 2;
                                return <span key={stage} className={`h-1 rounded-full ${index <= activeIndex ? 'bg-indigo-400' : 'bg-control'}`} />;
                              })}
                            </div>
                          </div>
                        )}

                        {!isAnalyzingFloorPlan && config.floorPlan && (
                          <button
                            onClick={() => setPlanFlow('choose')}
                            className="mt-3 w-full rounded-lg bg-primary px-3 py-2 text-xs font-bold text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-control disabled:text-subtle"
                          >
                            選擇設計方式
                          </button>
                        )}
                        {config.floorPlan && floorPlanLayoutError && !isAnalyzingFloorPlan && (
                          <button className="mt-3 w-full text-xs text-indigo-300 light:text-indigo-900" onClick={() => handleAnalyzeFloorPlanLayout(true, planFlow && planFlow !== 'choose' ? planFlow : undefined)}>
                            重試本機解析，失敗時傳圖給 Google（可能計費）
                          </button>
                        )}
                      </div>
                    </div>
                  )
                }
             </div>
          ) : displayImage ? (
             <div className="relative w-full h-full flex items-stretch gap-3 animate-in fade-in duration-300 min-h-0">
                {/* Main 2D Gallery Column */}
                <div className="relative flex-1 min-w-0 h-full flex flex-col items-center justify-between gap-2.5 min-h-0">
                  {/* Top Floating Refine Bar + Quiet Text Suggestions */}
                  <div className="w-full max-w-3xl 2xl:max-w-4xl flex flex-col items-center gap-1.5 z-20 flex-shrink-0 px-1">
                    <div className="w-full bg-panel/90 backdrop-blur-xl border border-line rounded-full p-1 flex items-center shadow-xl transition-all focus-within:border-subtle/50">
                      <div className="pl-3 pr-2 text-muted flex-shrink-0">
                        <Wand2 size={15} />
                      </div>
                      <input
                        type="text"
                        value={editPrompt}
                        onChange={(e) => setEditPrompt(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleMagicEdit()}
                        placeholder={maskDataUrl ? "已塗抹區域！輸入想修改的內容（僅改動塗抹範圍）…" : "輸入局部微調指令，例如：沙發改淺米色、地面改寬版淺橡木…"}
                        className="flex-1 bg-transparent border-none text-ink placeholder:text-subtle focus:outline-none focus:ring-0 text-[0.8125rem] sm:text-sm py-1.5 min-w-0"
                        disabled={isEditing}
                      />
                      {/* Sync Style Proposal colors, materials & decor back to 3D space */}
                      {compareVersionIndex === null && floorPlanLayout && (
                        <button
                          type="button"
                          onClick={() => void handleSyncDesignImageTo3D()}
                          disabled={isEditing || isSyncingStyleTo3D}
                          className="relative flex items-center gap-1.5 rounded-full bg-sage/20 px-3 py-1.5 mr-1 text-xs font-semibold text-accent ring-1 ring-sage/45 transition-colors hover:bg-sage/30 hover:text-ink disabled:opacity-40 flex-shrink-0"
                          title="讓 AI 讀取這張風格提案圖的地板、牆色、光線與家具色彩質感，直接同步套用到 3D 空間配置"
                        >
                          <Sparkles size={13} className={isSyncingStyleTo3D ? 'animate-spin' : ''} />
                          <span className="hidden sm:inline">{isSyncingStyleTo3D ? '同步中…' : '同步至 3D'}</span>
                        </button>
                      )}
                      {/* Local Brush Mask Toggle */}
                      {compareVersionIndex === null && (
                        <button
                          type="button"
                          onClick={() => setMaskEditMode(v => !v)}
                          disabled={isEditing}
                          className={`relative flex items-center gap-1.5 rounded-full px-3 py-1.5 mr-1 text-xs font-bold transition-colors flex-shrink-0 ${
                            maskEditMode
                              ? 'bg-primary text-on-primary'
                              : maskDataUrl
                                ? 'bg-sage/20 text-accent ring-1 ring-sage/40'
                                : 'text-body hover:bg-control hover:text-ink'
                          }`}
                          title="在圖上塗抹指定區域，AI 只修改塗抹範圍並鎖定其餘空間"
                        >
                          <Brush size={13} />
                          <span className="hidden sm:inline">{maskEditMode ? '塗抹中' : maskDataUrl ? '已標記' : '局部塗抹'}</span>
                        </button>
                      )}
                      {historyIndex > 0 && (
                        <button
                          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setIsComparing(true); }}
                          onPointerUp={event => { event.currentTarget.releasePointerCapture(event.pointerId); setIsComparing(false); }}
                          onPointerCancel={() => setIsComparing(false)}
                          onPointerLeave={() => setIsComparing(false)}
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ' ') setIsComparing(true);
                          }}
                          onKeyUp={() => setIsComparing(false)}
                          className={`p-1.5 rounded-full mr-0.5 transition-colors flex-shrink-0 ${isComparing ? 'text-indigo-400 light:text-indigo-900' : 'text-muted hover:text-ink'}`}
                          title="按住對比上一版"
                        >
                          {isComparing ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                      )}
                      <button
                        onClick={handleUndo}
                        disabled={historyIndex <= 0 || isEditing}
                        className="p-1.5 text-muted hover:text-ink disabled:opacity-25 transition-colors rounded-full flex-shrink-0"
                        title="上一版"
                      >
                        <Undo2 size={14} />
                      </button>
                      <button
                        onClick={handleRedo}
                        disabled={historyIndex >= history.length - 1 || isEditing}
                        className="p-1.5 text-muted hover:text-ink disabled:opacity-25 transition-colors rounded-full flex-shrink-0 mr-0.5"
                        title="下一版"
                      >
                        <Redo2 size={14} />
                      </button>
                      <button
                        onClick={handleMagicEdit}
                        disabled={!editPrompt.trim() || isEditing}
                        className="bg-primary hover:bg-primary-hover disabled:bg-control disabled:text-subtle text-on-primary p-2 rounded-full transition-colors flex-shrink-0"
                        title="套用微調"
                      >
                        <Send size={14} />
                      </button>
                    </div>

                    {/* Whisper-quiet text-only quick suggestions */}
                    <div className="flex items-center justify-center gap-3.5 px-2 max-w-full overflow-x-auto select-none scrollbar-none whitespace-nowrap">
                      {(REFINE_PRESETS_BY_ROOM[config.roomType] ?? REFINE_PRESETS_BY_ROOM[RoomType.LIVING_ROOM]).slice(0, 4).map((p, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setEditPrompt(p.prompt)}
                          className="text-xs text-muted hover:text-ink transition-colors cursor-pointer disabled:opacity-40 flex-shrink-0"
                          disabled={isEditing}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Compact Version Switcher Strip — only when multiple versions exist */}
                  {history.length > 1 && (
                    <div className="flex w-full max-w-7xl 2xl:max-w-[1600px] flex-shrink-0 items-center justify-center gap-2 overflow-x-auto px-2 scrollbar-none" aria-label="方案版本">
                      {versionRecords.map((version, index) => {
                        const selected = index === historyIndex;
                        const comparing = index === compareVersionIndex;
                        return (
                          <div key={version.id} className={`flex flex-shrink-0 items-center gap-1.5 rounded-lg border p-1 transition-colors ${selected ? 'border-tint/50 bg-panel' : comparing ? 'border-amber-400/60 bg-amber-500/10' : 'border-line/80 bg-panel/50 hover:border-edge'}`}>
                            <button
                              type="button"
                              onClick={() => { setHistoryIndex(index); if (compareVersionIndex === index) setCompareVersionIndex(null); }}
                              className="flex items-center gap-2 text-left"
                              title={`切換至 V${index + 1}：${version.title}`}
                            >
                              <img src={history[index]} alt="" className="h-8 w-11 rounded object-cover" />
                              <span className="max-w-24 pr-1">
                                <span className="block text-xs font-bold text-ink">V{index + 1}{version.favorite ? ' ★' : ''}</span>
                                <span className="block truncate text-xs text-muted">{version.title}</span>
                              </span>
                            </button>
                            {!selected && (
                              <button
                                type="button"
                                onClick={() => setCompareVersionIndex(comparing ? null : index)}
                                className={`rounded-md p-1.5 ${comparing ? 'bg-amber-400 text-black' : 'text-muted hover:bg-control hover:text-ink'}`}
                                title={comparing ? '結束並排比較' : `與 V${historyIndex + 1} 並排比較`}
                              >
                                <Columns2 size={12} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Hero Artwork Frame — full height, never compressed when Inspector opens */}
                  <div className="relative flex-1 min-h-0 w-full max-w-7xl 2xl:max-w-[1600px] flex items-center justify-center px-1">
                    <div className="relative rounded-2xl overflow-hidden shadow-floating ring-1 ring-tint/10 max-h-full max-w-full flex items-center justify-center bg-panel group">
                      {compareVersionIndex !== null && compareVersionIndex !== historyIndex ? (
                        <div className="grid max-h-full w-full grid-cols-2 gap-px bg-control">
                          {[
                            { index: historyIndex, label: `目前 V${historyIndex + 1}` },
                            { index: compareVersionIndex, label: `比較 V${compareVersionIndex + 1}` },
                          ].map(item => (
                            <figure key={item.index} className="relative flex min-w-0 items-center justify-center bg-canvas">
                              <img src={history[item.index]} alt={item.label} className="max-h-[calc(100vh-200px)] w-full object-contain" />
                              <figcaption className="absolute left-3 top-3 rounded-full bg-black/75 px-3 py-1 text-xs font-bold text-white backdrop-blur">{item.label}</figcaption>
                            </figure>
                          ))}
                          <button type="button" onClick={() => setCompareVersionIndex(null)} className="absolute bottom-3 right-3 rounded-full bg-black/75 p-1.5 text-white hover:bg-black" title="結束並排比較"><X size={14} /></button>
                        </div>
                      ) : (
                        <>
                          <img
                            src={displayImage}
                            alt="Generated Interior Design"
                            className="w-auto max-w-full max-h-[calc(100vh-185px)] object-contain select-none transition-all duration-300"
                          />
                          <MaskCanvasOverlay
                            active={maskEditMode}
                            brushSizePx={maskBrushSizePx}
                            onBrushSizeChange={setMaskBrushSizePx}
                            onMaskChange={setMaskDataUrl}
                            onClose={() => setMaskEditMode(false)}
                            clearTrigger={maskClearTrigger}
                          />
                        </>
                      )}

                      {isComparing && (
                        <div className="absolute top-4 left-4 bg-black/75 text-white text-xs px-3 py-1.5 rounded-full backdrop-blur-md shadow-lg font-medium pointer-events-none">
                          正在看上一版
                        </div>
                      )}

                      {isEditing && (
                        <div className="absolute inset-0 bg-canvas/80 backdrop-blur-sm flex items-center justify-center z-20 animate-in fade-in duration-300">
                          <div className="text-center space-y-3">
                            <div className="w-12 h-12 mx-auto rounded-full bg-panel border border-edge flex items-center justify-center">
                              <Sparkles className="animate-pulse text-indigo-400 light:text-indigo-900" size={22} />
                            </div>
                            <p className="text-ink text-sm font-medium">正在微調畫面…</p>
                          </div>
                        </div>
                      )}

                      {!maskEditMode && !isEditing && !isComparing && comparisonOptions.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowLightbox('compare')}
                          className={`absolute z-10 inline-flex min-h-10 items-center gap-2 rounded-full bg-black/75 px-3.5 text-sm font-medium text-white shadow-lg ring-1 ring-white/20 backdrop-blur-md hover:bg-black/90 focus-visible:ring-2 ${
                            compareVersionIndex !== null && compareVersionIndex !== historyIndex
                              ? 'bottom-3 left-1/2 -translate-x-1/2'
                              : 'left-2 top-2 sm:left-3 sm:top-3'
                          }`}
                        >
                          <SplitSquareHorizontal size={16} />
                          前後對比
                        </button>
                      )}
                      {!maskEditMode && (
                        <div className="absolute top-2 right-2 flex gap-1.5 sm:top-3 sm:right-3 sm:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity z-10">
                          <button
                            onClick={() => setShowLightbox('single')}
                            className="p-2 bg-black/65 hover:bg-black/85 text-white rounded-xl backdrop-blur-md transition-colors"
                            title="全螢幕檢視"
                          >
                            <Maximize2 size={16} />
                          </button>
                          <button
                            onClick={downloadImage}
                            className="p-2 bg-primary hover:bg-primary-hover text-on-primary rounded-xl shadow-lg transition-colors"
                            title="下載圖片"
                          >
                            <Download size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Minimal Single-Line Metadata Strip (Never expands vertically) */}
                  {currentVersion && (
                    <div className="w-full max-w-7xl 2xl:max-w-[1600px] px-1 flex-shrink-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-panel/65 px-3.5 py-2 text-xs backdrop-blur-md">
                        {/* Left: Editable Version Title + Star */}
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="rounded-md bg-control px-2 py-0.5 text-xs font-bold text-ink">
                            V{displayedVersionIndex + 1}
                          </span>
                          <input
                            value={currentVersion.title}
                            onChange={event => setVersionRecords(prev => prev.map(item => item.id === currentVersion.id ? { ...item, title: event.target.value } : item))}
                            aria-label="方案名稱"
                            className="w-36 sm:w-52 truncate rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[0.8125rem] font-medium text-ink outline-none hover:border-edge focus:border-neutral-500"
                          />
                          <button
                            type="button"
                            onClick={() => setVersionRecords(prev => prev.map(item => item.id === currentVersion.id ? { ...item, favorite: !item.favorite } : item))}
                            className={currentVersion.favorite ? 'text-amber-400 light:text-amber-900' : 'text-subtle hover:text-amber-300 light:hover:text-amber-900'}
                            title={currentVersion.favorite ? '取消收藏' : '收藏此方案'}
                          >
                            <Star size={14} fill={currentVersion.favorite ? 'currentColor' : 'none'} />
                          </button>
                        </div>

                        {/* Right: Compare + Export + Right Inspector Drawer Toggle */}
                        <div className="flex items-center gap-2">
                          {history.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setCompareVersionIndex(compareVersionIndex === null ? (historyIndex > 0 ? historyIndex - 1 : 1) : null)}
                              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-body hover:bg-control hover:text-ink transition-colors"
                            >
                              <Columns2 size={13} />
                              {compareVersionIndex === null ? '比較版本' : '結束比較'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={exportProjectSummary}
                            className="rounded-lg px-2.5 py-1 text-xs text-body hover:bg-control hover:text-ink transition-colors"
                            title="匯出 Markdown 專案摘要"
                          >
                            匯出摘要
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowResultDetails(v => !v)}
                            aria-expanded={showResultDetails}
                            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${
                              showResultDetails
                                ? 'border-indigo-500/60 bg-indigo-500/20 text-ink'
                                : 'border-edge/80 bg-canvas/75 text-ink hover:border-subtle/50 hover:text-ink'
                            }`}
                          >
                            <ClipboardCheck size={13} className="text-emerald-400 light:text-emerald-900" />
                            <span>
                              方案詳情
                              {currentVersion.checklistStatus === 'checking'
                                ? ' · 分析中'
                                : currentVersion.checklist
                                  ? ` · ${currentVersion.checklist.filter(i => i.status === 'warning' || i.status === 'fail').length} 項提醒`
                                  : ''}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Responsive Right Inspector Drawer: side-by-side on xl+ (never squishes artwork), floating overlay on smaller laptops */}
                {showResultDetails && currentVersion && (
                  <>
                    <div
                      className="fixed inset-0 z-20 bg-black/45 backdrop-blur-[1px] xl:hidden"
                      onClick={() => setShowResultDetails(false)}
                      aria-hidden="true"
                    />
                    <aside
                      aria-label="方案詳情與紀錄"
                      className="absolute inset-y-0 right-0 z-30 flex h-full w-[min(340px,92%)] flex-col overflow-hidden rounded-2xl border border-line/90 bg-panel/95 shadow-2xl backdrop-blur-xl xl:static xl:z-auto xl:w-[310px] 2xl:w-[360px] xl:flex-shrink-0"
                    >
                      {/* Drawer Header */}
                      <div className="flex items-center justify-between gap-2 border-b border-line/90 px-4 py-3 flex-shrink-0">
                        <div className="flex items-center gap-1 rounded-xl bg-canvas/90 p-1 border border-line/80">
                          <button
                            type="button"
                            onClick={() => setResultInfoTab('check')}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                              resultInfoTab === 'check' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'
                            }`}
                          >
                            AI 風險提示
                          </button>
                          <button
                            type="button"
                            onClick={() => setResultInfoTab('version')}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                              resultInfoTab === 'version' ? 'bg-primary text-on-primary shadow-sm' : 'text-muted hover:text-ink'
                            }`}
                          >
                            修改紀錄
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowResultDetails(false)}
                          className="rounded-lg p-1.5 text-muted hover:bg-control hover:text-ink transition-colors"
                          aria-label="關閉方案詳情"
                          title="收起面板 (ESC)"
                        >
                          <X size={15} />
                        </button>
                      </div>

                      {/* Drawer Scrollable Body */}
                      <div className="flex-1 overflow-y-auto p-4 space-y-3">
                        <div className="flex items-center justify-between text-xs text-muted">
                          <span>V{displayedVersionIndex + 1} · {sourceLabels[currentVersion.source]}</span>
                          <span>僅供初步討論參考</span>
                        </div>

                        {resultInfoTab === 'check' ? (
                          currentVersion.checklistStatus === 'checking' ? (
                            <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas/70 p-3.5 text-xs text-body">
                              <CircleDashed size={14} className="animate-spin text-indigo-400 light:text-indigo-900 flex-shrink-0" />
                              正在初步辨識動線、比例與濕區風險…
                            </div>
                          ) : currentVersion.checklist ? (
                            <div className="space-y-2.5">
                              {currentVersion.checklist.map(item => {
                                const accent =
                                  item.status === 'pass'
                                    ? 'text-emerald-400 light:text-emerald-900'
                                    : item.status === 'fail'
                                      ? 'text-red-400 light:text-red-900'
                                      : item.status === 'warning'
                                        ? 'text-amber-300 light:text-amber-900'
                                        : 'text-muted';
                                const Icon = item.status === 'pass' ? CheckCircle2 : item.status === 'unknown' ? CircleDashed : AlertTriangle;
                                return (
                                  <div key={item.key} className="rounded-xl border border-line/80 bg-canvas/75 p-3">
                                    <div className={`flex items-center gap-1.5 mb-1 ${accent}`}>
                                      <Icon size={14} className="flex-shrink-0" />
                                      <span className="text-[0.8125rem] font-bold">{item.label}</span>
                                    </div>
                                    <p className="text-xs leading-relaxed text-body">{item.note}</p>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="rounded-xl border border-line bg-canvas/70 p-3.5 text-xs text-muted">
                              尚無 AI 檢查項目。
                            </p>
                          )
                        ) : (
                          <div className="space-y-3">
                            <div className="rounded-xl border border-line/80 bg-canvas/75 p-3.5 space-y-2">
                              <div className="text-xs font-bold text-body">本次變更說明</div>
                              <p className="text-[0.8125rem] leading-relaxed text-ink">{currentVersion.changeReason}</p>
                            </div>
                            {(currentVersion.aiSummary || currentVersion.projectBrief?.summary) && (
                              <div className="rounded-xl border border-line/80 bg-canvas/75 p-3.5 space-y-1.5">
                                <div className="text-xs font-bold text-body">需求摘要</div>
                                <p className="text-xs leading-relaxed text-body">
                                  {currentVersion.aiSummary || currentVersion.projectBrief?.summary}
                                </p>
                              </div>
                            )}
                            <div className="rounded-xl border border-line/80 bg-canvas/75 p-3.5 text-xs text-muted space-y-1.5">
                              <div className="flex justify-between">
                                <span>空間類型</span>
                                <span className="text-ink font-medium">{ROOM_TYPE_LABELS[currentVersion.roomType] || currentVersion.roomType}</span>
                              </div>
                              <div className="flex justify-between">
                                <span>設計風格</span>
                                <span className="text-ink font-medium">{DESIGN_STYLE_LABELS[currentVersion.style] || currentVersion.style}</span>
                              </div>
                              <div className="flex justify-between">
                                <span>建立時間</span>
                                <span className="text-ink tabular-nums">
                                  {new Date(currentVersion.createdAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={exportProjectSummary}
                              className="w-full rounded-xl border border-edge bg-control/80 py-2 text-xs font-bold text-ink hover:bg-control-hover transition-colors"
                            >
                              匯出完整專案摘要 (.md)
                            </button>
                          </div>
                        )}
                      </div>
                    </aside>
                  </>
                )}
             </div>
          ) : (
            <div className={`max-h-full overflow-y-auto py-4 text-center ${isGenerating ? 'max-w-md text-subtle' : 'w-full max-w-4xl px-2'}`}>
                 {isGenerating ? (
                    <div className="mx-auto space-y-6 animate-pulse">
                        <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
                            {/* Orbit wave 1 (Tech blueprint gradient ring) */}
                            <div className="absolute inset-0 rounded-full border border-dashed border-indigo-500/40 animate-[spin_15s_linear_infinite]" />

                            {/* Orbit wave 2 (Golden glowing pointer ring) */}
                            <div className="absolute -inset-1 rounded-full border-2 border-transparent border-t-amber-400/60 border-r-indigo-500/50 animate-[spin_4s_linear_infinite]" />

                            {/* Orbit wave 3 (Reverse dotted ring) */}
                            <div className="absolute inset-3 rounded-full border border-dotted border-purple-400/50 animate-[spin_10s_linear_infinite_reverse]" />

                            {/* Quantum background glow */}
                            <div className="absolute inset-6 rounded-full bg-indigo-600/20 blur-xl animate-pulse" />
                            <div className="absolute inset-2 rounded-full bg-purple-600/10 blur-2xl animate-pulse" />

                            {/* Holosculpt Glass Crystal sphere */}
                            <div className="absolute inset-6 rounded-full bg-canvas/80 border border-line/90 flex flex-col items-center justify-center shadow-[0_0_40px_rgba(99,102,241,0.25)] overflow-hidden group">
                                {/* Aesthetic central paired design icons */}
                                <div className="relative z-10 flex flex-col items-center justify-center gap-1.5 animate-pulse" style={{ animationDuration: '3s' }}>
                                    <Armchair size={24} className="text-amber-400 light:text-amber-900 drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]" strokeWidth={1.8} />
                                    <div className="flex gap-1 items-center">
                                        <Sparkles className="text-indigo-400 light:text-indigo-900 animate-bounce" size={10} />
                                        <span className="text-[7px] text-indigo-300 light:text-indigo-900 font-mono tracking-widest uppercase">AI Core</span>
                                    </div>
                                </div>
                            </div>

                            {/* Orbiting particles */}
                            <div className="absolute -top-1 -right-1 bg-canvas border border-line/80 p-2 rounded-xl shadow-2xl animate-[bounce_2.5s_ease-in-out_infinite] shadow-indigo-500/10">
                                <Sparkles className="text-amber-400 light:text-amber-900 animate-pulse" size={12} />
                            </div>
                            <div className="absolute -bottom-1 -left-1 bg-canvas border border-line/80 p-2 rounded-xl shadow-2xl animate-[bounce_2s_ease-in-out_infinite_reverse] shadow-purple-500/10">
                                <Wand2 className="text-indigo-400 light:text-indigo-900" size={11} />
                            </div>
                        </div>
                        <div className="px-4">
	                             <h3 className="text-xl font-bold text-ink mb-3">正在產生第一版設計圖...</h3>
	                             <p className="text-xs text-muted leading-relaxed font-sans">
	                                 AI 正在參考左側的現況照片、需求與風格；完成後會提供動線、收納和家具比例的初步風險提示。
	                             </p>
                        </div>
                    </div>
                 ) : (
                    <div className="w-full max-w-4xl mx-auto space-y-8 px-2">
                      <div className="mx-auto max-w-2xl text-center">
                        <h3 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">{emptyStateTitle}</h3>
                        <p className="mt-2.5 text-sm leading-relaxed text-muted">
                          {emptyStateDescription}
                        </p>
                        <p className="mt-2 text-xs text-subtle">
                          逛 3D、排家具、算預算都免費免設定 · 需要 AI 風格圖時再開啟即可
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-4 text-left sm:grid-cols-3">
                        <button
                          type="button"
                          onClick={() => void handleLoadSampleApartment()}
                          className="group flex flex-col justify-between rounded-2xl bg-panel p-6 text-left shadow-sm ring-1 ring-sage/50 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:ring-accent"
                        >
                          <div>
                            <div className="mb-4 flex items-center justify-between text-xs text-accent">
                              <Home size={20} strokeWidth={1.7} />
                              <span className="font-medium">推薦體驗</span>
                            </div>
                            <p className="text-[15px] font-semibold text-ink">一鍵體驗示範戶型</p>
                            <p className="mt-2 text-xs leading-relaxed text-muted">
                              立即載入 17.8 坪北歐兩房一廳一廚一衛，直接試玩 360° 家具旋轉與第一人稱漫遊。
                            </p>
                          </div>
                          <span className="mt-5 inline-flex w-fit items-center gap-1 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary transition-colors group-hover:bg-primary-hover">
                            立即開啟 3D 範例 <ChevronRight size={13} />
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={openFloorPlanModel}
                          className="group flex flex-col justify-between rounded-2xl bg-panel p-6 text-left shadow-sm ring-1 ring-line transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:ring-sage"
                        >
                          <div>
                            <div className="mb-4 flex items-center justify-between text-xs text-subtle">
                              <Box size={20} strokeWidth={1.7} className="text-body" />
                              <span>實測配置</span>
                            </div>
                            <p className="text-[15px] font-semibold text-ink">
                              {floorPlanLayout ? '繼續平面圖 3D 配置' : config.floorPlan ? '選擇 3D 設計方式' : '上傳平面圖建 3D'}
                            </p>
                            <p className="mt-2 text-xs leading-relaxed text-muted">
                              自動擷取牆線與門窗、公分級校正比例、擺放寫實家具並匯出空間規格表。
                            </p>
                          </div>
                          <span className="mt-5 inline-flex items-center gap-1 text-xs font-medium text-body transition-colors group-hover:text-ink">
                            前往空間配置 <ChevronRight size={13} />
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSidebarMode('ai');
                            setIsSidebarCollapsed(false);
                          }}
                          className="group flex flex-col justify-between rounded-2xl bg-panel p-6 text-left shadow-sm ring-1 ring-line transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:ring-sage"
                        >
                          <div>
                            <div className="mb-4 flex items-center justify-between text-xs text-subtle">
                              <Sparkles size={20} strokeWidth={1.7} className="text-body" />
                              <span>風格探索</span>
                            </div>
                            <p className="text-[15px] font-semibold text-ink">AI 設計師需求訪談</p>
                            <p className="mt-2 text-xs leading-relaxed text-muted">
                              還沒想好風格？用對話整理家庭成員、收納痛點與預算，自動產出第一版方案圖。
                            </p>
                          </div>
                          <span className="mt-5 inline-flex items-center gap-1 text-xs font-medium text-body transition-colors group-hover:text-ink">
                            開啟 AI 引導 <ChevronRight size={13} />
                          </span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 text-xs">
                        {setupChecklist.map((item) => (
                          <span
                            key={item.label}
                            className={`inline-flex items-center gap-1.5 ${
                              item.done ? 'text-accent' : 'text-subtle'
                            }`}
                          >
                            {item.done ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}
                            {item.label}
                          </span>
                        ))}
                      </div>
                    </div>
                 )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default App;
