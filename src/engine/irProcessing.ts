import * as XLSX from 'xlsx';
import type {
  DetectedPeak,
  ProcessingPipeline,
  SpectrumPoint,
} from '../types/spectroscopy';

export const DEFAULT_PIPELINE: ProcessingPipeline = {
  displayMode: 'absorbance',
  baselineMethod: 'rubberband',
  smoothWindow: 5,
  atrCorrection: false,
  co2Suppression: true,
  normalize: 'none',
  normPeakWn: 1715,
  normAreaRange: [1650, 1780],
  derivative: 0,
};

/**
 * Convert absorbance to %Transmittance
 */
export function absorbanceToTransmittance(a: number): number {
  const clamped = Math.max(-0.2, Math.min(3.5, a));
  return 100 * Math.pow(10, -clamped);
}

/**
 * Convert %Transmittance to absorbance
 */
export function transmittanceToAbsorbance(t: number): number {
  const clamped = Math.max(0.05, Math.min(105, t));
  return -Math.log10(clamped / 100);
}

/**
 * Savitzky-Golay smoothing coefficients (cubic polynomial)
 */
const SG_SMOOTH_WEIGHTS: Record<number, { coeffs: number[]; norm: number }> = {
  5: { coeffs: [-3, 12, 17, 12, -3], norm: 35 },
  9: { coeffs: [-21, 14, 39, 54, 59, 54, 39, 14, -21], norm: 231 },
  15: {
    coeffs: [-78, -13, 42, 87, 122, 147, 162, 167, 162, 147, 122, 87, 42, -13, -78],
    norm: 1105,
  },
};

function savitzkyGolaySmooth(y: number[], windowSize: number): number[] {
  const spec = SG_SMOOTH_WEIGHTS[windowSize];
  if (!spec || y.length < windowSize) return [...y];
  const half = Math.floor(windowSize / 2);
  const out = new Array<number>(y.length);
  for (let i = 0; i < y.length; i++) {
    if (i < half || i >= y.length - half) {
      out[i] = y[i];
      continue;
    }
    let acc = 0;
    for (let k = -half; k <= half; k++) {
      acc += y[i + k] * spec.coeffs[k + half];
    }
    out[i] = acc / spec.norm;
  }
  return out;
}

/**
 * Savitzky-Golay 1st and 2nd derivatives (9-point window for smooth scientific derivatives)
 */
function savitzkyGolayDerivative(y: number[], order: 1 | 2, stepCm1: number): number[] {
  const n = y.length;
  const out = new Array<number>(n).fill(0);
  if (n < 9) return out;
  const half = 4;
  // 9-point quadratic/cubic Savitzky-Golay derivative kernels
  const c1 = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  const norm1 = 60 * stepCm1;
  const c2 = [28, 7, -8, -17, -20, -17, -8, 7, 28];
  const norm2 = 462 * stepCm1 * stepCm1;

  for (let i = half; i < n - half; i++) {
    let acc = 0;
    if (order === 1) {
      for (let k = -half; k <= half; k++) acc += y[i + k] * c1[k + half];
      // Negate because wavenumbers descend (4000 -> 400)
      out[i] = (-acc / norm1) * 40;
    } else {
      for (let k = -half; k <= half; k++) acc += y[i + k] * c2[k + half];
      out[i] = (acc / norm2) * 1400;
    }
  }
  return out;
}

/**
 * Linear baseline correction connecting endpoints
 */
function subtractLinearBaseline(y: number[]): number[] {
  const n = y.length;
  if (n < 2) return [...y];
  const y0 = y[0];
  const y1 = y[n - 1];
  return y.map((val, idx) => {
    const t = idx / (n - 1);
    const base = y0 + (y1 - y0) * t;
    return Math.max(0, val - base);
  });
}

/**
 * Rubberband (Lower Convex Hull) baseline correction — standard OMNIC / OPUS algorithm
 */
function subtractRubberbandBaseline(x: number[], y: number[]): number[] {
  const n = y.length;
  if (n < 3) return [...y];

  // Build lower convex hull in index-y space
  const hull: number[] = [];
  const cross = (o: number, a: number, b: number) =>
    (a - o) * (y[b] - y[o]) - (y[a] - y[o]) * (b - o);

  for (let i = 0; i < n; i++) {
    while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], i) <= 0) {
      hull.pop();
    }
    hull.push(i);
  }

  // Piecewise linear interpolation along lower hull vertices
  const baseline = new Array<number>(n).fill(0);
  for (let h = 0; h < hull.length - 1; h++) {
    const i0 = hull[h];
    const i1 = hull[h + 1];
    const y0 = y[i0];
    const y1 = y[i1];
    const span = Math.max(1, i1 - i0);
    for (let i = i0; i <= i1; i++) {
      baseline[i] = y0 + ((y1 - y0) * (i - i0)) / span;
    }
  }

  // Keep reference to x unused warning clean
  void x;
  return y.map((val, idx) => Math.max(0, val - baseline[idx]));
}

/**
 * Iterative Asymmetric Rolling-Minimum Baseline (Fast AsLS approximation)
 */
function subtractAlsBaseline(y: number[]): number[] {
  const n = y.length;
  if (n < 10) return [...y];
  let baseline = [...y];
  const halfWin = Math.max(12, Math.floor(n / 22));

  // Iterative clipping + box smoothing
  for (let iter = 0; iter < 14; iter++) {
    const smoothed = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const s = Math.max(0, i - halfWin);
      const e = Math.min(n - 1, i + halfWin);
      let sum = 0;
      for (let j = s; j <= e; j++) sum += baseline[j];
      smoothed[i] = sum / (e - s + 1);
    }
    for (let i = 0; i < n; i++) {
      baseline[i] = Math.min(y[i], smoothed[i]);
    }
  }

  // Final smoothing pass on baseline
  const finalBase = new Array<number>(n);
  const w = Math.max(8, Math.floor(halfWin / 2));
  for (let i = 0; i < n; i++) {
    const s = Math.max(0, i - w);
    const e = Math.min(n - 1, i + w);
    let sum = 0;
    for (let j = s; j <= e; j++) sum += baseline[j];
    finalBase[i] = sum / (e - s + 1);
  }

  return y.map((val, idx) => Math.max(0, val - finalBase[idx]));
}

/**
 * CO2 (2285-2395 cm^-1) atmospheric doublet suppression via smooth linear bridge
 */
function suppressAtmosphericCO2(x: number[], y: number[]): number[] {
  const out = [...y];
  let startIdx = -1;
  let endIdx = -1;
  // Wavenumbers descend 4000 -> 400
  for (let i = 0; i < x.length; i++) {
    if (x[i] <= 2395 && startIdx === -1) startIdx = Math.max(0, i - 1);
    if (x[i] <= 2285 && endIdx === -1) {
      endIdx = i;
      break;
    }
  }
  if (startIdx >= 0 && endIdx > startIdx) {
    const y0 = out[startIdx];
    const y1 = out[endIdx];
    const span = endIdx - startIdx;
    for (let i = startIdx; i <= endIdx; i++) {
      out[i] = y0 + ((y1 - y0) * (i - startIdx)) / span;
    }
  }
  return out;
}

/**
 * ATR correction compensating wavelength-dependent penetration depth (d_p ∝ 1/ν)
 */
function applyAtrCorrection(x: number[], y: number[]): number[] {
  const corrected = y.map((val, i) => val * (x[i] / 1450));
  // Preserve peak scale so visual dynamic range stays consistent
  const origMax = Math.max(...y, 1e-6);
  const corrMax = Math.max(...corrected, 1e-6);
  const scale = origMax / corrMax;
  return corrected.map((v) => v * scale);
}

/**
 * Process raw absorbance FTIR spectrum through the OMNIC-style pipeline.
 * Returns BOTH processed absorbance (for chemistry/deconvolution) and display points (A or %T).
 */
export function processSpectrum(
  rawSpectrum: SpectrumPoint[],
  pipeline: ProcessingPipeline
): {
  absorbancePoints: SpectrumPoint[];
  displayPoints: SpectrumPoint[];
} {
  if (rawSpectrum.length === 0) {
    return { absorbancePoints: [], displayPoints: [] };
  }

  const x = rawSpectrum.map((p) => p.wavenumber);
  let y = rawSpectrum.map((p) => p.value);

  // 1. Atmospheric CO2 suppression
  if (pipeline.co2Suppression) {
    y = suppressAtmosphericCO2(x, y);
  }

  // 2. Savitzky-Golay smoothing
  if (pipeline.smoothWindow > 0) {
    y = savitzkyGolaySmooth(y, pipeline.smoothWindow);
  }

  // 3. Baseline correction
  if (pipeline.baselineMethod === 'linear') {
    y = subtractLinearBaseline(y);
  } else if (pipeline.baselineMethod === 'rubberband') {
    y = subtractRubberbandBaseline(x, y);
  } else if (pipeline.baselineMethod === 'als') {
    y = subtractAlsBaseline(y);
  }

  // 4. ATR penetration-depth correction
  if (pipeline.atrCorrection) {
    y = applyAtrCorrection(x, y);
  }

  // 5. Normalization (None / Min-Max / Vector L2 / Specific Peak = 1 / Range Integral Area = 1)
  if (pipeline.normalize === 'minmax') {
    let minV = Infinity;
    let maxV = -Infinity;
    for (const v of y) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const span = Math.max(1e-6, maxV - minV);
    y = y.map((v) => (v - minV) / span);
  } else if (pipeline.normalize === 'vector') {
    let normSq = 0;
    for (const v of y) normSq += v * v;
    const norm = Math.sqrt(normSq) || 1;
    const scale = Math.sqrt(y.length) * 0.25;
    y = y.map((v) => (v / norm) * scale);
  } else if (pipeline.normalize === 'peak') {
    // Normalize so the local peak maximum within ±8 cm^-1 of normPeakWn equals 1.000
    const targetWn = Math.max(400, Math.min(4000, pipeline.normPeakWn || 1715));
    let peakVal = 0;
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i] - targetWn) <= 8 && y[i] > peakVal) {
        peakVal = y[i];
      }
    }
    if (peakVal <= 1e-6) {
      // Fallback to nearest exact point if window is flat
      const nearestIdx = Math.max(0, Math.min(x.length - 1, Math.round((4000 - targetWn) / 2)));
      peakVal = Math.max(1e-6, y[nearestIdx] ?? 1);
    }
    y = y.map((v) => v / peakVal);
  } else if (pipeline.normalize === 'area') {
    // Trapezoidal integral over [lo, hi] normalized strictly to Area = 1.000
    const r0 = pipeline.normAreaRange?.[0] ?? 1650;
    const r1 = pipeline.normAreaRange?.[1] ?? 1780;
    const lo = Math.max(400, Math.min(r0, r1));
    const hi = Math.min(4000, Math.max(r0, r1));
    let area = 0;
    for (let i = 0; i < x.length - 1; i++) {
      const wnA = x[i];
      const wnB = x[i + 1];
      if (wnA <= hi && wnB >= lo) {
        const dWn = Math.abs(wnA - wnB);
        area += 0.5 * (Math.max(0, y[i]) + Math.max(0, y[i + 1])) * dWn;
      }
    }
    const denom = Math.max(1e-6, area);
    y = y.map((v) => v / denom);
  }

  const absorbancePoints: SpectrumPoint[] = x.map((w, i) => ({
    wavenumber: w,
    value: y[i],
  }));

  // 6. Derivative or Transmittance display conversion
  let displayY: number[];
  if (pipeline.derivative === 1 || pipeline.derivative === 2) {
    const step = Math.abs(x[1] - x[0]) || 2;
    displayY = savitzkyGolayDerivative(y, pipeline.derivative, step);
  } else if (pipeline.displayMode === 'transmittance') {
    displayY = y.map((v) => absorbanceToTransmittance(v));
  } else {
    displayY = y;
  }

  const displayPoints: SpectrumPoint[] = x.map((w, i) => ({
    wavenumber: w,
    value: displayY[i],
  }));

  return { absorbancePoints, displayPoints };
}

/**
 * Automatic peak detection with prominence filtering, parabolic center interpolation, and FWHM estimation
 */
export function detectPeaks(
  absorbancePoints: SpectrumPoint[],
  displayPoints: SpectrumPoint[],
  options: {
    threshold: number; // Relative prominence threshold 0.02 - 0.5
    minDistanceCm1: number; // Minimum distance between adjacent peaks in cm^-1
    maxPeaks?: number;
  }
): DetectedPeak[] {
  const n = absorbancePoints.length;
  if (n < 5) return [];

  const y = absorbancePoints.map((p) => p.value);
  const x = absorbancePoints.map((p) => p.wavenumber);
  const maxVal = Math.max(...y, 1e-6);
  const minVal = Math.min(...y, 0);
  const dynRange = Math.max(1e-6, maxVal - minVal);
  const absThreshold = minVal + dynRange * options.threshold;

  const candidates: Array<{
    idx: number;
    wavenumber: number;
    absorbance: number;
    intensity: number;
    prominence: number;
    fwhm: number;
  }> = [];

  for (let i = 2; i < n - 2; i++) {
    const v = y[i];
    if (v < absThreshold) continue;
    if (v >= y[i - 1] && v > y[i + 1] && v >= y[i - 2] && v >= y[i + 2]) {
      // Estimate local prominence within ±70 cm^-1
      let leftMin = v;
      for (let j = i - 1; j >= 0 && Math.abs(x[j] - x[i]) <= 80; j--) {
        if (y[j] < leftMin) leftMin = y[j];
        if (y[j] > v) break;
      }
      let rightMin = v;
      for (let j = i + 1; j < n && Math.abs(x[j] - x[i]) <= 80; j++) {
        if (y[j] < rightMin) rightMin = y[j];
        if (y[j] > v) break;
      }
      const prominence = v - Math.max(leftMin, rightMin);
      if (prominence < dynRange * options.threshold * 0.42) continue;

      // Parabolic sub-grid interpolation
      const yL = y[i - 1];
      const yC = y[i];
      const yR = y[i + 1];
      const denom = yL - 2 * yC + yR;
      const offset = Math.abs(denom) > 1e-9 ? (0.5 * (yL - yR)) / denom : 0;
      const step = x[i + 1] - x[i];
      const exactWavenumber = x[i] + Math.max(-0.5, Math.min(0.5, offset)) * step;

      // Estimate FWHM
      const halfLevel = Math.max(leftMin, rightMin) + prominence * 0.5;
      let leftW = x[i];
      for (let j = i; j >= 0 && Math.abs(x[j] - x[i]) <= 180; j--) {
        if (y[j] <= halfLevel) {
          leftW = x[j];
          break;
        }
      }
      let rightW = x[i];
      for (let j = i; j < n && Math.abs(x[j] - x[i]) <= 180; j++) {
        if (y[j] <= halfLevel) {
          rightW = x[j];
          break;
        }
      }
      const fwhm = Math.max(8, Math.min(260, Math.abs(leftW - rightW)));

      candidates.push({
        idx: i,
        wavenumber: Number(exactWavenumber.toFixed(1)),
        absorbance: v,
        intensity: displayPoints[i]?.value ?? v,
        prominence,
        fwhm: Number(fwhm.toFixed(1)),
      });
    }
  }

  // Sort by prominence descending, enforce minimum wavenumber spacing
  candidates.sort((a, b) => b.prominence - a.prominence);
  const selected: DetectedPeak[] = [];
  const maxPeaks = options.maxPeaks ?? 24;

  for (const cand of candidates) {
    if (selected.length >= maxPeaks) break;
    const tooClose = selected.some(
      (p) => Math.abs(p.wavenumber - cand.wavenumber) < options.minDistanceCm1
    );
    if (!tooClose) {
      selected.push({
        id: `pk-${Math.round(cand.wavenumber * 10)}`,
        wavenumber: cand.wavenumber,
        absorbance: cand.absorbance,
        intensity: cand.intensity,
        prominence: cand.prominence,
        fwhm: cand.fwhm,
      });
    }
  }

  // Return ordered by wavenumber descending (4000 -> 400)
  selected.sort((a, b) => b.wavenumber - a.wavenumber);
  return selected;
}

/**
 * Parse imported CSV, TSV, TXT, or JCAMP-DX (.jdx/.dx) FTIR spectra
 */
export function parseImportedSpectrumFile(
  content: string,
  filename: string
): { name: string; points: SpectrumPoint[] } {
  const lower = filename.toLowerCase();
  const points: SpectrumPoint[] = [];
  let isTransmittance = false;

  if (lower.endsWith('.jdx') || lower.endsWith('.dx') || content.includes('##TITLE=')) {
    // Parse JCAMP-DX basic XYDATA / PEAK TABLE
    const lines = content.split(/\r?\n/);
    let inData = false;
    let deltaX = 0;
    let yFactor = 1;
    let title = filename.replace(/\.[^.]+$/, '');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('##TITLE=')) {
        title = line.slice(8).trim() || title;
      } else if (line.startsWith('##YUNITS=')) {
        if (/transmittance|%t/i.test(line)) isTransmittance = true;
      } else if (line.startsWith('##YFACTOR=')) {
        const parsed = parseFloat(line.slice(10));
        if (!Number.isNaN(parsed)) yFactor = parsed;
      } else if (line.startsWith('##DELTAX=')) {
        const parsed = parseFloat(line.slice(9));
        if (!Number.isNaN(parsed)) deltaX = parsed;
      } else if (line.startsWith('##XYDATA=') || line.startsWith('##XYPOINTS=')) {
        inData = true;
      } else if (line.startsWith('##END=')) {
        inData = false;
      } else if (inData && line && !line.startsWith('##')) {
        const tokens = line.split(/[\s,;]+/).map(Number).filter((v) => !Number.isNaN(v));
        if (tokens.length >= 2) {
          if (line.includes(',') || tokens.length === 2) {
            points.push({ wavenumber: tokens[0], value: tokens[1] * yFactor });
          } else {
            const x0 = tokens[0];
            const dx = deltaX || -2;
            for (let k = 1; k < tokens.length; k++) {
              points.push({ wavenumber: x0 + (k - 1) * dx, value: tokens[k] * yFactor });
            }
          }
        }
      }
    }

    if (points.length >= 10) {
      return normalizeParsedGrid(title, points, isTransmittance);
    }
  }

  // Fallback CSV / TSV / Space-delimited two-column parser
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/transmittance|%t/i.test(line)) isTransmittance = true;
    const parts = line.split(/[\t,; ]+/).filter(Boolean);
    if (parts.length >= 2) {
      const wn = parseFloat(parts[0]);
      const val = parseFloat(parts[1]);
      if (!Number.isNaN(wn) && !Number.isNaN(val) && wn >= 200 && wn <= 5000) {
        points.push({ wavenumber: wn, value: val });
      }
    }
  }

  if (points.length < 10) {
    throw new Error('无法解析该文件：请上传包含两列（波数, 吸光度/透射率）的 XLSX/CSV/TXT 或 JCAMP-DX (.jdx) 文件。');
  }

  return normalizeParsedGrid(filename.replace(/\.[^.]+$/, ''), points, isTransmittance);
}

/**
 * Parse imported Excel (.xlsx / .xls) FTIR spectrum file
 */
export function parseImportedExcelFile(
  buffer: ArrayBuffer,
  filename: string
): { name: string; points: SpectrumPoint[] } {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Excel 文件中未找到有效工作表。');
  }
  const sheet = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true });

  const points: SpectrumPoint[] = [];
  let isTransmittance = false;

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const rowStr = row.map((c) => String(c ?? '')).join(' ');
    if (/transmittance|%t|透射率/i.test(rowStr)) {
      isTransmittance = true;
    }
    // Find first pair of numeric values in row (handles leading index column gracefully)
    const nums: number[] = [];
    for (const cell of row) {
      if (typeof cell === 'number' && !Number.isNaN(cell)) {
        nums.push(cell);
      } else if (typeof cell === 'string') {
        const parsed = parseFloat(cell.trim());
        if (!Number.isNaN(parsed)) nums.push(parsed);
      }
      if (nums.length >= 2) break;
    }
    if (nums.length >= 2) {
      const wn = nums[0];
      const val = nums[1];
      if (wn >= 200 && wn <= 5000 && Number.isFinite(val)) {
        points.push({ wavenumber: wn, value: val });
      }
    }
  }

  if (points.length < 10) {
    throw new Error('无法从 Excel 提取足够的光谱数据点（需至少包含波数与吸光度/透射率两列）。');
  }

  return normalizeParsedGrid(filename.replace(/\.[^.]+$/, ''), points, isTransmittance);
}

function normalizeParsedGrid(
  name: string,
  raw: SpectrumPoint[],
  hintTransmittance: boolean
): { name: string; points: SpectrumPoint[] } {
  // Detect transmittance automatically if median > 5
  const vals = raw.map((p) => p.value);
  const maxVal = Math.max(...vals);
  const looksTransmittance = hintTransmittance || maxVal > 12;

  const converted = raw
    .map((p) => ({
      wavenumber: p.wavenumber,
      value: looksTransmittance ? transmittanceToAbsorbance(p.value) : Math.max(0, p.value),
    }))
    .sort((a, b) => b.wavenumber - a.wavenumber);

  // Resample onto uniform 4000 -> 400 cm^-1 (2 cm^-1 step = 1801 pts)
  const grid: SpectrumPoint[] = [];
  let cursor = 0;
  for (let wn = 4000; wn >= 400; wn -= 2) {
    while (cursor < converted.length - 2 && converted[cursor + 1].wavenumber >= wn) {
      cursor++;
    }
    const p0 = converted[cursor];
    const p1 = converted[Math.min(converted.length - 1, cursor + 1)];
    let val = p0.value;
    if (p0.wavenumber !== p1.wavenumber && wn <= p0.wavenumber && wn >= p1.wavenumber) {
      const t = (p0.wavenumber - wn) / (p0.wavenumber - p1.wavenumber);
      val = p0.value + (p1.value - p0.value) * t;
    } else if (wn > converted[0].wavenumber || wn < converted[converted.length - 1].wavenumber) {
      val = 0;
    }
    grid.push({ wavenumber: wn, value: Math.max(0, val) });
  }

  return { name, points: grid };
}

/**
 * Export processed spectrum to downloadable CSV string
 */
export function buildSpectrumCSV(
  points: SpectrumPoint[],
  displayMode: 'absorbance' | 'transmittance'
): string {
  const header =
    displayMode === 'transmittance'
      ? 'Wavenumber (cm^-1),Transmittance (%T)\n'
      : 'Wavenumber (cm^-1),Absorbance (A.U.)\n';
  const rows = points.map((p) => `${p.wavenumber.toFixed(1)},${p.value.toFixed(5)}`).join('\n');
  return header + rows;
}
