import React from 'react';
import { AlertTriangle, CheckCircle2, Fingerprint, Play, RefreshCw, Tag, XCircle } from 'lucide-react';
import type {
  FingerprintVerificationResult,
  VibrationalAssignment,
} from '../types/spectroscopy';

interface FingerprintPanelProps {
  result: FingerprintVerificationResult;
  onApplyAllAnnotations: (annotations: VibrationalAssignment[]) => void;
  onActivateVibration: (assignment: VibrationalAssignment) => void;
  onLoadLibraryPreset: (presetId: string) => void;
  onRecompute: () => void;
}

export const FingerprintPanel: React.FC<FingerprintPanelProps> = ({
  result,
  onApplyAllAnnotations,
  onActivateVibration,
  onLoadLibraryPreset,
  onRecompute,
}) => {
  const verdictMeta =
    result.verdict === 'MATCH'
      ? {
          label: '结构验证通过 · 高度吻合',
          color: 'text-emerald-600 dark:text-emerald-400',
          icon: <CheckCircle2 className="w-4 h-4 shrink-0" />,
        }
      : result.verdict === 'PARTIAL'
        ? {
            label: '部分吻合 · 存在偏移或缔合差异',
            color: 'text-amber-600 dark:text-amber-400',
            icon: <AlertTriangle className="w-4 h-4 shrink-0" />,
          }
        : {
            label: '结构存在冲突 · 建议核查谱库匹配',
            color: 'text-rose-600 dark:text-rose-400',
            icon: <XCircle className="w-4 h-4 shrink-0" />,
          };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#10141D] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1119] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Fingerprint className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            本地算法光谱指纹识别与自动标注
          </h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRecompute}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" />
            重新校验
          </button>
          <button
            type="button"
            onClick={() => onApplyAllAnnotations(result.autoAnnotations)}
            disabled={result.autoAnnotations.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Tag className="w-3 h-3" />
            一键自动标峰 ({result.autoAnnotations.length})
          </button>
        </div>
      </div>

      {/* Scrollable Diagnostic Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800">
        {/* Verdict & Quantitative Metrics */}
        <div className="p-4 space-y-3">
          <div className={`flex items-center gap-2 text-xs font-semibold ${verdictMeta.color}`}>
            {verdictMeta.icon}
            <span>{verdictMeta.label}</span>
          </div>

          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
            {result.summary}
          </p>

          <div className="grid grid-cols-4 gap-3 pt-1">
            {[
              { label: '综合指纹评分', val: `${result.overallScore.toFixed(1)}%` },
              { label: '官能团区 HQI', val: `${result.functionalGroupScore.toFixed(1)}%` },
              { label: '指纹区 HQI', val: `${result.fingerprintScore.toFixed(1)}%` },
              { label: '一阶导数相关', val: `${result.derivativeScore.toFixed(1)}%` },
            ].map((m) => (
              <div
                key={m.label}
                className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#131823]"
              >
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  {m.label}
                </div>
                <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {m.val}
                </div>
              </div>
            ))}
          </div>

          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {result.structuralDiagnosis}
          </p>
        </div>

        {/* Functional Group Verification Checklist */}
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            目标分子官能团逐项验证表
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {result.groupChecks.map((gc, idx) => (
              <div
                key={`${gc.groupName}-${idx}`}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200/80 dark:border-slate-800 text-[11px]"
              >
                <span className="truncate text-slate-800 dark:text-slate-200 font-medium">
                  {gc.groupName}
                </span>
                <span
                  className={`font-mono tabular-nums shrink-0 ${
                    gc.status === 'verified'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : gc.status === 'shifted'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {gc.status === 'verified'
                    ? `✓ ${gc.matchedWavenumber} (${gc.deltaCm1! >= 0 ? '+' : ''}${gc.deltaCm1})`
                    : gc.status === 'shifted'
                      ? `▲ ${gc.matchedWavenumber} 偏移`
                      : '✕ 未检出'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Anomaly / Unassigned Peaks */}
        {result.anomalyPeaks.length > 0 && (
          <div className="p-4">
            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mb-2">
              异常 / 未归属吸收峰诊断 ({result.anomalyPeaks.length})
            </div>
            <div className="space-y-1.5">
              {result.anomalyPeaks.map((an, i) => (
                <div
                  key={`${an.wavenumber}-${i}`}
                  className="p-2.5 rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 text-[11px]"
                >
                  <div className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {an.wavenumber.toFixed(1)} cm⁻¹ · 吸光度 {an.intensity.toFixed(3)}
                  </div>
                  <div className="mt-0.5 text-slate-700 dark:text-slate-300">{an.likelyCause}</div>
                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">{an.suggestion}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Local Library Fingerprint Ranking */}
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            本地红外标准谱库指纹检索 Top 排名 (HQI 算法)
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-1.5 pr-2 font-medium">候选标样</th>
                <th className="py-1.5 px-2 font-medium">全谱 HQI</th>
                <th className="py-1.5 px-2 font-medium">指纹区</th>
                <th className="py-1.5 px-2 font-medium">导数相关</th>
                <th className="py-1.5 pl-2 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {result.libraryRanking.slice(0, 5).map((item, i) => (
                <tr key={item.presetId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-1.5 pr-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {i + 1}. {item.name}
                    </span>{' '}
                    <span className="text-[11px] font-mono text-slate-400">{item.formula}</span>
                  </td>
                  <td className="py-1.5 px-2 font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                    {item.hqi.toFixed(1)}%
                  </td>
                  <td className="py-1.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {item.fingerprintHqi.toFixed(1)}%
                  </td>
                  <td className="py-1.5 px-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {item.derivativeCorr.toFixed(1)}%
                  </td>
                  <td className="py-1.5 pl-2 text-right">
                    <button
                      type="button"
                      onClick={() => onLoadLibraryPreset(item.presetId)}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      切换结构
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Auto-annotated peaks quick preview */}
        {result.autoAnnotations.length > 0 && (
          <div className="p-4">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
              自动峰归属清单（点击即在右侧 3D 演示）
            </div>
            <div className="space-y-1">
              {result.autoAnnotations.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onActivateVibration(a)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Play className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                      {a.wavenumber.toFixed(1)} cm⁻¹
                    </span>
                    <span className="truncate text-slate-600 dark:text-slate-300">
                      {a.vibrationLabel}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                    {a.confidence}%
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Open-Source IR Spectral Library Reference */}
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            开源红外标准谱库参考（支持顶部「导入图谱」读取 .jdx / .csv）
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#131823]">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                OpenSpecy (CC-BY 开源高分子首选)
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                收录 10,000+ 高分子、塑料、纤维与助剂实测 ATR-FTIR 光谱，支持直接导出 CSV 导入本软件对比。
              </p>
            </div>
            <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#131823]">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                NIST Chemistry WebBook (JCAMP-DX)
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                权威小分子红外标准库，提供开放下载的 .jdx 文件，可直接拖入本工具进行自动解析与归属。
              </p>
            </div>
            <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#131823]">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                AIST SDBS (日本产综研有机谱库)
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                覆盖 50,000+ 有机小分子 KBr / 液膜红外谱图与标准峰位表，适合精细小分子结构对照。
              </p>
            </div>
            <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#131823]">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                SLOPP / SLOPP-E (多伦多大学微塑料库)
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                专注工程聚合物、共聚物及老化高分子的公开 ATR-FTIR 参考数据集，可直接用于高分子归属验证。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
