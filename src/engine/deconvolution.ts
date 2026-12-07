import type {
  DeconvPeak,
  DeconvResult,
  PeakProfileType,
  SpectrumPoint,
} from '../types/spectroscopy';

export const DECONV_COLORS = [
  '#2563EB', // Cobalt
  '#EA580C', // Telemetry Orange
  '#059669', // Emerald
  '#7C3AED', // Indigo Violet
  '#DB2777', // Rose
  '#0891B2', // Cyan
  '#CA8A04', // Amber
  '#4F46E5', // Deep Blue
];

/**
 * Evaluate a single Lorentzian, Gaussian, or Pseudo-Voigt peak at wavenumber x
 */
export function evaluatePeakProfile(x: number, peak: DeconvPeak): number {
  const dx = x - peak.center;
  const gamma = Math.max(2, peak.fwhm / 2);

  // Lorentzian component (height = 1 at dx = 0)
  const lorentz = 1 / (1 + (dx / gamma) * (dx / gamma));

  // Gaussian component (height = 1 at dx = 0, FWHM = 2 * gamma)
  const ln2 = Math.LN2;
  const gauss = Math.exp(-ln2 * (dx / gamma) * (dx / gamma));

  if (peak.profile === 'lorentzian') {
    return peak.amplitude * lorentz;
  }
  if (peak.profile === 'gaussian') {
    return peak.amplitude * gauss;
  }
  const eta = Math.max(0, Math.min(1, peak.eta));
  return peak.amplitude * (eta * lorentz + (1 - eta) * gauss);
}

/**
 * Analytical integral area of a single peak profile
 */
export function computePeakArea(peak: DeconvPeak): number {
  const fwhm = Math.max(2, peak.fwhm);
  const areaLorentz = (Math.PI / 2) * peak.amplitude * fwhm;
  const areaGauss = 0.5 * Math.sqrt(Math.PI / Math.LN2) * peak.amplitude * fwhm;

  if (peak.profile === 'lorentzian') return areaLorentz;
  if (peak.profile === 'gaussian') return areaGauss;
  const eta = Math.max(0, Math.min(1, peak.eta));
  return eta * areaLorentz + (1 - eta) * areaGauss;
}

/**
 * Auto-seed initial deconvolution sub-peaks within [minWn, maxWn] using local maxima & curvature shoulders
 */
export function autoSeedDeconvPeaks(
  absorbancePoints: SpectrumPoint[],
  minWn: number,
  maxWn: number,
  profile: PeakProfileType,
  maxSeeds = 5
): DeconvPeak[] {
  const slice = absorbancePoints.filter(
    (p) => p.wavenumber >= minWn && p.wavenumber <= maxWn
  );
  if (slice.length < 5) return [];

  const y = slice.map((p) => p.value);
  const x = slice.map((p) => p.wavenumber);
  const maxY = Math.max(...y, 1e-6);

  // Compute approximate negative 2nd derivative to expose hidden shoulders!
  const negD2 = new Array<number>(y.length).fill(0);
  for (let i = 2; i < y.length - 2; i++) {
    const d2 = (y[i - 2] - 2 * y[i] + y[i + 2]) * 0.25;
    negD2[i] = -d2;
  }

  const candidates: Array<{ center: number; amplitude: number; score: number }> = [];
  for (let i = 2; i < y.length - 2; i++) {
    const isMax = y[i] >= y[i - 1] && y[i] > y[i + 1] && y[i] > maxY * 0.08;
    const isShoulder =
      negD2[i] > negD2[i - 1] &&
      negD2[i] > negD2[i + 1] &&
      negD2[i] > maxY * 0.004 &&
      y[i] > maxY * 0.14;
    if (isMax || isShoulder) {
      candidates.push({
        center: x[i],
        amplitude: y[i] * (isMax ? 0.9 : 0.55),
        score: isMax ? y[i] * 2 : y[i] + negD2[i] * 12,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen: DeconvPeak[] = [];
  const minSep = Math.max(10, (maxWn - minWn) / 14);

  for (const c of candidates) {
    if (chosen.length >= maxSeeds) break;
    if (chosen.some((p) => Math.abs(p.center - c.center) < minSep)) continue;
    const idx = chosen.length;
    chosen.push({
      id: `dec-${Date.now()}-${idx}`,
      center: Number(c.center.toFixed(1)),
      amplitude: Number(Math.max(0.02, c.amplitude).toFixed(4)),
      fwhm: Number(Math.min(48, Math.max(14, (maxWn - minWn) / 8)).toFixed(1)),
      eta: profile === 'lorentzian' ? 1 : profile === 'gaussian' ? 0 : 0.65,
      profile,
      color: DECONV_COLORS[idx % DECONV_COLORS.length],
    });
  }

  // Ensure at least one peak at global max
  if (chosen.length === 0) {
    let bestIdx = 0;
    for (let i = 1; i < y.length; i++) {
      if (y[i] > y[bestIdx]) bestIdx = i;
    }
    chosen.push({
      id: `dec-${Date.now()}-0`,
      center: Number(x[bestIdx].toFixed(1)),
      amplitude: Number(Math.max(0.05, y[bestIdx]).toFixed(4)),
      fwhm: 24,
      eta: profile === 'lorentzian' ? 1 : profile === 'gaussian' ? 0 : 0.65,
      profile,
      color: DECONV_COLORS[0],
    });
  }

  chosen.sort((a, b) => b.center - a.center);
  return chosen;
}

/**
 * Nonlinear Least-Squares Multi-Peak Deconvolution Optimizer (Adaptive Coordinate Pattern Search)
 * Fast (<25ms in browser), stable, strictly bounded, computes true R², RMSE, and Area %.
 */
export function fitDeconvolution(
  absorbancePoints: SpectrumPoint[],
  initialPeaks: DeconvPeak[],
  minWn: number,
  maxWn: number,
  maxIterations = 95
): DeconvResult {
  const slice = absorbancePoints.filter(
    (p) => p.wavenumber >= minWn && p.wavenumber <= maxWn
  );

  const xs = slice.map((p) => p.wavenumber);
  const ys = slice.map((p) => p.value);
  const n = xs.length;

  const peaks: DeconvPeak[] = initialPeaks.map((p) => ({ ...p }));
  if (n === 0 || peaks.length === 0) {
    return {
      peaks,
      wavenumbers: xs,
      experimentalY: ys,
      compositeY: ys.map(() => 0),
      subCurvesY: [],
      residualY: ys,
      rSquared: 0,
      rmse: 0,
      iterations: 0,
    };
  }

  const maxY = Math.max(...ys, 0.05);

  const evalSse = (candPeaks: DeconvPeak[]): number => {
    let sse = 0;
    for (let i = 0; i < n; i++) {
      let pred = 0;
      for (let k = 0; k < candPeaks.length; k++) {
        pred += evaluatePeakProfile(xs[i], candPeaks[k]);
      }
      const d = ys[i] - pred;
      sse += d * d;
    }
    return sse;
  };

  let currentSse = evalSse(peaks);

  // Adaptive step sizes per parameter type
  let stepCenter = Math.min(8, (maxWn - minWn) * 0.04);
  let stepAmp = maxY * 0.14;
  let stepFwhm = 6.0;
  let stepEta = 0.14;

  let actualIter = 0;
  for (let iter = 0; iter < maxIterations; iter++) {
    actualIter = iter + 1;
    let improved = false;

    for (let k = 0; k < peaks.length; k++) {
      const pk = peaks[k];

      // 1. Optimize amplitude
      const origAmp = pk.amplitude;
      for (const dir of [1, -1]) {
        const nextAmp = Math.max(0.002, Math.min(maxY * 1.45, origAmp + dir * stepAmp));
        pk.amplitude = nextAmp;
        const sse = evalSse(peaks);
        if (sse < currentSse - 1e-10) {
          currentSse = sse;
          improved = true;
          break;
        }
        pk.amplitude = origAmp;
      }

      // 2. Optimize center
      const origCenter = pk.center;
      for (const dir of [1, -1]) {
        const nextCenter = Math.max(minWn + 2, Math.min(maxWn - 2, origCenter + dir * stepCenter));
        pk.center = nextCenter;
        const sse = evalSse(peaks);
        if (sse < currentSse - 1e-10) {
          currentSse = sse;
          improved = true;
          break;
        }
        pk.center = origCenter;
      }

      // 3. Optimize FWHM
      const origFwhm = pk.fwhm;
      for (const dir of [1, -1]) {
        const nextFwhm = Math.max(4, Math.min(180, origFwhm + dir * stepFwhm));
        pk.fwhm = nextFwhm;
        const sse = evalSse(peaks);
        if (sse < currentSse - 1e-10) {
          currentSse = sse;
          improved = true;
          break;
        }
        pk.fwhm = origFwhm;
      }

      // 4. Optimize eta (only for pseudo-Voigt)
      if (pk.profile === 'voigt') {
        const origEta = pk.eta;
        for (const dir of [1, -1]) {
          const nextEta = Math.max(0, Math.min(1, origEta + dir * stepEta));
          pk.eta = nextEta;
          const sse = evalSse(peaks);
          if (sse < currentSse - 1e-10) {
            currentSse = sse;
            improved = true;
            break;
          }
          pk.eta = origEta;
        }
      }
    }

    if (!improved) {
      stepCenter *= 0.52;
      stepAmp *= 0.52;
      stepFwhm *= 0.52;
      stepEta *= 0.52;
      if (stepCenter < 0.08 && stepAmp < maxY * 0.0005 && stepFwhm < 0.1) {
        break;
      }
    }
  }

  // Evaluate final curves & statistical goodness-of-fit
  const subCurvesY = peaks.map((pk) => xs.map((x) => evaluatePeakProfile(x, pk)));
  const compositeY = xs.map((_, i) => {
    let s = 0;
    for (let k = 0; k < subCurvesY.length; k++) s += subCurvesY[k][i];
    return s;
  });
  const residualY = ys.map((yVal, i) => yVal - compositeY[i]);

  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - meanY) ** 2;
    ssRes += residualY[i] ** 2;
  }
  const rSquared = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 1;
  const rmse = Math.sqrt(ssRes / n);

  // Calculate peak areas & area percentages
  const areas = peaks.map((pk) => computePeakArea(pk));
  const totalArea = areas.reduce((a, b) => a + b, 0) || 1;

  const finalPeaks = peaks
    .map((pk, idx) => ({
      ...pk,
      center: Number(pk.center.toFixed(1)),
      amplitude: Number(pk.amplitude.toFixed(4)),
      fwhm: Number(pk.fwhm.toFixed(1)),
      eta: Number(pk.eta.toFixed(2)),
      area: Number(areas[idx].toFixed(2)),
      areaPercent: Number(((areas[idx] / totalArea) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.center - a.center);

  // Re-order subCurves to match sorted peaks
  const orderedSubCurves = finalPeaks.map((pk) =>
    xs.map((x) => evaluatePeakProfile(x, pk))
  );

  return {
    peaks: finalPeaks,
    wavenumbers: xs,
    experimentalY: ys,
    compositeY,
    subCurvesY: orderedSubCurves,
    residualY,
    rSquared: Number(rSquared.toFixed(5)),
    rmse: Number(rmse.toFixed(5)),
    iterations: actualIter,
  };
}
