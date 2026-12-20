const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage();
    const bundle = await require('esbuild').build({
      stdin: {
        contents: `export {analyzeFloorPlanForEmptySpace, rescaleEmptySpaceLayout} from './services/floorPlanLayoutService.ts';
                   export {readLocalSymbols} from './services/planRecognition.ts';`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'app',
    });
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    const results = await p.evaluate(
      async ({ data, checkFixtures }) => {
        const result = [];
        for (const { wall, window: win, cm } of data) {
          const c = document.createElement('canvas');
          c.width = c.height = 960;
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, 960, 960);
          ctx.translate(32, 32);
          ctx.scale(3.5, 3.5);
          for (const g of [wall, win]) {
            if (!g) continue;
            ctx.fillStyle = g === wall ? '#111' : '#aaa';
            for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) {
              ctx.beginPath();
              for (const path of poly) {
                for (const [i, [x, y]] of path.entries()) i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
                ctx.closePath();
              }
              ctx.fill('evenodd');
            }
          }
          try {
            const file = new File([await new Promise((r) => c.toBlob(r))], 'test.png', { type: 'image/png' });
            const l = await app.analyzeFloorPlanForEmptySpace(file);
            const size = Math.max(l.bounds.maxX - l.bounds.minX, l.bounds.maxY - l.bounds.minY);
            // Only after measuring the unassisted import, calibrate the
            // linework for a negative control. There are no furniture layers.
            const fixtures = [];
            if (checkFixtures) {
              const calibrated = app.rescaleEmptySpaceLayout(l, cm / size);
              for (const group of app.readLocalSymbols(calibrated, c)) {
                for (const { key } of group.items)
                  if (['office_desk', 'kitchen_sink', 'bath_vanity', 'kitchen_fridge'].includes(key))
                    fixtures.push(key);
              }
            }
            result.push({
              fixtures,
              cm,
              size,
              openings: l.openings.length,
              n: l.rooms.length,
              inferred: l.issues.some((i) => i.id === 'projected-rooms'),
              used: !!l.diagnostics.scaleFromDoors,
            });
          } catch (e) {
            result.push({ error: String(e) });
          }
        }
        return result;
      },
      {
        data: JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8')),
        checkFixtures: process.argv.includes('--check-fixtures'),
      },
    );
    console.log('Cases', results.length, 'failed', results.filter((r) => r.error).length);
    const ok = results.filter((r) => !r.error),
      used = ok.filter((r) => r.used);
    if (process.argv.includes('--check-fixtures')) {
      const matches = ok.flatMap((row) => row.fixtures);
      console.log('Unexpected desk, sink, vanity or fridge suggestions on unfurnished plans', matches.length);
      if (matches.length) process.exitCode = 1;
    }
    const median = (a) => {
      const ar = a.sort((x, y) => x - y);
      return (ar[Math.floor(a.length / 2)] + ar[Math.floor((a.length - 1) / 2)]) / 2;
    };
    if (ok.length !== results.length || !ok.length) process.exitCode = 1;
    for (const rows of [ok, used]) {
      if (!rows.length) continue;
      const errors = rows.map((r) => (100 * Math.abs(r.size - r.cm)) / r.cm);
      console.log(
        rows.length,
        'rooms',
        rows.filter((r) => r.n).length,
        'inferred',
        rows.filter((r) => r.inferred).length,
        'fixed7mMedianPct',
        median(rows.map((r) => (100 * Math.abs(700 - r.cm)) / r.cm)),
        'medianPct',
        median(errors),
        'within10Pct',
        errors.filter((e) => e <= 10).length,
        'worstPct',
        Math.max(...errors),
      );
    }
  } finally {
    await b.close();
  }
})();
