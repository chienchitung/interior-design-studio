import React, { useState } from 'react';
import { Check, ClipboardCopy, Download, FileSpreadsheet, Ruler, X } from 'lucide-react';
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
              <h2 className="truncate text-sm font-bold text-white">空間坪數與家具尺寸規格表</h2>
              <p className="truncate text-xs text-neutral-400">
                {projectName} · 可直接提供設計師、木工或採購比對尺寸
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
              <p className="text-[11px] text-neutral-400">室內預估面積</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.totalAreaPing.toFixed(1)} <span className="text-xs font-normal text-neutral-400">坪</span>
              </p>
              <p className="text-[11px] tabular-nums text-neutral-500">{report.totalAreaSqM.toFixed(1)} m²</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-[11px] text-neutral-400">比例狀態</p>
              <p className={`mt-1 text-sm font-bold ${report.calibrated ? 'text-emerald-400' : 'text-amber-300'}`}>
                {report.calibrated ? '已實測校正' : '草稿估算'}
              </p>
              <p className="mt-0.5 text-[11px] text-neutral-500">牆高 {report.heightCm} cm</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-[11px] text-neutral-400">空間分區</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.rooms.length} <span className="text-xs font-normal text-neutral-400">區</span>
              </p>
              <p className="text-[11px] text-neutral-500">
                牆 {report.wallCount} 段 · 開口 {report.openingCount} 處
              </p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <p className="text-[11px] text-neutral-400">已配置家具</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {report.furnitureRows.length} <span className="text-xs font-normal text-neutral-400">件</span>
              </p>
              <p className="text-[11px] text-neutral-500">
                含 {report.furnitureRows.filter((r) => r.source === 'custom_glb').length} 件外部 GLB
              </p>
            </div>
          </div>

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
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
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
            <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              提示：目前格局仍為估算比例，建議先點選任一已知長度的直牆輸入實測公分數，清單面積與尺寸才會與現場一致。
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 bg-neutral-900/50 px-6 py-3.5 text-xs">
          <span className="text-[11px] text-neutral-500">尺寸僅供規劃參考，下訂與施工前請以現場丈量為準。</span>
          <div className="flex items-center gap-2">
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
