import React from 'react';
import {
  Crosshair,
  Download,
  FileCode2,
  Moon,
  Pin,
  RotateCcw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type {
  BaselineMethod,
  DerivativeOrder,
  MoleculePreset,
  NormalizeMethod,
  ProcessingPipeline,
  SmoothWindow,
} from '../types/spectroscopy';
import { DEFAULT_PIPELINE } from '../engine/irProcessing';

interface OmnicSidebarProps {
  width: number;
  presets: MoleculePreset[];
  activePresetId: string;
  customSpectrumName: string | null;
  onSelectPreset: (presetId: string) => void;
  formula: string;
  molecularWeight: number;
  pipeline: ProcessingPipeline;
  onChangePipeline: (next: ProcessingPipeline) => void;
  selectedWavenumber: number | null;
  peakThreshold: number;
  onChangePeakThreshold: (val: number) => void;
  minPeakDistance: number;
  onChangeMinPeakDistance: (val: number) => void;
  showPeakLabels: boolean;
  onTogglePeakLabels: () => void;
  manualPeakMode: boolean;
  onToggleManualPeakMode: () => void;
  manualPeakCount: number;
  onClearManualPeaks: () => void;
  confidenceInterval: number;
  onChangeConfidenceInterval: (val: number) => void;
  detectedPeakCount: number;
  onExportCSV: () => void;
  onExportSVG: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const OmnicSidebar: React.FC<OmnicSidebarProps> = ({
  width,
  presets,
  activePresetId,
  customSpectrumName,
  onSelectPreset,
  formula,
  molecularWeight,
  pipeline,
  onChangePipeline,
  selectedWavenumber,
  peakThreshold,
  onChangePeakThreshold,
  minPeakDistance,
  onChangeMinPeakDistance,
  showPeakLabels,
  onTogglePeakLabels,
  manualPeakMode,
  onToggleManualPeakMode,
  manualPeakCount,
  onClearManualPeaks,
  confidenceInterval,
  onChangeConfidenceInterval,
  detectedPeakCount,
  onExportCSV,
  onExportSVG,
  darkMode,
  onToggleDarkMode,
}) => {
  const update = <K extends keyof ProcessingPipeline>(
    key: K,
    val: ProcessingPipeline[K]
  ) => {
    onChangePipeline({ ...pipeline, [key]: val });
  };

  const polymerCount = presets.filter((p) => p.category === 'polymer').length;
  const smallCount = presets.filter((p) => p.category === 'small_molecule').length;

  return (
    <aside
      style={{ width }}
      className="shrink-0 h-full overflow-y-auto bg-slate-50/90 dark:bg-[#0D1119] flex flex-col"
    >
      {/* Section 1: Sample & Library */}
      <div className="p-4 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            标准谱库与样品
          </h2>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formula} · {molecularWeight.toFixed(1)}
          </span>
        </div>

        <select
          aria-label="选择标准红外样品"
          value={customSpectrumName ? '__custom__' : activePresetId}
          onChange={(e) => {
            if (e.target.value !== '__custom__') onSelectPreset(e.target.value);
          }}
          className="w-full px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
        >
          {customSpectrumName && (
            <option value="__custom__">已导入：{customSpectrumName}</option>
          )}
          <optgroup label={`高分子重复单元 (OpenSpecy / SLOPP · ${polymerCount} 种)`}>
            {presets
              .filter((p) => p.category === 'polymer')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.graph.name} ({p.formula})
                </option>
              ))}
          </optgroup>
          <optgroup label={`小分子标样 (NIST / SDBS · ${smallCount} 种)`}>
            {presets
              .filter((p) => p.category === 'small_molecule')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.graph.name} ({p.formula})
                </option>
              ))}
          </optgroup>
        </select>

        {!customSpectrumName && (() => {
          const active = presets.find((p) => p.id === activePresetId);
          if (!active) return null;
          return (
            <div className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              <p>{active.measurementMethod}</p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                数据参考：{active.dataSource}
              </p>
            </div>
          );
        })()}
      </div>

      {/* Section 2: OMNIC Routine Spectral Processing */}
      <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            常规光谱处理 (OMNIC)
          </h2>
          <button
            type="button"
            onClick={() => onChangePipeline({ ...DEFAULT_PIPELINE })}
            title="恢复默认预处理参数"
            className="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 inline-flex items-center gap-1 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            重置
          </button>
        </div>

        {/* Display Mode A / %T */}
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
            纵坐标模式
          </label>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-200/75 dark:bg-slate-800/80 rounded-md">
            {(
              [
                { id: 'absorbance', label: '吸光度 A' },
                { id: 'transmittance', label: '透射率 %T' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => update('displayMode', m.id)}
                className={`py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  pipeline.displayMode === m.id
                    ? 'bg-white dark:bg-[#1E2534] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Baseline Correction */}
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
            基线校正
          </label>
          <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-200/75 dark:bg-slate-800/80 rounded-md">
            {(
              [
                { id: 'none', label: '关闭' },
                { id: 'linear', label: '线性' },
                { id: 'rubberband', label: '橡皮筋' },
                { id: 'als', label: 'AsLS' },
              ] as Array<{ id: BaselineMethod; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => update('baselineMethod', opt.id)}
                className={`py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  pipeline.baselineMethod === opt.id
                    ? 'bg-white dark:bg-[#1E2534] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Savitzky-Golay Smoothing */}
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
            Savitzky-Golay 平滑窗口
          </label>
          <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-200/75 dark:bg-slate-800/80 rounded-md">
            {([0, 5, 9, 15] as SmoothWindow[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => update('smoothWindow', w)}
                className={`py-1 text-[11px] font-mono tabular-nums font-medium rounded transition-colors whitespace-nowrap ${
                  pipeline.smoothWindow === w
                    ? 'bg-white dark:bg-[#1E2534] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {w === 0 ? '关' : `${w}pt`}
              </button>
            ))}
          </div>
        </div>

        {/* Normalization & Derivative */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              归一化
            </label>
            <select
              aria-label="归一化算法"
              value={pipeline.normalize}
              onChange={(e) => update('normalize', e.target.value as NormalizeMethod)}
              className="w-full px-2 py-1 text-[11px] rounded-md bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            >
              <option value="none">原始强度</option>
              <option value="minmax">最大峰 = 1</option>
              <option value="peak">指定峰 = 1</option>
              <option value="area">区间积分 = 1</option>
              <option value="vector">向量 L2 归一</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              导数谱
            </label>
            <select
              aria-label="导数阶数"
              value={pipeline.derivative}
              onChange={(e) => update('derivative', Number(e.target.value) as DerivativeOrder)}
              className="w-full px-2 py-1 text-[11px] rounded-md bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            >
              <option value={0}>零阶原谱</option>
              <option value={1}>一阶导数</option>
              <option value={2}>二阶导数</option>
            </select>
          </div>
        </div>

        {/* Specific-Peak Normalization Parameter */}
        {pipeline.normalize === 'peak' && (
          <div className="p-2 rounded-md border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-600 dark:text-slate-300">
              <span>基准峰波数 (置为 1.000)</span>
              {selectedWavenumber !== null && (
                <button
                  type="button"
                  onClick={() => update('normPeakWn', Math.round(selectedWavenumber))}
                  className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  用当前峰
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={400}
                max={4000}
                step={1}
                value={pipeline.normPeakWn}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) update('normPeakWn', v);
                }}
                className="flex-1 px-2 py-1 text-xs font-mono tabular-nums rounded bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
              <span className="text-[10.5px] font-mono text-slate-500">cm⁻¹</span>
            </div>
          </div>
        )}

        {/* Range Area-Integral Normalization Parameter */}
        {pipeline.normalize === 'area' && (
          <div className="p-2 rounded-md border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-1.5">
            <div className="text-[10.5px] text-slate-600 dark:text-slate-300">
              积分归一区间 (区间面积置为 1.000)
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                min={400}
                max={3990}
                step={5}
                aria-label="积分起始低波数"
                value={pipeline.normAreaRange[0]}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) update('normAreaRange', [v, pipeline.normAreaRange[1]]);
                }}
                className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min={410}
                max={4000}
                step={5}
                aria-label="积分结束高波数"
                value={pipeline.normAreaRange[1]}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) update('normAreaRange', [pipeline.normAreaRange[0], v]);
                }}
                className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded bg-white dark:bg-[#141925] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {/* Checkboxes: ATR & CO2 Suppression */}
        <div className="space-y-2 pt-1">
          <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <span>ATR 穿透深度校正</span>
            <input
              type="checkbox"
              checked={pipeline.atrCorrection}
              onChange={(e) => update('atrCorrection', e.target.checked)}
              className="accent-blue-600 w-3.5 h-3.5 rounded"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <span>CO₂ 大气干扰扣除 (2350 cm⁻¹)</span>
            <input
              type="checkbox"
              checked={pipeline.co2Suppression}
              onChange={(e) => update('co2Suppression', e.target.checked)}
              className="accent-blue-600 w-3.5 h-3.5 rounded"
            />
          </label>
        </div>
      </div>

      {/* Section 3: Auto Peak Picking & Confidence Interval */}
      <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            自动标峰与置信区间
          </h2>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {detectedPeakCount} 峰
          </span>
        </div>

        <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <span>在图谱上显示标峰读数</span>
          <input
            type="checkbox"
            checked={showPeakLabels}
            onChange={onTogglePeakLabels}
            className="accent-blue-600 w-3.5 h-3.5 rounded"
          />
        </label>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onToggleManualPeakMode}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              manualPeakMode
                ? 'border-emerald-500 bg-emerald-600 text-white'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141925] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3 h-3" />
            {manualPeakMode ? '手动标峰中（点图添加）' : '手动标峰模式'}
          </button>
          {manualPeakCount > 0 && (
            <button
              type="button"
              onClick={onClearManualPeaks}
              title="清除所有手动标注的峰位"
              className="px-2 py-1.5 text-[11px] text-slate-500 hover:text-rose-600 dark:text-slate-400 transition-colors whitespace-nowrap"
            >
              清空({manualPeakCount})
            </button>
          )}
        </div>

        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-500 dark:text-slate-400">峰检出灵敏度阈值</span>
            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
              {Math.round(peakThreshold * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0.04}
            max={0.45}
            step={0.01}
            value={peakThreshold}
            onChange={(e) => onChangePeakThreshold(parseFloat(e.target.value))}
            className="w-full precision-slider"
          />
        </div>

        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-500 dark:text-slate-400">最小相邻峰间距</span>
            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
              {minPeakDistance} cm⁻¹
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={80}
            step={2}
            value={minPeakDistance}
            onChange={(e) => onChangeMinPeakDistance(parseInt(e.target.value, 10))}
            className="w-full precision-slider"
          />
        </div>

        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-500 dark:text-slate-400">峰归属置信区间 (±Δ)</span>
            <span className="font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
              ±{confidenceInterval} cm⁻¹
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={80}
            step={5}
            value={confidenceInterval}
            onChange={(e) => onChangeConfidenceInterval(parseInt(e.target.value, 10))}
            className="w-full precision-slider"
          />
        </div>
      </div>

      {/* Section 4: Export Actions & Appearance */}
      <div className="p-4 mt-auto space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            数据导出与外观
          </span>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
          >
            {darkMode ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
            {darkMode ? '浅色外观' : '深色外观'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onExportCSV}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141925] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            导出 CSV
          </button>
          <button
            type="button"
            onClick={onExportSVG}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141925] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            导出 SVG
          </button>
        </div>
      </div>
    </aside>
  );
};
