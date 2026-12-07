import React from 'react';
import { Play, Plus, Trash2, Wand2 } from 'lucide-react';
import type {
  DeconvPeak,
  DeconvResult,
  PeakProfileType,
} from '../types/spectroscopy';

interface DeconvolutionPanelProps {
  deconvWindow: [number, number];
  onChangeWindow: (win: [number, number]) => void;
  profile: PeakProfileType;
  onChangeProfile: (p: PeakProfileType) => void;
  peaks: DeconvPeak[];
  result: DeconvResult | null;
  showOverlay: boolean;
  onToggleOverlay: () => void;
  onAutoSeed: () => void;
  onAddPeak: () => void;
  onUpdatePeak: (id: string, patch: Partial<DeconvPeak>) => void;
  onRemovePeak: (id: string) => void;
  onRunFit: () => void;
  onSelectCenterForAssignment: (wn: number, amp: number) => void;
}

const WINDOW_PRESETS: Array<{ label: string; range: [number, number] }> = [
  { label: '羰基区 1820–1620', range: [1620, 1820] },
  { label: '芳环区 1650–1420', range: [1420, 1650] },
  { label: 'C-O 区 1360–1120', range: [1120, 1360] },
  { label: 'C-H 区 3120–2800', range: [2800, 3120] },
];

export const DeconvolutionPanel: React.FC<DeconvolutionPanelProps> = ({
  deconvWindow,
  onChangeWindow,
  profile,
  onChangeProfile,
  peaks,
  result,
  showOverlay,
  onToggleOverlay,
  onAutoSeed,
  onAddPeak,
  onUpdatePeak,
  onRemovePeak,
  onRunFit,
  onSelectCenterForAssignment,
}) => {
  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#10141D] overflow-hidden">
      {/* Control Ribbon */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1119] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            多峰分峰拟合
          </span>

          <div className="flex items-center gap-1 p-0.5 bg-slate-200/75 dark:bg-slate-800 rounded-md">
            {(
              [
                { id: 'voigt', label: 'Voigt' },
                { id: 'lorentzian', label: 'Lorentz' },
                { id: 'gaussian', label: 'Gauss' },
              ] as Array<{ id: PeakProfileType; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeProfile(opt.id)}
                className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                  profile === opt.id
                    ? 'bg-white dark:bg-[#1E2534] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer ml-1">
            <input
              type="checkbox"
              checked={showOverlay}
              onChange={onToggleOverlay}
              className="accent-emerald-600 w-3.5 h-3.5"
            />
            叠加显示子峰与残差
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAutoSeed}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Wand2 className="w-3 h-3" />
            二阶导寻峰
          </button>
          <button
            type="button"
            onClick={onAddPeak}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            加峰
          </button>
          <button
            type="button"
            onClick={onRunFit}
            className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 transition-colors whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            迭代拟合
          </button>
        </div>
      </div>

      {/* Window Selection + Fit Metrics */}
      <div className="px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-slate-500 dark:text-slate-400">拟合窗口:</span>
          <input
            type="number"
            min={450}
            max={4000}
            value={deconvWindow[1]}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v > deconvWindow[0] + 20) onChangeWindow([deconvWindow[0], v]);
            }}
            className="w-16 px-1.5 py-0.5 font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141925] text-slate-900 dark:text-slate-100"
          />
          <span className="text-slate-400">–</span>
          <input
            type="number"
            min={400}
            max={3950}
            value={deconvWindow[0]}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v < deconvWindow[1] - 20) onChangeWindow([v, deconvWindow[1]]);
            }}
            className="w-16 px-1.5 py-0.5 font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141925] text-slate-900 dark:text-slate-100"
          />
          <span className="text-slate-400 mr-1">cm⁻¹</span>

          {WINDOW_PRESETS.map((wp) => (
            <button
              key={wp.label}
              type="button"
              onClick={() => onChangeWindow(wp.range)}
              className="px-1.5 py-0.5 text-[11px] rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {wp.label.split(' ')[0]}
            </button>
          ))}
        </div>

        {result && (
          <div className="flex items-center gap-3 font-mono tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">
              R² <strong className="text-emerald-600 dark:text-emerald-400">{result.rSquared.toFixed(4)}</strong>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              RMSE <strong className="text-slate-900 dark:text-slate-100">{result.rmse.toFixed(4)}</strong>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              迭代 {result.iterations} 次
            </span>
          </div>
        )}
      </div>

      {/* Sub-peaks Parameter Table */}
      <div className="flex-1 overflow-y-auto p-3">
        {peaks.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            点击「二阶导寻峰」自动检测重叠肩峰，或点击「加峰」手动添加子峰。
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-1.5 pr-2 font-medium">子峰</th>
                <th className="py-1.5 px-2 font-medium">峰位 (cm⁻¹)</th>
                <th className="py-1.5 px-2 font-medium">峰高 A</th>
                <th className="py-1.5 px-2 font-medium">FWHM</th>
                <th className="py-1.5 px-2 font-medium">面积占比</th>
                <th className="py-1.5 pl-2 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {peaks.map((pk, idx) => (
                <tr key={pk.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-1.5 pr-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectCenterForAssignment(pk.center, pk.amplitude)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:text-blue-600"
                      title="点击将此子峰送入结构归属与 3D 振动演示"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: pk.color }}
                      />
                      P{idx + 1}
                    </button>
                  </td>
                  <td className="py-1.5 px-2">
                    <input
                      type="number"
                      step={1}
                      value={pk.center}
                      onChange={(e) => onUpdatePeak(pk.id, { center: parseFloat(e.target.value) || pk.center })}
                      className="w-18 px-1.5 py-0.5 font-mono tabular-nums text-xs rounded border border-slate-200 dark:border-slate-700 bg-transparent text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-1.5 px-2">
                    <input
                      type="number"
                      step={0.02}
                      min={0.01}
                      value={pk.amplitude}
                      onChange={(e) =>
                        onUpdatePeak(pk.id, { amplitude: Math.max(0.01, parseFloat(e.target.value) || 0.05) })
                      }
                      className="w-16 px-1.5 py-0.5 font-mono tabular-nums text-xs rounded border border-slate-200 dark:border-slate-700 bg-transparent text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-1.5 px-2">
                    <input
                      type="number"
                      step={1}
                      min={4}
                      value={pk.fwhm}
                      onChange={(e) =>
                        onUpdatePeak(pk.id, { fwhm: Math.max(4, parseFloat(e.target.value) || 20) })
                      }
                      className="w-15 px-1.5 py-0.5 font-mono tabular-nums text-xs rounded border border-slate-200 dark:border-slate-700 bg-transparent text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-1.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {pk.areaPercent !== undefined ? `${pk.areaPercent.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-1.5 pl-2 text-right">
                    <button
                      type="button"
                      onClick={() => onRemovePeak(pk.id)}
                      title="删除子峰"
                      className="p-1 text-slate-400 hover:text-rose-600 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
