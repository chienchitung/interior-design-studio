import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Ruler, Trash2, ArrowRight, DoorOpen, MousePointer2, X, Plus, GitBranch, ScanLine } from 'lucide-react';
import { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceRoom, EmptySpaceWall, RoomType, ROOM_TYPE_LABELS } from '../types';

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

interface FloorPlanAnalysisWorkbenchProps {
  floorPlan: File;
  layout: EmptySpaceLayout;
  isAnalyzing: boolean;
  isAIDetectingDoors?: boolean;
  onCalibrateScale: (wallId: string, actualLengthCm: number) => void;
  onRemoveWall: (wallId: string) => void;
  onRemoveOpening?: (openingId: string) => void;
  onClearDetectedOpenings?: () => void;
  onAddOpening?: (opening: Omit<EmptySpaceOpening, 'id'>) => void;
  onAddWall?: (wall: Omit<EmptySpaceWall, 'id'>) => void;
  onAddRoom?: (room: Omit<EmptySpaceRoom, 'id'>) => void;
  onRemoveRoom?: (roomId: string) => void;
  defaultRoomType?: RoomType;
  onAIDetectOpenings?: () => Promise<void>;
  onUpdateWall?: (wallId: string, pixel: PixelState) => void;
  onUpdateOpening?: (openingId: string, updates: { x: number; y: number; hostWallId?: string; rotation: number }) => void;
  onReanalyze: () => void;
  onConfirmLayout?: () => void;
}

const getWallLengthCm = (wall: EmptySpaceWall) => Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);

export const FloorPlanAnalysisWorkbench: React.FC<FloorPlanAnalysisWorkbenchProps> = ({
  floorPlan,
  layout,
  isAnalyzing,
  isAIDetectingDoors,
  onCalibrateScale,
  onRemoveWall,
  onRemoveOpening,
  onClearDetectedOpenings,
  onAddOpening,
  onAddWall,
  onAddRoom,
  onRemoveRoom,
  defaultRoomType = RoomType.LIVING_ROOM,
  onAIDetectOpenings,
  onUpdateWall,
  onUpdateOpening,
  onReanalyze,
  onConfirmLayout,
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

  // Draw-a-new-wall mode: mousedown-drag-mouseup on the canvas, auto-snapped to the
  // dominant axis so a manually added wall stays orthogonal like the rest of the plan.
  const [addWallMode, setAddWallMode] = useState(false);
  const wallDrawRef = useRef<WallDrawState>(null);
  const [wallDrawPreview, setWallDrawPreview] = useState<WallDrawState>(null);
  const [roomDrawMode, setRoomDrawMode] = useState(false);
  const roomDrawRef = useRef<RoomDrawState>(null);
  const [roomDrawPreview, setRoomDrawPreview] = useState<RoomDrawState>(null);
  const [roomDraftType, setRoomDraftType] = useState<RoomType>(defaultRoomType);
  const [roomDraftName, setRoomDraftName] = useState(ROOM_TYPE_LABELS[defaultRoomType].split(' ')[0]);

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
      if (e.key !== 'Escape') return;
      if (pendingPx) { setPendingPx(null); return; }
      if (addMode) { setAddMode(false); return; }
      if (addWallMode) { setAddWallMode(false); return; }
      if (roomDrawMode) { setRoomDrawMode(false); return; }
      if (filterMode) setFilterMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addMode, addWallMode, roomDrawMode, pendingPx, filterMode]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const srcW = Math.max(1, layout.sourceImage.widthPx);
    const update = () => {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0) setSvgScale(rect.width / srcW);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(svg);
    return () => ro.disconnect();
  }, [layout.sourceImage.widthPx]);

  const selectedWall = useMemo(() => layout.walls.find(w => w.id === selectedWallId) ?? null, [layout.walls, selectedWallId]);
  const selectedOpening = useMemo(() => layout.openings.find(op => op.id === selectedOpeningId) ?? null, [layout.openings, selectedOpeningId]);
  const selectedWallLength = selectedWall ? getWallLengthCm(selectedWall) : 0;
  const actualLength = Number(knownLengthCm);
  const canCalibrate = Boolean(selectedWall && Number.isFinite(actualLength) && actualLength > 0);
  const drawingWidth = Math.max(1, layout.sourceImage.widthPx);
  const drawingHeight = Math.max(1, layout.sourceImage.heightPx);

  const openingPixels = useMemo(() => {
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    return layout.openings.map(op => {
      const px = cx + op.x / cpp;
      const py = cy + op.y / cpp;
      const hw = (op.widthCm / 2) / cpp;
      const isH = Math.abs(op.rotation) < 0.1;
      return {
        id: op.id,
        cx: px, cy: py,
        x1: isH ? px - hw : px, y1: isH ? py : py - hw,
        x2: isH ? px + hw : px, y2: isH ? py : py + hw,
        hitW: Math.max(16, hw * 2 + 8),
      };
    });
  }, [layout.openings, layout.sourceImage, layout.scale.cmPerPixel]);

  // Wall visual: one colour (cyan) for all walls; yellow when selected; dim when in opening mode
  const getWallStyle = (wall: EmptySpaceWall) => {
    const selected = wall.id === selectedWallId;
    const baseSw = Math.max(3, Math.min(12, wall.pixel?.thicknessPx ?? 4));
    if (selected) return { stroke: '#facc15', opacity: 0.97, sw: baseSw + 1 };
    if (filterMode === 'openings') return { stroke: '#22d3ee', opacity: 0.18, sw: baseSw };
    return { stroke: '#22d3ee', opacity: filterMode === 'walls' ? 0.92 : 0.65, sw: baseSw };
  };

  // Opening visual: green when normal; orange when selected; dim in wall mode
  const getOpeningStyle = (opId: string) => {
    const selected = opId === selectedOpeningId;
    if (selected) return { color: '#f97316', opacity: 1.0, dashed: false };
    if (filterMode === 'walls') return { color: '#4ade80', opacity: 0.18, dashed: true };
    return { color: '#4ade80', opacity: filterMode === 'openings' ? 1.0 : 0.82, dashed: true };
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
    if (addMode || addWallMode || roomDrawMode) return;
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
    if (roomDrawMode) {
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

  const handleConfirmAddOpening = () => {
    if (!pendingPx || !onAddOpening) return;
    const { drawingBoundsPx } = layout.sourceImage;
    const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
    const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
    const cpp = layout.scale.cmPerPixel;
    const openingOrientation = pendingSnap?.orientation ?? pendingOrientation;
    onAddOpening({
      type: 'door',
      x: pendingSnap?.x ?? (pendingPx.x - cx) * cpp,
      y: pendingSnap?.y ?? (pendingPx.y - cy) * cpp,
      widthCm: Math.max(50, Math.min(200, Number(pendingWidth) || 90)),
      rotation: openingOrientation === 'V' ? Math.PI / 2 : 0,
      hostWallId: pendingSnap?.wall.id,
      confidence: 1,
    });
    setPendingPx(null);
    setPendingWidth('90');
    setAddMode(false);
  };

  const handleCalibrate = () => {
    if (!selectedWall || !canCalibrate) return;
    onCalibrateScale(selectedWall.id, actualLength);
    setKnownLengthCm('');
    inputRef.current?.blur();
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px]">

      {/* ── Floor plan panel ── */}
      <div className="relative min-h-0 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950">

        {/* Badge bar */}
        <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5">
          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold shadow-sm shadow-black/60 backdrop-blur-sm ${
            layout.scale.confidence === 'calibrated'
              ? 'border-emerald-500/50 bg-emerald-900/80 text-emerald-200'
              : 'border-amber-500/50 bg-amber-900/80 text-amber-200'
          }`}>
            {layout.scale.confidence === 'calibrated' ? '比例已校正' : '比例待校正'}
          </span>

          <button
            onClick={() => toggleFilter('walls')}
            title="點擊高亮所有牆線"
            className={`rounded-full border px-2.5 py-1 text-[10px] font-bold shadow-sm shadow-black/60 backdrop-blur-sm transition-colors ${
              filterMode === 'walls'
                ? 'border-cyan-400/70 bg-cyan-800/90 text-cyan-100 ring-1 ring-cyan-400/40'
                : 'border-cyan-500/50 bg-neutral-900/90 text-cyan-300 hover:bg-neutral-800/90'
            }`}
          >
            牆線 {layout.walls.length}
          </button>

          {layout.openings.length > 0 && (
            <button
              onClick={() => toggleFilter('openings')}
              title="點擊高亮所有開口"
              className={`rounded-full border px-2.5 py-1 text-[10px] font-bold shadow-sm shadow-black/60 backdrop-blur-sm transition-colors ${
                filterMode === 'openings'
                  ? 'border-emerald-400/70 bg-emerald-800/90 text-emerald-100 ring-1 ring-emerald-400/40'
                  : 'border-emerald-500/50 bg-emerald-900/80 text-emerald-200 hover:bg-emerald-800/80'
              }`}
            >
              開口 {layout.openings.length}
            </button>
          )}

          {isAIDetectingDoors && (
            <span className="flex items-center gap-1 rounded-full border border-indigo-500/50 bg-indigo-900/80 px-2.5 py-1 text-[10px] font-bold text-indigo-200 shadow-sm shadow-black/60 backdrop-blur-sm">
              <RefreshCw size={9} className="animate-spin" />
              AI 偵測中
            </span>
          )}
        </div>

        {/* Floor plan image + SVG overlay */}
        <div className="flex h-full w-full items-center justify-center p-3">
          <div className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-neutral-800 bg-white shadow-2xl shadow-black/40">
            {imageUrl && (
              <img
                src={imageUrl}
                alt="平面圖"
                className="block max-h-[calc(100vh-200px)] w-auto max-w-full select-none object-contain"
                draggable={false}
              />
            )}
            <svg
              ref={svgRef}
              className={`absolute inset-0 h-full w-full ${addMode || addWallMode || roomDrawMode ? 'cursor-crosshair' : ''}`}
              viewBox={`0 0 ${drawingWidth} ${drawingHeight}`}
              preserveAspectRatio="xMidYMid meet"
              onClick={handleSvgClick}
              onMouseDown={handleWallDrawMouseDown}
            >
              {/* Confirmed room ranges */}
              {layout.rooms.map(room => {
                const { drawingBoundsPx } = layout.sourceImage;
                const cx = (drawingBoundsPx.minX + drawingBoundsPx.maxX) / 2;
                const cy = (drawingBoundsPx.minY + drawingBoundsPx.maxY) / 2;
                const cpp = layout.scale.cmPerPixel;
                const points = room.polygon.map(point => `${cx + point.x / cpp},${cy + point.y / cpp}`).join(' ');
                const first = room.polygon[0];
                return (
                  <g key={room.id} pointerEvents="none">
                    <polygon points={points} fill="rgba(168,85,247,0.13)" stroke="#c084fc" strokeWidth={Math.max(1, 2 / svgScale)} strokeDasharray={`${7 / svgScale} ${4 / svgScale}`} />
                    {first && <text x={cx + first.x / cpp + 8} y={cy + first.y / cpp + 18} fill="#e9d5ff" fontSize={Math.max(11, 13 / svgScale)} fontWeight="700">{room.name}</text>}
                  </g>
                );
              })}
              {/* Walls */}
              {layout.walls.map(wall => {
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
                      stroke={strokeColor} strokeWidth={Math.max(0.5, (selected || dragging ? 3 : 2) / svgScale)} strokeLinecap="round"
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
            </svg>

            {/* Legend */}
            <div className="pointer-events-none absolute bottom-2 right-2 z-10 rounded-lg border border-neutral-700/60 bg-neutral-900/90 px-2.5 py-2 text-[9px] leading-5 backdrop-blur-sm shadow-sm shadow-black/40">
              <div className="mb-0.5 font-bold text-neutral-400">圖例</div>
              <div className="flex items-center gap-1.5 text-neutral-300"><span className="inline-block h-0.5 w-4 rounded-full bg-cyan-400" />牆線</div>
              <div className="flex items-center gap-1.5 text-neutral-300"><span className="inline-block h-0.5 w-4 rounded-full bg-yellow-400" />已選取端點</div>
              <div className="flex items-center gap-1.5 text-neutral-300"><span className="inline-block h-2 w-2 rounded-full bg-violet-500" />彎折點</div>
              <div className="flex items-center gap-1.5 text-neutral-300"><span className="inline-block h-px w-4 border-t-2 border-dashed border-emerald-400" />開口</div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Sidebar ── */}
      <aside className="flex min-h-0 flex-col rounded-xl border border-neutral-800 bg-neutral-950/90">
        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">解析工作台</p>
            <p className="truncate text-[11px] text-neutral-500">{layout.imageName}</p>
          </div>
          <button
            onClick={onReanalyze}
            disabled={isAnalyzing}
            className="rounded-lg border border-neutral-800 p-2 text-neutral-400 transition-colors hover:border-neutral-700 hover:text-white disabled:opacity-50"
            title="重新解析"
          >
            <RefreshCw size={14} className={isAnalyzing ? 'animate-spin' : ''} />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">

          {layout.issues.length > 0 && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/8 p-3">
              <p className="mb-2 text-xs font-bold text-amber-200">解析後待確認</p>
              <div className="space-y-2">
                {layout.issues.filter(issue => issue.severity !== 'info' || issue.targetType === 'wall').slice(0, 5).map(issue => (
                  <button
                    key={issue.id}
                    type="button"
                    onClick={() => issue.targetId && setSelectedWallId(issue.targetId)}
                    className="block w-full rounded-md border border-neutral-800/80 bg-neutral-950/65 px-2.5 py-2 text-left"
                  >
                    <span className="block text-[10px] font-bold text-neutral-200">{issue.title}</span>
                    <span className="mt-0.5 block text-[10px] leading-relaxed text-neutral-500">{issue.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Scale calibration */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-bold text-neutral-200">
              <Ruler size={14} className="text-cyan-300" />比例校正
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500">
              <span>目前選取</span>
              <span className="font-mono text-neutral-300">{selectedWall?.id ?? '—'}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
              <span>估算長度</span>
              <span className="font-mono text-neutral-300">{selectedWallLength ? `${Math.round(selectedWallLength)} cm` : '—'}</span>
            </div>
            <div className="mt-3 flex gap-2">
              <input
                ref={inputRef}
                type="number" min="1" step="any"
                value={knownLengthCm}
                onChange={e => setKnownLengthCm(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleCalibrate()}
                placeholder="實際 cm"
                className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-white outline-none transition-colors placeholder:text-neutral-600 focus:border-cyan-500/70 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                onClick={handleCalibrate}
                disabled={!canCalibrate}
                className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-black transition-colors hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-500"
              >套用</button>
            </div>
          </div>

          {/* Wall operations */}
          <div className="rounded-lg border border-violet-500/25 bg-violet-500/8 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-bold text-violet-200">
              <ScanLine size={14} />目標房間範圍
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={roomDraftName}
                onChange={event => setRoomDraftName(event.target.value)}
                aria-label="房間名稱"
                className="min-w-0 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-[11px] text-white outline-none focus:border-violet-500"
              />
              <select
                value={roomDraftType}
                onChange={event => {
                  const type = event.target.value as RoomType;
                  setRoomDraftType(type);
                  setRoomDraftName(ROOM_TYPE_LABELS[type].split(' ')[0]);
                }}
                className="min-w-0 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-[11px] text-white outline-none focus:border-violet-500"
              >
                {Object.values(RoomType).map(type => <option key={type} value={type}>{ROOM_TYPE_LABELS[type]}</option>)}
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                setRoomDrawMode(prev => !prev);
                setAddMode(false);
                setAddWallMode(false);
                setPendingPx(null);
              }}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-bold transition-colors ${roomDrawMode ? 'border-violet-400 bg-violet-500/20 text-violet-100' : 'border-violet-500/30 bg-neutral-950 text-violet-300 hover:border-violet-400'}`}
            >
              {roomDrawMode ? <X size={12} /> : <ScanLine size={12} />}
              {roomDrawMode ? '取消框選' : '在圖上拖曳框選房間'}
            </button>
            {roomDrawMode && <p className="mt-2 text-center text-[10px] text-violet-300/70">從房間左上拖到右下；完成後可繼續建立其他房間。</p>}
            {layout.rooms.length > 0 && (
              <div className="mt-2 space-y-1">
                {layout.rooms.map(room => (
                  <div key={room.id} className="flex items-center justify-between rounded-md bg-neutral-950/70 px-2 py-1.5 text-[10px] text-neutral-300">
                    <span>{room.name} · {room.areaSqM ? `${layout.scale.confidence === 'calibrated' ? '' : '約 '}${room.areaSqM.toFixed(1)} m²${layout.scale.confidence === 'calibrated' ? '' : '（估算）'}` : '面積待確認'}</span>
                    {onRemoveRoom && <button onClick={() => onRemoveRoom(room.id)} className="text-neutral-600 hover:text-red-300" title="刪除房間範圍"><Trash2 size={11} /></button>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Wall operations */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-3">
            <p className="mb-2 text-xs font-bold text-neutral-200">牆線操作</p>

            {onAddWall && (
              <button
                onClick={() => addWallMode ? setAddWallMode(false) : (setAddWallMode(true), setAddMode(false), setPendingPx(null))}
                className={`mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-bold transition-colors ${
                  addWallMode
                    ? 'border-cyan-400/40 bg-cyan-500/12 text-cyan-300 hover:border-cyan-400/60'
                    : 'border-neutral-700 bg-neutral-900 text-neutral-400 hover:border-neutral-600 hover:text-white'
                }`}
              >
                {addWallMode ? <X size={12} /> : <Plus size={12} />}
                {addWallMode ? '退出繪製模式' : '手動新增牆線'}
              </button>
            )}
            {addWallMode && (
              <p className="mb-2 text-center text-[10px] leading-relaxed text-cyan-400/70">
                按住拖曳畫出新牆線（自動吸附水平/垂直）<br />
                <span className="text-cyan-400/50">Esc 可退出</span>
              </p>
            )}

            {selectedWall && onUpdateWall && !addWallMode && (
              <p className="mb-2 text-center text-[10px] leading-relaxed text-neutral-500">
                拖曳牆身可整條移動，拖曳黃點調整端點，拖曳紫點調整彎折
              </p>
            )}
            {/* Bend point controls */}
            {selectedWall && onUpdateWall && (
              <div className="mb-2 flex gap-1.5">
                <button
                  onClick={handleAddControlPoint}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/10 px-2 py-1.5 text-[11px] font-bold text-violet-300 transition-colors hover:border-violet-400/40 hover:bg-violet-500/15"
                  title="在中間加入彎折點"
                >
                  <GitBranch size={11} />加入彎折
                </button>
                {(selectedWall.pixel?.controlPoints?.length ?? 0) > 0 && (
                  <button
                    onClick={handleRemoveControlPoints}
                    className="flex items-center justify-center gap-1 rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-[11px] text-neutral-400 transition-colors hover:border-neutral-600 hover:text-white"
                    title="移除所有彎折點，恢復直線"
                  >
                    <X size={11} />拉直
                  </button>
                )}
              </div>
            )}
            <button
              onClick={() => selectedWall && onRemoveWall(selectedWall.id)}
              disabled={!selectedWall}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-200 transition-colors hover:border-red-400/40 hover:bg-red-500/15 disabled:opacity-40"
            >
              <Trash2 size={13} />刪除選取牆線
            </button>
          </div>

          {/* Opening management */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-3">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-200">
                <DoorOpen size={13} className="text-emerald-400" />開口管理
              </div>
              {isAIDetectingDoors && (
                <span className="flex items-center gap-1 text-[10px] text-indigo-400">
                  <RefreshCw size={10} className="animate-spin" />AI 偵測中
                </span>
              )}
            </div>

            {onAIDetectOpenings && (
              <button
                type="button"
                onClick={() => void onAIDetectOpenings()}
                disabled={isAIDetectingDoors}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2 py-2 text-[11px] font-bold text-indigo-200 transition-colors hover:border-indigo-400/50 disabled:opacity-50"
              >
                <ScanLine size={12} />{isAIDetectingDoors ? 'AI 偵測中…' : 'AI 輔助找門窗候選'}
              </button>
            )}

            {layout.openings.some(opening => opening.confidence !== 1) && onClearDetectedOpenings && (
              <button
                type="button"
                onClick={onClearDetectedOpenings}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-2 text-[11px] text-neutral-400 transition-colors hover:border-red-500/40 hover:text-red-200"
              >
                <Trash2 size={12} />清除自動偵測候選
              </button>
            )}

            {/* Manual mark toggle */}
            <button
              onClick={() => addMode ? (setAddMode(false), setPendingPx(null)) : (setAddMode(true), setAddWallMode(false))}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] font-bold transition-colors ${
                addMode
                  ? 'border-amber-400/40 bg-amber-500/12 text-amber-300 hover:border-amber-400/60'
                  : 'border-neutral-700 bg-neutral-900 text-neutral-400 hover:border-neutral-600 hover:text-white'
              }`}
            >
              {addMode ? <X size={12} /> : <MousePointer2 size={12} />}
              {addMode ? '退出標記模式' : '手動加入門口'}
            </button>

            {addMode && !pendingPx && (
              <p className="mt-2 text-center text-[10px] leading-relaxed text-neutral-500">
                點選平面圖上的門口位置<br />
                <span className="text-amber-400/60">Esc 可退出</span>
              </p>
            )}

            {addMode && pendingPx && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-bold text-amber-300/90">設定開口資訊</p>
                  <button onClick={() => setPendingPx(null)} className="text-neutral-500 hover:text-white"><X size={11} /></button>
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => setPendingOrientation('H')}
                    className={`flex-1 rounded py-1 text-[10px] font-bold transition-colors ${pendingOrientation === 'H' ? 'bg-amber-400 text-black' : 'bg-neutral-800 text-neutral-500 hover:text-white'}`}>
                    水平牆
                  </button>
                  <button onClick={() => setPendingOrientation('V')}
                    className={`flex-1 rounded py-1 text-[10px] font-bold transition-colors ${pendingOrientation === 'V' ? 'bg-amber-400 text-black' : 'bg-neutral-800 text-neutral-500 hover:text-white'}`}>
                    垂直牆
                  </button>
                </div>
                <p className={`text-[10px] leading-relaxed ${pendingSnap ? 'text-neutral-500' : 'text-orange-400'}`}>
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
                    className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-[11px] text-white outline-none focus:border-amber-400/50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <span className="text-[10px] text-neutral-500">cm</span>
                  <button
                    onClick={handleConfirmAddOpening}
                    disabled={!onAddOpening}
                    className="flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1.5 text-[11px] font-bold text-black hover:bg-emerald-400 disabled:opacity-40"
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
                  <button
                    onClick={() => { onRemoveOpening?.(selectedOpening.id); setSelectedOpeningId(''); }}
                    disabled={!onRemoveOpening}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-200 transition-colors hover:border-red-400/40 hover:bg-red-500/15 disabled:opacity-40"
                  >
                    <Trash2 size={13} />刪除選取開口
                  </button>
                ) : (
                  <p className="text-center text-[10px] leading-relaxed text-neutral-500">
                    點選圖上<span className="text-emerald-400">綠色標記</span>可選取開口<br />
                    {onUpdateOpening && <>直接拖曳標記可自由調整位置</>}
                  </p>
                )}
              </div>
            )}
          </div>

        </div>{/* end scrollable body */}

        {/* Confirm footer */}
        {onConfirmLayout && (
          <div className="flex-shrink-0 border-t border-neutral-800 p-3">
            {layout.scale.confidence !== 'calibrated' && (
              <div className="mb-2 rounded-lg border border-amber-500/20 bg-amber-500/8 px-2.5 py-2 text-[10px] leading-relaxed text-amber-300/80">
                <p>先選取一段已知長度的牆並輸入實際公分，才能得到可比較家具比例的 3D。</p>
                <button
                  type="button"
                  onClick={onConfirmLayout}
                  className="mt-1.5 font-semibold text-amber-200 underline underline-offset-2 hover:text-white"
                >
                  暫時以估算比例預覽
                </button>
              </div>
            )}
            <button
              onClick={onConfirmLayout}
              disabled={layout.scale.confidence !== 'calibrated'}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-white px-3 py-2.5 text-xs font-bold text-black transition-colors hover:bg-neutral-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500 disabled:hover:bg-neutral-800"
            >
              {layout.scale.confidence === 'calibrated' ? '確認格局，開始配置家具' : '校正比例後開始精準配置'}
              <ArrowRight size={13} />
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
