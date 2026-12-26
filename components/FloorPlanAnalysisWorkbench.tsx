import { planReview, reviewStatus, type PendingReviewItem } from '../services/planReview';
import { SlidingAccess } from './SlidingAccess';
import { accessReviews, applyAccess } from '../services/planAccess';
import { doorClearance, openingElevation } from '../services/floorPlanModel';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Ruler, Trash2, ArrowRight, DoorOpen, MousePointer2, X, Plus, GitBranch, ScanLine, CheckCircle2, SlidersHorizontal, LockKeyhole, UnlockKeyhole, ListFilter, BadgeCheck, Undo2, Redo2, Maximize2 } from 'lucide-react';
import { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceRoom, EmptySpaceWall, RoomType, ROOM_TYPE_LABELS } from '../types';

function planDirection(angle: number) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? '右' : '左';
  return dy > 0 ? '下' : '上';
}

type FilterMode = null | 'walls' | 'openings';
type PixelState = { x1: number; y1: number; x2: number; y2: number; controlPoints?: { x: number; y: number }[] };
type WallDrag = {
  wallId: string;
  mode: 'start' | 'end' | 'move' | { type: 'control'; index: number };
  startClientX: number;
  startClientY: number;
  origPx: PixelState;
} | null;
type OpeningDrag = {
  openingId: string;
  startClientX: number;
  startClientY: number;
  origCx: number;
  origCy: number;
} | null;
type WallDrawState = { x1: number; y1: number; x2: number; y2: number } | null;
type RoomDrawState = { x1: number; y1: number; x2: number; y2: number } | null;
type GuideStep = 'scale' | 'room' | 'walls' | 'openings' | 'review';


interface FloorPlanAnalysisWorkbenchProps {
  floorPlan: File;
  wallHeightCm: number;
  layout: EmptySpaceLayout;
  isAnalyzing: boolean;
  isAIDetectingDoors?: boolean;
  onCalibrateScale: (wallId: string, actualLengthCm: number) => void;
  onCalibrateByPixelDistance?: (pixelDistance: number, actualLengthCm: number) => void;
  onRemoveWall: (wallId: string) => void;
  onRemoveOpening?: (openingId: string) => void;
  onClearDetectedOpenings?: () => void;
  onAddOpening?: (opening: Omit<EmptySpaceOpening, 'id'>) => void;
  onAddWall?: (wall: Omit<EmptySpaceWall, 'id'>) => void;
  onUpdateRoom: (id: string, updates: Partial<Pick<EmptySpaceRoom, "name"|"type"|"reviewStatus">>) => void;
  onAddRoom?: (room: Omit<EmptySpaceRoom, 'id'>) => void;
  onRemoveRoom?: (roomId: string) => void;
  defaultRoomType?: RoomType;
  onAIDetectOpenings?: () => Promise<void>;
  onUpdateWall?: (wallId: string, pixel: PixelState) => void;
  onAccessChange?: (layout: EmptySpaceLayout) => void;
  onUpdateOpening?: (openingId: string, updates: Partial<Pick<EmptySpaceOpening, 'type' | 'x' | 'y' | 'hostWallId' | 'rotation' | 'widthCm' | 'openingStyle' | 'swingDirection' | 'swingSide' | 'heightCm' | 'sillHeightCm'>>) => void;
  onReanalyze: () => void;
  onConfirmLayout?: () => void;
  onSetLocked?: (locked: boolean) => void;
  onReviewWall?: (wallId: string) => void;
  onReviewOpening?: (openingId: string) => void;
  onConfirmAllWalls?: () => void;
  onConfirmAllOpenings?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

const getWallLengthCm = (wall: EmptySpaceWall) => Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);

const clusterCoordinates = (values: number[], tolerance = 28) => {
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [];
  sorted.forEach(value => {
    const cluster = clusters[clusters.length - 1];
    if (!cluster || Math.abs(value - cluster.reduce((sum, item) => sum + item, 0) / cluster.length) > tolerance) clusters.push([value]);
    else cluster.push(value);
  });
  return clusters.map(cluster => cluster.reduce((sum, value) => sum + value, 0) / cluster.length);
};

const getBoundaryCoverage = (walls: EmptySpaceWall[], orientation: 'horizontal' | 'vertical', coordinate: number, start: number, end: number) => {
  const intervals = walls.flatMap(wall => {
    const horizontal = Math.abs(wall.x2 - wall.x1) >= Math.abs(wall.y2 - wall.y1);
    if ((orientation === 'horizontal') !== horizontal) return [];
    const wallCoordinate = horizontal ? (wall.y1 + wall.y2) / 2 : (wall.x1 + wall.x2) / 2;
    if (Math.abs(wallCoordinate - coordinate) > 35) return [];
    const wallStart = horizontal ? Math.min(wall.x1, wall.x2) : Math.min(wall.y1, wall.y2);
    const wallEnd = horizontal ? Math.max(wall.x1, wall.x2) : Math.max(wall.y1, wall.y2);
    const clippedStart = Math.max(start, wallStart);
    const clippedEnd = Math.min(end, wallEnd);
    return clippedEnd > clippedStart ? [[clippedStart, clippedEnd] as [number, number]] : [];
  }).sort((a, b) => a[0] - b[0]);
  if (intervals.length === 0) return 0;
  let covered = 0;
  let [currentStart, currentEnd] = intervals[0];
  intervals.slice(1).forEach(([nextStart, nextEnd]) => {
    if (nextStart <= currentEnd + 20) currentEnd = Math.max(currentEnd, nextEnd);
    else { covered += currentEnd - currentStart; currentStart = nextStart; currentEnd = nextEnd; }
  });
  covered += currentEnd - currentStart;
  return covered / Math.max(1, end - start);
};

export const FloorPlanAnalysisWorkbench: React.FC<FloorPlanAnalysisWorkbenchProps> = ({
  floorPlan,
  wallHeightCm,
  layout,
  isAnalyzing,
  isAIDetectingDoors,
  onCalibrateScale,
  onCalibrateByPixelDistance,
  onRemoveWall,
  onRemoveOpening,
  onClearDetectedOpenings,
  onAddOpening,
  onAddWall,
  onUpdateRoom,
  onAddRoom,
  onRemoveRoom,
  defaultRoomType = RoomType.LIVING_ROOM,
  onAIDetectOpenings,
  onUpdateWall,
  onAccessChange,
  onUpdateOpening,
  onReanalyze,
  onConfirmLayout,
  onSetLocked,
  onReviewWall,
  onReviewOpening,
  onConfirmAllWalls,
  onConfirmAllOpenings,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) => {
  const [imageUrl, setImageUrl] = useState('');
  const [selectedWallId, setSelectedWallId] = useState(layout.walls[0]?.id ?? '');
  const [selectedOpeningId, setSelectedOpeningId] = useState('');
  const [knownLengthCm, setKnownLengthCm] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [filterMode, setFilterMode] = useState<FilterMode>(null);
  // dragRef / livePixelRef are synchronous refs so event handlers read the latest value
  // without waiting for a React re-render (avoids stale-closure drag bug).
  const dragRef = useRef<WallDrag>(null);
  const livePixelRef = useRef<PixelState | null>(null);
  const [dragState, setDragState] = useState<WallDrag>(null);   // for cursor class + getWallPx
  const [livePixel, setLivePixel] = useState<PixelState | null>(null);  // for visual feedback

  // Same synchronous-ref pattern as wall dragging, applied to opening (door) markers so an
  // already-placed/detected opening can be freely repositioned, not just added or deleted.
  const openingDragRef = useRef<OpeningDrag>(null);
  const liveOpeningPosRef = useRef<{ x: number; y: number } | null>(null);
  const [openingDragState, setOpeningDragState] = useState<OpeningDrag>(null);
  const [liveOpeningPos, setLiveOpeningPos] = useState<{ x: number; y: number } | null>(null);

  const [addMode, setAddMode] = useState(false);
  const [svgScale, setSvgScale] = useState(1);
  const [pendingPx, setPendingPx] = useState<{ x: number; y: number } | null>(null);
  const [pendingWidth, setPendingWidth] = useState('90');
  const [pendingOrientation, setPendingOrientation] = useState<'H' | 'V'>('H');
  const [pendingOpeningType, setPendingOpeningType] = useState<'door' | 'window'>('door');

  // Draw-a-new-wall mode: mousedown-drag-mouseup on the canvas, auto-snapped to the
  // dominant axis so a manually added wall stays orthogonal like the rest of the plan.
  const [addWallMode, setAddWallMode] = useState(false);
  const wallDrawRef = useRef<WallDrawState>(null);
  const [wallDrawPreview, setWallDrawPreview] = useState<WallDrawState>(null);
  const [roomDrawMode, setRoomDrawMode] = useState(false);
  const [roomDrawShape, setRoomDrawShape] = useState<'rectangle' | 'polygon'>('rectangle');
  const roomDrawRef = useRef<RoomDrawState>(null);
  const [roomDrawPreview, setRoomDrawPreview] = useState<RoomDrawState>(null);
  const [roomPolygonPoints, setRoomPolygonPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [roomDraftType, setRoomDraftType] = useState<RoomType>(defaultRoomType);
  const [roomDraftName, setRoomDraftName] = useState(ROOM_TYPE_LABELS[defaultRoomType].split(' ')[0]);
  const [selectedRoomSuggestionIndex, setSelectedRoomSuggestionIndex] = useState<number | null>(null);
  const [focusRoom,setFocusRoom] = useState('');
  const pendingRooms = layout.rooms.filter(room=>room.reviewStatus==='pending').length;
  const [guideStep, setGuideStep] = useState<GuideStep>(() =>
    layout.issues.some(i=>i.referencePx) ? 'walls' : layout.scale.confidence !== 'calibrated' ? 'scale' : !layout.rooms.length || pendingRooms ? 'room' : 'walls'
  );
  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const [showPendingOnly, setShowPendingOnly] = useState(false);
  const [calibrationPointMode, setCalibrationPointMode] = useState(false);
  const [calibrationPoints, setCalibrationPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [autoFocusSelection, setAutoFocusSelection] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(floorPlan);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [floorPlan]);

  useEffect(() => {
    if (selectedWallId !== '' && !layout.walls.some(w => w.id === selectedWallId)) {
      setSelectedWallId(layout.walls[0]?.id ?? '');
    }
  }, [layout.walls, selectedWallId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingField = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (!isEditingField && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo?.();
        else onUndo?.();
        return;
      }
      if (e.key !== 'Escape') return;
      if (pendingPx) { setPendingPx(null); return; }
      if (addMode) { setAddMode(false); return; }
      if (addWallMode) { setAddWallMode(false); return; }
      if (roomDrawMode) { setRoomDrawMode(false); setRoomPolygonPoints([]); return; }
      if (filterMode) setFilterMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addMode, addWallMode, roomDrawMode, pendingPx, filterMode, onRedo, onUndo]);

  const selectedWall = useMemo(() => layout.walls.find(w => w.id === selectedWallId) ?? null, [layout.walls, selectedWallId]);
  const access = useMemo(() => accessReviews(layout), [layout]);
  const selectedOpening = useMemo(() => layout.openings.find(op => op.id === selectedOpeningId) ?? null, [layout.openings, selectedOpeningId]);
  const elevation = selectedOpening && openingElevation(selectedOpening, wallHeightCm, layout.openings);
  const passage = useMemo(() => selectedOpening?.type === 'door'
    ? doorClearance(layout, selectedOpening, wallHeightCm) : null, [layout, selectedOpening, wallHeightCm]);
  const selectedWallLength = selectedWall ? getWallLengthCm(selectedWall) : 0;
  const actualLength = Number(knownLengthCm);
  const canCalibrate = Boolean(selectedWall && Number.isFinite(actualLength) && actualLength > 0);
  const calibrationPixelDistance = calibrationPoints.length === 2
    ? Math.hypot(calibrationPoints[1].x - calibrationPoints[0].x, calibrationPoints[1].y - calibrationPoints[0].y)
    : 0;
  const canCalibratePoints = Boolean(onCalibrateByPixelDistance && calibrationPixelDistance > 2 && Number.isFinite(actualLength) && actualLength > 0);
  const drawingWidth = Math.max(1, layout.sourceImage.widthPx);
  const drawingHeight = Math.max(1, layout.sourceImage.heightPx);
  const roomSuggestions = useMemo(() => {
    const axisWalls = layout.walls.filter(wall => {
      const dx = Math.abs(wall.x2 - wall.x1);
      const dy = Math.abs(wall.y2 - wall.y1);
      return Math.max(dx, dy) >= 120 && Math.min(dx, dy) <= Math.max(dx, dy) * 0.18;
    });
    const xCoordinates = clusterCoordinates(axisWalls.flatMap(wall => [wall.x1, wall.x2]));
    const yCoordinates = clusterCoordinates(axisWalls.flatMap(wall => [wall.y1, wall.y2]));
    const suggestions: Array<{ polygon: Array<{ x: number; y: number }>; areaSqM: number }> = [];
    for (let xi = 0; xi < xCoordinates.length - 1; xi += 1) {
      for (let xj = xi + 1; xj < Math.min(xCoordinates.length, xi + 6); xj += 1) {
        for (let yi = 0; yi < yCoordinates.length - 1; yi += 1) {
          for (let yj = yi + 1; yj < Math.min(yCoordinates.length, yi + 6); yj += 1) {
        const minX = xCoordinates[xi], maxX = xCoordinates[xj];
        const minY = yCoordinates[yi], maxY = yCoordinates[yj];
        const width = maxX - minX, height = maxY - minY;
        const areaSqM = width * height / 10000;
        if (width < 150 || height < 150 || areaSqM < 3 || areaSqM > 80) continue;
        const coverage = [
          getBoundaryCoverage(axisWalls, 'horizontal', minY, minX, maxX),
          getBoundaryCoverage(axisWalls, 'horizontal', maxY, minX, maxX),
          getBoundaryCoverage(axisWalls, 'vertical', minX, minY, maxY),
          getBoundaryCoverage(axisWalls, 'vertical', maxX, minY, maxY),
        ];
        if (coverage.every(value => value >= 0.48)) suggestions.push({
          polygon: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }],
          areaSqM,
        });
          }
        }
      }
    }
    const uniqueSuggestions = [...new Map(suggestions.map(suggestion => {
      const signature = suggestion.polygon.map(point => `${Math.round(point.x / 10)}:${Math.round(point.y / 10)}`).join('|');
      return [signature, suggestion] as const;
    })).values()];
    return uniqueSuggestions.sort((a, b) => a.areaSqM - b.areaSqM).slice(0, 6);
  }, [layout.walls]);
  const isLocked = Boolean(layout.locked);
  const [fullReview, setFullReview] = useState(false);
  const checklist = useMemo(() => planReview(layout), [layout]);
  const totalPendingCount = checklist.all.length;
  const pendingReviewItems = fullReview ? checklist.all : checklist.priority;
  const pendingWallCount = checklist.all.filter(item => item.type === 'wall').length;
  const pendingOpeningCount = totalPendingCount - pendingWallCount;
  const visibleWallCount = pendingReviewItems.filter(item => item.type === 'wall').length;
  const activePendingIndex = pendingReviewItems.findIndex(item =>
    (item.type === 'wall' && item.id === selectedWallId)
    || (item.type === 'opening' && item.id === selectedOpeningId),
  );
  const activePendingItem = activePendingIndex >= 0 ? pendingReviewItems[activePendingIndex] : null;

  const selectPendingItem = (item: PendingReviewItem) => {
    setAutoFocusSelection(true);
    setShowPendingOnly(true);
    setFilterMode(item.type === 'wall' ? 'walls' : 'openings');
    setGuideStep(item.type === 'wall' ? 'walls' : 'openings');
    if (item.type === 'wall') {
      setSelectedWallId(item.id);
      setSelectedOpeningId('');
    } else {
      setSelectedOpeningId(item.id);
      setSelectedWallId('');
    }
  };

  const startSequentialReview = () => {
    const target = activePendingItem ?? pendingReviewItems[0];
    if (target) selectPendingItem(target);
  };

  const movePendingSelection = (offset: number) => {
    if (pendingReviewItems.length === 0) return;
    const current = activePendingIndex >= 0 ? activePendingIndex : 0;
    const targetIndex = Math.max(0, Math.min(pendingReviewItems.length - 1, current + offset));
    selectPendingItem(pendingReviewItems[targetIndex]);
  };

  const advanceAfterReview = (type: PendingReviewItem['type'], id: string) => {
    const current = pendingReviewItems.findIndex(item => item.type === type && item.id === id);
    const remaining = pendingReviewItems.filter(item => !(item.type === type && item.id === id));
    const next = remaining[Math.min(Math.max(0, current), Math.max(0, remaining.length - 1))];
    if (next) selectPendingItem(next);
    else {
      setSelectedWallId('');
      setSelectedOpeningId('');
      setFilterMode(null);
      setShowPendingOnly(false);
      setGuideStep('review');
    }
  };

  const handleIssueSelection = (issue: EmptySpaceLayout['issues'][number]) => {
    if (issue.targetType === 'wall') {
      setGuideStep('walls');
      if (issue.referencePx) {
        setAutoFocusSelection(false);
        setShowAdvancedTools(true);
        setFilterMode(null);
      }
      setSelectedWallId(issue.targetId ?? '');
      setSelectedOpeningId('');
      return;
    }
    if (issue.targetType === 'opening' && issue.targetId) {
      setGuideStep('openings');
      setSelectedOpeningId(issue.targetId);
      setSelectedWallId('');
      return;
    }
    if (issue.targetType === 'scale') setGuideStep('scale');
    if (issue.targetType === 'room') setGuideStep('room');
  };

  const visibleIssues = layout.issues.filter(issue => {
    if (guideStep === 'scale') return issue.targetType === 'scale' || issue.targetType === 'model';
    if (guideStep === 'room') return issue.targetType === 'room';
    if (guideStep === 'walls') return issue.targetType === 'wall' || issue.targetType === 'model';
    if (guideStep === 'openings') return issue.targetType === 'opening';
    return false;
  });
  const completionBlockers = [
    layout.scale.confidence !== 'calibrated' ? '比例尚未校正' : null,
    layout.rooms.length === 0 ? '尚未確認房間範圍' : pendingRooms ? `還有 ${pendingRooms} 個區域待核對` : null,
    totalPendingCount > 0 ? `還有 ${totalPendingCount} 項牆線或門窗待確認` : null,
    layout.issues.some(issue => issue.severity === 'error') ? '仍有解析錯誤需要處理' : null,
  ].filter((item): item is string => Boolean(item));
  const canLockLayout = completionBlockers.length === 0;

  const focusedViewBox = useMemo(() => {
    if (!autoFocusSelection) return `0 0 ${drawingWidth} ${drawingHeight}`;
    let minX = 0, minY = 0, maxX = drawingWidth, maxY = drawingHeight;
    if (selectedWall?.pixel) {
      const points = [
        { x: selectedWall.pixel.x1, y: selectedWall.pixel.y1 },
        { x: selectedWall.pixel.x2, y: selectedWall.pixel.y2 },
        ...(selectedWall.pixel.controlPoints ?? []),
      ];
      minX = Math.min(...points.map(point => point.x));
      minY = Math.min(...points.map(point => point.y));
      maxX = Math.max(...points.map(point => point.x));
      maxY = Math.max(...points.map(point => point.y));
    } else if (selectedOpening) {
      const { drawingBoundsPx } = layout.sourceImage;
      const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2 + selectedOpening.x / layout.scale.cmPerPixel;
      const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2 + selectedOpening.y / layout.scale.cmPerPixel;
      const half = Math.max(50, (selectedOpening.widthCm / layout.scale.cmPerPixel) * 0.6);
      minX = cx - half; minY = cy - half; maxX = cx + half; maxY = cy + half;
    } else {
      return `0 0 ${drawingWidth} ${drawingHeight}`;
    }
    const contentWidth = Math.max(80, maxX - minX);
    const contentHeight = Math.max(80, maxY - minY);
    const pad = Math.max(45, Math.max(contentWidth, contentHeight) * 0.55);
    const x = Math.max(0, minX - pad);
    const y = Math.max(0, minY - pad);
    const width = Math.min(drawingWidth - x, contentWidth + pad * 2);
    const height = Math.min(drawingHeight - y, contentHeight + pad * 2);
    return `${x} ${y} ${Math.max(1, width)} ${Math.max(1, height)}`;
  }, [autoFocusSelection, drawingHeight, drawingWidth, layout.scale.cmPerPixel, layout.sourceImage, selectedOpening, selectedWall]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const update = () => setSvgScale(svg.getScreenCTM()?.a || 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [focusedViewBox]);


  const openingPixels = useMemo(() => {
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    return layout.openings.filter(op => !showPendingOnly || reviewStatus(op) === 'pending').map(op => {
      const px = cx + op.x / cpp;
      const py = cy + op.y / cpp;
      const hw = (op.widthCm / 2) / cpp;
      const isH = Math.abs(op.rotation) < 0.1;
      return {
        id: op.id,
        cx: px, cy: py,
        x1: isH ? px - hw : px, y1: isH ? py : py - hw,
        x2: isH ? px + hw : px, y2: isH ? py : py + hw,
        hitW: Math.min(30, Math.max(16, 15 / svgScale)),
      };
    });
  }, [layout.openings, layout.sourceImage, layout.scale.cmPerPixel, showPendingOnly, svgScale]);

  // Wall visual: one colour (cyan) for all walls; yellow when selected; dim when in opening mode
  const getWallStyle = (wall: EmptySpaceWall) => {
    const selected = wall.id === selectedWallId;
    const pending = reviewStatus(wall) === 'pending';
    const baseSw = Math.max(3, Math.min(12, wall.pixel?.thicknessPx ?? 4));
    if (selected) return { stroke: '#facc15', opacity: 0.97, sw: baseSw + 1 };
    if (filterMode === 'openings') return { stroke: '#22d3ee', opacity: 0.18, sw: baseSw };
    if (pending) return { stroke: '#fb923c', opacity: 0.9, sw: baseSw };
    return { stroke: '#22d3ee', opacity: filterMode === 'walls' ? 0.92 : 0.65, sw: baseSw };
  };

  // Opening visual: green when normal; orange when selected; dim in wall mode
  const getOpeningStyle = (opId: string) => {
    const selected = opId === selectedOpeningId;
    const opening = layout.openings.find(item => item.id === opId);
    const pending = opening ? reviewStatus(opening) === 'pending' : false;
    if (selected) return { color: '#f97316', opacity: 1.0, dashed: false };
    if (filterMode === 'walls') return { color: '#4ade80', opacity: 0.18, dashed: true };
    return { color: opening?.type === 'window' ? '#0284c7' : '#15803d', opacity: 1, dashed: pending };
  };

  const toggleFilter = (mode: Exclude<FilterMode, null>) =>
    setFilterMode(prev => (prev === mode ? null : mode));

  // Build the pixel state for a wall (includes live drag overrides).
  // Uses livePixel (React state) so the visual re-renders when it changes.
  const getWallPx = (wall: EmptySpaceWall): PixelState =>
    (dragState?.wallId === wall.id && livePixel) ? livePixel
    : (dragRef.current?.wallId === wall.id && livePixelRef.current) ? livePixelRef.current
    : (wall.pixel ?? { x1: 0, y1: 0, x2: 0, y2: 0, thicknessPx: 4 });

  const getOrigPx = (wall: EmptySpaceWall): PixelState => ({
    ...(wall.pixel ?? { x1: 0, y1: 0, x2: 0, y2: 0, thicknessPx: 4 }),
    controlPoints: wall.pixel?.controlPoints ? [...wall.pixel.controlPoints] : undefined,
  });

  // While dragging a wall endpoint, snap it onto another wall's corner or line so the two
  // visibly connect (no gap) — otherwise the 3D preview shows disjointed walls at what should
  // be a shared corner or T-junction.
  const getEndpointSnapTarget = (excludeWallId: string, x: number, y: number): { x: number; y: number } | null => {
    const tolerancePx = Math.max(10, Math.min(34, 36 / Math.max(0.1, layout.scale.cmPerPixel)));
    let best: { x: number; y: number; dist: number } | null = null;

    for (const wall of layout.walls) {
      if (wall.id === excludeWallId || !wall.pixel) continue;
      const px = wall.pixel;

      for (const c of [{ x: px.x1, y: px.y1 }, { x: px.x2, y: px.y2 }]) {
        const dist = Math.hypot(c.x - x, c.y - y);
        if (dist <= tolerancePx && (!best || dist < best.dist)) best = { x: c.x, y: c.y, dist };
      }

      const dx = px.x2 - px.x1, dy = px.y2 - px.y1;
      const len2 = dx * dx + dy * dy;
      if (len2 < 1) continue;
      const t = Math.max(0, Math.min(1, ((x - px.x1) * dx + (y - px.y1) * dy) / len2));
      const projX = px.x1 + t * dx, projY = px.y1 + t * dy;
      const distToLine = Math.hypot(projX - x, projY - y);
      if (distToLine <= tolerancePx && (!best || distToLine < best.dist)) best = { x: projX, y: projY, dist: distToLine };
    }

    return best ? { x: best.x, y: best.y } : null;
  };

  // Attach drag listeners to document so fast mouse movements outside the SVG don't drop the drag.
  // mode 'move' (mousedown directly on the wall body, no prior selection needed) also doubles as
  // a plain select-click when there's negligible movement, so it doesn't fight the old click-to-select.
  const startDrag = (drag: WallDrag) => {
    dragRef.current = drag;
    livePixelRef.current = drag!.origPx;
    setDragState(drag);
    setLivePixel(drag!.origPx);
    let moved = false;

    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d || !svgRef.current) return;
      const ctm = svgRef.current.getScreenCTM();
      if (!ctm) return;
      const dx = (e.clientX - d.startClientX) / ctm.a;
      const dy = (e.clientY - d.startClientY) / ctm.d;
      if (Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY) > 3) moved = true;
      const { origPx, mode } = d;
      let next: PixelState;
      if (mode === 'start') {
        const rawX = origPx.x1 + dx, rawY = origPx.y1 + dy;
        const snap = getEndpointSnapTarget(d.wallId, rawX, rawY);
        next = { ...origPx, x1: snap?.x ?? rawX, y1: snap?.y ?? rawY };
      } else if (mode === 'end') {
        const rawX = origPx.x2 + dx, rawY = origPx.y2 + dy;
        const snap = getEndpointSnapTarget(d.wallId, rawX, rawY);
        next = { ...origPx, x2: snap?.x ?? rawX, y2: snap?.y ?? rawY };
      } else if (mode === 'move') {
        next = {
          x1: origPx.x1 + dx, y1: origPx.y1 + dy,
          x2: origPx.x2 + dx, y2: origPx.y2 + dy,
          controlPoints: origPx.controlPoints?.map(cp => ({ x: cp.x + dx, y: cp.y + dy })),
        };
      } else {
        const cps = [...(origPx.controlPoints ?? [])];
        cps[mode.index] = { x: cps[mode.index].x + dx, y: cps[mode.index].y + dy };
        next = { ...origPx, controlPoints: cps };
      }
      livePixelRef.current = next;
      setLivePixel(next);
    };

    const onUp = () => {
      const d = dragRef.current;
      const live = livePixelRef.current;
      dragRef.current = null;
      livePixelRef.current = null;
      setDragState(null);
      setLivePixel(null);
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);

      if (!d) return;
      if (d.mode === 'move' && !moved) {
        // Negligible movement on a whole-wall grab — treat it as the old plain select click.
        setSelectedWallId(d.wallId);
        setSelectedOpeningId('');
        return;
      }
      if (live && onUpdateWall) onUpdateWall(d.wallId, live);
    };

    document.body.style.cursor = 'grabbing';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // Build the live centre point for an opening marker (drag override, else its stored position).
  const getOpeningPx = (op: { id: string; cx: number; cy: number }): { x: number; y: number } =>
    (openingDragState?.openingId === op.id && liveOpeningPos) ? liveOpeningPos
    : (openingDragRef.current?.openingId === op.id && liveOpeningPosRef.current) ? liveOpeningPosRef.current
    : { x: op.cx, y: op.cy };

  // Free-drag an already-placed/detected opening to a new spot. Unlike the "add opening" flow,
  // this never force-snaps the dropped position — the user is looking at the image and placing
  // it exactly where they want. We only use proximity to a wall, after the drop, to refresh
  // hostWallId/rotation so the 3D cutout still integrates into the correct wall.
  const startOpeningDrag = (e: React.MouseEvent, opening: { id: string; cx: number; cy: number }) => {
    if (isLocked) return;
    e.stopPropagation(); e.preventDefault();
    const drag: OpeningDrag = { openingId: opening.id, startClientX: e.clientX, startClientY: e.clientY, origCx: opening.cx, origCy: opening.cy };
    openingDragRef.current = drag;
    liveOpeningPosRef.current = { x: opening.cx, y: opening.cy };
    setOpeningDragState(drag);
    setLiveOpeningPos({ x: opening.cx, y: opening.cy });

    let moved = false;

    const onMove = (ev: MouseEvent) => {
      const d = openingDragRef.current;
      if (!d || !svgRef.current) return;
      const ctm = svgRef.current.getScreenCTM();
      if (!ctm) return;
      const dx = (ev.clientX - d.startClientX) / ctm.a;
      const dy = (ev.clientY - d.startClientY) / ctm.d;
      if (Math.hypot(dx, dy) > 3) moved = true;
      const next = { x: d.origCx + dx, y: d.origCy + dy };
      liveOpeningPosRef.current = next;
      setLiveOpeningPos(next);
    };

    const onUp = () => {
      const d = openingDragRef.current;
      const live = liveOpeningPosRef.current;
      openingDragRef.current = null;
      liveOpeningPosRef.current = null;
      setOpeningDragState(null);
      setLiveOpeningPos(null);
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (!d || !live) return;

      if (!moved) {
        // Negligible movement — treat as a plain select click, same as before drag support existed.
        setSelectedOpeningId(prev => (prev === d.openingId ? '' : d.openingId));
        setSelectedWallId('');
        return;
      }

      if (!onUpdateOpening) return;
      const { drawingBoundsPx } = layout.sourceImage;
      const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
      const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
      const cpp = layout.scale.cmPerPixel;
      const existing = layout.openings.find(o => o.id === d.openingId);
      const preferredOrientation: 'H' | 'V' = existing && Math.abs(existing.rotation) < 0.55 ? 'H' : 'V';
      const nearest = getNearestWallProjection(live.x, live.y, preferredOrientation);
      onUpdateOpening(d.openingId, {
        x: (live.x - cx) * cpp,
        y: (live.y - cy) * cpp,
        hostWallId: nearest?.wall.id,
        rotation: nearest ? (nearest.orientation === 'V' ? Math.PI / 2 : 0) : (existing?.rotation ?? 0),
      });
    };

    document.body.style.cursor = 'grabbing';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const handleEndpointMouseDown = (e: React.MouseEvent, wallId: string, endpoint: 'start' | 'end') => {
    e.stopPropagation(); e.preventDefault();
    const wall = layout.walls.find(w => w.id === wallId);
    if (!wall?.pixel) return;
    startDrag({ wallId, mode: endpoint, startClientX: e.clientX, startClientY: e.clientY, origPx: getOrigPx(wall) });
  };

  const handleControlPointMouseDown = (e: React.MouseEvent, wallId: string, index: number) => {
    e.stopPropagation(); e.preventDefault();
    const wall = layout.walls.find(w => w.id === wallId);
    if (!wall?.pixel) return;
    startDrag({ wallId, mode: { type: 'control', index }, startClientX: e.clientX, startClientY: e.clientY, origPx: getOrigPx(wall) });
  };

  // Grabbing the wall body itself (not just its endpoints) moves the whole wall in parallel.
  // Falls back to plain select if there's no pixel data / no update handler to drag with.
  const handleWallMouseDown = (e: React.MouseEvent, wall: EmptySpaceWall) => {
    if (isLocked || addMode || addWallMode || roomDrawMode) return;
    e.stopPropagation();
    if (!wall.pixel || !onUpdateWall) {
      setSelectedWallId(wall.id);
      setSelectedOpeningId('');
      return;
    }
    startDrag({ wallId: wall.id, mode: 'move', startClientX: e.clientX, startClientY: e.clientY, origPx: getOrigPx(wall) });
  };

  // Draw a brand-new wall from scratch: mousedown sets the start point, drag defines the end
  // point (auto-snapped to horizontal/vertical), mouseup commits it via onAddWall.
  const handleWallDrawMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (isLocked || calibrationPointMode) return;
    if (roomDrawMode && roomDrawShape === 'rectangle') {
      const svg = e.currentTarget;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const point = svg.createSVGPoint();
      point.x = e.clientX; point.y = e.clientY;
      const start = point.matrixTransform(ctm.inverse());
      const initial: RoomDrawState = { x1: start.x, y1: start.y, x2: start.x, y2: start.y };
      roomDrawRef.current = initial;
      setRoomDrawPreview(initial);

      const onMove = (event: MouseEvent) => {
        if (!roomDrawRef.current || !svgRef.current) return;
        const nextCtm = svgRef.current.getScreenCTM();
        if (!nextCtm) return;
        const nextPoint = svgRef.current.createSVGPoint();
        nextPoint.x = event.clientX; nextPoint.y = event.clientY;
        const current = nextPoint.matrixTransform(nextCtm.inverse());
        const next = { ...roomDrawRef.current, x2: current.x, y2: current.y };
        roomDrawRef.current = next;
        setRoomDrawPreview(next);
      };
      const onUp = () => {
        const draft = roomDrawRef.current;
        roomDrawRef.current = null;
        setRoomDrawPreview(null);
        document.body.style.cursor = '';
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if (!draft || !onAddRoom) return;
        const minX = Math.min(draft.x1, draft.x2), maxX = Math.max(draft.x1, draft.x2);
        const minY = Math.min(draft.y1, draft.y2), maxY = Math.max(draft.y1, draft.y2);
        if (maxX - minX < 24 || maxY - minY < 24) return;
        const { drawingBoundsPx } = layout.sourceImage;
        const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
        const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
        const cpp = layout.scale.cmPerPixel;
        const toCm = (x: number, y: number) => ({ x: (x - cx) * cpp, y: (y - cy) * cpp });
        const widthCm = (maxX - minX) * cpp;
        const heightCm = (maxY - minY) * cpp;
        onAddRoom({
          name: roomDraftName.trim() || ROOM_TYPE_LABELS[roomDraftType].split(' ')[0],
          type: roomDraftType,
          polygon: [toCm(minX, minY), toCm(maxX, minY), toCm(maxX, maxY), toCm(minX, maxY)],
          areaSqM: widthCm * heightCm / 10000,
        });
        setRoomDrawMode(false);
      };
      document.body.style.cursor = 'crosshair';
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      return;
    }
    if (roomDrawMode) return;
    if (!addWallMode) return;
    const svg = e.currentTarget;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const start = pt.matrixTransform(ctm.inverse());
    const initial: WallDrawState = { x1: start.x, y1: start.y, x2: start.x, y2: start.y };
    wallDrawRef.current = initial;
    setWallDrawPreview(initial);

    const onMove = (ev: MouseEvent) => {
      const s = wallDrawRef.current;
      if (!s || !svgRef.current) return;
      const ctm2 = svgRef.current.getScreenCTM();
      if (!ctm2) return;
      const p = svgRef.current.createSVGPoint();
      p.x = ev.clientX; p.y = ev.clientY;
      const cur = p.matrixTransform(ctm2.inverse());
      const dx = cur.x - s.x1;
      const dy = cur.y - s.y1;
      // Snap to whichever axis has more movement so manually drawn walls stay orthogonal.
      const next: WallDrawState = Math.abs(dx) >= Math.abs(dy)
        ? { x1: s.x1, y1: s.y1, x2: cur.x, y2: s.y1 }
        : { x1: s.x1, y1: s.y1, x2: s.x1, y2: cur.y };
      wallDrawRef.current = next;
      setWallDrawPreview(next);
    };

    const onUp = () => {
      const s = wallDrawRef.current;
      wallDrawRef.current = null;
      setWallDrawPreview(null);
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (!s || !onAddWall) return;

      const lengthPx = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      if (lengthPx < 12) return; // negligible drag — likely an accidental click, ignore

      const { drawingBoundsPx } = layout.sourceImage;
      const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
      const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
      const cpp = layout.scale.cmPerPixel;
      const thicknessCm = layout.walls.length > 0
        ? layout.walls.reduce((sum, w) => sum + w.thicknessCm, 0) / layout.walls.length
        : 10;

      onAddWall({
        x1: (s.x1 - cx) * cpp, y1: (s.y1 - cy) * cpp,
        x2: (s.x2 - cx) * cpp, y2: (s.y2 - cy) * cpp,
        thicknessCm,
        confidence: 1,
        pixel: { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, thicknessPx: thicknessCm / cpp },
      });
    };

    document.body.style.cursor = 'crosshair';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // Add a bend point at the midpoint of the selected wall
  const handleAddControlPoint = () => {
    if (!selectedWall?.pixel || !onUpdateWall) return;
    const px = getWallPx(selectedWall);
    const cps = px.controlPoints ?? [];
    const midX = (px.x1 + px.x2) / 2;
    const midY = (px.y1 + px.y2) / 2;
    // Insert at center of the polyline
    const insertAt = Math.floor(cps.length / 2);
    const newCps = [...cps.slice(0, insertAt), { x: midX, y: midY }, ...cps.slice(insertAt)];
    onUpdateWall(selectedWall.id, { ...px, controlPoints: newCps });
  };

  const handleRemoveControlPoints = () => {
    if (!selectedWall?.pixel || !onUpdateWall) return;
    const px = getWallPx(selectedWall);
    onUpdateWall(selectedWall.id, { ...px, controlPoints: undefined });
  };

  // Build SVG path for a wall (with or without control points)
  const getWallSvgPath = (px: PixelState): string | null => {
    const { x1, y1, x2, y2, controlPoints: cps } = px;
    if (!cps || cps.length === 0) return null;
    if (cps.length === 1) return `M ${x1} ${y1} Q ${cps[0].x} ${cps[0].y} ${x2} ${y2}`;
    return `M ${x1} ${y1} ${cps.map(p => `L ${p.x} ${p.y}`).join(' ')} L ${x2} ${y2}`;
  };

  const detectNearestOrientation = (pixelX: number, pixelY: number): 'H' | 'V' => {
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    const clickX = (pixelX - cx) * cpp;
    const clickY = (pixelY - cy) * cpp;
    let minH = Infinity, minV = Infinity;
    for (const wall of layout.walls) {
      const isH = Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);
      const xMin = Math.min(wall.x1, wall.x2), xMax = Math.max(wall.x1, wall.x2);
      const yMin = Math.min(wall.y1, wall.y2), yMax = Math.max(wall.y1, wall.y2);
      if (isH && clickX >= xMin - 50 && clickX <= xMax + 50) minH = Math.min(minH, Math.abs(clickY - wall.y1));
      if (!isH && clickY >= yMin - 50 && clickY <= yMax + 50) minV = Math.min(minV, Math.abs(clickX - wall.x1));
    }
    return minH <= minV ? 'H' : 'V';
  };

  const getNearestWallProjection = (pixelX: number, pixelY: number, preferredOrientation: 'H' | 'V') => {
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    const maxAttachDistancePx = Math.max(14, Math.min(42, 46 / Math.max(0.1, cpp)));

    let best: {
      wall: EmptySpaceWall;
      x: number;
      y: number;
      pxX: number;
      pxY: number;
      distancePx: number;
      orientation: 'H' | 'V';
      score: number;
    } | null = null;

    for (const wall of layout.walls) {
      const px = wall.pixel;
      if (!px) continue;
      const dx = px.x2 - px.x1;
      const dy = px.y2 - px.y1;
      const len2 = dx * dx + dy * dy;
      if (len2 < 1) continue;
      const t = Math.max(0, Math.min(1, ((pixelX - px.x1) * dx + (pixelY - px.y1) * dy) / len2));
      const sx = px.x1 + t * dx;
      const sy = px.y1 + t * dy;
      const distancePx = Math.hypot(pixelX - sx, pixelY - sy);
      const orientation = Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1) ? 'H' : 'V';
      const score = distancePx + (orientation === preferredOrientation ? 0 : maxAttachDistancePx * 1.4);
      if (!best || score < best.score) {
        best = {
          wall,
          x: (sx - cx) * cpp,
          y: (sy - cy) * cpp,
          pxX: sx,
          pxY: sy,
          distancePx,
          orientation,
          score,
        };
      }
    }

    return best && best.distancePx <= maxAttachDistancePx ? best : null;
  };

  // What will actually be committed if the user confirms right now — computed once and reused
  // by both the preview marker and handleConfirmAddOpening so they can never disagree.
  const pendingSnap = useMemo(() => {
    if (!pendingPx) return null;
    return getNearestWallProjection(pendingPx.x, pendingPx.y, pendingOrientation);
  }, [pendingPx, pendingOrientation, layout.walls]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (isLocked) return;
    if (calibrationPointMode) {
      const svg = e.currentTarget;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const point = svg.createSVGPoint();
      point.x = e.clientX; point.y = e.clientY;
      const svgPoint = point.matrixTransform(ctm.inverse());
      setCalibrationPoints(previous => previous.length >= 2 ? [{ x: svgPoint.x, y: svgPoint.y }] : [...previous, { x: svgPoint.x, y: svgPoint.y }]);
      return;
    }
    if (roomDrawMode && roomDrawShape === 'polygon') {
      const svg = e.currentTarget;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      setRoomPolygonPoints(prev => [...prev, { x: svgPt.x, y: svgPt.y }]);
      return;
    }
    if (!addMode || roomDrawMode || dragState) return;
    const svg = e.currentTarget;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    setPendingPx({ x: svgPt.x, y: svgPt.y });
    setPendingOrientation(detectNearestOrientation(svgPt.x, svgPt.y));
    setSelectedWallId('');
    setSelectedOpeningId('');
  };

  const commitPolygonRoom = () => {
    if (!onAddRoom || roomPolygonPoints.length < 3) return;
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    const polygon = roomPolygonPoints.map(point => ({ x: (point.x - cx) * cpp, y: (point.y - cy) * cpp }));
    const areaCm2 = Math.abs(polygon.reduce((sum, point, index) => {
      const next = polygon[(index + 1) % polygon.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0)) / 2;
    if (areaCm2 < 10000) return;
    onAddRoom({
      name: roomDraftName.trim() || ROOM_TYPE_LABELS[roomDraftType].split(' ')[0],
      type: roomDraftType,
      polygon,
      areaSqM: areaCm2 / 10000,
    });
    setRoomPolygonPoints([]);
    setRoomDrawMode(false);
  };

  const addSuggestedOuterRoom = () => {
    if (!onAddRoom) return;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const widthCm = Math.max(0, maxX - minX);
    const heightCm = Math.max(0, maxY - minY);
    if (widthCm < 100 || heightCm < 100) return;
    onAddRoom({
      name: roomDraftName.trim() || `${ROOM_TYPE_LABELS[roomDraftType].split(' ')[0]}範圍`,
      type: roomDraftType,
      polygon: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }],
      areaSqM: widthCm * heightCm / 10000,
    });
  };

  const handleConfirmAddOpening = () => {
    if (!pendingPx || !onAddOpening) return;
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    const openingOrientation = pendingSnap?.orientation ?? pendingOrientation;
    onAddOpening({
      type: pendingOpeningType,
      x: pendingSnap?.x ?? (pendingPx.x - cx) * cpp,
      y: pendingSnap?.y ?? (pendingPx.y - cy) * cpp,
      widthCm: Math.max(50, Math.min(200, Number(pendingWidth) || 90)),
      rotation: openingOrientation === 'V' ? Math.PI / 2 : 0,
      hostWallId: pendingSnap?.wall.id,
      confidence: 1,
      openingStyle: pendingOpeningType === 'door' ? 'swing' : undefined,
      swingDirection: pendingOpeningType === 'door' ? 'unknown' : undefined,
      sillHeightCm: pendingOpeningType === 'window' ? 90 : undefined,
    });
    setPendingPx(null);
    setPendingWidth('90');
    setPendingOpeningType('door');
    setAddMode(false);
  };

  const handleCalibrate = () => {
    if (!selectedWall || !canCalibrate) return;
    onCalibrateScale(selectedWall.id, actualLength);
    setGuideStep('room');
    setKnownLengthCm('');
    inputRef.current?.blur();
  };

  const handlePointCalibration = () => {
    if (!canCalibratePoints || !onCalibrateByPixelDistance) return;
    onCalibrateByPixelDistance(calibrationPixelDistance, actualLength);
    setGuideStep('room');
    setKnownLengthCm('');
    setCalibrationPoints([]);
    setCalibrationPointMode(false);
    inputRef.current?.blur();
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-1 grid-rows-[44%_minmax(0,1fr)] gap-2 lg:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px]">

      {/* ── Floor plan panel ── */}
      <div className="relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-canvas">

        {/* Badge bar */}
        <div className="z-10 flex shrink-0 flex-wrap items-center gap-1 p-1 lg:absolute lg:left-3 lg:top-3 lg:gap-1.5 lg:p-0">
          <span className={`rounded-full border px-2.5 py-1 text-xs font-bold shadow-sm shadow-black/60 backdrop-blur-sm ${
            layout.scale.confidence === 'calibrated'
              ? 'border-emerald-500/50 bg-emerald-900/80 light:bg-emerald-100 text-emerald-200 light:text-emerald-900'
              : 'border-amber-500/50 bg-amber-900/80 light:bg-amber-100 text-amber-200 light:text-amber-900'
          }`}>
            {layout.scale.confidence === 'calibrated' ? '比例已校正' : '比例待校正'}
          </span>

          <button
            onClick={() => toggleFilter('walls')}
            title="點擊高亮所有牆線"
            className={`rounded-full border px-2.5 py-1 text-xs font-bold shadow-sm shadow-black/60 backdrop-blur-sm transition-colors ${
              filterMode === 'walls'
                ? 'border-cyan-400/70 bg-cyan-800/90 light:bg-cyan-100 text-cyan-100 light:text-cyan-900 ring-1 ring-cyan-400/40'
                : 'border-cyan-500/50 bg-panel/90 text-cyan-300 light:text-cyan-900 hover:bg-control/90'
            }`}
          >
            牆線 {layout.walls.length}
          </button>

          {layout.openings.length > 0 && (
            <button
              onClick={() => toggleFilter('openings')}
              title="點擊高亮所有開口"
              className={`rounded-full border px-2.5 py-1 text-xs font-bold shadow-sm shadow-black/60 backdrop-blur-sm transition-colors ${
                filterMode === 'openings'
                  ? 'border-emerald-400/70 bg-emerald-800/90 light:bg-emerald-100 text-emerald-100 light:text-emerald-900 ring-1 ring-emerald-400/40'
                  : 'border-emerald-500/50 bg-emerald-900/80 light:bg-emerald-100 text-emerald-200 light:text-emerald-900 hover:bg-emerald-800/80 light:hover:bg-emerald-200'
              }`}
            >
              開口 {layout.openings.length}
            </button>
          )}

          {isAIDetectingDoors && (
            <span className="flex items-center gap-1 rounded-full border border-indigo-500/50 bg-indigo-900/80 light:bg-indigo-100 px-2.5 py-1 text-xs font-bold text-indigo-200 light:text-indigo-900 shadow-sm shadow-black/60 backdrop-blur-sm">
              <RefreshCw size={9} className="animate-spin" />
              AI 偵測中
            </span>
          )}
          {autoFocusSelection && (
            <button
              type="button"
              onClick={() => setAutoFocusSelection(false)}
              className="flex items-center gap-1 rounded-full border border-subtle/50 bg-panel/90 px-2.5 py-1 text-xs font-bold text-ink shadow-sm shadow-black/60 backdrop-blur-sm hover:border-muted"
            >
              <Maximize2 size={10} />回到全圖
            </button>
          )}
        </div>

        {/* Floor plan image + SVG overlay */}
        <div className="flex min-h-0 w-full flex-1 items-center justify-center px-1 lg:p-3">
          <div className="relative h-full w-full overflow-hidden rounded-lg border border-line bg-white shadow-floating">
            <svg
              ref={svgRef}
              className={`absolute inset-0 h-full w-full ${isLocked ? 'pointer-events-none' : ''} ${addMode || addWallMode || roomDrawMode || calibrationPointMode ? 'cursor-crosshair' : ''}`}
              viewBox={focusedViewBox}
              preserveAspectRatio="xMidYMid meet"
              onClick={handleSvgClick}
              onMouseDown={handleWallDrawMouseDown}
            >
              {imageUrl && <image href={imageUrl} width={drawingWidth} height={drawingHeight} preserveAspectRatio="none" pointerEvents="none" />}
              {guideStep==='scale' && layout.dimensionHint && (
                <g pointerEvents="none" stroke="#059669" strokeWidth={4}>
                  <line x1={layout.dimensionHint.ticks[0]} x2={layout.dimensionHint.ticks.at(-1)} y1={layout.dimensionHint.y} y2={layout.dimensionHint.y}/>
                  {layout.dimensionHint.ticks.map(x=><circle key={x} cx={x} cy={layout.dimensionHint!.y} r="6" fill="white"/>)}
                </g>
              )}
              {layout.rooms.map(room => {
                const { drawingBoundsPx } = layout.sourceImage;
                const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
                const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
                const cpp = layout.scale.cmPerPixel;
                const points = room.polygon.map(point => `${cx + point.x / cpp},${cy + point.y / cpp}`).join(' ');
                const first = room.polygon[0];
                return (
                  <g key={room.id} pointerEvents="none">
                    <polygon points={points} fill={room.id===focusRoom && guideStep==='room' ? "rgba(124,58,237,0.43)" : "rgba(168,85,247,0.10)"} stroke="#c084fc" strokeWidth={Math.max(1, 2 / svgScale)} strokeDasharray={`${7 / svgScale} ${4 / svgScale}`} />
                    {first && <text x={cx + first.x / cpp + 8} y={cy + first.y / cpp + 18} fill="#4c1d95" stroke="white" strokeWidth="3" paintOrder="stroke" fontSize={Math.max(11, 13 / svgScale)} fontWeight="700">{room.name}</text>}
                  </g>
                );
              })}
              {selectedRoomSuggestionIndex !== null && roomSuggestions[selectedRoomSuggestionIndex] && (() => {
                const { drawingBoundsPx } = layout.sourceImage;
                const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
                const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
                const cpp = layout.scale.cmPerPixel;
                const points = roomSuggestions[selectedRoomSuggestionIndex].polygon.map(point => `${cx + point.x / cpp},${cy + point.y / cpp}`).join(' ');
                return <polygon points={points} fill="rgba(16,185,129,0.22)" stroke="#34d399" strokeWidth={Math.max(2, 3 / svgScale)} strokeDasharray={`${8 / svgScale} ${4 / svgScale}`} pointerEvents="none" />;
              })()}
              {/* Walls */}
              {layout.walls.filter(wall => !showPendingOnly || reviewStatus(wall) === 'pending').map(wall => {
                if (!wall.pixel) return null;
                const px = getWallPx(wall);
                const { stroke, opacity, sw } = getWallStyle(wall);
                const selected = wall.id === selectedWallId;
                const svgPath = getWallSvgPath(px);
                const hitSw = Math.max(18, (wall.pixel.thicknessPx ?? 4) + 12);
                const wallMouseDownHandler = (addMode || addWallMode || roomDrawMode) ? undefined : (e: React.MouseEvent) => handleWallMouseDown(e, wall);
                return (
                  <g key={wall.id}>
                    {/* Hit area — mousedown drags the whole wall; a near-zero-movement release
                        is treated as a plain select click (see startDrag's 'move' handling). */}
                    {svgPath
                      ? <path d={svgPath} stroke="transparent" strokeWidth={hitSw} fill="none" strokeLinecap="round"
                          className={addMode || addWallMode || roomDrawMode || dragState ? undefined : 'cursor-grab'} onMouseDown={wallMouseDownHandler} />
                      : <line x1={px.x1} y1={px.y1} x2={px.x2} y2={px.y2} stroke="transparent" strokeWidth={hitSw}
                          strokeLinecap="round" className={addMode || addWallMode || roomDrawMode || dragState ? undefined : 'cursor-grab'} onMouseDown={wallMouseDownHandler} />
                    }
                    {/* Visible wall */}
                    {svgPath
                      ? <path d={svgPath} stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round"
                          opacity={opacity} pointerEvents="none" />
                      : <line x1={px.x1} y1={px.y1} x2={px.x2} y2={px.y2} stroke={stroke} strokeWidth={sw}
                          strokeLinecap="round" opacity={opacity} pointerEvents="none" />
                    }
                    {/* Endpoint drag handles */}
                    {selected && !addMode && !addWallMode && !roomDrawMode && onUpdateWall && (() => {
                      const hitR = Math.min(40, Math.max(8, 14 / svgScale));
                      const visR = Math.min(16, Math.max(4, 6 / svgScale));
                      const sw = Math.min(3, Math.max(0.5, 1.5 / svgScale));
                      return (
                        <>
                          <circle cx={px.x1} cy={px.y1} r={hitR} fill="transparent"
                            className="cursor-grab" onMouseDown={e => handleEndpointMouseDown(e, wall.id, 'start')} />
                          <circle cx={px.x1} cy={px.y1} r={visR} fill="#facc15" stroke="#000" strokeWidth={sw} pointerEvents="none" />
                          <circle cx={px.x2} cy={px.y2} r={hitR} fill="transparent"
                            className="cursor-grab" onMouseDown={e => handleEndpointMouseDown(e, wall.id, 'end')} />
                          <circle cx={px.x2} cy={px.y2} r={visR} fill="#facc15" stroke="#000" strokeWidth={sw} pointerEvents="none" />
                          {/* Control point handles */}
                          {px.controlPoints?.map((cp, ci) => (
                            <g key={ci}>
                              <line x1={ci === 0 ? px.x1 : (px.controlPoints![ci - 1]?.x ?? px.x1)}
                                    y1={ci === 0 ? px.y1 : (px.controlPoints![ci - 1]?.y ?? px.y1)}
                                    x2={cp.x} y2={cp.y}
                                    stroke="#a855f7" strokeWidth={Math.max(0.5, 1 / svgScale)} strokeDasharray="3 2" opacity={0.5} pointerEvents="none" />
                              <circle cx={cp.x} cy={cp.y} r={hitR} fill="transparent"
                                className="cursor-grab" onMouseDown={e => handleControlPointMouseDown(e, wall.id, ci)} />
                              <circle cx={cp.x} cy={cp.y} r={Math.min(14, Math.max(3, 5 / svgScale))} fill="#a855f7" stroke="#000" strokeWidth={sw} pointerEvents="none" />
                            </g>
                          ))}
                        </>
                      );
                    })()}
                  </g>
                );
              })}

              {/* Openings — draggable: mousedown+move repositions, a near-zero-movement
                  mouseup is treated as a plain select click (see startOpeningDrag). */}
              {openingPixels.map(op => {
                const { color, opacity, dashed } = getOpeningStyle(op.id);
                const selected = op.id === selectedOpeningId;
                const dragging = openingDragState?.openingId === op.id;
                const live = getOpeningPx(op);
                const shiftX = live.x - op.cx;
                const shiftY = live.y - op.cy;
                const dx1 = op.x1 + shiftX, dy1 = op.y1 + shiftY;
                const dx2 = op.x2 + shiftX, dy2 = op.y2 + shiftY;
                const strokeColor = dragging ? '#f97316' : color;
                return (
                  <g key={op.id}>
                    <line
                      x1={dx1} y1={dy1} x2={dx2} y2={dy2}
                      stroke="transparent" strokeWidth={op.hitW} strokeLinecap="round"
                      className={addMode || addWallMode || roomDrawMode ? undefined : 'cursor-grab'}
                      onMouseDown={addMode || addWallMode || roomDrawMode ? undefined : e => startOpeningDrag(e, op)}
                    />
                    <line
                      x1={dx1} y1={dy1} x2={dx2} y2={dy2}
                      stroke={strokeColor} strokeWidth={Math.max(1, (selected || dragging ? 5 : 4) / svgScale)} strokeLinecap="round"
                      strokeDasharray={dashed ? `${5 / svgScale} ${3 / svgScale}` : undefined}
                      opacity={dragging ? 1 : opacity} pointerEvents="none"
                    />
                    <circle cx={live.x} cy={live.y} r={Math.min(12, Math.max(2, (selected || dragging ? 5 : 3.5) / svgScale))} fill={strokeColor} opacity={dragging ? 1 : opacity} pointerEvents="none" />
                  </g>
                );
              })}

              {/* Pending add-opening marker — always drawn at the point that will actually be
                  committed (snapped to a wall when one is in range), never a silent surprise. */}
              {pendingPx && (() => {
                const targetX = pendingSnap?.pxX ?? pendingPx.x;
                const targetY = pendingSnap?.pxY ?? pendingPx.y;
                const orientation = pendingSnap?.orientation ?? pendingOrientation;
                const jumped = Math.hypot(targetX - pendingPx.x, targetY - pendingPx.y) > 3;
                return (
                  <g pointerEvents="none">
                    {/* Raw click point, only shown if it differs from the snapped target */}
                    {jumped && (
                      <>
                        <line x1={pendingPx.x} y1={pendingPx.y} x2={targetX} y2={targetY}
                          stroke="#f97316" strokeWidth={1.5} strokeDasharray="3 2" opacity={0.85} />
                        <circle cx={pendingPx.x} cy={pendingPx.y} r={4} fill="none" stroke="#f97316" strokeWidth={1.5} opacity={0.85} />
                      </>
                    )}
                    <circle cx={targetX} cy={targetY} r={10}
                      fill="none" stroke={jumped ? '#f97316' : '#e2e8f0'} strokeWidth={2.5} strokeDasharray="4 3" opacity={0.95} />
                    {orientation === 'H'
                      ? <line x1={targetX - 12} y1={targetY} x2={targetX + 12} y2={targetY} stroke={jumped ? '#f97316' : '#e2e8f0'} strokeWidth={3} strokeLinecap="round" />
                      : <line x1={targetX} y1={targetY - 12} x2={targetX} y2={targetY + 12} stroke={jumped ? '#f97316' : '#e2e8f0'} strokeWidth={3} strokeLinecap="round" />
                    }
                  </g>
                );
              })()}

              {/* Live preview while drawing a brand-new wall */}
              {wallDrawPreview && (
                <line
                  x1={wallDrawPreview.x1} y1={wallDrawPreview.y1} x2={wallDrawPreview.x2} y2={wallDrawPreview.y2}
                  stroke="#22d3ee" strokeWidth={Math.max(2, 4 / svgScale)} strokeLinecap="round"
                  strokeDasharray={`${6 / svgScale} ${4 / svgScale}`} opacity={0.9} pointerEvents="none"
                />
              )}
              {roomDrawPreview && (
                <rect
                  x={Math.min(roomDrawPreview.x1, roomDrawPreview.x2)}
                  y={Math.min(roomDrawPreview.y1, roomDrawPreview.y2)}
                  width={Math.abs(roomDrawPreview.x2 - roomDrawPreview.x1)}
                  height={Math.abs(roomDrawPreview.y2 - roomDrawPreview.y1)}
                  fill="rgba(168,85,247,0.18)" stroke="#c084fc"
                  strokeWidth={Math.max(1.5, 2.5 / svgScale)} strokeDasharray={`${8 / svgScale} ${4 / svgScale}`}
                  pointerEvents="none"
                />
              )}
              {roomPolygonPoints.length > 0 && (
                <g pointerEvents="none">
                  <polyline
                    points={roomPolygonPoints.map(point => `${point.x},${point.y}`).join(' ')}
                    fill={roomPolygonPoints.length >= 3 ? 'rgba(168,85,247,0.16)' : 'none'}
                    stroke="#c084fc"
                    strokeWidth={Math.max(1.5, 2.5 / svgScale)}
                    strokeDasharray={`${8 / svgScale} ${4 / svgScale}`}
                  />
                  {roomPolygonPoints.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={Math.max(3, 5 / svgScale)} fill="#c084fc" stroke="#111827" strokeWidth={1} />)}
                </g>
              )}
              {calibrationPoints.length > 0 && (
                <g pointerEvents="none">
                  {calibrationPoints.length === 2 && (
                    <line x1={calibrationPoints[0].x} y1={calibrationPoints[0].y} x2={calibrationPoints[1].x} y2={calibrationPoints[1].y} stroke="#facc15" strokeWidth={Math.max(2, 3 / svgScale)} strokeDasharray={`${7 / svgScale} ${4 / svgScale}`} />
                  )}
                  {calibrationPoints.map((point, index) => (
                    <g key={index}>
                      <circle cx={point.x} cy={point.y} r={Math.max(5, 8 / svgScale)} fill="#facc15" stroke="#111827" strokeWidth={Math.max(1, 2 / svgScale)} />
                      <text x={point.x + 10 / svgScale} y={point.y - 10 / svgScale} fill="#facc15" fontSize={Math.max(12, 14 / svgScale)} fontWeight="800">{index + 1}</text>
                    </g>
                  ))}
                </g>
              )}
              {guideStep === 'walls' && layout.issues.map(issue => issue.referencePx?.length === 2 && (
                <polyline key={issue.id} points={issue.referencePx.map(p=>p.x+','+p.y).join(' ')}
                  pointerEvents="none" stroke="#7c3aed" strokeWidth={Math.max(3, 4 / svgScale)}
                  strokeDasharray={8 / svgScale} fill="none" />
              ))}
            </svg>
          </div>
        </div>
        {/* Legend */}
        <div className="flex shrink-0 justify-center gap-2 overflow-x-auto whitespace-nowrap px-2 py-1 text-[11px] lg:pointer-events-none lg:absolute lg:bottom-5 lg:right-5 lg:z-10 lg:block lg:rounded-lg lg:border lg:border-edge/60 lg:bg-panel/90 lg:px-2.5 lg:py-2 lg:text-xs lg:leading-5 lg:backdrop-blur-sm">
          <div className="mb-0.5 hidden font-bold text-muted lg:block">圖例</div>
          <div className="flex items-center gap-1 text-body"><span className="inline-block h-0.5 w-2.5 rounded-full lg:w-4 bg-cyan-400" />牆線</div>
          <div className="flex items-center gap-1 text-body"><span className="inline-block h-0.5 w-2.5 rounded-full lg:w-4 bg-orange-400" />待確認</div>
          <div className="flex items-center gap-1 text-body"><span className="inline-block h-0.5 w-2.5 rounded-full lg:w-4 bg-yellow-400" />已選取端點</div>
          <div className="flex items-center gap-1 text-body"><span className="inline-block h-2 w-2 rounded-full bg-violet-500" />彎折點</div>
          <div className="flex items-center gap-1 text-body"><span className="inline-block h-px w-2.5 lg:w-4 border-t-2 border-dashed border-emerald-400" />門口 <span className="inline-block h-px w-2.5 lg:w-4 border-t-2 border-dashed border-sky-500" />窗戶</div>
        </div>
      </div>

      {/* ── Sidebar ── */}
      <aside className="flex min-h-0 flex-col rounded-xl border border-line bg-canvas/90 [@media(max-height:600px)]:overflow-y-auto">
        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-ink">解析工作台</p>
            <p className="truncate text-xs text-subtle">{layout.imageName}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {(onUndo || onRedo) && (
              <div className="flex items-center rounded-lg border border-line bg-panel/70 p-0.5">
                <button type="button" onClick={onUndo} disabled={!canUndo || isLocked} className="rounded-md p-1.5 text-muted hover:bg-control hover:text-ink disabled:cursor-not-allowed disabled:opacity-30" title="復原上一步 (Ctrl+Z / ⌘Z)"><Undo2 size={13} /></button>
                <button type="button" onClick={onRedo} disabled={!canRedo || isLocked} className="rounded-md p-1.5 text-muted hover:bg-control hover:text-ink disabled:cursor-not-allowed disabled:opacity-30" title="重做 (Ctrl+Y / ⌘⇧Z)"><Redo2 size={13} /></button>
              </div>
            )}
            {onSetLocked && (
              <button
                type="button"
                disabled={!isLocked && !canLockLayout}
                onClick={() => onSetLocked(!isLocked)}
                className={`flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${isLocked ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 light:text-emerald-900' : 'border-line text-muted hover:border-edge hover:text-ink'}`}
                title={isLocked ? '解除鎖定後才能編輯格局' : canLockLayout ? '鎖定格局避免誤觸':'請先完成格局核對'}
              >
                {isLocked ? <UnlockKeyhole size={13} /> : <LockKeyhole size={13} />}
                {isLocked ? '解鎖' : '鎖定'}
              </button>
            )}
            <button
              onClick={onReanalyze}
              disabled={isAnalyzing || isLocked}
              className="flex-shrink-0 rounded-lg border border-line p-2 text-muted transition-colors hover:border-edge hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              title={isLocked ? '請先解除鎖定' : '重新解析'}
            >
              <RefreshCw size={14} className={isAnalyzing ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 [@media(max-height:600px)]:flex-none [@media(max-height:600px)]:overflow-visible">

          <div className={`rounded-xl border p-3 ${isLocked ? 'border-emerald-500/30 bg-emerald-500/8' : pendingReviewItems.length > 0 ? 'border-amber-500/25 bg-amber-500/8' : 'border-line bg-panel/60'}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {isLocked ? <LockKeyhole size={14} className="flex-shrink-0 text-emerald-300 light:text-emerald-900" /> : <BadgeCheck size={14} className={`flex-shrink-0 ${pendingReviewItems.length > 0 ? 'text-amber-300 light:text-amber-900' : 'text-emerald-300 light:text-emerald-900'}`} />}
                <div>
                  <p className={`text-xs font-bold ${isLocked ? 'text-emerald-100 light:text-emerald-900' : 'text-ink'}`}>{isLocked ? '格局已鎖定' : pendingReviewItems.length > 0 ? (fullReview ? `全部待確認 ${totalPendingCount} 項` : `優先核對 ${pendingReviewItems.length} 處`) : totalPendingCount ? '沒有需優先核對的牆線或門窗' : '牆線與門窗皆已確認'}</p>
                  <p className="mt-0.5 text-xs text-body">
                    {pendingReviewItems.length > 0
                      ? `待確認牆線 ${visibleWallCount} · 門窗 ${pendingReviewItems.length - visibleWallCount}`
                      : totalPendingCount ? '可先查看 3D，完整檢查後才能鎖定格局' : `已確認牆線 ${layout.walls.length} 段 · 門窗 ${layout.openings.length} 處`}
                  </p>
                </div>
              </div>
              {!isLocked && pendingReviewItems.length > 0 && <span className="text-xs font-bold text-amber-200 light:text-amber-900">{activePendingItem ? `${activePendingIndex + 1}/${pendingReviewItems.length}` : '尚未開始'}</span>}
            </div>
            {!isLocked && totalPendingCount > 0 && (
              <button type="button" className="mt-2 py-1 text-xs font-medium text-teal-200 light:text-teal-900 hover:underline"
                aria-pressed={fullReview} onClick={() => setFullReview(value => !value)}>
                {fullReview ? '只看需優先核對的項目' : `完整檢查（${totalPendingCount} 項待確認）`}
              </button>
            )}
            {!isLocked && pendingReviewItems.length > 0 && (
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={startSequentialReview}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-extrabold text-black hover:bg-amber-300"
                >
                  <BadgeCheck size={12} />{activePendingItem ? `繼續確認：${activePendingItem.label}` : '開始逐項確認'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPendingOnly(value => !value)}
                  className={`flex items-center gap-1 rounded-lg border px-2 py-2 text-xs font-bold ${showPendingOnly ? 'border-amber-400 bg-amber-400/15 text-amber-100 light:text-amber-900' : 'border-edge text-muted hover:text-ink'}`}
                  title={showPendingOnly ? '顯示全部標記' : '隱藏已確認標記'}
                >
                  <ListFilter size={11} />{showPendingOnly ? '全部' : '篩選'}
                </button>
              </div>
            )}
            {!isLocked && activePendingItem && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-canvas/55 px-2 py-1.5">
                <button type="button" onClick={() => movePendingSelection(-1)} disabled={activePendingIndex <= 0} className="text-xs text-muted hover:text-ink disabled:opacity-30">上一項</button>
                <span className="truncate text-xs font-bold text-amber-100 light:text-amber-900">目前：{activePendingItem.label}</span>
                <button type="button" onClick={() => movePendingSelection(1)} disabled={activePendingIndex >= pendingReviewItems.length - 1} className="text-xs text-muted hover:text-ink disabled:opacity-30">下一項</button>
              </div>
            )}
          </div>

          <div className={`space-y-2 ${isLocked ? 'pointer-events-none opacity-60' : ''}`} aria-disabled={isLocked}>

          <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/8 p-3">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-indigo-100 light:text-indigo-900">編輯格局</p>
                <p className="mt-0.5 text-xs leading-relaxed text-subtle">可直接選擇想調整的項目。</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdvancedTools(value => !value)}
                className={`flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs font-bold transition-colors ${showAdvancedTools ? 'border-indigo-400 bg-indigo-500/20 text-indigo-100 light:text-indigo-900' : 'border-edge text-subtle hover:text-ink'}`}
              >
                <SlidersHorizontal size={11} />進階
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5" aria-label="格局確認步驟">
              {([
                { key: 'scale' as const, label: '1 比例', done: layout.scale.confidence === 'calibrated' },
                { key: 'room' as const, label: '2 房間', done: layout.rooms.length > 0 && !pendingRooms },
                { key: 'walls' as const, label: '3 牆線', done: layout.walls.length > 0 && !pendingWallCount },
                { key: 'openings' as const, label: '4 門窗', done: layout.openings.length > 0 && !pendingOpeningCount },
                { key: 'review' as const, label: '5 確認', done: canLockLayout },
              ]).map(step => (
                <button
                  type="button"
                  key={step.key}
                  onClick={() => setGuideStep(step.key)}
                  className={`flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${guideStep === step.key ? 'bg-primary text-on-primary' : 'bg-canvas text-subtle hover:text-ink'}`}
                >
                  {step.done && <CheckCircle2 size={11} className={guideStep === step.key ? 'text-emerald-600' : 'text-emerald-400 light:text-emerald-900'} />}
                  {step.label}
                </button>
              ))}
            </div>
          </div>

          {visibleIssues.length > 0 && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/8 p-3">
              <p className="mb-2 text-xs font-bold text-amber-200 light:text-amber-900">這個步驟需要注意</p>
              <div className="space-y-2">
                {visibleIssues.slice(0, Math.max(5, visibleIssues.filter(i=>i.referencePx).length)).map(issue => (
                  <button
                    key={issue.id}
                    type="button"
                    onClick={() => handleIssueSelection(issue)}
                    className="block w-full rounded-md border border-line/80 bg-canvas/65 px-2.5 py-2 text-left"
                  >
                    <span className="block text-xs font-bold text-ink">{issue.title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-body">{issue.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Scale calibration */}
          <div className={`${guideStep === 'scale' ? '' : 'hidden'} rounded-lg border border-line bg-panel/60 p-3`}>
            <div className="mb-2 flex items-center gap-2 text-xs font-bold text-ink">
              <Ruler size={14} className="text-cyan-300 light:text-cyan-900" />比例校正
            </div>
            {layout.dimensionHint && onCalibrateByPixelDistance && (
              <div className="mb-3 rounded-lg bg-emerald-950 light:bg-emerald-100 p-3 text-xs leading-relaxed text-emerald-100 light:text-emerald-900">
                圖面標註 {layout.dimensionHint.lengths.join(' + ')}。請核對綠線兩端與單位。
                <button className="mt-2 w-full rounded bg-emerald-700 text-white p-2 font-bold" onClick={()=>{
                  const {ticks,lengths}=layout.dimensionHint!;
                  onCalibrateByPixelDistance(ticks[ticks.length-1]-ticks[0],lengths.reduce((a,b)=>a+b));
                  setGuideStep('room');
                }}>以 {layout.dimensionHint.lengths.reduce((a,b)=>a+b)} cm 校正</button>
              </div>
            )}
            {onCalibrateByPixelDistance && (
              <button
                type="button"
                onClick={() => {
                  setCalibrationPointMode(value => !value);
                  setCalibrationPoints([]);
                  setAddMode(false);
                  setAddWallMode(false);
                  setRoomDrawMode(false);
                }}
                className={`mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-bold ${calibrationPointMode ? 'border-yellow-400 bg-yellow-400/15 text-yellow-100 light:text-yellow-900' : 'border-cyan-500/30 bg-canvas text-cyan-200 light:text-cyan-900 hover:border-cyan-400'}`}
              >
                <MousePointer2 size={12} />{calibrationPointMode ? '取消兩點校正' : '在圖上點兩點校正'}
              </button>
            )}
            {calibrationPointMode ? (
              <div className="space-y-1 text-xs text-subtle">
                <p>依序點選尺寸線的兩端，再輸入實際距離。</p>
                <p className="font-mono text-yellow-200 light:text-yellow-900">已選 {calibrationPoints.length}/2 點{calibrationPixelDistance > 0 ? ` · 圖上 ${Math.round(calibrationPixelDistance)} px` : ''}</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 text-xs text-subtle">
                  <span>目前選取</span>
                  <span className="font-mono text-body">{selectedWall?.id ?? '—'}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-subtle">
                  <span>估算長度</span>
                  <span className="font-mono text-body">{selectedWallLength ? `${Math.round(selectedWallLength)} cm` : '—'}</span>
                </div>
              </>
            )}
            <div className="mt-3 flex gap-2">
              <input
                ref={inputRef}
                type="number" min="1" step="any"
                value={knownLengthCm}
                onChange={e => setKnownLengthCm(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && (calibrationPointMode ? handlePointCalibration() : handleCalibrate())}
                placeholder="實際 cm"
                className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none transition-colors placeholder:text-subtle focus:border-cyan-500/70 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                onClick={calibrationPointMode ? handlePointCalibration : handleCalibrate}
                disabled={calibrationPointMode ? !canCalibratePoints : !canCalibrate}
                className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-on-primary transition-colors hover:bg-primary-hover disabled:bg-control disabled:text-subtle"
              >套用</button>
            </div>
          </div>

          {/* Room boundary */}
          <div className={`${guideStep === 'room' ? '' : 'hidden'} rounded-lg border border-violet-500/25 bg-violet-500/8 p-3`}>
            <div className="mb-2 flex items-center gap-2 text-xs font-bold text-violet-200 light:text-violet-900">
              <ScanLine size={14} />目標房間範圍
            </div>
            {layout.rooms.length>0 && <div className="mb-4 space-y-2">
              <p className="text-xs text-muted">點選區域以核對原圖。面積沿牆中心線估算，開放式客餐廳可能合為一區。</p>
              {layout.rooms.map((room,index)=>(
                <div key={room.id} onClick={()=>setFocusRoom(room.id)} onFocus={()=>setFocusRoom(room.id)}
                  className={`rounded-lg border p-2 text-xs ${focusRoom===room.id?'border-violet-400':'border-line'}`}>
                  <div className="flex items-center gap-2">
                    <input key={room.id+room.name} aria-label={`區域 ${index+1} 名稱`} defaultValue={room.name}
                      onBlur={event=>{
                        const name=event.target.value.trim();
                        if(name && name!==room.name) onUpdateRoom(room.id,{name});
                        else event.target.value=room.name;
                      }} onKeyDown={event=>{if(event.key==='Enter') event.currentTarget.blur();}}
                      className="min-w-0 flex-1 rounded bg-panel p-1.5 text-ink"/>
                    <span>約 {room.areaSqM?.toFixed(1) ?? '—'} m²</span>
                    <button title="刪除房間範圍" onClick={()=>onRemoveRoom?.(room.id)}><Trash2 size={13}/></button>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <select aria-label={`區域 ${index+1} 用途`} className="min-w-0 flex-1 rounded bg-panel p-1.5" value={room.type ?? 'unknown'}
                      onChange={event=>{
                        const type=event.target.value as EmptySpaceRoom['type'];
                        const label=event.target.selectedOptions[0].text;
                        onUpdateRoom(room.id,{type,...(room.name.startsWith('區域 ') && type!=='unknown'?{name:label+' '+(index+1)}:{})});
                      }}>
                      <option value="unknown">自訂用途</option>
                      {Object.values(RoomType).map(type=><option key={type} value={type}>{ROOM_TYPE_LABELS[type].split(' ')[0]}</option>)}
                      <option value="corridor">走道</option><option value="storage">儲物間</option><option value="laundry">洗衣區</option>
                    </select>
                    <button onClick={()=>onUpdateRoom(room.id,{reviewStatus:room.reviewStatus==='pending'?'confirmed':'pending'})}
                      className={room.reviewStatus==='pending'?'rounded bg-violet-600 px-2 text-white':'text-emerald-300 light:text-emerald-900'}>
                      {room.reviewStatus==='pending'?'確認邊界':'已確認'}
                    </button>
                  </div>
                </div>
              ))}
            </div>}
            <div className="grid grid-cols-2 gap-2">
              <input
                value={roomDraftName}
                onChange={event => setRoomDraftName(event.target.value)}
                aria-label="房間名稱"
                className="min-w-0 rounded-lg border border-line bg-canvas px-2 py-1.5 text-xs text-ink outline-none focus:border-violet-500"
              />
              <select
                value={roomDraftType}
                onChange={event => {
                  const type = event.target.value as RoomType;
                  setRoomDraftType(type);
                  setRoomDraftName(ROOM_TYPE_LABELS[type].split(' ')[0]);
                }}
                className="min-w-0 rounded-lg border border-line bg-canvas px-2 py-1.5 text-xs text-ink outline-none focus:border-violet-500"
              >
                {Object.values(RoomType).map(type => <option key={type} value={type}>{ROOM_TYPE_LABELS[type]}</option>)}
              </select>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-line bg-canvas p-1">
              {([
                { key: 'rectangle' as const, label: '矩形房間' },
                { key: 'polygon' as const, label: '不規則房間' },
              ]).map(option => (
                <button
                  type="button"
                  key={option.key}
                  onClick={() => {
                    setRoomDrawShape(option.key);
                    setRoomDrawMode(false);
                    setRoomPolygonPoints([]);
                  }}
                  className={`rounded-md px-2 py-1.5 text-xs font-bold ${roomDrawShape === option.key ? 'bg-violet-500/25 text-violet-100 light:text-violet-900' : 'text-subtle hover:text-ink'}`}
                >{option.label}</button>
              ))}
            </div>
            {layout.rooms.length === 0 && roomSuggestions.length > 0 && onAddRoom && (
              <div className="mt-2 rounded-lg border border-emerald-500/20 bg-emerald-500/8 p-2">
                <p className="text-xs font-bold text-emerald-200 light:text-emerald-900">偵測到 {roomSuggestions.length} 個封閉房間候選</p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {roomSuggestions.map((suggestion, index) => (
                    <button
                      type="button"
                      key={`${index}-${suggestion.polygon.map(point => `${Math.round(point.x)}:${Math.round(point.y)}`).join('|')}`}
                      onClick={() => setSelectedRoomSuggestionIndex(index)}
                      className={`rounded-md border px-2 py-1.5 text-left text-xs ${selectedRoomSuggestionIndex === index ? 'border-emerald-300 bg-emerald-500/20 text-ink' : 'border-emerald-500/25 bg-canvas text-emerald-100 light:text-emerald-900 hover:border-emerald-400'}`}
                    >候選 {index + 1} · {suggestion.areaSqM.toFixed(1)} m²</button>
                  ))}
                </div>
                {selectedRoomSuggestionIndex !== null && roomSuggestions[selectedRoomSuggestionIndex] && (
                  <button type="button" onClick={() => {
                    const suggestion = roomSuggestions[selectedRoomSuggestionIndex];
                    onAddRoom({ name: `${roomDraftName.trim() || ROOM_TYPE_LABELS[roomDraftType].split(' ')[0]} ${selectedRoomSuggestionIndex + 1}`, type: roomDraftType, polygon: suggestion.polygon, areaSqM: suggestion.areaSqM });
                    setSelectedRoomSuggestionIndex(null);
                  }} className="mt-2 w-full rounded-md bg-emerald-500 px-2 py-2 text-xs font-extrabold text-black hover:bg-emerald-400">採用圖上綠色房間範圍</button>
                )}
              </div>
            )}
            {layout.rooms.length === 0 && onAddRoom && (
              <button type="button" onClick={addSuggestedOuterRoom} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2 py-2 text-xs font-bold text-violet-100 light:text-violet-900 hover:border-violet-400">
                <ScanLine size={12} />先用牆線外框建立房間草稿
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setRoomDrawMode(prev => !prev);
                setAddMode(false);
                setAddWallMode(false);
                setPendingPx(null);
                setRoomPolygonPoints([]);
              }}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-bold transition-colors ${roomDrawMode ? 'border-violet-400 bg-violet-500/20 text-violet-100 light:text-violet-900' : 'border-violet-500/30 bg-canvas text-violet-300 light:text-violet-900 hover:border-violet-400'}`}
            >
              {roomDrawMode ? <X size={12} /> : <ScanLine size={12} />}
              {roomDrawMode ? '取消繪製' : roomDrawShape === 'rectangle' ? '拖曳框選房間' : '逐點描繪房間'}
            </button>
            {roomDrawMode && (
              <p className="mt-2 text-center text-xs text-violet-300 light:text-violet-900">
                {roomDrawShape === 'rectangle' ? '從房間一角拖到對角。' : `依牆角逐點點選，目前 ${roomPolygonPoints.length} 點。`}
              </p>
            )}
            {roomDrawMode && roomDrawShape === 'polygon' && roomPolygonPoints.length >= 3 && (
              <button type="button" onClick={commitPolygonRoom} className="mt-2 w-full rounded-lg bg-violet-700 px-2 py-2 text-xs font-bold text-white hover:bg-violet-800">
                完成房間邊界
              </button>
            )}
          </div>

          {/* Wall operations */}
          <div className={`${guideStep === 'walls' ? '' : 'hidden'} rounded-lg border border-line bg-panel/60 p-3`}>
            <p className="mb-2 text-xs font-bold text-ink">牆線操作</p>

            {onAddWall && showAdvancedTools && (
              <button
                onClick={() => addWallMode ? setAddWallMode(false) : (setAddWallMode(true), setAddMode(false), setPendingPx(null))}
                className={`mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-bold transition-colors ${
                  addWallMode
                    ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-300 light:text-cyan-900 hover:border-cyan-400/60'
                    : 'border-edge bg-panel text-muted hover:border-subtle/50 hover:text-ink'
                }`}
              >
                {addWallMode ? <X size={12} /> : <Plus size={12} />}
                {addWallMode ? '退出繪製模式' : '手動新增牆線'}
              </button>
            )}
            {addWallMode && (
              <p className="mb-2 text-center text-xs leading-relaxed text-cyan-400 light:text-cyan-900">
                按住拖曳畫出新牆線（自動吸附水平/垂直）<br />
                <span className="text-cyan-400 light:text-cyan-900">Esc 可退出</span>
              </p>
            )}

            {selectedWall && onUpdateWall && !addWallMode && (
              <p className="mb-2 text-center text-xs leading-relaxed text-subtle">
                拖曳牆身可整條移動，拖曳黃點調整端點，拖曳紫點調整彎折
              </p>
            )}
            {selectedWall && reviewStatus(selectedWall) === 'pending' && onReviewWall && (
              <button
                type="button"
                onClick={() => {
                  onReviewWall(selectedWall.id);
                  advanceAfterReview('wall', selectedWall.id);
                }}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-2 text-xs font-bold text-emerald-200 light:text-emerald-900 hover:border-emerald-400"
              >
                <BadgeCheck size={12} />正確，確認並看下一項
              </button>
            )}
            {pendingWallCount > 0 && onConfirmAllWalls && (
              <button
                type="button"
                onClick={onConfirmAllWalls}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-edge bg-canvas px-2 py-2 text-xs font-bold text-body hover:border-emerald-500/50 hover:text-emerald-200 light:hover:text-emerald-900"
              >
                <CheckCircle2 size={12} />全部牆線都正確
              </button>
            )}
            {/* Bend point controls */}
            {selectedWall && onUpdateWall && showAdvancedTools && (
              <div className="mb-2 flex gap-1.5">
                <button
                  onClick={handleAddControlPoint}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/10 px-2 py-1.5 text-xs font-bold text-violet-300 light:text-violet-900 transition-colors hover:border-violet-400/40 hover:bg-violet-500/15"
                  title="在中間加入彎折點"
                >
                  <GitBranch size={11} />加入彎折
                </button>
                {(selectedWall.pixel?.controlPoints?.length ?? 0) > 0 && (
                  <button
                    onClick={handleRemoveControlPoints}
                    className="flex items-center justify-center gap-1 rounded-lg border border-edge bg-panel px-2 py-1.5 text-xs text-muted transition-colors hover:border-subtle/50 hover:text-ink"
                    title="移除所有彎折點，恢復直線"
                  >
                    <X size={11} />拉直
                  </button>
                )}
              </div>
            )}
            {showAdvancedTools && (
              <button
                onClick={() => {
                  if (!selectedWall) return;
                  const wallId = selectedWall.id;
                  onRemoveWall(wallId);
                  advanceAfterReview('wall', wallId);
                }}
                disabled={!selectedWall}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-200 light:text-red-900 transition-colors hover:border-red-400/40 hover:bg-red-500/15 disabled:opacity-40"
              >
                <Trash2 size={13} />刪除選取牆線
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuideStep('openings')}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-on-primary hover:bg-primary-hover"
            >
              牆線看起來正確，下一步 <ArrowRight size={12} />
            </button>
          </div>

          {/* Opening management */}
          <div className={`${guideStep === 'openings' ? '' : 'hidden'} rounded-lg border border-line bg-panel/60 p-3`}>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <DoorOpen size={13} className="text-emerald-400 light:text-emerald-900" />開口管理
              </div>
              {isAIDetectingDoors && (
                <span className="flex items-center gap-1 text-xs text-indigo-400 light:text-indigo-900">
                  <RefreshCw size={10} className="animate-spin" />AI 偵測中
                </span>
              )}
            </div>

            {onAIDetectOpenings && (
              <button
                type="button"
                onClick={() => void onAIDetectOpenings()}
                disabled={isAIDetectingDoors}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2 py-2 text-xs font-bold text-indigo-200 light:text-indigo-900 transition-colors hover:border-indigo-400/50 disabled:opacity-50"
              >
                <ScanLine size={12} />{isAIDetectingDoors ? 'AI 偵測中…' : 'AI 輔助找門窗候選'}
              </button>
            )}

            {layout.openings.some(opening => opening.confidence !== 1) && onClearDetectedOpenings && (
              <button
                type="button"
                onClick={onClearDetectedOpenings}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-edge bg-canvas px-2 py-2 text-xs text-muted transition-colors hover:border-red-500/40 hover:text-red-200 light:hover:text-red-900"
              >
                <Trash2 size={12} />清除自動偵測候選
              </button>
            )}

            {onAccessChange && access.map(review=>(
              <SlidingAccess key={review.opening.id} review={review} mode="edit" onChange={side=>{
                setSelectedOpeningId(review.opening.id);
                if(side) onAccessChange(applyAccess(layout,{[review.opening.id]:side}));
              }}/>
            ))}
            {/* Manual mark toggle */}
            <button
              onClick={() => addMode ? (setAddMode(false), setPendingPx(null)) : (setAddMode(true), setAddWallMode(false))}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-bold transition-colors ${
                addMode
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-300 light:text-amber-900 hover:border-amber-400/60'
                  : 'border-edge bg-panel text-muted hover:border-subtle/50 hover:text-ink'
              }`}
            >
              {addMode ? <X size={12} /> : <MousePointer2 size={12} />}
              {addMode ? '退出標記模式' : '手動加入門口'}
            </button>

            {addMode && !pendingPx && (
              <p className="mt-2 text-center text-xs leading-relaxed text-subtle">
                點選平面圖上的門口位置<br />
                <span className="text-amber-400 light:text-amber-900">Esc 可退出</span>
              </p>
            )}

            {addMode && pendingPx && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-amber-300 light:text-amber-900">設定開口資訊</p>
                  <button onClick={() => setPendingPx(null)} className="text-subtle hover:text-ink"><X size={11} /></button>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-canvas p-1">
                  {([{ value: 'door' as const, label: '門口' }, { value: 'window' as const, label: '窗戶' }]).map(option => (
                    <button key={option.value} type="button" onClick={() => { setPendingOpeningType(option.value); setPendingWidth(option.value === 'door' ? '90' : '120'); }} className={`rounded px-2 py-1 text-xs font-bold ${pendingOpeningType === option.value ? 'bg-amber-400 text-black' : 'text-subtle hover:text-ink'}`}>{option.label}</button>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => setPendingOrientation('H')}
                    className={`flex-1 rounded py-1 text-xs font-bold transition-colors ${pendingOrientation === 'H' ? 'bg-amber-400 text-black' : 'bg-control text-subtle hover:text-ink'}`}>
                    水平牆
                  </button>
                  <button onClick={() => setPendingOrientation('V')}
                    className={`flex-1 rounded py-1 text-xs font-bold transition-colors ${pendingOrientation === 'V' ? 'bg-amber-400 text-black' : 'bg-control text-subtle hover:text-ink'}`}>
                    垂直牆
                  </button>
                </div>
                <p className={`text-xs leading-relaxed ${pendingSnap ? 'text-subtle' : 'text-orange-400 light:text-orange-900'}`}>
                  {pendingSnap
                    ? `將貼齊牆線 ${pendingSnap.wall.id}（圖上橘色標記＝實際落點，若非預期請改點旁邊或切換水平/垂直）`
                    : '附近沒有可貼齊的牆線，將以原始點座標放置（不會嵌入牆體）'}
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number" min="50" max="200" step="5"
                    value={pendingWidth}
                    onChange={e => setPendingWidth(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleConfirmAddOpening()}
                    placeholder="寬度"
                    className="min-w-0 flex-1 rounded border border-edge bg-canvas px-2 py-1.5 text-xs text-ink outline-none focus:border-amber-400/50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <span className="text-xs text-subtle">cm</span>
                  <button
                    onClick={handleConfirmAddOpening}
                    disabled={!onAddOpening}
                    className="flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1.5 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-40"
                  >
                    <Plus size={11} />加入
                  </button>
                </div>
              </div>
            )}

            {/* Delete selected opening */}
            {layout.openings.length > 0 && (
              <div className="mt-2">
                {selectedOpening ? (
                  <div className="space-y-2">
                    {onUpdateOpening && (
                      <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas/70 p-2">
                        <label className="text-xs text-subtle">類型
                          <select value={selectedOpening.type} onChange={event => onUpdateOpening(selectedOpening.id, { type: event.target.value as 'door' | 'window', heightCm: undefined, sillHeightCm: event.target.value === 'window' ? (selectedOpening.sillHeightCm ?? 90) : undefined })} className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink">
                            <option value="door">門口</option><option value="window">窗戶</option>
                          </select>
                        </label>
                        <label className="text-xs text-body">{selectedOpening.type === 'door' ? '門洞高度' : '窗洞高度'}（cm）
                          <input key={selectedOpening.id + '-height-' + selectedOpening.type + selectedOpening.heightCm}
                            type="number" min="10" max="600" step="0.1" disabled={layout.locked}
                            placeholder={String(elevation.height)} defaultValue={selectedOpening.heightCm ?? ''}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            onBlur={e => {
                              const n = e.currentTarget.valueAsNumber;
                              if (!e.currentTarget.value && selectedOpening.heightCm !== undefined) {
                                onUpdateOpening(selectedOpening.id, { heightCm: undefined });
                              } else if (n >= 10 && n <= 600 && n !== selectedOpening.heightCm) {
                                onUpdateOpening(selectedOpening.id, { heightCm: +n.toFixed(1) });
                              } else e.currentTarget.value = String(selectedOpening.heightCm ?? '');
                            }} className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink placeholder:text-muted" />
                        </label>
                        <label className="text-xs text-body">開口寬度（cm）
                          <input key={selectedOpening.id + '-' + selectedOpening.widthCm} type="number" min="20" max="500" step="0.1" defaultValue={+selectedOpening.widthCm.toFixed(1)}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            onBlur={e => {
                              const n = e.currentTarget.valueAsNumber;
                              if (n >= 20 && n <= 500 && n !== +selectedOpening.widthCm.toFixed(1)) onUpdateOpening(selectedOpening.id, {widthCm:n});
                              else e.currentTarget.value = String(+selectedOpening.widthCm.toFixed(1));
                            }} className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink" />
                        </label>
                        <p className="col-span-2 text-xs leading-5 text-body">
                          {elevation.measured ? '已指定高度，清空可恢復預設。' : '高度採用預設值，可填入實測值。'}
                          {elevation.clipped && <span role="alert" className="block text-amber-200 light:text-amber-900">
                            開口頂端超過牆高 {wallHeightCm} cm，{elevation.head - elevation.sill < 10 ? '無法建立開口。' : '模型僅顯示至牆頂。'}
                          </span>}
                        </p>
                        {selectedOpening.type === 'door' && (
                          <div className="col-span-2 rounded-lg bg-teal-950/60 light:bg-teal-100 p-2 text-xs text-teal-100 light:text-teal-900">
                            {passage === null ? '開口重疊或超過牆端，請核對位置。' :
                              <>模型淨寬約 {+passage.width.toFixed(1)} cm · 淨高約 {+passage.height.toFixed(1)} cm{passage.height < 180 ? ' · 淨高不足 180 cm，漫遊無法通過' : passage.width < 75 && ' · 偏窄，請核對比例與現場尺寸'}</>}
                            <div className="mt-2 flex items-center gap-1">
                              <span>試調門洞</span>
                              {[85,90,100].map(n => <button key={n} disabled={layout.locked}
                                onClick={() => onUpdateOpening(selectedOpening.id,{widthCm:n})}
                                className="rounded bg-teal-900 light:bg-teal-200 px-2 py-1.5 hover:bg-teal-700 light:hover:bg-teal-300">{n} cm</button>)}
                            </div>
                          </div>
                        )}
                        {selectedOpening.type === 'door' ? (
                          <>
                            <label className="text-xs text-subtle">形式
                              <select value={selectedOpening.openingStyle ?? 'swing'} onChange={event => onUpdateOpening(selectedOpening.id, { openingStyle: event.target.value as 'swing' | 'sliding' | 'open' })} className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink"><option value="swing">平開門</option><option value="sliding">拉門</option><option value="open">開放入口</option></select>
                            </label>
                            {(selectedOpening.openingStyle ?? 'swing') === 'swing' && (
                              <>
                                <label className="text-xs text-body">鉸鏈位置
                                  <select className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink"
                                    value={selectedOpening.swingDirection ?? 'unknown'}
                                    onChange={event => onUpdateOpening(selectedOpening.id, {
                                      swingDirection: event.target.value as EmptySpaceOpening['swingDirection'],
                                    })}>
                                    <option value="unknown">待確認</option>
                                    <option value="left">{planDirection(selectedOpening.rotation + Math.PI)}端</option>
                                    <option value="right">{planDirection(selectedOpening.rotation)}端</option>
                                  </select>
                                </label>
                                <label className="col-span-2 text-xs text-body">開門方向（依圖面）
                                  <select className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink"
                                    value={selectedOpening.swingSide ?? ''}
                                    onChange={e => onUpdateOpening(selectedOpening.id, {
                                      swingSide: e.target.value === '' ? undefined : e.target.value === '1' ? 1 : -1,
                                    })}>
                                    <option value="">待確認</option>
                                    {[1, -1].map(sign => (
                                      <option key={sign} value={sign}>往{planDirection(selectedOpening.rotation + sign * Math.PI / 2)}</option>
                                    ))}
                                  </select>
                                </label>
                              </>
                            )}
                          </>
                        ) : (
                          <label className="text-xs text-body">窗台高度（cm）
                            <input type="number" min="0" max="600" disabled={layout.locked} value={selectedOpening.sillHeightCm ?? 90} onChange={event => onUpdateOpening(selectedOpening.id, { sillHeightCm: Math.min(600, Math.max(0, Number(event.target.value) || 0)) })} className="mt-1 w-full rounded border border-edge bg-canvas px-2 py-1.5 text-ink" />
                          </label>
                        )}
                      </div>
                    )}
                    {reviewStatus(selectedOpening) === 'pending' && onReviewOpening && (
                      <button
                        type="button"
                        onClick={() => {
                          onReviewOpening(selectedOpening.id);
                          advanceAfterReview('opening', selectedOpening.id);
                        }}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-2 text-xs font-bold text-emerald-200 light:text-emerald-900 hover:border-emerald-400"
                      >
                        <BadgeCheck size={12} />正確，確認並看下一項
                      </button>
                    )}
                    <button
                      onClick={() => {
                        const openingId = selectedOpening.id;
                        onRemoveOpening?.(openingId);
                        advanceAfterReview('opening', openingId);
                      }}
                      disabled={!onRemoveOpening}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-200 light:text-red-900 transition-colors hover:border-red-400/40 hover:bg-red-500/15 disabled:opacity-40"
                    >
                      <Trash2 size={13} />刪除選取開口
                    </button>
                  </div>
                ) : (
                  <p className="text-center text-xs leading-relaxed text-subtle">
                    點選圖上<span className="text-emerald-400 light:text-emerald-900">綠色標記</span>可選取開口<br />
                    {onUpdateOpening && <>直接拖曳標記可自由調整位置</>}
                  </p>
                )}
              </div>
            )}
            {pendingOpeningCount > 0 && onConfirmAllOpenings && (
              <button
                type="button"
                onClick={onConfirmAllOpenings}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-edge bg-canvas px-2 py-2 text-xs font-bold text-body hover:border-emerald-500/50 hover:text-emerald-200 light:hover:text-emerald-900"
              >
                <CheckCircle2 size={12} />全部門窗都正確
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuideStep('review')}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-on-primary hover:bg-primary-hover"
            >
              查看檢查結果 <ArrowRight size={12} />
            </button>
          </div>

          {guideStep === 'review' && (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3">
              <p className="text-sm font-bold text-emerald-100 light:text-emerald-900">格局確認摘要</p>
              <div className="mt-3 space-y-2 text-xs">
                {[
                  ['比例', layout.scale.confidence === 'calibrated' ? '已校正' : '仍為估算'],
                  ['房間範圍', layout.rooms.length > 0 ? `${layout.rooms.length} 個` : '尚未框選'],
                  ['牆線', `${layout.walls.length} 段`],
                  ['門窗開口', `${layout.openings.length} 處`],
                  ['待確認', totalPendingCount === 0 ? '全部完成' : `${totalPendingCount} 項`],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between rounded-lg bg-canvas/70 px-2.5 py-2">
                    <span className="text-subtle">{label}</span>
                    <span className="font-bold text-ink">{value}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-subtle">請再看一次圖上的房間邊界與門窗位置；確認後即可進入家具配置。</p>
            </div>
          )}

          </div>

        </div>{/* end scrollable body */}

        {/* Confirm footer */}
        {onConfirmLayout && (
          <div className="flex-shrink-0 border-t border-line p-3">
            {!canLockLayout && (
              <div className="text-xs leading-relaxed text-amber-200 light:text-amber-900">
                <details className="mb-2"><summary className="cursor-pointer py-1">鎖定格局前還需確認（{completionBlockers.length} 類）</summary>
                  <ul className="mt-1 space-y-0.5">
                    {completionBlockers.map(blocker => <li key={blocker}>• {blocker}</li>)}
                  </ul>
                </details>
                <button
                  type="button"
                  onClick={onConfirmLayout}
                  className="w-full rounded-lg bg-teal-100 py-2.5 font-semibold text-teal-950 hover:bg-white"
                >
                  直接查看 3D，保留待確認項目
                </button>
              </div>
            )}
            {canLockLayout && <button
              onClick={() => {
                onSetLocked?.(true);
                onConfirmLayout();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-xs font-bold text-on-primary transition-colors hover:bg-primary-hover active:scale-[0.98]"
            >
              {isLocked ? '格局已鎖定，開始配置家具' : '確認並鎖定格局，開始配置家具'}
              <ArrowRight size={13} />
            </button>}
          </div>
        )}
      </aside>
    </div>
  );
};
