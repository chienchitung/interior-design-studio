// Use only the pinned public fixtures. Default mode replays Gemini's numeric
// observations and runs the real image import and review code in Chromium.
const { chromium } = require('playwright');
const es = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const plans = require('./plans.json');
const cached = require('./observations.json');
const live = process.argv.includes('--live');
const classes = new Set(plans.flatMap((p) => Object.keys(p.labels)));
function score(plan, items) {
  const [w, h] = plan.size;
  const gold = Object.entries(plan.labels).flatMap(([key, boxes]) =>
    boxes.map(([l, t, r, b]) => ({ key, box: [t / h, l / w, b / h, r / w].map((x) => x * 1000) })),
  );
  const candidates = items.filter((i) => classes.has(i.key));
  const edges = [];
  for (const a of candidates)
    for (const b of gold) {
      if (a.key !== b.key) continue;
      const [t, l, u, r] = a.box,
        [T, L, U, R] = b.box;
      const area =
        Math.max(0, Math.min(u, U) - Math.max(t, T)) * Math.max(0, Math.min(r, R) - Math.max(l, L));
      const iou = area / ((u - t) * (r - l) + (U - T) * (R - L) - area);
      if (iou >= 0.5) edges.push({ a, b, iou });
    }
  const seen = new Set(),
    ious = [];
  for (const { a, b, iou } of edges.sort((a, b) => b.iou - a.iou)) {
    if (seen.has(a) || seen.has(b)) continue;
    seen.add(a);
    seen.add(b);
    ious.push(iou);
  }
  return { truth: gold.length, detected: candidates.length, ious };
}

function liveModel() {
  if (!process.env.GEMINI_API_KEY) throw Error('Missing GEMINI_API_KEY');
  const dir = fs.mkdtempSync(path.resolve('node_modules/.plan-bench-'));
  const outfile = path.join(dir, 'gemini.cjs');
  try {
    es.buildSync({
      entryPoints: ['services/geminiService.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['@google/genai'],
      outfile,
      define: { __LOCAL_AI__: 'false' },
      banner: {
        js: "const localStorage={getItem:key=>key.endsWith('geminiApiKey')?process.env.GEMINI_API_KEY:null};",
      },
    });
    return require(outfile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  if (!process.argv[2] || process.argv[2].startsWith('--')) throw Error('Specify a fixture directory');
  const ai = live ? liveModel() : null;
  const b = await chromium.launch();
  try {
    const p = await b.newPage();
    await p.route('**/*', (r) => r.abort());
    await p.setContent('<input type=file><canvas></canvas>');
    const services = ['floorPlanLayoutService', 'planRecognition', 'planFusion', 'planCrossCheck'];
    const bundle = es.buildSync({
      stdin: {
        contents: services.map((s) => "export * from './services/" + s + ".ts';").join('\n'),
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'app',
    });
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    const totals = {};
    for (const plan of plans) {
      const file = path.join(process.argv[2], plan.id + '.jpg');
      if (!fs.existsSync(file) && process.argv.includes('--download')) {
        const response = await fetch(plan.url);
        if (!response.ok) throw Error(plan.id + ' HTTP ' + response.status);
        fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()), { flag: 'wx' });
      }
      const bytes = fs.readFileSync(file);
      if (createHash('sha256').update(bytes).digest('hex') !== plan.sha256)
        throw Error('Unexpected fixture: ' + plan.id);
      await p
        .locator('input')
        .setInputFiles({ name: plan.id + '.jpg', mimeType: 'image/jpeg', buffer: bytes });
      const { layout, png } = await p.evaluate(async (live) => {
        const file = document.querySelector('input').files[0];
        const im = await createImageBitmap(file),
          c = document.querySelector('canvas');
        const layout = await app.analyzeFloorPlanForEmptySpace(file);
        c.width = layout.sourceImage.widthPx;
        c.height = layout.sourceImage.heightPx;
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        im.close();
        return { layout, png: live ? c.toDataURL() : null };
      }, live);
      const rows = ai
        ? await ai.recognizePlanSymbols(
            { width: layout.sourceImage.widthPx, height: layout.sourceImage.heightPx, toDataURL: () => png },
            layout,
          )
        : cached[plan.id];
      const result = await p.evaluate(
        ({ layout, rows }) => {
          const c = document.querySelector('canvas'),
            w = c.width,
            h = c.height;
          const pixels = c.getContext('2d').getImageData(0, 0, w, h);
          const fusion = app.preparePlanFusion(layout, rows, pixels);
          const unfitted = app.preparePlanFusion(layout, rows);
          const active = { ...layout, rooms: [...layout.rooms, ...fusion.proposals] };
          const review = (l, obs) => {
            const local = app.readLocalSymbols(l, c);
            const { differences } = app.crossCheckPlan(l, local, obs);
            const { groups } = app.resolveChecks(
              l,
              local,
              differences,
              Object.fromEntries(differences.map((d) => [d.id, 'ai'])),
            );
            return groups.flatMap((g) =>
              g.items.map((i) => {
                const { x, y } = i.center;
                let { width: a, depth: b } = app.symbolOutline(l, i);
                if (i.rotation % 180) [a, b] = [b, a];
                return {
                  key: i.key,
                  box: [(y - b / 2) / h, (x - a / 2) / w, (y + b / 2) / h, (x + a / 2) / w].map(
                    (v) => v * 1000,
                  ),
                };
              }),
            );
          };
          const mapped = fusion.forRooms(active.rooms);
          return {
            local: review(layout, []),
            raw: rows.flatMap((r) => r.items),
            existing: review(layout, rows),
            regions: review(active, unfitted.forRooms(active.rooms)),
            hybrid: review(active, mapped),
            info: {
              rooms: layout.rooms.length,
              extra: fusion.proposals.length,
              refined: fusion.refined,
              unassigned: fusion.unassigned.length,
            },
          };
        },
        { layout, rows },
      );
      const { info, ...stages } = result;
      for (const [key, items] of Object.entries(stages)) {
        const s = score(plan, items);
        (totals[key] ??= []).push(s);
        info[key] = s.ious.length + '/' + s.truth + ' FP ' + (s.detected - s.ious.length);
      }
      console.log(plan.id, info);
    }
    const pct = (x) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
    for (const [stage, r] of Object.entries(totals)) {
      const sum = (k) => r.reduce((s, v) => s + v[k], 0);
      const ious = r.flatMap((v) => v.ious),
        tp = ious.length;
      console.log(stage, {
        tp,
        fp: sum('detected') - tp,
        fn: sum('truth') - tp,
        precision: pct(tp / sum('detected')),
        recall: pct(tp / sum('truth')),
        meanIoU: pct(ious.reduce((s, v) => s + v, 0) / tp),
      });
    }
    if (ai) console.log(ai.aiUsage);
  } finally {
    await b.close();
  }
})().catch((error) => {
  console.error(live ? 'Live benchmark failed: ' + error.name : error);
  process.exitCode = 1;
});
