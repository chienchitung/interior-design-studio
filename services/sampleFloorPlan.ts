import type { EmptySpaceLayout, RoomFurniture, RoomType } from '../types';

/**
 * Generates a calibrated, realistic 2-bedroom + living/dining modern Taiwanese apartment
 * (~17.8 坪 / 58.8 m², 840 × 700 cm) so beginners can explore 3D walkthrough, lighting,
 * finishes, furniture resizing, and GLB import in one click without uploading a file.
 */
export function createSampleApartmentData(): {
  layout: EmptySpaceLayout;
  roomFurniture: RoomFurniture;
  heightCm: number;
} {
  // Coordinates centered around (0, 0): X in [-420, 420] (840 cm), Y in [-350, 350] (700 cm)
  const cmPerPixel = 1;
  const widthPx = 960;
  const heightPx = 820;
  const cx = widthPx / 2;
  const cy = heightPx / 2;
  const toPx = (x: number, y: number) => ({ x: cx + x / cmPerPixel, y: cy + y / cmPerPixel });

  const makeWall = (id: string, x1: number, y1: number, x2: number, y2: number, thicknessCm = 15) => {
    const p1 = toPx(x1, y1);
    const p2 = toPx(x2, y2);
    return {
      id,
      x1,
      y1,
      x2,
      y2,
      thicknessCm,
      confidence: 1,
      reviewStatus: 'confirmed' as const,
      pixel: { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, thicknessPx: thicknessCm / cmPerPixel },
    };
  };

  const makeOpening = (
    id: string,
    type: 'door' | 'window',
    x: number,
    y: number,
    widthCm: number,
    rotation: number,
    hostWallId: string,
    sillHeightCm?: number,
  ) => {
    const pt = toPx(x, y);
    return {
      id,
      type,
      x,
      y,
      widthCm,
      rotation,
      hostWallId,
      confidence: 1,
      reviewStatus: 'confirmed' as const,
      sillHeightCm,
      pixel: { centerX: pt.x, centerY: pt.y, spanPx: widthCm / cmPerPixel },
    };
  };

  // Layout (840 × 700 cm = 58.8 m² / ~17.8 坪):
  // Left wing (x: -420..60, y: -350..350, 480 × 700 cm = 33.6 m²): Living & Dining Room
  // Right top (x: 60..420, y: -350..-50, 360 × 300 cm = 10.8 m²): Master Bedroom
  // Right middle (x: 60..420, y: -50..110, 360 × 160 cm = 5.76 m²): Scandinavian Bathroom
  // Right bottom (x: 60..420, y: 110..350, 360 × 240 cm = 8.64 m²): Study / Guest Room
  const walls = [
    makeWall('w-top', -420, -350, 420, -350, 18),
    makeWall('w-bottom', -420, 350, 420, 350, 18),
    makeWall('w-left', -420, -350, -420, 350, 18),
    makeWall('w-right', 420, -350, 420, 350, 18),
    makeWall('w-mid-v', 60, -350, 60, 350, 14),
    makeWall('w-bath-top', 60, -50, 420, -50, 14),
    makeWall('w-bath-bottom', 60, 110, 420, 110, 14),
  ];

  const openings = [
    // Front entry door on bottom-left wall
    makeOpening('op-entry', 'door', -270, 350, 100, 0, 'w-bottom'),
    // Large floor-to-ceiling balcony window in living room (top wall)
    makeOpening('op-living-win', 'window', -180, -350, 240, 0, 'w-top', 45),
    // Master bedroom window (top-right)
    makeOpening('op-bed-win', 'window', 240, -350, 160, 0, 'w-top', 85),
    // Bathroom high clerestory window (right wall)
    makeOpening('op-bath-win', 'window', 420, 30, 90, Math.PI / 2, 'w-right', 135),
    // Study room window (right wall)
    makeOpening('op-study-win', 'window', 420, 230, 120, Math.PI / 2, 'w-right', 90),
    // Interior door to Master Bedroom (90cm comfortable swing doorway)
    makeOpening('op-bed-door', 'door', 60, -108, 90, Math.PI / 2, 'w-mid-v'),
    // Interior door to Bathroom (84cm accessible wet-room doorway)
    makeOpening('op-bath-door', 'door', 60, 32, 84, Math.PI / 2, 'w-mid-v'),
    // Interior door to Study Room (90cm comfortable doorway)
    makeOpening('op-study-door', 'door', 60, 230, 90, Math.PI / 2, 'w-mid-v'),
  ];

  const rooms: EmptySpaceLayout['rooms'] = [
    {
      id: 'sample-living',
      name: '客餐廚空間',
      type: 'Living Room' as RoomType,
      areaSqM: 33.6,
      reviewStatus: 'confirmed',
      polygon: [
        { x: -420, y: -350 },
        { x: 60, y: -350 },
        { x: 60, y: 350 },
        { x: -420, y: 350 },
      ],
    },
    {
      id: 'sample-master',
      name: '主臥室',
      type: 'Bedroom' as RoomType,
      areaSqM: 10.8,
      reviewStatus: 'confirmed',
      polygon: [
        { x: 60, y: -350 },
        { x: 420, y: -350 },
        { x: 420, y: -50 },
        { x: 60, y: -50 },
      ],
    },
    {
      id: 'sample-bath',
      name: '衛浴',
      type: 'Bathroom' as RoomType,
      areaSqM: 5.76,
      reviewStatus: 'confirmed',
      polygon: [
        { x: 60, y: -50 },
        { x: 420, y: -50 },
        { x: 420, y: 110 },
        { x: 60, y: 110 },
      ],
    },
    {
      id: 'sample-study',
      name: '書房兼客房',
      type: 'Home Office' as RoomType,
      areaSqM: 8.64,
      reviewStatus: 'confirmed',
      polygon: [
        { x: 60, y: 110 },
        { x: 420, y: 110 },
        { x: 420, y: 350 },
        { x: 60, y: 350 },
      ],
    },
  ];

  const layout: EmptySpaceLayout = {
    source: 'floor_plan',
    imageName: '示範戶型-北歐兩房一廳一廚一衛.png',
    generatedAt: Date.now(),
    scale: {
      cmPerPixel,
      confidence: 'calibrated',
    },
    bounds: { minX: -420, minY: -350, maxX: 420, maxY: 350 },
    sourceImage: {
      widthPx,
      heightPx,
      drawingBoundsPx: { minX: cx - 420, minY: cy - 350, maxX: cx + 420, maxY: cy + 350 },
    },
    walls,
    openings,
    rooms,
    issues: [],
    diagnostics: {
      imageWidth: widthPx,
      imageHeight: heightPx,
      darkPixelRatio: 0.08,
      detectedHorizontalBands: 4,
      detectedVerticalBands: 3,
      averageWallConfidence: 1,
    },
  };

  const roomFurniture: RoomFurniture = {
    'sample-living': {
      items: [
        'area_rug',
        'living_sofa',
        'living_coffee_table',
        'living_tv_console',
        'dining_set',
        'kitchen_fridge',
        'kitchen_sink',
        'kitchen_base',
        'kitchen_hob',
        'kitchen_upper',
        'kitchen_upper#2',
        'kitchen_hood',
        'floor_lamp',
        'plant',
        'wall_art',
      ],
      transforms: {
        // Living zone: Sofa on East side (rot 90 => faces West directly toward TV console on West wall)
        area_rug: { originCm: { x: -225, y: -135 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1.25 },
        living_sofa: { originCm: { x: -125, y: -135 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        living_coffee_table: { originCm: { x: -255, y: -135 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        living_tv_console: { originCm: { x: -388, y: -135 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        // Dining & Open Nordic Straight-Line Kitchen along South-West wall (faces East toward dining table, 136cm aisle)
        dining_set: { originCm: { x: -135, y: 155 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        kitchen_fridge: { originCm: { x: -376, y: 65 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        kitchen_sink: { originCm: { x: -380, y: 143 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        kitchen_base: { originCm: { x: -380, y: 216 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1, dimensions: { width: 65 } },
        kitchen_hob: { originCm: { x: -380, y: 286 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        kitchen_upper: { originCm: { x: -392, y: 143 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        'kitchen_upper#2': { originCm: { x: -392, y: 216 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1, dimensions: { width: 65 } },
        kitchen_hood: { originCm: { x: -388, y: 286 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
        floor_lamp: { originCm: { x: -88, y: -260 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 135, scale: 1 },
        plant: { originCm: { x: -365, y: -285 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        wall_art: { originCm: { x: -115, y: 334 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 180, scale: 1 },
      },
    },
    'sample-master': {
      items: ['bedroom_bed', 'bedroom_stands', 'wardrobe', 'plant'],
      transforms: {
        // Headboard on East wall (rot 270 => faces West) leaving generous walkway in front of wardrobe
        bedroom_bed: { originCm: { x: 308, y: -205 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 270, scale: 1 },
        bedroom_stands: {
          originCm: { x: 386, y: -205 },
          offsetXcm: 0,
          offsetZcm: 0,
          rotationDeg: 270,
          scale: 1,
          dimensions: { width: 252, depth: 40, height: 52 },
        },
        wardrobe: {
          originCm: { x: 96, y: -252 },
          offsetXcm: 0,
          offsetZcm: 0,
          rotationDeg: 90,
          scale: 1,
          dimensions: { width: 170, depth: 55, height: 220 },
        },
        plant: { originCm: { x: 265, y: -85 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 0.8 },
      },
    },
    'sample-bath': {
      items: ['bath_vanity', 'bath_toilet', 'bath_tub', 'plant'],
      transforms: {
        // Vanity & toilet on North wall (rot 0 => face South); soaking tub under East window; open full-length aisle
        bath_vanity: { originCm: { x: 155, y: -16 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        bath_toilet: { originCm: { x: 256, y: -8 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        bath_tub: { originCm: { x: 354, y: 30 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 270, scale: 0.88 },
        plant: { originCm: { x: 256, y: 84 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 0.62 },
      },
    },
    'sample-study': {
      items: ['office_desk', 'bookcase', 'floor_lamp'],
      transforms: {
        // Desk faces East window (rot 270); Bookcase against North partition wall (rot 0 => faces South)
        office_desk: { originCm: { x: 335, y: 230 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 270, scale: 1 },
        bookcase: { originCm: { x: 175, y: 136 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 },
        floor_lamp: { originCm: { x: 372, y: 314 }, offsetXcm: 0, offsetZcm: 0, rotationDeg: 45, scale: 1 },
      },
    },
  };

  return { layout, roomFurniture, heightCm: 280 };
}

/**
 * Renders a crisp architectural blueprint PNG File matching the sample layout's pixel
 * coordinates so both the 2D Calibration Workbench and 3D Viewer work seamlessly.
 */
export async function createSampleApartmentFloorPlanFile(layout: EmptySpaceLayout): Promise<File> {
  const { widthPx, heightPx } = layout.sourceImage;
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, widthPx, heightPx);

    // Subtle architectural drafting grid
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let x = 0; x < widthPx; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, heightPx);
      ctx.stroke();
    }
    for (let y = 0; y < heightPx; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(widthPx, y);
      ctx.stroke();
    }

    // Room labels
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    const cx = widthPx / 2;
    const cy = heightPx / 2;
    for (const room of layout.rooms) {
      const rx = room.polygon.reduce((s, p) => s + p.x, 0) / room.polygon.length;
      const ry = room.polygon.reduce((s, p) => s + p.y, 0) / room.polygon.length;
      ctx.fillText(room.name, cx + rx/layout.scale.cmPerPixel, cy + ry/layout.scale.cmPerPixel - 8);
      if (room.areaSqM) {
        ctx.font = '14px sans-serif';
        ctx.fillText(`${room.areaSqM.toFixed(1)} m²`, cx + rx/layout.scale.cmPerPixel, cy + ry/layout.scale.cmPerPixel + 16);
        ctx.font = 'bold 20px sans-serif';
      }
    }

    // Solid black structural walls
    ctx.strokeStyle = '#0f172a';
    ctx.lineCap = 'square';
    for (const w of layout.walls) {
      if (!w.pixel) continue;
      ctx.lineWidth = w.pixel.thicknessPx;
      ctx.beginPath();
      ctx.moveTo(w.pixel.x1, w.pixel.y1);
      ctx.lineTo(w.pixel.x2, w.pixel.y2);
      ctx.stroke();
    }

    // Openings (doors & windows)
    for (const op of layout.openings) {
      if (!op.pixel) continue;
      ctx.save();
      ctx.translate(op.pixel.centerX, op.pixel.centerY);
      ctx.rotate(op.rotation);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-op.pixel.spanPx / 2, -11, op.pixel.spanPx, 22);
      if (op.type === 'window') {
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 3;
        ctx.strokeRect(-op.pixel.spanPx / 2, -5, op.pixel.spanPx, 10);
      } else {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-op.pixel.spanPx / 2, 0);
        ctx.lineTo(-op.pixel.spanPx / 2, op.pixel.spanPx * 0.72);
        ctx.arc(-op.pixel.spanPx / 2, 0, op.pixel.spanPx * 0.72, Math.PI / 2, 0, true);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Overall dimension callouts derived from layout bounds
    const totalW = Math.round(layout.bounds.maxX - layout.bounds.minX);
    const totalH = Math.round(layout.bounds.maxY - layout.bounds.minY);
    const { drawingBoundsPx } = layout.sourceImage;
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 14px monospace';
    const prefix = layout.scale.confidence === 'estimated' ? '約 ' : '';
    ctx.fillText(`${prefix}${totalW} cm`, cx, Math.max(20, drawingBoundsPx.minY - 22));
    ctx.save();
    ctx.translate(Math.max(20, drawingBoundsPx.minX - 24), cy);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`${prefix}${totalH} cm`, 0, 0);
    ctx.restore();
  }

  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b ?? new Blob([], { type: 'image/png' })), 'image/png'),
  );
  return new File([blob], layout.imageName, { type: 'image/png' });
}
