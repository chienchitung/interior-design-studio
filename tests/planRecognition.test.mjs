import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySuggestions,
  reviewMatches,
  readFurnitureLines,
  imagePoint,
  modelPoint,
} from '../services/planRecognition.ts';

const room = (id, x) => ({
  id,
  name: '區域 ' + id,
  type: 'unknown',
  reviewStatus: 'pending',
  polygon: [
    { x, y: -250 },
    { x: x + 450, y: -250 },
    { x: x + 450, y: 250 },
    { x, y: 250 },
  ],
});
const layout = {
  scale: { cmPerPixel: 1 },
  sourceImage: {
    widthPx: 1000,
    heightPx: 600,
    drawingBoundsPx: { minX: 50, minY: 50, maxX: 950, maxY: 550 },
  },
  rooms: [room('1', -450), room('2', 0)],
};
const bed = { key: 'bedroom_bed', box: [150, 100, 500, 262], rotation: 0 };
const line = (at, start, end, vertical = false) => ({ at, start, end, vertical, thickness: 2 });

test('local lines require furniture-specific detail beyond a rectangle', () => {
  const rect = [
    line(120, 100, 260),
    line(300, 100, 260),
    line(100, 120, 300, true),
    line(260, 120, 300, true),
  ];
  assert.deepEqual(readFurnitureLines(layout, rect), []);
  const matches = readFurnitureLines(layout, [...rect, line(297, 100, 260)]);
  assert.equal(matches[0].use, 'bedroom');
  assert.equal(matches[0].items[0].key, 'bedroom_bed');
  assert.equal(matches[0].items.length, 1);
});

test('sofa dividers and opposed chair outlines suggest a combined room', () => {
  const sofa = [
    line(80, 100, 335),
    line(165, 100, 335),
    ...[100, 217, 335].map((x) => line(x, 80, 165, true)),
  ];
  const table = [
    line(330, 140, 268),
    line(410, 140, 268),
    line(140, 330, 410, true),
    line(268, 330, 410, true),
  ];
  const chairs = [300, 440].flatMap((y) => [line(y, 156, 188), line(y, 220, 252)]);
  assert.equal(readFurnitureLines(layout, [...sofa, ...table])[0].use, 'living');
  const [group] = readFurnitureLines(layout, [...sofa, ...table, ...chairs]);
  assert.equal(group.use, 'combined');
  assert.deepEqual(
    group.items.map((i) => i.key),
    ['living_sofa', 'dining_set'],
  );
});

test('ignore invalid IDs, keys, coordinates, out-of-room items and duplicates', () => {
  const matches = reviewMatches(layout, [
    null,
    { room: '1', items: [bed] },
    { room: 999, use: 'bath' },
    { room: 2, use: '__proto__', items: [bed] },
    {
      room: 1,
      items: [null, { ...bed, key: 'constructor' }, { ...bed, box: [0, 0, Infinity, 50] }, bed, bed],
    },
  ]);
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0], {
    id: '1',
    use: 'bedroom',
    items: [{ key: bed.key, center: { x: 181, y: 195 }, rotation: 0, scale: 1 }],
  });
});

test('each bedroom gets its own placement. Repeat proposals preserve manual edits and pending boundary checks', () => {
  const matches = reviewMatches(layout, [
    { room: 1, items: [bed] },
    { room: 2, items: [{ ...bed, box: [150, 600, 500, 762] }] },
  ]);
  const result = applySuggestions(layout, {}, matches);
  assert.deepEqual(
    result.layout.rooms.map((r) => r.name),
    ['臥室', '臥室 2'],
  );
  assert.equal(result.layout.rooms[0].reviewStatus, 'pending');
  assert.equal(layout.rooms[0].name, '區域 1');
  assert.notEqual(
    result.furniture['1'].transforms[bed.key].planCenterPx.x,
    result.furniture['2'].transforms[bed.key].planCenterPx.x,
  );
  result.furniture['2'].transforms[bed.key].offsetXcm = 30;
  assert.deepEqual(applySuggestions(result.layout, result.furniture, matches), result);
});

test('preserve locks, custom labels and manually assigned uses', () => {
  const proposals = [
    { id: '1', use: 'office', items: [] },
    { id: '2', use: 'bath', items: [] },
  ];
  const locked = { ...layout, locked: true };
  assert.deepEqual(applySuggestions(locked, {}, proposals).layout, locked);
  const custom = {
    ...layout,
    rooms: [
      { ...layout.rooms[0], name: '書房' },
      { ...layout.rooms[1], type: 'Kitchen' },
    ],
  };
  assert.deepEqual(applySuggestions(custom, {}, proposals).layout, custom);
});

test('image anchors survive changing scale and non-centered drawing margins', () => {
  const offset = {
    ...layout,
    sourceImage: { ...layout.sourceImage, drawingBoundsPx: { minX: 10, maxX: 710, minY: 30, maxY: 570 } },
  };
  const px = { x: 300, y: 360 };
  const scaled = { ...offset, scale: { cmPerPixel: 0.5 } };
  assert.deepEqual(modelPoint(scaled, px), { x: -30, y: 30 });
  assert.deepEqual(imagePoint(scaled, modelPoint(scaled, px)), px);
});

test('two beds in one room stay separate and repeated recognition does not overwrite edits', () => {
  const second = { ...bed, box: [150, 285, 500, 447] };
  const matches = reviewMatches(layout, [
    { room: 1, items: [bed, second, { ...second, box: [154, 287, 504, 449] }] },
  ]);
  assert.equal(matches[0].items.length, 2);
  const first = applySuggestions(layout, {}, matches);
  const room = first.furniture['1'];
  assert.deepEqual(room.items, ['bedroom_bed', 'bedroom_bed#2']);
  room.transforms['bedroom_bed#2'].offsetZcm = 25;
  const again = applySuggestions(first.layout, first.furniture, matches);
  assert.deepEqual(again.furniture, first.furniture);
});

test('cabinet footprints follow calibrated rotation but do not scale height', () => {
  const calibrated = { ...layout, scale: { confidence: 'calibrated', cmPerPixel: 1 } };
  const raw = [
    {
      room: 1,
      items: [
        { key: 'wardrobe', box: [200, 200, 500, 255], rotation: 90 },
        { key: 'kitchen_hob', box: [600, 230, 700, 311], rotation: 0 },
      ],
    },
  ];
  const suggestions = reviewMatches(calibrated, raw);
  const { furniture } = applySuggestions(calibrated, {}, suggestions);
  const transforms = furniture['1'].transforms;
  assert.deepEqual(transforms.wardrobe.dimensions, { width: 180, depth: 55 });
  assert.equal(transforms.wardrobe.scale, 1);
  assert.deepEqual(transforms.kitchen_hob.dimensions, { width: 81, depth: 60 });
  assert.equal(reviewMatches(layout, raw)[0].items[0].footprint, undefined);
});

test('bathroom fixtures infer bath use and calibrate vanity and tub footprints', () => {
  const calibrated = { ...layout, scale: { confidence: 'calibrated', cmPerPixel: 1 } };
  const raw = [
    {
      room: 2,
      items: [
        { key: 'bath_vanity', box: [150, 560, 240, 680], rotation: 0 },
        { key: 'bath_toilet', box: [260, 580, 380, 630], rotation: 0 },
        { key: 'bath_tub', box: [500, 620, 620, 780], rotation: 0 },
      ],
    },
  ];
  const suggestions = reviewMatches(calibrated, raw);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].use, 'bath');
  assert.deepEqual(
    suggestions[0].items.map((i) => i.key),
    ['bath_vanity', 'bath_toilet', 'bath_tub'],
  );
  const { layout: nextLayout, furniture } = applySuggestions(calibrated, {}, suggestions);
  assert.equal(nextLayout.rooms[1].type, 'Bathroom');
  assert.deepEqual(furniture['2'].transforms.bath_vanity.dimensions, { width: 120, depth: 54 });
  assert.deepEqual(furniture['2'].transforms.bath_tub.dimensions, { width: 160, depth: 72 });
});

test('fitted wardrobes keep a separate image anchor that follows scale changes', () => {
  const plan = {
    ...layout,
    walls: [{ id: 'w', x1: 0, x2: 0, y1: -250, y2: 250, thicknessCm: 16 }],
  };
  const item = {
    key: 'wardrobe',
    center: { x: 530, y: 300 },
    rotation: 90,
    footprint: { width: 100, depth: 60 },
    scale: 1,
  };
  const suggestions = [{ id: '2', items: [item] }];
  const first = applySuggestions(plan, {}, suggestions);
  const unit = first.furniture['2'].transforms.wardrobe;
  assert.deepEqual(unit.planCenterPx, item.center);
  assert.equal(modelPoint(plan, unit.planAnchorPx).x, 38.5);
  const adjusted = { ...plan, scale: { cmPerPixel: 1.2 } };
  assert.ok(Math.abs(modelPoint(adjusted, unit.planAnchorPx).x - 46.2) < 1e-6);
  const again = applySuggestions(adjusted, first.furniture, suggestions);
  assert.deepEqual(again.furniture['2'].items, ['wardrobe']);
});
