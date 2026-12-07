import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Magnet,
  Maximize2,
  Pin,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Eye,
  EyeOff,
} from 'lucide-react';
import type {
  DeconvResult,
  DetectedPeak,
  PredictedBand,
  ProcessingPipeline,
  SpectralFitMetrics,
  SpectrumPoint,
  VibrationalAssignment,
} from '../types/spectroscopy';
import { absorbanceToTransmittance } from '../engine/irProcessing';
import { assignWavenumberWithConfidence } from '../engine/chemistryEngine';

interface SpectrumViewportProps {
  displayPoints: SpectrumPoint[];
  absorbancePoints: SpectrumPoint[];
  simulatedPoints: SpectrumPoint[];
  predictedBands: PredictedBand[];
  showSimulatedOverlay: boolean;
  onToggleSimulatedOverlay: () => void;
  pipeline: ProcessingPipeline;
  detectedPeaks: DetectedPeak[];
  showPeakLabels: boolean;
  manualPeakMode: boolean;
  onToggleManualPeakMode: () => void;
  onAddManualPeak: (wn: number) => void;
  onRemoveManualPeak: (id: string) => void;
  appliedAnnotations: Record<number, VibrationalAssignment>;
  selectedWavenumber: number | null;
  confidenceInterval: number;
  onSelectWavenumber: (wn: number, absorbance: number) => void;
  onActivateVibration: (assignment: VibrationalAssignment) => void;
  deconvResult: DeconvResult | null;
  showDeconvOverlay: boolean;
  deconvWindow: [number, number];
  fitMetrics: SpectralFitMetrics;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  darkMode: boolean;
}

interface HoverState {
  x: number;
  y: number;
  wn: number;
  val: number;
  abs: number;
  snappedPeak: DetectedPeak | null;
  basinLeftX?: number;
  basinRightX?: number;
}

interface DwellPopoverState {
  x: number;
  y: number;
  wn: number;
  val: number;
  abs: number;
  snappedPeak: DetectedPeak | null;
  candidates: VibrationalAssignment[];
}

const REGION_PRESETS: Array<{ label: string; min: number; max: number }> = [
  { label: '全谱', min: 400, max: 4000 },
  { label: '官能团区', min: 1500, max: 4000 },
  { label: '羰基区', min: 1550, max: 1900 },
  { label: '指纹区', min: 400, max: 1500 },
];

export const SpectrumViewport: React.FC<SpectrumViewportProps> = ({
  displayPoints,
  absorbancePoints,
  simulatedPoints,
  predictedBands,
  showSimulatedOverlay,
  onToggleSimulatedOverlay,
  pipeline,
  detectedPeaks,
  showPeakLabels,
  manualPeakMode,
  onToggleManualPeakMode,
  onAddManualPeak,
  onRemoveManualPeak,
  appliedAnnotations,
  selectedWavenumber,
  confidenceInterval,
  onSelectWavenumber,
  onActivateVibration,
  deconvResult,
  showDeconvOverlay,
  deconvWindow,
  fitMetrics,
  svgRef,
  darkMode,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 920, height: 310 });
  const [xRange, setXRange] = useState<[number, number]>([400, 4000]); // [minWn, maxWn], rendered descending max -> min
  const [magneticSnap, setMagneticSnap] = useState(true);
  const [hoverPos, setHoverPos] = useState<HoverState | null>(null);
  const [dwellPopover, setDwellPopover] = useState<DwellPopoverState | null>(null);
  const [dragSelect, setDragSelect] = useState<{ startX: number; currX: number } | null>(null);

  const dwellTimerRef = useRef<number | null>(null);
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
  const lastSnappedIdRef = useRef<string | null>(null);
  const pointerInPopoverRef = useRef(false);

  const clearDwellTimer = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearDwellTimer(), [clearDwellTimer]);

  // Dismiss popover on zoom/data change so coordinates never go stale
  useEffect(() => {
    setDwellPopover(null);
    clearDwellTimer();
  }, [xRange, predictedBands, confidenceInterval, clearDwellTimer]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(360, Math.floor(entry.contentRect.width));
        const h = Math.max(230, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pad = { top: 26, right: 20, bottom: 38, left: 54 };
  const residualHeight = showDeconvOverlay && deconvResult && pipeline.derivative === 0 ? 38 : 0;
  const plotW = Math.max(100, size.width - pad.left - pad.right);
  const plotH = Math.max(110, size.height - pad.top - pad.bottom - residualHeight);

  const [minWn, maxWn] = xRange;

  // Compute Y domain for visible points
  const { yMin, yMax } = useMemo(() => {
    if (pipeline.derivative === 0 && pipeline.displayMode === 'transmittance') {
      return { yMin: 0, yMax: 105 };
    }
    const vis = displayPoints.filter((p) => p.wavenumber >= minWn && p.wavenumber <= maxWn);
    if (vis.length === 0) return { yMin: 0, yMax: 1.1 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of vis) {
      if (p.value < lo) lo = p.value;
      if (p.value > hi) hi = p.value;
    }
    if (pipeline.derivative === 0) {
      return { yMin: Math.min(0, lo), yMax: Math.max(0.25, hi * 1.16) };
    }
    const absMax = Math.max(Math.abs(lo), Math.abs(hi), 0.1) * 1.18;
    return { yMin: -absMax, yMax: absMax };
  }, [displayPoints, minWn, maxWn, pipeline.derivative, pipeline.displayMode]);

  // Descending FTIR X mapping: maxWn on left, minWn on right!
  const wnToX = useCallback(
    (wn: number) => pad.left + ((maxWn - wn) / Math.max(1, maxWn - minWn)) * plotW,
    [maxWn, minWn, plotW, pad.left]
  );

  const xToWn = useCallback(
    (px: number) => maxWn - ((px - pad.left) / Math.max(1, plotW)) * (maxWn - minWn),
    [maxWn, minWn, plotW, pad.left]
  );

  const valToY = useCallback(
    (val: number) => pad.top + ((yMax - val) / Math.max(1e-6, yMax - yMin)) * plotH,
    [yMax, yMin, plotH, pad.top]
  );

  // Build main experimental SVG path
  const expPath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i < displayPoints.length; i++) {
      const p = displayPoints[i];
      if (p.wavenumber < minWn - 6 || p.wavenumber > maxWn + 6) continue;
      const x = wnToX(p.wavenumber);
      const y = valToY(p.value);
      pts.push(`${pts.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [displayPoints, minWn, maxWn, wnToX, valToY]);

  // Build simulated structure overlay path (scaled to experimental peak max in absorbance, or converted to %T)
  const simPath = useMemo(() => {
    if (!showSimulatedOverlay || simulatedPoints.length === 0 || pipeline.derivative !== 0) {
      return '';
    }
    const expMaxAbs = Math.max(...absorbancePoints.map((p) => p.value), 0.2);
    const simMaxAbs = Math.max(...simulatedPoints.map((p) => p.value), 0.2);
    const scale = expMaxAbs / simMaxAbs;

    const pts: string[] = [];
    for (let i = 0; i < simulatedPoints.length; i++) {
      const p = simulatedPoints[i];
      if (p.wavenumber < minWn - 6 || p.wavenumber > maxWn + 6) continue;
      const scaledAbs = p.value * scale;
      const yVal =
        pipeline.displayMode === 'transmittance'
          ? absorbanceToTransmittance(scaledAbs)
          : scaledAbs;
      const x = wnToX(p.wavenumber);
      const y = valToY(yVal);
      pts.push(`${pts.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [
    showSimulatedOverlay,
    simulatedPoints,
    absorbancePoints,
    pipeline.derivative,
    pipeline.displayMode,
    minWn,
    maxWn,
    wnToX,
    valToY,
  ]);

  // Build deconvolution paths
  const deconvPaths = useMemo(() => {
    if (!showDeconvOverlay || !deconvResult || pipeline.derivative !== 0) return null;
    const { wavenumbers, compositeY, subCurvesY, residualY } = deconvResult;
    const toDisp = (a: number) =>
      pipeline.displayMode === 'transmittance' ? absorbanceToTransmittance(a) : a;
    const baseY = valToY(pipeline.displayMode === 'transmittance' ? 100 : 0);

    const makeLine = (ys: number[]) =>
      wavenumbers
        .map((wn, i) => `${i === 0 ? 'M' : 'L'}${wnToX(wn).toFixed(1)},${valToY(toDisp(ys[i])).toFixed(1)}`)
        .join(' ');

    const makeArea = (ys: number[]) => {
      if (wavenumbers.length === 0) return '';
      const line = makeLine(ys);
      const xLast = wnToX(wavenumbers[wavenumbers.length - 1]).toFixed(1);
      const xFirst = wnToX(wavenumbers[0]).toFixed(1);
      return `${line} L${xLast},${baseY.toFixed(1)} L${xFirst},${baseY.toFixed(1)} Z`;
    };

    const maxRes = Math.max(...residualY.map((r) => Math.abs(r)), 0.02);
    const resCenterY = pad.top + plotH + 22;
    const resLine = wavenumbers
      .map((wn, i) => {
        const y = resCenterY - (residualY[i] / maxRes) * 12;
        return `${i === 0 ? 'M' : 'L'}${wnToX(wn).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    return {
      compositePath: makeLine(compositeY),
      subAreas: subCurvesY.map((ys, idx) => ({
        area: makeArea(ys),
        line: makeLine(ys),
        color: deconvResult.peaks[idx]?.color ?? '#2563EB',
        center: deconvResult.peaks[idx]?.center ?? 0,
      })),
      residualPath: resLine,
      resCenterY,
    };
  }, [showDeconvOverlay, deconvResult, pipeline.derivative, pipeline.displayMode, wnToX, valToY, pad.top, plotH]);

  // X-axis ticks
  const xTicks = useMemo(() => {
    const span = maxWn - minWn;
    const step = span > 2200 ? 400 : span > 1000 ? 200 : span > 450 ? 100 : span > 180 ? 50 : 20;
    const first = Math.ceil(minWn / step) * step;
    const ticks: number[] = [];
    for (let v = first; v <= maxWn; v += step) ticks.push(v);
    return ticks;
  }, [minWn, maxWn]);

  // Y-axis ticks
  const yTicks = useMemo(() => {
    const count = 4;
    const ticks: number[] = [];
    for (let i = 0; i <= count; i++) {
      ticks.push(yMin + ((yMax - yMin) * i) / count);
    }
    return ticks;
  }, [yMin, yMax]);

  // Smart visible peak labels with horizontal anti-collision filtering (manual peaks ALWAYS take priority)
  const visibleLabeledPeaks = useMemo(() => {
    if (!showPeakLabels) return [];
    const inView = detectedPeaks
      .filter((p) => p.wavenumber >= minWn + 6 && p.wavenumber <= maxWn - 6)
      .sort((a, b) => {
        if (Boolean(a.isManual) !== Boolean(b.isManual)) return a.isManual ? -1 : 1;
        return b.prominence - a.prominence;
      });

    const accepted: Array<DetectedPeak & { px: number; py: number; shortTag?: string }> = [];
    for (const pk of inView) {
      const px = wnToX(pk.wavenumber);
      if (!pk.isManual && accepted.some((a) => Math.abs(a.px - px) < 42)) continue;
      const annotKey = Object.keys(appliedAnnotations)
        .map(Number)
        .find((k) => Math.abs(k - pk.wavenumber) <= 12);
      const annot = annotKey !== undefined ? appliedAnnotations[annotKey] : undefined;
      const py = valToY(pk.intensity);
      accepted.push({
        ...pk,
        px,
        py,
        shortTag: annot ? annot.vibrationLabel.split(' ')[0] : undefined,
      });
    }
    return accepted;
  }, [detectedPeaks, showPeakLabels, minWn, maxWn, wnToX, valToY, appliedAnnotations]);

  // Valley-bounded magnetic snap basins for adjacent peaks:
  // Between any two neighboring peaks, use the true physical absorbance valley (local minimum)
  // as the dividing boundary so close doublets (e.g. 1754/1690 or PE 1472/1462) cleanly partition.
  const snapZones = useMemo(() => {
    if (!magneticSnap || detectedPeaks.length === 0) return [];
    const vis = detectedPeaks
      .filter((p) => p.wavenumber >= minWn && p.wavenumber <= maxWn)
      .map((pk) => ({
        peak: pk,
        px: wnToX(pk.wavenumber),
        py: valToY(pk.intensity),
      }))
      .sort((a, b) => a.px - b.px); // left (high wn) -> right (low wn)

    const MAX_CAPTURE_PX = 36;
    const valleyXs: number[] = [];

    for (let i = 0; i < vis.length - 1; i++) {
      const wnHigh = vis[i].peak.wavenumber;
      const wnLow = vis[i + 1].peak.wavenumber;
      let valleyWn = (wnHigh + wnLow) / 2;

      if (absorbancePoints.length > 0) {
        const idxStart = Math.max(
          0,
          Math.min(absorbancePoints.length - 1, Math.round((4000 - wnHigh) / 2))
        );
        const idxEnd = Math.max(
          0,
          Math.min(absorbancePoints.length - 1, Math.round((4000 - wnLow) / 2))
        );
        const loIdx = Math.min(idxStart, idxEnd);
        const hiIdx = Math.max(idxStart, idxEnd);
        let minVal = Infinity;
        for (let k = loIdx; k <= hiIdx; k++) {
          const pt = absorbancePoints[k];
          if (pt && pt.value < minVal) {
            minVal = pt.value;
            valleyWn = pt.wavenumber;
          }
        }
      }
      valleyXs.push(wnToX(valleyWn));
    }

    return vis.map((item, i) => {
      const leftValley = i > 0 ? valleyXs[i - 1] : pad.left;
      const rightValley = i < vis.length - 1 ? valleyXs[i] : pad.left + plotW;
      const leftBound = Math.max(pad.left, item.px - MAX_CAPTURE_PX, leftValley);
      const rightBound = Math.min(pad.left + plotW, item.px + MAX_CAPTURE_PX, rightValley);
      return {
        ...item,
        leftBound,
        rightBound,
      };
    });
  }, [magneticSnap, detectedPeaks, minWn, maxWn, wnToX, valToY, absorbancePoints, pad.left, plotW]);

  // Resolve magnetic snap zone with 3px hysteresis around valley boundaries to prevent doublet flicker
  const resolveSnapZone = useCallback(
    (mx: number) => {
      if (!magneticSnap || snapZones.length === 0) return null;
      const HYSTERESIS_PX = 3;

      if (lastSnappedIdRef.current) {
        const prev = snapZones.find((z) => z.peak.id === lastSnappedIdRef.current);
        if (
          prev &&
          mx >= prev.leftBound - HYSTERESIS_PX &&
          mx <= prev.rightBound + HYSTERESIS_PX
        ) {
          // Only keep hysteresis if cursor hasn't crossed deeply into neighbor
          const strictMatch = snapZones.find((z) => mx >= z.leftBound && mx <= z.rightBound);
          if (!strictMatch || strictMatch.peak.id === prev.peak.id) {
            return prev;
          }
          const distToPrevBoundary = Math.min(
            Math.abs(mx - prev.leftBound),
            Math.abs(mx - prev.rightBound)
          );
          if (distToPrevBoundary <= HYSTERESIS_PX) {
            return prev;
          }
        }
      }

      for (const z of snapZones) {
        if (mx >= z.leftBound && mx <= z.rightBound) {
          return z;
        }
      }
      return null;
    },
    [magneticSnap, snapZones]
  );

  // Lookup nearest spectrum point at given wavenumber
  const findNearestPoint = useCallback(
    (wn: number) => {
      if (displayPoints.length === 0) return { wn, val: 0, abs: 0 };
      const idx = Math.max(
        0,
        Math.min(displayPoints.length - 1, Math.round((4000 - wn) / 2))
      );
      return {
        wn: displayPoints[idx].wavenumber,
        val: displayPoints[idx].value,
        abs: absorbancePoints[idx]?.value ?? 0,
      };
    },
    [displayPoints, absorbancePoints]
  );

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (mx < pad.left || mx > pad.left + plotW || my < pad.top || my > pad.top + plotH) {
      setHoverPos(null);
      lastSnappedIdRef.current = null;
      clearDwellTimer();
      if (!pointerInPopoverRef.current) setDwellPopover(null);
      return;
    }

    if (dragSelect) {
      setDragSelect((prev) => (prev ? { ...prev, currX: mx } : null));
      clearDwellTimer();
      setDwellPopover(null);
    }

    const snapped = !dragSelect ? resolveSnapZone(mx) : null;
    let nextHover: HoverState;

    if (snapped) {
      lastSnappedIdRef.current = snapped.peak.id;
      nextHover = {
        x: snapped.px,
        y: snapped.py,
        wn: snapped.peak.wavenumber,
        val: snapped.peak.intensity,
        abs: snapped.peak.absorbance,
        snappedPeak: snapped.peak,
        basinLeftX: snapped.leftBound,
        basinRightX: snapped.rightBound,
      };
    } else {
      lastSnappedIdRef.current = null;
      const wn = xToWn(mx);
      const nearest = findNearestPoint(wn);
      nextHover = {
        x: wnToX(nearest.wn),
        y: valToY(nearest.val),
        wn: nearest.wn,
        val: nearest.val,
        abs: nearest.abs,
        snappedPeak: null,
      };
    }

    setHoverPos(nextHover);

    if (dragSelect) return;

    // Dwell detection: ignore micro-jitter <= 4px on same snapped peak; reset timer on movement
    const prevCur = lastCursorRef.current;
    const movedDist = prevCur ? Math.hypot(mx - prevCur.x, my - prevCur.y) : 999;
    const peakSwitched =
      (dwellPopover?.snappedPeak?.id ?? null) !== (nextHover.snappedPeak?.id ?? null);

    if (movedDist > 4 || peakSwitched || !dwellPopover) {
      if (movedDist > 4 || peakSwitched) {
        setDwellPopover(null);
      }
      lastCursorRef.current = { x: mx, y: my };
      clearDwellTimer();

      const snapTarget = nextHover;
      dwellTimerRef.current = window.setTimeout(() => {
        const candidates = assignWavenumberWithConfidence(
          snapTarget.wn,
          predictedBands,
          confidenceInterval,
          snapTarget.abs
        );
        setDwellPopover({
          x: snapTarget.x,
          y: snapTarget.y,
          wn: snapTarget.wn,
          val: snapTarget.val,
          abs: snapTarget.abs,
          snappedPeak: snapTarget.snappedPeak,
          candidates,
        });
      }, 320);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    clearDwellTimer();
    setDwellPopover(null);
    if (mx >= pad.left && mx <= pad.left + plotW) {
      setDragSelect({ startX: mx, currX: mx });
    }
  };

  const handleMouseUp = () => {
    if (!dragSelect) return;
    const dx = Math.abs(dragSelect.currX - dragSelect.startX);
    if (dx > 16) {
      const wnA = xToWn(dragSelect.startX);
      const wnB = xToWn(dragSelect.currX);
      const lo = Math.max(400, Math.min(wnA, wnB));
      const hi = Math.min(4000, Math.max(wnA, wnB));
      if (hi - lo >= 40) {
        setXRange([Math.round(lo), Math.round(hi)]);
      }
    } else {
      if (manualPeakMode) {
        // In manual peak mode: clicking adds a manual peak (or removes if clicking right on an existing manual peak)
        const clickedWn = xToWn(dragSelect.startX);
        const existingManual = detectedPeaks.find(
          (p) => p.isManual && Math.abs(wnToX(p.wavenumber) - dragSelect.startX) <= 10
        );
        if (existingManual) {
          onRemoveManualPeak(existingManual.id);
        } else {
          // Gently snap to local max within ±4 cm^-1 if right on a crest, otherwise exact clicked wavenumber
          let bestWn = findNearestPoint(clickedWn).wn;
          let bestVal = -Infinity;
          for (const pt of absorbancePoints) {
            if (Math.abs(pt.wavenumber - clickedWn) <= 4 && pt.value > bestVal) {
              bestVal = pt.value;
              bestWn = pt.wavenumber;
            }
          }
          const targetPt = findNearestPoint(bestWn);
          onAddManualPeak(targetPt.wn);
          onSelectWavenumber(targetPt.wn, targetPt.abs);
        }
      } else {
        // Single click -> honor magnetically snapped peak first, else nearest point
        const snapped = resolveSnapZone(dragSelect.startX);
        if (snapped) {
          onSelectWavenumber(snapped.peak.wavenumber, snapped.peak.absorbance);
        } else {
          const clickedWn = xToWn(dragSelect.startX);
          const nearPeak = detectedPeaks.find((p) => Math.abs(p.wavenumber - clickedWn) <= 14);
          if (nearPeak) {
            onSelectWavenumber(nearPeak.wavenumber, nearPeak.absorbance);
          } else {
            const nearest = findNearestPoint(clickedWn);
            onSelectWavenumber(nearest.wn, nearest.abs);
          }
        }
      }
    }
    setDragSelect(null);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const anchorWn = xToWn(Math.max(pad.left, Math.min(pad.left + plotW, mx)));
    const factor = e.deltaY > 0 ? 1.18 : 0.84;
    const newMin = Math.max(400, anchorWn - (anchorWn - minWn) * factor);
    const newMax = Math.min(4000, anchorWn + (maxWn - anchorWn) * factor);
    if (newMax - newMin >= 60) {
      setXRange([Math.round(newMin), Math.round(newMax)]);
    }
  };

  const zoomBy = (factor: number) => {
    const center = (minWn + maxWn) / 2;
    const half = ((maxWn - minWn) / 2) * factor;
    const lo = Math.max(400, center - half);
    const hi = Math.min(4000, center + half);
    if (hi - lo >= 60) setXRange([Math.round(lo), Math.round(hi)]);
  };

  const gridStroke = darkMode ? '#1E293B' : '#E2E8F0';
  const axisText = darkMode ? '#94A3B8' : '#64748B';
  const expStroke = darkMode ? '#60A5FA' : '#1D4ED8';
  const simStroke = darkMode ? '#F59E0B' : '#D97706';

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#10141D] border-b border-slate-200 dark:border-slate-800 select-none">
      {/* Compact macOS-style Instrument Ribbon */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#0D1119]">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {REGION_PRESETS.map((r) => {
            const active = Math.abs(minWn - r.min) <= 15 && Math.abs(maxWn - r.max) <= 15;
            return (
              <button
                key={r.label}
                type="button"
                onClick={() => setXRange([r.min, r.max])}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {r.label}
              </button>
            );
          })}
          <span className="mx-1 text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>
          <button
            type="button"
            onClick={onToggleSimulatedOverlay}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              showSimulatedOverlay
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            {showSimulatedOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            结构理论拟合谱
          </button>
          <button
            type="button"
            onClick={() => setMagneticSnap((m) => !m)}
            title="开启后鼠标靠近峰顶将按相邻峰谷界自动吸附，悬停片刻弹出概率排序归属框"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              magneticSnap
                ? 'bg-blue-500/15 text-blue-700 dark:text-blue-400'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            智能峰吸附
          </button>
          <button
            type="button"
            onClick={onToggleManualPeakMode}
            title="开启后点击图谱任意峰位或肩峰即可手动标峰；再次点击已标手动峰可移除"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              manualPeakMode
                ? 'bg-emerald-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            手动标峰
          </button>
        </div>

        {/* Clean Unboxed Tabular Live Readout + Zoom Controls */}
        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden lg:flex items-center gap-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            <span>
              HQI <strong className="text-slate-900 dark:text-slate-100">{fitMetrics.hqi.toFixed(1)}%</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span>
              r <strong className="text-slate-900 dark:text-slate-100">{fitMetrics.pearsonR.toFixed(3)}</strong>
            </span>
            {hoverPos && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-blue-600 dark:text-blue-400 font-medium">
                  {hoverPos.snappedPeak ? '⌖ ' : ''}
                  {hoverPos.wn.toFixed(1)} cm⁻¹ ({pipeline.displayMode === 'transmittance' && pipeline.derivative === 0 ? `${hoverPos.val.toFixed(1)}%T` : hoverPos.val.toFixed(3)})
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => zoomBy(0.72)}
              title="放大波数区间"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => zoomBy(1.38)}
              title="缩小波数区间"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setXRange([400, 4000])}
              title="复位全谱 (4000–400 cm⁻¹)"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setXRange([deconvWindow[0], deconvWindow[1]])}
              title="缩放到分峰窗口"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main SVG Plot Area */}
      <div ref={containerRef} className="relative flex-1 min-h-[245px] w-full overflow-hidden">
        <svg
          ref={svgRef}
          width={size.width}
          height={size.height}
          className="block cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setHoverPos(null);
            setDragSelect(null);
            lastSnappedIdRef.current = null;
            clearDwellTimer();
            window.setTimeout(() => {
              if (!pointerInPopoverRef.current) {
                setDwellPopover(null);
              }
            }, 90);
          }}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onDoubleClick={() => setXRange([400, 4000])}
          onWheel={handleWheel}
        >
          <defs>
            <clipPath id="ir-plot-clip">
              <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Background surface for clean SVG export */}
          <rect
            x={0}
            y={0}
            width={size.width}
            height={size.height}
            fill={darkMode ? '#10141D' : '#FFFFFF'}
          />

          {/* Horizontal & Vertical Gridlines */}
          {yTicks.map((t, i) => {
            const y = valToY(t);
            return (
              <g key={`yt-${i}`}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={pad.left + plotW}
                  y2={y}
                  stroke={gridStroke}
                  strokeWidth={1}
                  strokeDasharray={i === 0 ? undefined : '2,3'}
                />
                <text
                  x={pad.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fontFamily="IBM Plex Mono, monospace"
                  fill={axisText}
                >
                  {pipeline.displayMode === 'transmittance' && pipeline.derivative === 0
                    ? `${Math.round(t)}`
                    : t.toFixed(2)}
                </text>
              </g>
            );
          })}

          {xTicks.map((wn) => {
            const x = wnToX(wn);
            return (
              <g key={`xt-${wn}`}>
                <line
                  x1={x}
                  y1={pad.top}
                  x2={x}
                  y2={pad.top + plotH}
                  stroke={gridStroke}
                  strokeWidth={1}
                  strokeDasharray="2,3"
                />
                <text
                  x={x}
                  y={pad.top + plotH + residualHeight + 16}
                  textAnchor="middle"
                  fontSize={10}
                  fontFamily="IBM Plex Mono, monospace"
                  fill={axisText}
                >
                  {wn}
                </text>
              </g>
            );
          })}

          {/* Functional Group vs Fingerprint Divider at 1500 cm^-1 */}
          {minWn < 1500 && maxWn > 1500 && (
            <g>
              <line
                x1={wnToX(1500)}
                y1={pad.top}
                x2={wnToX(1500)}
                y2={pad.top + plotH}
                stroke={darkMode ? '#334155' : '#CBD5E1'}
                strokeWidth={1}
                strokeDasharray="4,4"
              />
              <text
                x={wnToX(1500) - 6}
                y={pad.top + 12}
                textAnchor="end"
                fontSize={10}
                fill={axisText}
              >
                官能团区
              </text>
              <text
                x={wnToX(1500) + 6}
                y={pad.top + 12}
                textAnchor="start"
                fontSize={10}
                fill={axisText}
              >
                指纹区
              </text>
            </g>
          )}

          {/* Clipped Data Series */}
          <g clipPath="url(#ir-plot-clip)">
            {/* Normalization Reference Highlight (Peak = 1 or Area Integral = 1) */}
            {pipeline.normalize === 'area' && pipeline.derivative === 0 && (() => {
              const lo = Math.min(pipeline.normAreaRange[0], pipeline.normAreaRange[1]);
              const hi = Math.max(pipeline.normAreaRange[0], pipeline.normAreaRange[1]);
              return (
                <rect
                  x={wnToX(hi)}
                  y={pad.top}
                  width={Math.max(2, wnToX(lo) - wnToX(hi))}
                  height={plotH}
                  fill={darkMode ? 'rgba(139, 92, 246, 0.12)' : 'rgba(124, 58, 237, 0.08)'}
                />
              );
            })()}
            {pipeline.normalize === 'peak' && pipeline.derivative === 0 && (
              <line
                x1={wnToX(pipeline.normPeakWn)}
                y1={pad.top}
                x2={wnToX(pipeline.normPeakWn)}
                y2={pad.top + plotH}
                stroke="#7C3AED"
                strokeWidth={1.1}
                strokeDasharray="4,3"
                opacity={0.75}
              />
            )}

            {/* Deconvolution Window Highlight */}
            {showDeconvOverlay && (
              <rect
                x={wnToX(deconvWindow[1])}
                y={pad.top}
                width={Math.max(2, wnToX(deconvWindow[0]) - wnToX(deconvWindow[1]))}
                height={plotH}
                fill={darkMode ? 'rgba(16, 185, 129, 0.06)' : 'rgba(5, 150, 105, 0.05)'}
              />
            )}

            {/* Selected Wavenumber Confidence Interval Band (±Δ cm^-1) */}
            {selectedWavenumber !== null && (
              <g>
                <rect
                  x={wnToX(selectedWavenumber + confidenceInterval)}
                  y={pad.top}
                  width={Math.max(
                    2,
                    wnToX(selectedWavenumber - confidenceInterval) -
                      wnToX(selectedWavenumber + confidenceInterval)
                  )}
                  height={plotH}
                  fill={darkMode ? 'rgba(59, 130, 246, 0.14)' : 'rgba(37, 99, 235, 0.09)'}
                />
                <line
                  x1={wnToX(selectedWavenumber)}
                  y1={pad.top}
                  x2={wnToX(selectedWavenumber)}
                  y2={pad.top + plotH}
                  stroke="#2563EB"
                  strokeWidth={1.25}
                  strokeDasharray="3,2"
                />
              </g>
            )}

            {/* Deconvolution Sub-peaks & Composite Fit */}
            {deconvPaths && (
              <g>
                {deconvPaths.subAreas.map((sub, i) => (
                  <g key={`sub-${i}`}>
                    <path d={sub.area} fill={sub.color} fillOpacity={0.18} />
                    <path
                      d={sub.line}
                      fill="none"
                      stroke={sub.color}
                      strokeWidth={1.35}
                    />
                  </g>
                ))}
                <path
                  d={deconvPaths.compositePath}
                  fill="none"
                  stroke={darkMode ? '#34D399' : '#059669'}
                  strokeWidth={1.9}
                  strokeDasharray="5,2.5"
                />
              </g>
            )}

            {/* Simulated Theoretical Spectrum Overlay */}
            {simPath && (
              <path
                d={simPath}
                fill="none"
                stroke={simStroke}
                strokeWidth={1.5}
                strokeDasharray="5,3"
                opacity={0.85}
              />
            )}

            {/* Primary Experimental FTIR Curve */}
            {expPath && (
              <path
                d={expPath}
                fill="none"
                stroke={expStroke}
                strokeWidth={1.75}
                strokeLinejoin="round"
              />
            )}

            {/* Automatic & Manual Peak Markers */}
            {visibleLabeledPeaks.map((pk) => {
              const isSelected =
                selectedWavenumber !== null &&
                Math.abs(selectedWavenumber - pk.wavenumber) <= 6;
              const isManual = Boolean(pk.isManual);
              const isTrans =
                pipeline.displayMode === 'transmittance' && pipeline.derivative === 0;
              const labelY = isTrans
                ? Math.min(pad.top + plotH - 12, pk.py + 22)
                : Math.max(pad.top + 14, pk.py - 18);

              return (
                <g
                  key={pk.id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (manualPeakMode && isManual) {
                      onRemoveManualPeak(pk.id);
                    } else {
                      onSelectWavenumber(pk.wavenumber, pk.absorbance);
                    }
                  }}
                >
                  <line
                    x1={pk.px}
                    y1={pk.py}
                    x2={pk.px}
                    y2={isTrans ? labelY - 10 : labelY + 4}
                    stroke={
                      isManual
                        ? '#059669'
                        : isSelected
                          ? '#2563EB'
                          : darkMode
                            ? '#475569'
                            : '#94A3B8'
                    }
                    strokeWidth={isSelected || isManual ? 1.5 : 0.9}
                  />
                  {isManual ? (
                    <polygon
                      points={`${pk.px},${pk.py - 4.5} ${pk.px + 4.5},${pk.py} ${pk.px},${pk.py + 4.5} ${pk.px - 4.5},${pk.py}`}
                      fill="#059669"
                      stroke={darkMode ? '#0F172A' : '#FFFFFF'}
                      strokeWidth={1}
                    />
                  ) : (
                    <circle
                      cx={pk.px}
                      cy={pk.py}
                      r={isSelected ? 3.5 : 2.3}
                      fill={isSelected ? '#2563EB' : expStroke}
                    />
                  )}
                  <text
                    x={pk.px}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight={isSelected || isManual ? 600 : 500}
                    fontFamily="IBM Plex Mono, monospace"
                    fill={
                      isManual
                        ? darkMode
                          ? '#34D399'
                          : '#047857'
                        : isSelected
                          ? darkMode
                            ? '#93C5FD'
                            : '#1D4ED8'
                          : darkMode
                            ? '#CBD5E1'
                            : '#334155'
                    }
                  >
                    {isManual ? pk.wavenumber.toFixed(0) : Math.round(pk.wavenumber)}
                  </text>
                  {pk.shortTag && (
                    <text
                      x={pk.px}
                      y={isTrans ? labelY + 10 : labelY - 10}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight={500}
                      fill={darkMode ? '#34D399' : '#059669'}
                    >
                      {pk.shortTag}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Drag Zoom Selection Box */}
            {dragSelect && Math.abs(dragSelect.currX - dragSelect.startX) > 6 && (
              <rect
                x={Math.min(dragSelect.startX, dragSelect.currX)}
                y={pad.top}
                width={Math.abs(dragSelect.currX - dragSelect.startX)}
                height={plotH}
                fill="rgba(37, 99, 235, 0.14)"
                stroke="#2563EB"
                strokeWidth={1}
              />
            )}

            {/* Crosshair Probe & Valley-Bounded Magnetic Snap Halo */}
            {hoverPos && (
              <g pointerEvents="none">
                {hoverPos.snappedPeak &&
                  hoverPos.basinLeftX !== undefined &&
                  hoverPos.basinRightX !== undefined && (
                    <rect
                      x={hoverPos.basinLeftX}
                      y={pad.top}
                      width={Math.max(2, hoverPos.basinRightX - hoverPos.basinLeftX)}
                      height={plotH}
                      fill={darkMode ? 'rgba(59, 130, 246, 0.08)' : 'rgba(37, 99, 235, 0.05)'}
                    />
                  )}
                <line
                  x1={hoverPos.x}
                  y1={pad.top}
                  x2={hoverPos.x}
                  y2={pad.top + plotH}
                  stroke={hoverPos.snappedPeak ? '#2563EB' : darkMode ? '#64748B' : '#94A3B8'}
                  strokeWidth={hoverPos.snappedPeak ? 1.25 : 1}
                  strokeDasharray={hoverPos.snappedPeak ? '3,2' : '2,2'}
                />
                {hoverPos.snappedPeak && (
                  <circle
                    cx={hoverPos.x}
                    cy={hoverPos.y}
                    r={8}
                    fill="none"
                    stroke="#2563EB"
                    strokeWidth={1.5}
                    strokeOpacity={0.6}
                  />
                )}
                <circle
                  cx={hoverPos.x}
                  cy={hoverPos.y}
                  r={hoverPos.snappedPeak ? 4 : 3.2}
                  fill="#2563EB"
                  stroke={darkMode ? '#0F172A' : '#FFFFFF'}
                  strokeWidth={1.5}
                />
              </g>
            )}
          </g>

          {/* Residual Sub-Track for Deconvolution Mode */}
          {deconvPaths && residualHeight > 0 && (
            <g>
              <line
                x1={pad.left}
                y1={deconvPaths.resCenterY}
                x2={pad.left + plotW}
                y2={deconvPaths.resCenterY}
                stroke={gridStroke}
                strokeWidth={1}
                strokeDasharray="2,2"
              />
              <text
                x={pad.left - 8}
                y={deconvPaths.resCenterY + 3}
                textAnchor="end"
                fontSize={9}
                fill={axisText}
              >
                残差
              </text>
              <path
                d={deconvPaths.residualPath}
                fill="none"
                stroke="#EA580C"
                strokeWidth={1.1}
                clipPath="url(#ir-plot-clip)"
              />
            </g>
          )}

          {/* Plot Border Frame */}
          <rect
            x={pad.left}
            y={pad.top}
            width={plotW}
            height={plotH}
            fill="none"
            stroke={darkMode ? '#334155' : '#CBD5E1'}
            strokeWidth={1}
          />

          {/* Axis Titles */}
          <text
            x={pad.left + plotW / 2}
            y={size.height - 6}
            textAnchor="middle"
            fontSize={10.5}
            fontWeight={500}
            fill={axisText}
          >
            波数 Wavenumber (cm⁻¹)
          </text>
          <text
            x={14}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            fontSize={10.5}
            fontWeight={500}
            fill={axisText}
            transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
          >
            {pipeline.derivative === 1
              ? '一阶导数 dA/dν'
              : pipeline.derivative === 2
                ? '二阶导数 d²A/dν²'
                : pipeline.displayMode === 'transmittance'
                  ? '透射率 (%T)'
                  : '吸光度 (A.U.)'}
          </text>

          {/* Inline Crisp Legend Top-Right */}
          <g transform={`translate(${pad.left + plotW - 210}, ${pad.top + 8})`}>
            <line x1={0} y1={4} x2={16} y2={4} stroke={expStroke} strokeWidth={2} />
            <text x={20} y={8} fontSize={10} fill={axisText}>
              实验谱
            </text>
            {showSimulatedOverlay && pipeline.derivative === 0 && (
              <>
                <line
                  x1={66}
                  y1={4}
                  x2={82}
                  y2={4}
                  stroke={simStroke}
                  strokeWidth={1.6}
                  strokeDasharray="4,2"
                />
                <text x={86} y={8} fontSize={10} fill={axisText}>
                  结构模拟谱
                </text>
              </>
            )}
            {showDeconvOverlay && deconvResult && (
              <>
                <line
                  x1={152}
                  y1={4}
                  x2={168}
                  y2={4}
                  stroke={darkMode ? '#34D399' : '#059669'}
                  strokeWidth={1.8}
                  strokeDasharray="4,2"
                />
                <text x={172} y={8} fontSize={10} fill={axisText}>
                  分峰总拟合
                </text>
              </>
            )}
          </g>
        </svg>

        {/* Hover-Dwell Ranked Vibrational Assignment Popover */}
        {dwellPopover && (() => {
          const cardW = 296;
          const approxH = Math.min(248, 74 + Math.max(1, Math.min(5, dwellPopover.candidates.length)) * 42);
          const preferRight = dwellPopover.x + 16 + cardW <= size.width - 8;
          const left = preferRight
            ? Math.min(size.width - cardW - 8, dwellPopover.x + 16)
            : Math.max(8, dwellPopover.x - cardW - 16);
          const top = Math.max(8, Math.min(size.height - approxH - 8, dwellPopover.y - 26));

          return (
            <div
              onMouseEnter={() => {
                pointerInPopoverRef.current = true;
              }}
              onMouseLeave={() => {
                pointerInPopoverRef.current = false;
                setDwellPopover(null);
              }}
              style={{ left, top, width: cardW }}
              className="absolute z-30 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-[#141925]/98 shadow-lg text-xs overflow-hidden"
            >
              {/* Popover Header: Exact Wavenumber + Spectral Readout */}
              <div className="px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0D1119] flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                    {dwellPopover.wn.toFixed(1)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    cm⁻¹
                  </span>
                  <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400 truncate">
                    {dwellPopover.snappedPeak ? '已吸附峰顶' : '自由采样'}
                  </span>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {pipeline.displayMode === 'transmittance' && pipeline.derivative === 0
                    ? `${dwellPopover.val.toFixed(1)}%T`
                    : `A=${dwellPopover.abs.toFixed(3)}`}
                  {dwellPopover.snappedPeak ? ` · W=${dwellPopover.snappedPeak.fwhm.toFixed(0)}` : ''}
                </div>
              </div>

              {/* Ranked Vibrational Candidates (Highest -> Lowest Probability) */}
              <div className="p-2 max-h-[210px] overflow-y-auto space-y-1">
                {dwellPopover.candidates.length === 0 ? (
                  <div className="px-2 py-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    在 ±{confidenceInterval} cm⁻¹ 置信区间内未匹配到当前结构的特征振动。可在左侧调宽置信区间或在结构绘制区补充官能团。
                  </div>
                ) : (
                  <>
                    <div className="px-1 pb-0.5 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                      <span>可能振动归属（按置信概率从高到低）</span>
                      <span>点击联动 3D</span>
                    </div>
                    {dwellPopover.candidates.slice(0, 5).map((cand, idx) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          onSelectWavenumber(dwellPopover.wn, dwellPopover.abs);
                          onActivateVibration(cand);
                          pointerInPopoverRef.current = false;
                          setDwellPopover(null);
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-md hover:bg-blue-50/80 dark:hover:bg-blue-950/40 transition-colors group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[10px] text-slate-400 shrink-0">
                              #{idx + 1}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {cand.vibrationLabel}
                            </span>
                          </div>
                          <span
                            className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                              cand.confidence >= 80
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : cand.confidence >= 55
                                  ? 'text-blue-600 dark:text-blue-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {cand.confidence}%
                          </span>
                        </div>

                        <div className="mt-1 h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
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

                        <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">
                            {cand.groupName} · 偏差 {cand.deltaCm1 >= 0 ? `+${cand.deltaCm1}` : cand.deltaCm1} cm⁻¹
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                            <Play className="w-2.5 h-2.5" /> 3D
                          </span>
                        </div>
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
