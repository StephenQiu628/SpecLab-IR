import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import type {
  DeconvPeak,
  DeconvResult,
  DetectedPeak,
  MolecularGraph,
  PeakProfileType,
  ProcessingPipeline,
  SpectrumPoint,
  VibrationalAssignment,
  WorkspaceTab,
} from './types/spectroscopy';
import { MOLECULE_PRESETS } from './data/molecules';
import {
  DEFAULT_PIPELINE,
  buildSpectrumCSV,
  detectPeaks,
  parseImportedExcelFile,
  parseImportedSpectrumFile,
  processSpectrum,
} from './engine/irProcessing';
import {
  assignWavenumberWithConfidence,
  computeFitMetrics,
  computeFormulaAndMW,
  predictBandsFromGraph,
  runLocalFingerprintVerification,
  simulateSpectrumFromBands,
} from './engine/chemistryEngine';
import {
  DECONV_COLORS,
  autoSeedDeconvPeaks,
  fitDeconvolution,
} from './engine/deconvolution';
import { SpectrumViewport } from './components/SpectrumViewport';
import { OmnicSidebar } from './components/OmnicSidebar';
import { PeakAssignmentPanel } from './components/PeakAssignmentPanel';
import { MoleculeSketcher } from './components/MoleculeSketcher';
import { DeconvolutionPanel } from './components/DeconvolutionPanel';
import { FingerprintPanel } from './components/FingerprintPanel';
import { Molecule3DViewer } from './components/Molecule3DViewer';

const NAV_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'assignment', label: '图谱与归属' },
  { id: 'sketcher', label: '结构绘制与拟合' },
  { id: 'deconvolution', label: '分峰拟合' },
  { id: 'fingerprint', label: '指纹识别' },
];

// Default startup sample: PET polymer repeat unit (2 linked repeat units displayed in 2D & 3D)
const DEFAULT_PRESET =
  MOLECULE_PRESETS.find((p) => p.id === 'polymer-pet') ?? MOLECULE_PRESETS[0];

type DragSplitterType = 'sidebar' | 'vertical' | 'lower' | null;

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('assignment');

  // Resizable macOS desktop pane dimensions
  const [sidebarWidth, setSidebarWidth] = useState(272);
  const [spectrumHeightPct, setSpectrumHeightPct] = useState(46);
  const [lowerLeftPct, setLowerLeftPct] = useState(57);
  const [activeDrag, setActiveDrag] = useState<DragSplitterType>(null);

  const mainStageRef = useRef<HTMLDivElement>(null);
  const lowerStageRef = useRef<HTMLDivElement>(null);

  // Active sample & molecular graph (default: PET)
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_PRESET.id);
  const [rawSpectrum, setRawSpectrum] = useState<SpectrumPoint[]>(DEFAULT_PRESET.rawSpectrum);
  const [customSpectrumName, setCustomSpectrumName] = useState<string | null>(null);
  const [graph, setGraph] = useState<MolecularGraph>(DEFAULT_PRESET.graph);

  // OMNIC routine processing pipeline
  const [pipeline, setPipeline] = useState<ProcessingPipeline>({ ...DEFAULT_PIPELINE });
  const [showSimulatedOverlay, setShowSimulatedOverlay] = useState(true);

  // Auto + Manual peak picking & confidence interval
  const [showPeakLabels, setShowPeakLabels] = useState(true);
  const [peakThreshold, setPeakThreshold] = useState(0.11);
  const [minPeakDistance, setMinPeakDistance] = useState(28);
  const [confidenceInterval, setConfidenceInterval] = useState(30);
  const [manualPeakMode, setManualPeakMode] = useState(false);
  const [manualPeakWns, setManualPeakWns] = useState<number[]>([]);

  // Selected peak & active 3D vibrational mode (default PET ester C=O at 1715 cm^-1)
  const [selectedWavenumber, setSelectedWavenumber] = useState<number | null>(1715);
  const [selectedAbsorbance, setSelectedAbsorbance] = useState<number>(0.96);
  const [activeAssignment, setActiveAssignment] = useState<VibrationalAssignment | null>(null);
  const [appliedAnnotations, setAppliedAnnotations] = useState<
    Record<number, VibrationalAssignment>
  >({});

  // Multi-peak deconvolution state
  const [deconvWindow, setDeconvWindow] = useState<[number, number]>([1640, 1790]);
  const [deconvProfile, setDeconvProfile] = useState<PeakProfileType>('voigt');
  const [deconvPeaks, setDeconvPeaks] = useState<DeconvPeak[]>([]);
  const [deconvResult, setDeconvResult] = useState<DeconvResult | null>(null);
  const [showDeconvOverlay, setShowDeconvOverlay] = useState(false);

  // Fingerprint recompute trigger & toast notification
  const [fpNonce, setFpNonce] = useState(0);
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const spectrumSvgRef = useRef<SVGSVGElement>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Global mouse drag handlers for smooth resizable split panes
  useEffect(() => {
    if (!activeDrag) return;

    const handleMove = (e: MouseEvent) => {
      if (activeDrag === 'sidebar') {
        const nextW = Math.max(216, Math.min(390, e.clientX));
        setSidebarWidth(nextW);
      } else if (activeDrag === 'vertical' && mainStageRef.current) {
        const rect = mainStageRef.current.getBoundingClientRect();
        const pct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
        setSpectrumHeightPct(Math.max(26, Math.min(68, pct)));
      } else if (activeDrag === 'lower' && lowerStageRef.current) {
        const rect = lowerStageRef.current.getBoundingClientRect();
        const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        setLowerLeftPct(Math.max(30, Math.min(76, pct)));
      }
    };

    const handleUp = () => {
      setActiveDrag(null);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [activeDrag]);

  const showNotice = useCallback((text: string, type: 'info' | 'error' = 'info') => {
    setNotice({ text, type });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  // 1. OMNIC signal processing
  const { absorbancePoints, displayPoints } = useMemo(
    () => processSpectrum(rawSpectrum, pipeline),
    [rawSpectrum, pipeline]
  );

  // 2. Automatic + Manual peak picking merged cleanly
  const autoDetectedPeaks = useMemo(
    () =>
      detectPeaks(absorbancePoints, displayPoints, {
        threshold: peakThreshold,
        minDistanceCm1: minPeakDistance,
        maxPeaks: 22,
      }),
    [absorbancePoints, displayPoints, peakThreshold, minPeakDistance]
  );

  const detectedPeaks = useMemo<DetectedPeak[]>(() => {
    if (manualPeakWns.length === 0 || absorbancePoints.length === 0) {
      return autoDetectedPeaks;
    }
    const manualObjs: DetectedPeak[] = manualPeakWns.map((wn) => {
      const idx = Math.max(
        0,
        Math.min(absorbancePoints.length - 1, Math.round((4000 - wn) / 2))
      );
      const absVal = absorbancePoints[idx]?.value ?? 0;
      const dispVal = displayPoints[idx]?.value ?? absVal;
      return {
        id: `manual-${Math.round(wn * 10)}`,
        wavenumber: Number(wn.toFixed(1)),
        absorbance: absVal,
        intensity: dispVal,
        prominence: Math.max(0.2, absVal),
        fwhm: 20,
        isManual: true,
      };
    });

    // Avoid duplicating an auto-peak within ±4 cm^-1 of an explicit manual peak
    const filteredAuto = autoDetectedPeaks.filter(
      (ap) => !manualObjs.some((mp) => Math.abs(mp.wavenumber - ap.wavenumber) <= 4)
    );
    return [...filteredAuto, ...manualObjs].sort((a, b) => b.wavenumber - a.wavenumber);
  }, [autoDetectedPeaks, manualPeakWns, absorbancePoints, displayPoints]);

  // 3. Real-time Chemistry Engine: Formula, Functional Groups, Predicted Bands & Simulated Spectrum
  const { formula, molecularWeight } = useMemo(() => computeFormulaAndMW(graph), [graph]);

  const { functionalGroups, bands: predictedBands } = useMemo(
    () => predictBandsFromGraph(graph),
    [graph]
  );

  const simulatedPoints = useMemo(() => {
    const wns = absorbancePoints.map((p) => p.wavenumber);
    return simulateSpectrumFromBands(predictedBands, wns);
  }, [predictedBands, absorbancePoints]);

  const fitMetrics = useMemo(
    () =>
      computeFitMetrics(
        absorbancePoints,
        simulatedPoints,
        detectedPeaks,
        predictedBands,
        confidenceInterval
      ),
    [absorbancePoints, simulatedPoints, detectedPeaks, predictedBands, confidenceInterval]
  );

  // 4. Confidence-Interval Peak Assignment Candidates for Selected Wavenumber
  const assignmentCandidates = useMemo(() => {
    if (selectedWavenumber === null) return [];
    return assignWavenumberWithConfidence(
      selectedWavenumber,
      predictedBands,
      confidenceInterval,
      selectedAbsorbance
    );
  }, [selectedWavenumber, predictedBands, confidenceInterval, selectedAbsorbance]);

  // Keep active 3D vibrational assignment synced automatically when user clicks a peak or switches molecule
  useEffect(() => {
    if (assignmentCandidates.length > 0) {
      setActiveAssignment((prev) => {
        if (prev && assignmentCandidates.some((c) => c.id === prev.id)) return prev;
        return assignmentCandidates[0];
      });
    } else if (selectedWavenumber !== null) {
      setActiveAssignment(null);
    }
  }, [assignmentCandidates, selectedWavenumber]);

  // 5. Local Algorithmic Fingerprint Verification (Zero API, 100% deterministic chemometrics)
  const fingerprintResult = useMemo(() => {
    void fpNonce;
    return runLocalFingerprintVerification(
      graph,
      absorbancePoints,
      detectedPeaks,
      confidenceInterval,
      MOLECULE_PRESETS
    );
  }, [graph, absorbancePoints, detectedPeaks, confidenceInterval, fpNonce]);

  // Auto-seed deconvolution when switching to deconvolution tab if empty
  useEffect(() => {
    if (activeTab === 'deconvolution' && deconvPeaks.length === 0 && absorbancePoints.length > 0) {
      const seeds = autoSeedDeconvPeaks(
        absorbancePoints,
        deconvWindow[0],
        deconvWindow[1],
        deconvProfile,
        4
      );
      setDeconvPeaks(seeds);
      const res = fitDeconvolution(
        absorbancePoints,
        seeds,
        deconvWindow[0],
        deconvWindow[1],
        85
      );
      setDeconvResult(res);
      setDeconvPeaks(res.peaks);
      setShowDeconvOverlay(true);
    }
  }, [activeTab, deconvPeaks.length, absorbancePoints, deconvWindow, deconvProfile]);

  // Handlers
  const handleSelectPreset = (presetId: string) => {
    const preset = MOLECULE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setCustomSpectrumName(null);
    setRawSpectrum(preset.rawSpectrum);
    setGraph(preset.graph);
    setAppliedAnnotations({});
    setManualPeakWns([]);
    setDeconvPeaks([]);
    setDeconvResult(null);
    setShowDeconvOverlay(false);

    // Focus the strongest predicted carbonyl / diagnostic peak for instant 3D feedback
    const presetBands = predictBandsFromGraph(preset.graph).bands;
    const strongestBand = [...presetBands].sort((a, b) => b.intensity - a.intensity)[0];
    const heroBand =
      presetBands.find((b) => b.center >= 1640 && b.center <= 2300) ?? strongestBand;
    if (heroBand) {
      setSelectedWavenumber(heroBand.center);
      setSelectedAbsorbance(heroBand.intensity);
      setPipeline((prev) => ({ ...prev, normPeakWn: Math.round(heroBand.center) }));
    }
  };

  const handleLoadLibraryStructureOnly = (presetId: string) => {
    const preset = MOLECULE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setGraph(preset.graph);
    setActivePresetId(preset.id);
    showNotice(`已将候选分子结构切换为「${preset.graph.name}」，实时对比当前实验图谱。`);
  };

  const handleSelectWavenumber = (wn: number, abs: number) => {
    setSelectedWavenumber(wn);
    setSelectedAbsorbance(abs);
  };

  const handleAddManualPeak = (wn: number) => {
    const rounded = Number(wn.toFixed(1));
    setManualPeakWns((prev) => {
      if (prev.some((v) => Math.abs(v - rounded) <= 3)) return prev;
      return [...prev, rounded];
    });
    setShowPeakLabels(true);
    showNotice(`已手动标注特征峰：${rounded.toFixed(1)} cm⁻¹`);
  };

  const handleRemoveManualPeak = (id: string) => {
    const targetWn = Number(id.replace('manual-', '')) / 10;
    setManualPeakWns((prev) => prev.filter((v) => Math.abs(v - targetWn) > 0.4));
  };

  const handlePinAnnotation = (assignment: VibrationalAssignment) => {
    const key = Math.round(assignment.wavenumber);
    setAppliedAnnotations((prev) => {
      const next = { ...prev };
      if (next[key]?.id === assignment.id) {
        delete next[key];
      } else {
        next[key] = assignment;
      }
      return next;
    });
  };

  const handleApplyAllAnnotations = (annotations: VibrationalAssignment[]) => {
    const next: Record<number, VibrationalAssignment> = {};
    for (const a of annotations) {
      next[Math.round(a.wavenumber)] = a;
    }
    setAppliedAnnotations(next);
    setShowPeakLabels(true);
    showNotice(`已将 ${annotations.length} 项自动归属标注应用至红外图谱。`);
  };

  // Deconvolution handlers
  const handleDeconvAutoSeed = () => {
    const seeds = autoSeedDeconvPeaks(
      absorbancePoints,
      deconvWindow[0],
      deconvWindow[1],
      deconvProfile,
      5
    );
    setDeconvPeaks(seeds);
    const res = fitDeconvolution(
      absorbancePoints,
      seeds,
      deconvWindow[0],
      deconvWindow[1],
      95
    );
    setDeconvResult(res);
    setDeconvPeaks(res.peaks);
    setShowDeconvOverlay(true);
  };

  const handleDeconvAddPeak = () => {
    const mid = Math.round((deconvWindow[0] + deconvWindow[1]) / 2);
    const newPk: DeconvPeak = {
      id: `dec-${Date.now()}`,
      center: mid,
      amplitude: 0.35,
      fwhm: 24,
      eta: deconvProfile === 'lorentzian' ? 1 : deconvProfile === 'gaussian' ? 0 : 0.65,
      profile: deconvProfile,
      color: DECONV_COLORS[deconvPeaks.length % DECONV_COLORS.length],
    };
    const next = [...deconvPeaks, newPk];
    setDeconvPeaks(next);
    const res = fitDeconvolution(
      absorbancePoints,
      next,
      deconvWindow[0],
      deconvWindow[1],
      60
    );
    setDeconvResult(res);
    setDeconvPeaks(res.peaks);
    setShowDeconvOverlay(true);
  };

  const handleDeconvRunFit = () => {
    if (deconvPeaks.length === 0) {
      handleDeconvAutoSeed();
      return;
    }
    const synced = deconvPeaks.map((p) => ({
      ...p,
      profile: deconvProfile,
      eta: deconvProfile === 'lorentzian' ? 1 : deconvProfile === 'gaussian' ? 0 : p.eta,
    }));
    const res = fitDeconvolution(
      absorbancePoints,
      synced,
      deconvWindow[0],
      deconvWindow[1],
      110
    );
    setDeconvResult(res);
    setDeconvPeaks(res.peaks);
    setShowDeconvOverlay(true);
    showNotice(`分峰拟合收敛完成：R² = ${res.rSquared.toFixed(4)}，RMSE = ${res.rmse.toFixed(4)}`);
  };

  const handleUpdateDeconvPeak = (id: string, patch: Partial<DeconvPeak>) => {
    const next = deconvPeaks.map((p) => (p.id === id ? { ...p, ...patch } : p));
    setDeconvPeaks(next);
    const res = fitDeconvolution(
      absorbancePoints,
      next,
      deconvWindow[0],
      deconvWindow[1],
      0
    );
    setDeconvResult(res);
  };

  const handleRemoveDeconvPeak = (id: string) => {
    const next = deconvPeaks.filter((p) => p.id !== id);
    setDeconvPeaks(next);
    if (next.length === 0) {
      setDeconvResult(null);
      return;
    }
    const res = fitDeconvolution(
      absorbancePoints,
      next,
      deconvWindow[0],
      deconvWindow[1],
      0
    );
    setDeconvResult(res);
  };

  // File Import (XLSX / XLS / CSV / TXT / TSV / JCAMP-DX)
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const parsed = isExcel
          ? parseImportedExcelFile(reader.result as ArrayBuffer, file.name)
          : parseImportedSpectrumFile(String(reader.result ?? ''), file.name);

        setRawSpectrum(parsed.points);
        setCustomSpectrumName(parsed.name);
        setAppliedAnnotations({});
        setManualPeakWns([]);
        setDeconvPeaks([]);
        setDeconvResult(null);
        setShowDeconvOverlay(false);
        showNotice(`已成功导入红外光谱「${parsed.name}」（4000–400 cm⁻¹，已重采样对齐）。`);
      } catch (err) {
        showNotice(
          err instanceof Error ? err.message : '导入光谱文件失败，请检查数据格式。',
          'error'
        );
      }
    };

    if (isExcel) reader.readAsArrayBuffer(file);
    else reader.readAsText(file);
    e.target.value = '';
  };

  // Export CSV & SVG
  const handleExportCSV = () => {
    const csv = buildSpectrumCSV(displayPoints, pipeline.displayMode);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(customSpectrumName || graph.englishName || 'spectrum').replace(/\s+/g, '_')}_FTIR.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('已导出当前预处理后的 FTIR 光谱 CSV 数据。');
  };

  const handleExportSVG = () => {
    const svgEl = spectrumSvgRef.current;
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgEl);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(customSpectrumName || graph.englishName || 'spectrum').replace(/\s+/g, '_')}_FTIR.svg`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('已导出高分辨率矢量图谱 SVG 文件。');
  };

  return (
    <div
      className={`h-screen w-screen overflow-hidden flex flex-col bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 ${
        activeDrag ? 'select-none' : ''
      }`}
    >
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-[52px] shrink-0 flex items-center justify-between gap-8 px-5 bg-white dark:bg-[#10141D] border-b border-slate-200 dark:border-slate-800">
        {/* Zone 1: Single-element brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('assignment');
          }}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          SpecLab IR
        </a>

        {/* Zone 2: 4 concise single-line text navigation links */}
        <nav className="flex items-center gap-6 overflow-x-auto">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600 dark:bg-blue-400" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action (supports XLSX / CSV / TXT / JCAMP-DX) */}
        <div className="flex items-center shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.txt,.tsv,.jdx,.dx"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="支持导入 Excel (.xlsx/.xls)、CSV/TXT/TSV 及标准 JCAMP-DX (.jdx/.dx) 红外光谱"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            导入图谱
          </button>
        </div>
      </header>

      {/* Non-intrusive inline toast banner */}
      {notice && (
        <div
          role="status"
          className={`fixed top-14 right-5 z-50 flex items-center gap-2.5 px-3.5 py-2 rounded-md border text-xs shadow-sm ${
            notice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950 dark:border-rose-800 dark:text-rose-200'
              : 'bg-white border-slate-200 text-slate-800 dark:bg-[#141925] dark:border-slate-700 dark:text-slate-100'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Desktop Instrument Console with Draggable Splitters */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left OMNIC Routine Processing Column */}
        <OmnicSidebar
          width={sidebarWidth}
          presets={MOLECULE_PRESETS}
          activePresetId={activePresetId}
          customSpectrumName={customSpectrumName}
          onSelectPreset={handleSelectPreset}
          formula={formula}
          molecularWeight={molecularWeight}
          pipeline={pipeline}
          onChangePipeline={setPipeline}
          selectedWavenumber={selectedWavenumber}
          peakThreshold={peakThreshold}
          onChangePeakThreshold={setPeakThreshold}
          minPeakDistance={minPeakDistance}
          onChangeMinPeakDistance={setMinPeakDistance}
          showPeakLabels={showPeakLabels}
          onTogglePeakLabels={() => setShowPeakLabels((s) => !s)}
          manualPeakMode={manualPeakMode}
          onToggleManualPeakMode={() => setManualPeakMode((m) => !m)}
          manualPeakCount={manualPeakWns.length}
          onClearManualPeaks={() => setManualPeakWns([])}
          confidenceInterval={confidenceInterval}
          onChangeConfidenceInterval={setConfidenceInterval}
          detectedPeakCount={detectedPeaks.length}
          onExportCSV={handleExportCSV}
          onExportSVG={handleExportSVG}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />

        {/* Draggable Splitter 1: Sidebar <-> Main Stage */}
        <div
          role="separator"
          aria-orientation="vertical"
          title="左右拖动调整侧栏宽度（双击复位）"
          onMouseDown={() => setActiveDrag('sidebar')}
          onDoubleClick={() => setSidebarWidth(272)}
          className={`w-1.5 shrink-0 cursor-col-resize transition-colors border-r border-slate-200 dark:border-slate-800 ${
            activeDrag === 'sidebar'
              ? 'bg-blue-500/45'
              : 'bg-transparent hover:bg-blue-500/25'
          }`}
        />

        {/* Central Main Stage: Upper Spectrum + Draggable Divider + Lower 2-Pane Workbench */}
        <main
          ref={mainStageRef}
          className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden"
        >
          {/* Dominant Upper Focal Viewport: Interactive FTIR Spectrum */}
          <div
            style={{ height: `${spectrumHeightPct}%` }}
            className="min-h-[210px] shrink-0 overflow-hidden"
          >
            <SpectrumViewport
              displayPoints={displayPoints}
              absorbancePoints={absorbancePoints}
              simulatedPoints={simulatedPoints}
              predictedBands={predictedBands}
              showSimulatedOverlay={showSimulatedOverlay}
              onToggleSimulatedOverlay={() => setShowSimulatedOverlay((s) => !s)}
              pipeline={pipeline}
              detectedPeaks={detectedPeaks}
              showPeakLabels={showPeakLabels}
              manualPeakMode={manualPeakMode}
              onToggleManualPeakMode={() => setManualPeakMode((m) => !m)}
              onAddManualPeak={handleAddManualPeak}
              onRemoveManualPeak={handleRemoveManualPeak}
              appliedAnnotations={appliedAnnotations}
              selectedWavenumber={selectedWavenumber}
              confidenceInterval={confidenceInterval}
              onSelectWavenumber={handleSelectWavenumber}
              onActivateVibration={(asgn) => {
                setSelectedWavenumber(asgn.wavenumber);
                setActiveAssignment(asgn);
              }}
              deconvResult={deconvResult}
              showDeconvOverlay={showDeconvOverlay}
              deconvWindow={deconvWindow}
              fitMetrics={fitMetrics}
              svgRef={spectrumSvgRef}
              darkMode={darkMode}
            />
          </div>

          {/* Draggable Splitter 2: Upper Spectrum <-> Lower Workbench */}
          <div
            role="separator"
            aria-orientation="horizontal"
            title="上下拖动调整光谱图与下方工作区高度（双击复位）"
            onMouseDown={() => setActiveDrag('vertical')}
            onDoubleClick={() => setSpectrumHeightPct(46)}
            className={`h-1.5 shrink-0 cursor-row-resize transition-colors border-y border-slate-200 dark:border-slate-800 ${
              activeDrag === 'vertical'
                ? 'bg-blue-500/45'
                : 'bg-slate-100/70 dark:bg-slate-900/70 hover:bg-blue-500/25'
            }`}
          />

          {/* Lower Synchronized Resizable 2-Pane Stage */}
          <div
            ref={lowerStageRef}
            className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden"
          >
            {/* Active Functional Module (Assignment / 2D Sketcher / Deconvolution / Fingerprint) */}
            <section
              style={{ flexBasis: `${lowerLeftPct}%` }}
              className="min-h-0 min-w-0 flex-1 lg:flex-none overflow-hidden flex flex-col"
            >
              {activeTab === 'assignment' && (
                <PeakAssignmentPanel
                  selectedWavenumber={selectedWavenumber}
                  confidenceInterval={confidenceInterval}
                  candidates={assignmentCandidates}
                  activeAssignment={activeAssignment}
                  detectedPeaks={detectedPeaks}
                  appliedAnnotations={appliedAnnotations}
                  onSelectWavenumber={handleSelectWavenumber}
                  onActivateVibration={(asgn) => setActiveAssignment(asgn)}
                  onPinAnnotation={handlePinAnnotation}
                  onRemoveManualPeak={handleRemoveManualPeak}
                />
              )}

              {activeTab === 'sketcher' && (
                <MoleculeSketcher
                  graph={graph}
                  onChangeGraph={(next) => setGraph(next)}
                  onResetToPreset={() => {
                    const preset = MOLECULE_PRESETS.find((p) => p.id === activePresetId);
                    if (preset) setGraph(preset.graph);
                  }}
                  functionalGroups={functionalGroups}
                  fitMetrics={fitMetrics}
                  activeAtomIds={activeAssignment?.atomIds ?? []}
                  activeBondIds={activeAssignment?.bondIds ?? []}
                  darkMode={darkMode}
                />
              )}

              {activeTab === 'deconvolution' && (
                <DeconvolutionPanel
                  deconvWindow={deconvWindow}
                  onChangeWindow={(win) => {
                    setDeconvWindow(win);
                    const seeds = autoSeedDeconvPeaks(
                      absorbancePoints,
                      win[0],
                      win[1],
                      deconvProfile,
                      4
                    );
                    const res = fitDeconvolution(absorbancePoints, seeds, win[0], win[1], 85);
                    setDeconvResult(res);
                    setDeconvPeaks(res.peaks);
                    setShowDeconvOverlay(true);
                  }}
                  profile={deconvProfile}
                  onChangeProfile={setDeconvProfile}
                  peaks={deconvPeaks}
                  result={deconvResult}
                  showOverlay={showDeconvOverlay}
                  onToggleOverlay={() => setShowDeconvOverlay((s) => !s)}
                  onAutoSeed={handleDeconvAutoSeed}
                  onAddPeak={handleDeconvAddPeak}
                  onUpdatePeak={handleUpdateDeconvPeak}
                  onRemovePeak={handleRemoveDeconvPeak}
                  onRunFit={handleDeconvRunFit}
                  onSelectCenterForAssignment={(wn, amp) => {
                    handleSelectWavenumber(wn, amp);
                    setActiveTab('assignment');
                  }}
                />
              )}

              {activeTab === 'fingerprint' && (
                <FingerprintPanel
                  result={fingerprintResult}
                  onApplyAllAnnotations={handleApplyAllAnnotations}
                  onActivateVibration={(asgn) => {
                    setSelectedWavenumber(asgn.wavenumber);
                    setActiveAssignment(asgn);
                  }}
                  onLoadLibraryPreset={handleLoadLibraryStructureOnly}
                  onRecompute={() => {
                    setFpNonce((n) => n + 1);
                    showNotice('已完成本地指纹区与官能团特征重新校验。');
                  }}
                />
              )}
            </section>

            {/* Draggable Splitter 3: Lower Left Module <-> Lower Right 3D Viewer */}
            <div
              role="separator"
              aria-orientation="vertical"
              title="左右拖动调整功能区与 3D 球棍模型比例（双击复位）"
              onMouseDown={() => setActiveDrag('lower')}
              onDoubleClick={() => setLowerLeftPct(57)}
              className={`hidden lg:block w-1.5 shrink-0 cursor-col-resize transition-colors border-x border-slate-200 dark:border-slate-800 ${
                activeDrag === 'lower'
                  ? 'bg-blue-500/45'
                  : 'bg-slate-100/70 dark:bg-slate-900/70 hover:bg-blue-500/25'
              }`}
            />

            {/* Always-Live 3D Ball-and-Stick Vibrational Visualizer */}
            <section className="flex-1 min-w-0 min-h-[220px] overflow-hidden flex flex-col">
              <Molecule3DViewer
                graph={graph}
                activeAssignment={activeAssignment}
                darkMode={darkMode}
              />
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
