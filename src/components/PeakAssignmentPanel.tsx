import React, { useState } from 'react';
import { Check, Play, Search, Tag, X } from 'lucide-react';
import type {
  DetectedPeak,
  VibrationalAssignment,
} from '../types/spectroscopy';

interface PeakAssignmentPanelProps {
  selectedWavenumber: number | null;
  confidenceInterval: number;
  candidates: VibrationalAssignment[];
  activeAssignment: VibrationalAssignment | null;
  detectedPeaks: DetectedPeak[];
  appliedAnnotations: Record<number, VibrationalAssignment>;
  onSelectWavenumber: (wn: number, absorbance: number) => void;
  onActivateVibration: (assignment: VibrationalAssignment) => void;
  onPinAnnotation: (assignment: VibrationalAssignment) => void;
  onRemoveManualPeak?: (id: string) => void;
}

const MODE_LABELS: Record<string, string> = {
  stretch_sym: '对称伸缩 ν_s',
  stretch_asym: '反对称伸缩 ν_as',
  bend_scissor: '剪式弯曲 δ',
  bend_rock: '平面摇摆 ρ',
  bend_wag: '伞形/摇摆 ω',
  bend_oop: '面外弯曲 γ',
  ring_breath: '芳环骨架呼吸',
};

export const PeakAssignmentPanel: React.FC<PeakAssignmentPanelProps> = ({
  selectedWavenumber,
  confidenceInterval,
  candidates,
  activeAssignment,
  detectedPeaks,
  appliedAnnotations,
  onSelectWavenumber,
  onActivateVibration,
  onPinAnnotation,
  onRemoveManualPeak,
}) => {
  const [manualInput, setManualInput] = useState('');

  const handleManualQuery = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(manualInput);
    if (!Number.isNaN(num) && num >= 400 && num <= 4000) {
      onSelectWavenumber(num, 0.5);
    }
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#10141D] overflow-hidden">
      {/* Header & Manual Wavenumber Query */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-[#0D1119]">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            特定峰归属与置信区间分析
          </h3>
          <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {selectedWavenumber !== null
              ? `当前波数 ${selectedWavenumber.toFixed(1)} cm⁻¹ · 置信窗口 ±${confidenceInterval} cm⁻¹`
              : '点击上方光谱任意吸收峰，或输入目标波数查询振动归属'}
          </p>
        </div>

        <form onSubmit={handleManualQuery} className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="number"
              min={400}
              max={4000}
              step={1}
              placeholder="输入波数..."
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              className="w-28 pl-6 pr-2 py-1 text-xs font-mono tabular-nums rounded-md bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
            />
          </div>
          <button
            type="submit"
            className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
          >
            归属
          </button>
        </form>
      </div>

      {/* Split Content: Top Candidates + Bottom Detected Peaks Table */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800">
        {/* Candidate Vibrational Modes */}
        <div className="p-4">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              置信区间内候选分子振动 ({candidates.length})
            </span>
            {selectedWavenumber !== null && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                检索区间 [{Math.max(400, Math.round(selectedWavenumber - confidenceInterval))} –{' '}
                {Math.min(4000, Math.round(selectedWavenumber + confidenceInterval))} cm⁻¹]
              </span>
            )}
          </div>

          {candidates.length === 0 ? (
            <div className="py-5 px-3 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedWavenumber !== null
                  ? `在 ${selectedWavenumber.toFixed(1)} ± ${confidenceInterval} cm⁻¹ 内，当前分子结构未匹配到直接特征振动。`
                  : '请在光谱图上点击任意吸收峰以启动结构振动归属。'}
              </p>
              {selectedWavenumber !== null && (
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  可尝试在左侧放宽「峰归属置信区间」，或在「结构绘制与拟合」中核对官能团。
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {candidates.map((cand) => {
                const isPlaying = activeAssignment?.id === cand.id;
                const isPinned =
                  appliedAnnotations[Math.round(cand.wavenumber)]?.id === cand.id;
                return (
                  <div
                    key={cand.id}
                    className={`p-3 rounded-lg border transition-colors ${
                      isPlaying
                        ? 'border-blue-500/70 bg-blue-50/60 dark:bg-blue-950/25 dark:border-blue-500/60'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#131823] hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {cand.vibrationLabel}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {cand.groupName} · {MODE_LABELS[cand.modeType] ?? cand.modeType}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          <span>理论 {cand.predictedWavenumber} cm⁻¹</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            偏差 {cand.deltaCm1 >= 0 ? `+${cand.deltaCm1}` : cand.deltaCm1} cm⁻¹
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>范围 {cand.rangeMin}–{cand.rangeMax}</span>
                          {cand.sourceRef && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans text-slate-500 dark:text-slate-400">
                                {cand.sourceRef}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-sm font-mono font-semibold tabular-nums ${
                            cand.confidence >= 80
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : cand.confidence >= 55
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {cand.confidence}%
                        </div>
                        <div className="text-[10px] text-slate-400">置信度</div>
                      </div>
                    </div>

                    {/* Confidence bar */}
                    <div className="mt-2 h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          cand.confidence >= 80
                            ? 'bg-emerald-500'
                            : cand.confidence >= 55
                              ? 'bg-blue-500'
                              : 'bg-amber-500'
                        }`}
                        style={{ width: `${cand.confidence}%` }}
                      />
                    </div>

                    <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {cand.description}
                    </p>

                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onActivateVibration(cand)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          isPlaying
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Play className="w-3 h-3" />
                        {isPlaying ? '3D 正在演示' : '3D 球棍振动演示'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onPinAnnotation(cand)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          isPinned
                            ? 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isPinned ? <Check className="w-3 h-3" /> : <Tag className="w-3 h-3" />}
                        {isPinned ? '已标至图谱' : '标注至图谱'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Detected Peaks Interactive Table */}
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            自动检出特征峰列表（点击行立即定位归属与 3D 振动）
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-3 font-medium">波数 (cm⁻¹)</th>
                  <th className="py-1.5 px-3 font-medium">吸光度 A</th>
                  <th className="py-1.5 px-3 font-medium">半峰宽 FWHM</th>
                  <th className="py-1.5 pl-3 font-medium">已应用归属</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {detectedPeaks.map((pk) => {
                  const isSel =
                    selectedWavenumber !== null &&
                    Math.abs(selectedWavenumber - pk.wavenumber) <= 5;
                  const annotKey = Object.keys(appliedAnnotations)
                    .map(Number)
                    .find((k) => Math.abs(k - pk.wavenumber) <= 12);
                  const annot = annotKey !== undefined ? appliedAnnotations[annotKey] : undefined;

                  return (
                    <tr
                      key={pk.id}
                      onClick={() => onSelectWavenumber(pk.wavenumber, pk.absorbance)}
                      className={`cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-blue-50/80 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <td className="py-1.5 pr-3 font-mono tabular-nums font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {pk.wavenumber.toFixed(1)}
                          {pk.isManual && (
                            <span className="text-[10px] font-sans font-medium text-emerald-600 dark:text-emerald-400">
                              手动
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="py-1.5 px-3 font-mono tabular-nums">
                        {pk.absorbance.toFixed(3)}
                      </td>
                      <td className="py-1.5 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {pk.fwhm.toFixed(1)}
                      </td>
                      <td className="py-1.5 pl-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate max-w-[160px]">
                            {annot ? annot.vibrationLabel : '—'}
                          </span>
                          {pk.isManual && onRemoveManualPeak && (
                            <button
                              type="button"
                              title="删除该手动标峰"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveManualPeak(pk.id);
                              }}
                              className="p-0.5 text-slate-400 hover:text-rose-600 transition-colors shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
