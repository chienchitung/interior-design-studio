#!/usr/bin/env node
/**
 * Phase 3 Part 1 — Headless Synthetic Floor-Plan Benchmark Evaluator.
 *
 * Runs the exact production local parser (`analyzeFloorPlanImageData`) directly in Node 22
 * against any dataset produced by `generate_dataset.py` — zero browser overhead, zero API tokens.
 *
 * Usage:
 *   node scripts/learning/synthetic/evaluate.mjs /tmp/synth-plans [--split all|val|test] [--out-md report.md] [--out-json results.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { analyzeFloorPlanImageData } from '../../../services/floorPlanLayoutService.ts';
import {
  evaluateSinglePlan,
  formatBenchmarkMarkdown,
  summarizeBenchmark,
} from '../../../services/planBenchmark.ts';

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Minimal standards-compliant PNG decoder (8-bit Grayscale, RGB, RGBA; non-interlaced)
 * using Node's built-in `zlib.inflateSync` so benchmark execution needs zero npm dependencies.
 */
export function decodePngRgba(buffer) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buffer[i] !== sig[i]) throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkData = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!bpp) throw new Error(`Unsupported PNG color type: ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const filt = raw[srcRow + x];
      const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
      const b = y > 0 ? recon[prevRow + x] : 0;
      const c = x >= bpp && y > 0 ? recon[prevRow + x - bpp] : 0;
      let val = filt;
      if (filterType === 1) val = (filt + a) & 0xff;
      else if (filterType === 2) val = (filt + b) & 0xff;
      else if (filterType === 3) val = (filt + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (filt + paeth(a, b, c)) & 0xff;
      recon[dstRow + x] = val;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (bpp === 4) {
      rgba[i * 4] = recon[i * 4];
      rgba[i * 4 + 1] = recon[i * 4 + 1];
      rgba[i * 4 + 2] = recon[i * 4 + 2];
      rgba[i * 4 + 3] = recon[i * 4 + 3];
    } else if (bpp === 3) {
      rgba[i * 4] = recon[i * 3];
      rgba[i * 4 + 1] = recon[i * 3 + 1];
      rgba[i * 4 + 2] = recon[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    } else {
      const g = recon[i];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

function parseCli(argv) {
  const args = { datasetDir: '', split: 'all', outMd: '', outJson: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--split') args.split = argv[++i];
    else if (a === '--out-md') args.outMd = argv[++i];
    else if (a === '--out-json') args.outJson = argv[++i];
    else if (!args.datasetDir) args.datasetDir = a;
  }
  return args;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cli = parseCli(process.argv.slice(2));
  if (!cli.datasetDir) {
    console.error('Usage: node scripts/learning/synthetic/evaluate.mjs <dataset_dir> [--split all|train|val|test] [--out-md path] [--out-json path]');
    process.exit(1);
  }

  const datasetDir = path.resolve(cli.datasetDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(datasetDir, 'dataset.json'), 'utf8'));
  const items = manifest.items.filter((item) => cli.split === 'all' || item.split === cli.split);
  const records = [];

  for (const item of items) {
    const gt = JSON.parse(fs.readFileSync(path.join(datasetDir, item.annotation), 'utf8'));
    const pngBuf = fs.readFileSync(path.join(datasetDir, item.image));
    const t0 = performance.now();
    try {
      const { width, height, data } = decodePngRgba(pngBuf);
      const layout = analyzeFloorPlanImageData(data, width, height, `${item.id}.png`);
      const runtimeMs = performance.now() - t0;
      records.push(evaluateSinglePlan(gt, layout, runtimeMs));
    } catch (err) {
      records.push({
        id: gt.id,
        style: gt.style,
        topology: gt.topology,
        hasDimensionChain: gt.hasDimensionChain,
        error: String(err),
        runtimeMs: performance.now() - t0,
        gtLongSideCm: gt.longSideCm,
        predLongSideCm: 0,
        scaleErrorPct: 100,
        within10Pct: false,
        within20Pct: false,
        usedDimensionHint: false,
        usedDoorScale: false,
        wall: { precision: 0, recall: 0, f1: 0, iou: 0 },
        room: { gtCount: gt.rooms.length, predCount: 0, matched: 0, exactCountMatch: false, precision: 0, recall: 0, f1: 0, meanMatchedIoU: 0 },
        door: { gtCount: 0, predCount: 0, matched: 0, precision: 0, recall: 0, f1: 0 },
        window: { gtCount: 0, predCount: 0, matched: 0, precision: 0, recall: 0, f1: 0 },
      });
    }
  }

  const summary = summarizeBenchmark(records);
  const md = formatBenchmarkMarkdown(summary, {
    seed: manifest.seed,
    generatedAt: manifest.generatedAt,
    split: cli.split,
  });

  console.log(md);
  if (cli.outMd) {
    fs.mkdirSync(path.dirname(path.resolve(cli.outMd)), { recursive: true });
    fs.writeFileSync(cli.outMd, md, 'utf8');
    console.log(`Saved Markdown report -> ${cli.outMd}`);
  }
  if (cli.outJson) {
    fs.mkdirSync(path.dirname(path.resolve(cli.outJson)), { recursive: true });
    fs.writeFileSync(cli.outJson, JSON.stringify({ manifest: { ...manifest, items: undefined }, summary, records }, null, 2) + '\n', 'utf8');
    console.log(`Saved JSON report -> ${cli.outJson}`);
  }
}
