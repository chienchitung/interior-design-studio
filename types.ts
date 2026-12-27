export enum DesignStyle {
  MODERN = 'Modern',
  MINIMALIST = 'Minimalist',
  SCANDINAVIAN = 'Scandinavian',
  INDUSTRIAL = 'Industrial',
  MID_CENTURY_MODERN = 'Mid-Century Modern',
  LUXURY = 'Luxury',
  BOHEMIAN = 'Bohemian',
  JAPANDI = 'Japandi',
  COASTAL = 'Coastal'
}

export enum RoomType {
  LIVING_ROOM = 'Living Room',
  BEDROOM = 'Bedroom',
  KITCHEN = 'Kitchen',
  DINING_ROOM = 'Dining Room',
  BATHROOM = 'Bathroom',
  OFFICE = 'Home Office',
  STUDIO = 'Studio Apartment'
}

export const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  [RoomType.LIVING_ROOM]: '客廳 (Living Room)',
  [RoomType.BEDROOM]: '臥室 (Bedroom)',
  [RoomType.KITCHEN]: '廚房 (Kitchen)',
  [RoomType.DINING_ROOM]: '餐廳 (Dining Room)',
  [RoomType.BATHROOM]: '浴室 (Bathroom)',
  [RoomType.OFFICE]: '書房/辦公室 (Home Office)',
  [RoomType.STUDIO]: '單身套房/工作室 (Studio Apartment)'
};

export const DESIGN_STYLE_LABELS: Record<DesignStyle, string> = {
  [DesignStyle.MODERN]: '現代風 (Modern)',
  [DesignStyle.MINIMALIST]: '極簡風 (Minimalist)',
  [DesignStyle.SCANDINAVIAN]: '北歐風 (Scandinavian)',
  [DesignStyle.INDUSTRIAL]: '工業風 (Industrial)',
  [DesignStyle.MID_CENTURY_MODERN]: '中世紀現代風 (Mid-Century)',
  [DesignStyle.LUXURY]: '輕奢風 (Luxury)',
  [DesignStyle.BOHEMIAN]: '波西米亞風 (Bohemian)',
  [DesignStyle.JAPANDI]: '日式侘寂風 (Japandi)',
  [DesignStyle.COASTAL]: '美式海岸風 (Coastal)'
};

export interface DesignConfig {
  style: DesignStyle;
  roomType: RoomType;
  prompt: string;
  floorPlan: File | null;
  realScenes: File[];
  reference3DSnapshot?: File | null;
  spatialLayoutBrief?: string;
}

export interface GeneratedResult {
  imageUrl: string;
  timestamp: number;
}

export interface ProjectBrief {
  household: string;
  area: string;
  budget: string;
  painPoints: string;
  stylePreference: string;
  rejectedElements: string;
  targetRoom: string;
  constructionLimits: string;
  storageNeeds: string;
  lifestyleNotes: string;
  summary: string;
}

export type ChecklistStatus = 'pass' | 'warning' | 'fail' | 'unknown';

export interface DesignChecklistItem {
  key: string;
  label: string;
  status: ChecklistStatus;
  note: string;
}

// Kept with each version in the local IndexedDB snapshot. Object URLs
// are created only when the viewer opens and never stored as references.
export interface ProposalReferences {
  photos: File[];
  plan: File | null;
  snapshot?: Blob | null;
  parentId?: string;
}

export interface DesignVersionRecord {
  references?: ProposalReferences;
  id: string;
  imageUrl: string;
  createdAt: number;
  source: 'manual_generate' | 'ai_generate' | 'import' | 'magic_edit';
  title: string;
  favorite?: boolean;
  prompt: string;
  style: DesignStyle;
  roomType: RoomType;
  changeReason: string;
  aiSummary?: string;
  projectBrief?: ProjectBrief | null;
  checklist?: DesignChecklistItem[];
  checklistStatus?: 'idle' | 'checking' | 'done' | 'error';
}

export interface Point2D {
  x: number;
  y: number;
}

export interface EmptySpaceWall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thicknessCm: number;
  controlPoints?: { x: number; y: number }[];  // cm-space intermediate points for bent/curved walls
  confidence?: number;
  reviewStatus?: 'pending' | 'confirmed';
  pixel?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    thicknessPx: number;
    controlPoints?: { x: number; y: number }[];  // pixel-space intermediate points
  };
}

export interface EmptySpaceOpening {
  id: string;
  type: 'door' | 'window';
  x: number;
  y: number;
  widthCm: number;
  rotation: number;
  hostWallId?: string;
  confidence?: number;
  reviewStatus?: 'pending' | 'confirmed';
  /** Fraction along a glazed opening where offset sliding panels meet, measured from left/top. */
  panelSplit?: number;
  /** A floor-level side pane follows its sliding door height until manually overridden. */
  fixedPanelFor?: string;
  openingStyle?: 'swing' | 'sliding' | 'open';
  // Hinge at the start/end of the opening's rotation axis. The perpendicular
  // side indicates which room the panel swings into.
  swingDirection?: 'left' | 'right' | 'unknown';
  swingSide?: 1 | -1;
  /** Vertical size of the wall cut. Floor-plan scale never changes a measured elevation. */
  heightCm?: number;
  sillHeightCm?: number;
  pixel?: {
    centerX: number;
    centerY: number;
    spanPx: number;
  };
}

export interface EmptySpaceRoom {
  reviewStatus?: 'pending' | 'confirmed';
  id: string;
  name: string;
  polygon: Point2D[];
  type?: RoomType | 'laundry' | 'corridor' | 'storage' | 'unknown';
  areaSqM?: number;
}

export interface EmptySpaceIssue {
  /** A reference line on the uploaded image, never part of wall geometry. */
  referencePx?: Point2D[];
  id: string;
  severity: 'info' | 'warning' | 'error';
  targetType: 'scale' | 'wall' | 'opening' | 'room' | 'model';
  targetId?: string;
  title: string;
  detail: string;
}

export interface DimensionHint {
  lengths: number[];
  ticks: number[];
  y: number;
  axis?: 'horizontal' | 'vertical';
  x?: number;
  unit?: 'cm' | 'mm';
}

export interface EmptySpaceLayout {
  dimensionHint?: DimensionHint;
  source: 'floor_plan';
  imageName: string;
  generatedAt: number;
  locked?: boolean;
  lockedAt?: number;
  scale: {
    cmPerPixel: number;
    confidence: 'estimated' | 'calibrated';
  };
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  sourceImage: {
    widthPx: number;
    heightPx: number;
    drawingBoundsPx: {
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
    };
  };
  walls: EmptySpaceWall[];
  openings: EmptySpaceOpening[];
  rooms: EmptySpaceRoom[];
  issues: EmptySpaceIssue[];
  diagnostics: {
    imageWidth: number;
    imageHeight: number;
    darkPixelRatio: number;
    detectedHorizontalBands: number;
    detectedVerticalBands: number;
    averageWallConfidence: number;
    scaleFromDoors?: boolean;
    assumedLongSideCm?: number;
  };
}

export type FurnitureKind =
  | import("./services/kitchen").KitchenKind
  | 'living_sofa'
  | 'living_sofa_l'
  | 'lounge_chair'
  | 'living_coffee_table'
  | 'living_tv_console'
  | 'bedroom_bed'
  | 'single_bed'
  | 'bedroom_stands'
  | 'vanity_desk'
  | 'dining_set'
  | 'sideboard'
  | 'office_desk'
  | 'wardrobe'
  | 'shoe_cabinet'
  | 'entry_bench'
  | 'bookcase'
  | 'area_rug'
  | 'curtains'
  | 'floor_lamp'
  | 'table_lamp'
  | 'plant'
  | 'plant_monstera'
  | 'wall_art'
  | 'mirror'
  | 'vase'
  | 'diffuser'
  | 'bath_vanity'
  | 'bath_toilet'
  | 'bath_tub'
  | 'shower_screen'
  | 'washer_dryer';

export type EmptyRoomFurnishingKey = FurnitureKind | `${FurnitureKind}#${number}`;
export type FurnitureSize = { width: number; depth: number; height: number };
export type FurnitureSizes = Partial<Record<EmptyRoomFurnishingKey,FurnitureSize & { footprint: EmptySpaceLayout['bounds'] }>>;

export type PlanFurnitureProfile =
  | { kind: 'dining'; topDepthRatio: number }
  | { kind: 'desk'; topDepthRatio: number; seatWidthRatio: number; seatDepthRatio: number; seatOffset: number }
  | { kind: 'media'; screenWidthRatio: number; screenWidthCm: number }
  | { kind: 'coffee'; radiusFraction: number };

export type FurnitureFinishPreset =
  | 'oat_linen'
  | 'sage_boucle'
  | 'warm_taupe'
  | 'terracotta_weave'
  | 'charcoal_weave'
  | 'cognac_leather'
  | 'espresso_leather'
  | 'nordic_oak'
  | 'warm_ash'
  | 'smoked_walnut'
  | 'matte_cream'
  | 'matte_sage'
  | 'matte_graphite';

export type FurnitureSurfaceType = 'fabric' | 'leather' | 'wood' | 'matte';

export interface FloorPlanFurnitureTransform {
  planProfile?: PlanFurnitureProfile;
  originCm?: Point2D;
  dimensions?: Partial<FurnitureSize>;
  sizeLocked?: boolean;
  elevationCm?: number;
  finishPreset?: FurnitureFinishPreset;
  /** Optional custom hex color (e.g. '#5c7085') synced from a Style Proposal image or AI designer request */
  customColorHex?: string;
  /** Optional surface material paired with customColorHex */
  customSurface?: FurnitureSurfaceType;
  planCenterPx?: Point2D;
  /** Fitted position in the same image as the original symbol, for later scale corrections. */
  planAnchorPx?: Point2D;
  offsetXcm: number;
  offsetZcm: number;
  rotationDeg: number;
  scale: number;
}

export type FloorPlanFurnitureTransforms = Partial<Record<EmptyRoomFurnishingKey, FloorPlanFurnitureTransform>>;

export type RoomFurniture = Record<string, {
  items: EmptyRoomFurnishingKey[];
  transforms: FloorPlanFurnitureTransforms;
}>;
