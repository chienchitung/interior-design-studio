import React, { useState } from 'react';
import { Check, ClipboardCopy, Download, FileSpreadsheet, Flame, Printer, Ruler, Wallet, X } from 'lucide-react';
import {
  formatSpaceSummaryCsv,
  formatSpaceSummaryMarkdown,
  type SpaceSummaryReport,
} from '../services/spaceSummary';

interface SpaceSpecModalProps {
  projectName: string;
  report: SpaceSummaryReport;
  onClose: () => void;
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const VERDICT_META: Record<
  'optimal' | 'compact' | 'stretched' | 'partial',
  { label: string; className: string }
> = {
  optimal: {
    label: '黃金動線',
    className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  },
  compact: {
    label: '緊湊動線',
    className: 'border-amber-500/35 bg-amber-500/15 text-amber-200',
  },
  stretched: {
    label: '動線偏長',
    className: 'border-amber-500/35 bg-amber-500/15 text-amber-200',
  },
  partial: {
    label: '尚待補齊',
    className: 'border-neutral-700 bg-neutral-800 text-neutral-300',
  },
};

export const SpaceSpecModal: React.FC<SpaceSpecModalProps> = ({
  projectName,
  report,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const showElevation = report.furnitureRows.some(row => row.elevationCm !== undefined);

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(formatSpaceSummaryMarkdown(report, projectName));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadCsv = () => {
    const csv = formatSpaceSummaryCsv(report);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${projectName.replace(/\.[^.]+$/, '')}-空間家具規格表.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handlePrintProposal = () => {
    const cleanName = escapeHtml(projectName.replace(/\.[^.]+$/, ''));
    const generatedAt = new Date().toLocaleDateString('zh-TW', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const kitchenHtml = report.kitchenErgonomics
      ? `<section class="section">
          <h2>廚房工作三角與檯面檢核（${escapeHtml(report.kitchenErgonomics.roomName)}）</h2>
          <div class="callout">
            <strong>${escapeHtml(VERDICT_META[report.kitchenErgonomics.verdict].label)}</strong> ·
            廚具總長度 ${report.kitchenErgonomics.totalCabinetRunCm} cm ·
            主要備料檯面 ${report.kitchenErgonomics.prepCounterCm} cm
            ${
              report.kitchenErgonomics.hasTriangle && report.kitchenErgonomics.perimeterCm
                ? ` · 三角總周長 ${report.kitchenErgonomics.perimeterCm} cm（冰箱→水槽 ${report.kitchenErgonomics.fridgeToSinkCm} cm / 水槽→爐台 ${report.kitchenErgonomics.sinkToHobCm} cm / 爐台→冰箱 ${report.kitchenErgonomics.hobToFridgeCm} cm）`
                : ''
            }
            <p class="muted" style="margin-top:6px;">${escapeHtml(report.kitchenErgonomics.summary)}</p>
          </div>
        </section>`
      : '';

    const budgetHtml = `<section class="section">
      <h2>台灣裝修參考預算區間（依 ${report.totalAreaPing.toFixed(1)} 坪${
      report.budgetEstimate.cabinetLinearMeters > 0
        ? ` · 系統櫃／廚具約 ${report.budgetEstimate.cabinetLinearMeters} 米`
        : ''
    }）</h2>
      <div class="grid-3">
        ${report.budgetEstimate.tiers
          .map(
            (tier) => `<div class="card">
              <div class="label">${escapeHtml(tier.label)}</div>
              <div class="metric">${tier.minWan}–${tier.maxWan} <span class="unit">萬 TWD</span></div>
              <div class="muted">${escapeHtml(tier.desc)}</div>
            </div>`,
          )
          .join('')}
      </div>
    </section>`;

    const roomsHtml =
      report.rooms.length > 0
        ? `<section class="section">
            <h2>分區面積明細</h2>
            <table>
              <thead><tr><th>空間名稱</th><th class="num">坪數</th><th class="num">平方公尺</th><th class="num">家具件數</th></tr></thead>
              <tbody>
                ${report.rooms
                  .map(
                    (room) => `<tr>
                      <td>${escapeHtml(room.name)}</td>
                      <td class="num">${room.areaPing.toFixed(1)} 坪</td>
                      <td class="num">${room.areaSqM.toFixed(1)} m²</td>
                      <td class="num">${room.furnitureCount}</td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </section>`
        : '';

    const bomHtml = `<section class="section">
      <h2>家具與系統櫃尺寸清單（公分）</h2>
      <table>
        <thead>
          <tr>
            <th>空間</th>
            <th>項目名稱</th>
            <th class="num">寬 × 深 × 高 (cm)</th>
            ${showElevation ? '<th class="num">離地 (cm)</th>' : ''}
            <th class="num">來源</th>
          </tr>
        </thead>
        <tbody>
          ${report.furnitureRows
            .map(
              (row) => `<tr>
                <td>${escapeHtml(row.roomName)}</td>
                <td>${escapeHtml(row.label)}</td>
                <td class="num">${row.widthCm} × ${row.depthCm} × ${row.heightCm}</td>
                ${showElevation ? `<td class="num">${row.elevationCm ?? '—'}</td>` : ''}
                <td class="num">${row.source === 'custom_glb' ? '寫實 GLB' : '參數模型'}</td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </section>`;

    const html = `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <title>${cleanName} - 室內設計空間與家具提案書</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; color: #171717; margin: 0; padding: 32px; line-height: 1.55; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #171717; padding-bottom: 12px; margin-bottom: 20px; }
    h1 { font-size: 20px; margin: 0; }
    h2 { font-size: 14px; margin: 0 0 8px 0; color: #262626; }
    .meta { font-size: 12px; color: #525252; }
    .section { margin-bottom: 20px; page-break-inside: avoid; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .card { border: 1px solid #d4d4d4; border-radius: 8px; padding: 10px 12px; background: #fafafa; }
    .label { font-size: 11px; color: #525252; font-weight: 600; }
    .metric { font-size: 18px; font-weight: 700; margin: 4px 0 2px; }
    .unit { font-size: 12px; font-weight: 400; color: #525252; }
    .muted { font-size: 11px; color: #525252; }
    .callout { border: 1px solid #d4d4d4; border-left: 4px solid #059669; border-radius: 6px; padding: 10px 12px; background: #f8fafc; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid #e5e5e5; padding: 7px 8px; text-align: left; }
    th { background: #f5f5f5; font-weight: 700; color: #404040; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e5e5e5; font-size: 11px; color: #737373; display: flex; justify-content: space-between; }
    @media print { body { padding: 14mm; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>室內空間與家具規格提案書</h1>
      <div class="meta">專案：${cleanName} · 比例狀態：${report.calibrated ? '已實測校正' : '草稿估算'} · 牆高 ${report.heightCm} cm</div>
    </div>
    <div class="meta">產出日期：${generatedAt}</div>
  </header>
  <section class="section">
    <div class="grid-4">
      <div class="card"><div class="label">室內預估面積</div><div class="metric">${report.totalAreaPing.toFixed(1)} <span class="unit">坪</span></div><div class="muted">${report.totalAreaSqM.toFixed(1)} m²</div></div>
      <div class="card"><div class="label">空間分區</div><div class="metric">${report.rooms.length} <span class="unit">區</span></div><div class="muted">牆 ${report.wallCount} 段 · 開口 ${report.openingCount} 處</div></div>
      <div class="card"><div class="label">已配置家具</div><div class="metric">${report.furnitureRows.length} <span class="unit">件</span></div><div class="muted">含 ${report.furnitureRows.filter((r) => r.source === 'custom_glb').length} 件寫實 GLB</div></div>
      <div class="card"><div class="label">系統櫃／廚具</div><div class="metric">${report.budgetEstimate.cabinetLinearMeters} <span class="unit">米</span></div><div class="muted">依平面配置實算</div></div>
    </div>
  </section>
  ${kitchenHtml}
  ${budgetHtml}
  ${roomsHtml}
  ${bomHtml}
  <footer>
    <span>尺寸與預算區間僅供前期規劃參考，下訂與施工前請以現場丈量及廠商報價單為準。</span>
    <span>Interior Design Studio</span>
  </footer>
</body>
</html>`;

    const printWin = window.open('', '_blank', 'width=960,height=780');
    if (printWin) {
      printWin.document.open();
      printWin.document.write(html);
      printWin.document.close();
      printWin.focus();
      window.setTimeout(() => {
        try {
          printWin.print();
        } catch {
          // Ignore print dialog cancellation
        }
      }, 250);
    } else {
      window.print();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="空間與家具規格清單"
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-4 border-b border-neutral-800 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
              <Ruler size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white">空間坪數、預算與家具規格提案表</h2>
              <p className="truncate text-xs text-neutral-400">
                {projectName} · 可直接列印 PDF 提案書，或匯出給設計師、木工與系統櫃廠比對
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉規格表"
            className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <X size={18} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-xs text-neutral-400">室內預估面積</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.totalAreaPing.toFixed(1)} <span className="text-xs font-normal text-neutral-400">坪</span>
              </p>
              <p className="text-xs tabular-nums text-neutral-500">{report.totalAreaSqM.toFixed(1)} m²</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-xs text-neutral-400">比例狀態</p>
              <p className={`mt-1 text-sm font-bold ${report.calibrated ? 'text-emerald-400' : 'text-amber-300'}`}>
                {report.calibrated ? '已實測校正' : '草稿估算'}
              </p>
              <p className="mt-0.5 text-xs text-neutral-500">牆高 {report.heightCm} cm</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-xs text-neutral-400">空間分區</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.rooms.length} <span className="text-xs font-normal text-neutral-400">區</span>
              </p>
              <p className="text-xs text-neutral-500">
                牆 {report.wallCount} 段 · 開口 {report.openingCount} 處
              </p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-xs text-neutral-400">已配置家具</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.furnitureRows.length} <span className="text-xs font-normal text-neutral-400">件</span>
              </p>
              <p className="text-xs text-neutral-500">
                含 {report.furnitureRows.filter((r) => r.source === 'custom_glb').length} 件外部 GLB
              </p>
            </div>
          </div>

          {/* Kitchen Work Triangle & Counter Check */}
          {report.kitchenErgonomics && (
            <section className="rounded-xl border border-neutral-800 bg-neutral-900/55 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Flame size={15} className="text-amber-300" />
                  <h3 className="text-xs font-bold text-white">
                    廚房工作三角與檯面檢核（{report.kitchenErgonomics.roomName}）
                  </h3>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                    VERDICT_META[report.kitchenErgonomics.verdict].className
                  }`}
                >
                  {VERDICT_META[report.kitchenErgonomics.verdict].label}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-neutral-800/80 bg-neutral-950/70 px-3 py-2">
                  <p className="text-xs text-neutral-400">廚具總長</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums text-white">
                    {report.kitchenErgonomics.totalCabinetRunCm} cm
                  </p>
                </div>
                <div className="rounded-lg border border-neutral-800/80 bg-neutral-950/70 px-3 py-2">
                  <p className="text-xs text-neutral-400">備料檯面</p>
                  <p
                    className={`mt-0.5 text-sm font-bold tabular-nums ${
                      report.kitchenErgonomics.prepCounterCm >= 60 ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {report.kitchenErgonomics.prepCounterCm} cm
                  </p>
                </div>
                <div className="rounded-lg border border-neutral-800/80 bg-neutral-950/70 px-3 py-2">
                  <p className="text-xs text-neutral-400">冰箱 → 水槽 → 爐台</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums text-neutral-100">
                    {report.kitchenErgonomics.hasTriangle
                      ? `${report.kitchenErgonomics.fridgeToSinkCm} / ${report.kitchenErgonomics.sinkToHobCm} cm`
                      : '待補齊'}
                  </p>
                </div>
                <div className="rounded-lg border border-neutral-800/80 bg-neutral-950/70 px-3 py-2">
                  <p className="text-xs text-neutral-400">工作三角周長</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums text-indigo-200">
                    {report.kitchenErgonomics.perimeterCm ? `${report.kitchenErgonomics.perimeterCm} cm` : '—'}
                  </p>
                </div>
              </div>
              <p className="mt-2.5 leading-relaxed text-xs text-neutral-300">
                {report.kitchenErgonomics.summary}
              </p>
            </section>
          )}

          {/* Taiwanese Renovation Budget Tiers */}
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wallet size={14} className="text-emerald-400" />
                <h3 className="text-xs font-bold text-neutral-300">台灣裝修參考預算區間（TWD）</h3>
              </div>
              {report.budgetEstimate.cabinetLinearMeters > 0 && (
                <span className="text-xs text-neutral-400">
                  已計入系統櫃／廚具約 {report.budgetEstimate.cabinetLinearMeters} 米
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {report.budgetEstimate.tiers.map((tier) => (
                <div
                  key={tier.id}
                  className={`rounded-xl p-3.5 ${
                    tier.id === 'standard'
                      ? 'bg-[#96a585]/15 ring-1 ring-[#96a585]/35'
                      : 'bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#f4f1ea]">{tier.label}</span>
                    {tier.id === 'standard' && (
                      <span className="whitespace-nowrap flex-shrink-0 rounded-full bg-[#96a585]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#d5e0c8]">
                        多數屋主
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-base font-bold tabular-nums text-white">
                    {tier.minWan}–{tier.maxWan}{' '}
                    <span className="text-xs font-normal text-neutral-400">萬</span>
                  </p>
                  <p className="mt-1 leading-relaxed text-xs text-neutral-400">{tier.desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Room breakdown */}
          {report.rooms.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-bold text-neutral-300">分區面積明細</h3>
              <div className="overflow-hidden rounded-xl border border-neutral-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-900 text-neutral-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">空間名稱</th>
                      <th className="px-3 py-2 text-right font-semibold">坪數</th>
                      <th className="px-3 py-2 text-right font-semibold">平方公尺</th>
                      <th className="px-3 py-2 text-right font-semibold">家具件數</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {report.rooms.map((room) => (
                      <tr key={room.id} className="hover:bg-neutral-900/40">
                        <td className="px-3 py-2 font-medium text-white">{room.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-neutral-200">{room.areaPing.toFixed(1)} 坪</td>
                        <td className="px-3 py-2 text-right tabular-nums text-neutral-400">{room.areaSqM.toFixed(1)} m²</td>
                        <td className="px-3 py-2 text-right tabular-nums text-neutral-300">{room.furnitureCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Furniture BOM table */}
          <section>
            <h3 className="mb-2 text-xs font-bold text-neutral-300">家具與模型尺寸清單（公分）</h3>
            {report.furnitureRows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-neutral-800 p-6 text-center text-neutral-500">
                尚未在 3D 空間放置家具，請點選「配置家具」或匯入 `.glb` 模型。
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-neutral-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-900 text-neutral-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">空間</th>
                      <th className="px-3 py-2 font-semibold">項目名稱</th>
                      <th className="px-3 py-2 text-right font-semibold">寬 × 深 × 高 (cm)</th>
                      {showElevation && <th className="px-3 py-2 text-right font-semibold">離地 (cm)</th>}
                      <th className="px-3 py-2 text-right font-semibold">來源</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {report.furnitureRows.map((row, idx) => (
                      <tr key={`${row.roomName}-${row.key}-${idx}`} className="hover:bg-neutral-900/40">
                        <td className="px-3 py-2 text-neutral-400">{row.roomName}</td>
                        <td className="px-3 py-2 font-medium text-white">{row.label}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-indigo-200">
                          {row.widthCm} × {row.depthCm} × {row.heightCm}
                        </td>
                        {showElevation && <td className="px-3 py-2 text-right tabular-nums text-indigo-200">{row.elevationCm ?? '—'}</td>}
                        <td className="px-3 py-2 text-right">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${
                              row.source === 'custom_glb'
                                ? 'bg-teal-500/20 text-teal-300'
                                : 'bg-neutral-800 text-neutral-400'
                            }`}
                          >
                            {row.source === 'custom_glb' ? '寫實 GLB' : '參數模型'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {!report.calibrated && (
            <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              提示：目前格局仍為估算比例，建議先點選任一已知長度的直牆輸入實測公分數，清單面積與尺寸才會與現場一致。
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 bg-neutral-900/50 px-6 py-3.5 text-xs">
          <span className="text-xs text-neutral-400">尺寸與預算僅供前期規劃參考，施工前請以現場丈量為準。</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrintProposal}
              className="flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-2 font-bold text-indigo-200 hover:bg-indigo-500/25"
            >
              <Printer size={14} />
              列印 / PDF 提案書
            </button>
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 font-bold text-neutral-200 hover:bg-neutral-800"
            >
              {copied ? <Check size={14} className="text-emerald-400" /> : <ClipboardCopy size={14} />}
              {copied ? '已複製 Markdown' : '複製 Markdown'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 font-bold text-black hover:bg-neutral-200"
            >
              <FileSpreadsheet size={14} />
              <Download size={13} />
              下載 CSV 清單
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
