import type { AtomNode, MoleculePreset, SpectrumPoint } from '../types/spectroscopy';

/**
 * Rigidly rotate a polymer repeat unit in the XY plane so its head-to-tail axis (s1 -> s2)
 * lies perfectly horizontal (preserving 100% of internal bond lengths and VSEPR bond angles).
 */
function levelPolymerUnit(atoms: AtomNode[]): AtomNode[] {
  const s1 = atoms.find((a) => a.id === 's1');
  const s2 = atoms.find((a) => a.id === 's2');
  if (!s1 || !s2) return atoms;

  const angle2d = Math.atan2(s2.y2d - s1.y2d, s2.x2d - s1.x2d);
  const c2 = Math.cos(-angle2d);
  const s2Sin = Math.sin(-angle2d);
  let cx2 = 0;
  let cy2 = 0;
  for (const a of atoms) {
    cx2 += a.x2d;
    cy2 += a.y2d;
  }
  cx2 /= atoms.length;
  cy2 /= atoms.length;

  const has3D = atoms.every(
    (a) => typeof a.x3d === 'number' && typeof a.y3d === 'number' && typeof a.z3d === 'number'
  );
  const angle3d = has3D ? Math.atan2(s2.y3d! - s1.y3d!, s2.x3d! - s1.x3d!) : 0;
  const c3 = Math.cos(-angle3d);
  const s3Sin = Math.sin(-angle3d);
  let cx3 = 0;
  let cy3 = 0;
  if (has3D) {
    for (const a of atoms) {
      cx3 += a.x3d!;
      cy3 += a.y3d!;
    }
    cx3 /= atoms.length;
    cy3 /= atoms.length;
  }

  return atoms.map((a) => {
    const rx2 = a.x2d - cx2;
    const ry2 = a.y2d - cy2;
    const nx2d = Number((250 + rx2 * c2 - ry2 * s2Sin).toFixed(1));
    const ny2d = Number((150 + rx2 * s2Sin + ry2 * c2).toFixed(1));
    if (!has3D) {
      return { ...a, x2d: nx2d, y2d: ny2d };
    }
    const rx3 = a.x3d! - cx3;
    const ry3 = a.y3d! - cy3;
    return {
      ...a,
      x2d: nx2d,
      y2d: ny2d,
      x3d: Number((rx3 * c3 - ry3 * s3Sin).toFixed(3)),
      y3d: Number((rx3 * s3Sin + ry3 * c3).toFixed(3)),
      z3d: a.z3d,
    };
  });
}

interface SpectralBandSpec {
  center: number;
  amplitude: number;
  fwhm: number;
  eta?: number; // Lorentzian weight (default 0.72)
}

/**
 * Synthesize realistic, high-resolution experimental FTIR absorbance spectra (4000 -> 400 cm^-1, 2 cm^-1 step)
 * including authentic NIST/SDBS-calibrated peaks, subtle sloping baseline drift, faint atmospheric CO2 doublet
 * at 2358/2338 cm^-1, and realistic detector noise so every OMNIC tool demonstrates genuine physical behavior.
 */
function synthesizeExperimentalIR(
  bands: SpectralBandSpec[],
  seed: number,
  options?: { baselineSlope?: number; co2Strength?: number; noiseLevel?: number }
): SpectrumPoint[] {
  const baselineSlope = options?.baselineSlope ?? 0.055;
  const co2Strength = options?.co2Strength ?? 0.075;
  const noiseLevel = options?.noiseLevel ?? 0.0055;

  // Deterministic pseudo-random generator for crisp, repeatable experimental noise
  let s = seed * 9301 + 49297;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280 - 0.5;
  };

  const points: SpectrumPoint[] = [];
  for (let wn = 4000; wn >= 400; wn -= 2) {
    // Realistic gently curved KBr/ATR baseline drift
    const normX = (4000 - wn) / 3600;
    let abs = 0.02 + baselineSlope * normX * normX + 0.014 * Math.sin(normX * Math.PI);

    // Sample absorption bands (Pseudo-Voigt profiles)
    for (const b of bands) {
      const dx = wn - b.center;
      const g = b.fwhm / 2;
      if (Math.abs(dx) > g * 12) continue;
      const eta = b.eta ?? 0.72;
      const lorentz = 1 / (1 + (dx / g) * (dx / g));
      const gauss = Math.exp(-Math.LN2 * (dx / g) * (dx / g));
      abs += b.amplitude * (eta * lorentz + (1 - eta) * gauss);
    }

    // Subtle atmospheric CO2 doublet (2360 & 2338 cm^-1) to showcase OMNIC CO2 suppression
    if (co2Strength > 0 && wn >= 2290 && wn <= 2400) {
      const c1 = Math.exp(-Math.LN2 * ((wn - 2360) / 7) ** 2);
      const c2 = Math.exp(-Math.LN2 * ((wn - 2338) / 7) ** 2);
      abs += co2Strength * (c1 + 0.85 * c2);
    }

    // Detector thermal noise
    abs += rand() * noiseLevel * 2;
    points.push({ wavenumber: wn, value: Math.max(0, Number(abs.toFixed(5))) });
  }

  return points;
}

export const MOLECULE_PRESETS: MoleculePreset[] = [
  {
    id: 'aspirin',
    category: 'small_molecule',
    dataSource: 'NIST WebBook / SDBS 标定谱',
    formula: 'C₉H₈O₄',
    molecularWeight: 180.16,
    state: '白色结晶粉末 (KBr 压片)',
    measurementMethod: 'Transmission FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '经典的邻二取代芳环双羰基分子（酯羰基 1754 cm⁻¹ 与共轭羧酸羰基 1690 cm⁻¹），非常适合演示羰基区分峰拟合与 3D 振动归属。',
    graph: {
      id: 'aspirin',
      name: '阿司匹林 (乙酰水杨酸)',
      englishName: 'Aspirin (Acetylsalicylic acid)',
      cas: '50-78-2',
      atoms: [
        // Benzene ring (C1-C6)
        { id: 'c1', element: 'C', x2d: 205, y2d: 130, x3d: -0.7, y3d: 0.72, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 250, y2d: 156, x3d: 0.69, y3d: 0.72, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 250, y2d: 208, x3d: 1.39, y3d: -0.49, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 205, y2d: 234, x3d: 0.69, y3d: -1.69, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 160, y2d: 208, x3d: -0.7, y3d: -1.69, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 160, y2d: 156, x3d: -1.39, y3d: -0.49, z3d: 0.0 },
        // Carboxylic acid at C1 (-COOH)
        { id: 'c7', element: 'C', x2d: 205, y2d: 78, x3d: -1.42, y3d: 1.98, z3d: 0.14 },
        { id: 'o1', element: 'O', x2d: 160, y2d: 52, x3d: -2.62, y3d: 2.08, z3d: 0.25 },
        { id: 'o2', element: 'O', x2d: 250, y2d: 52, x3d: -0.68, y3d: 3.09, z3d: 0.14 },
        // Acetoxy ester at C2 (-O-C(=O)-CH3)
        { id: 'o3', element: 'O', x2d: 296, y2d: 130, x3d: 1.42, y3d: 1.91, z3d: -0.18 },
        { id: 'c8', element: 'C', x2d: 342, y2d: 156, x3d: 2.48, y3d: 2.15, z3d: 0.65 },
        { id: 'o4', element: 'O', x2d: 342, y2d: 208, x3d: 2.86, y3d: 1.38, z3d: 1.52 },
        { id: 'c9', element: 'C', x2d: 388, y2d: 130, x3d: 3.12, y3d: 3.47, z3d: 0.35 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 2 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'c4', order: 2 },
        { id: 'b4', from: 'c4', to: 'c5', order: 1 },
        { id: 'b5', from: 'c5', to: 'c6', order: 2 },
        { id: 'b6', from: 'c6', to: 'c1', order: 1 },
        { id: 'b7', from: 'c1', to: 'c7', order: 1 },
        { id: 'b8', from: 'c7', to: 'o1', order: 2 },
        { id: 'b9', from: 'c7', to: 'o2', order: 1 },
        { id: 'b10', from: 'c2', to: 'o3', order: 1 },
        { id: 'b11', from: 'o3', to: 'c8', order: 1 },
        { id: 'b12', from: 'c8', to: 'o4', order: 2 },
        { id: 'b13', from: 'c8', to: 'c9', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3064, amplitude: 0.24, fwhm: 34, eta: 0.55 },
        { center: 2980, amplitude: 0.36, fwhm: 195, eta: 0.45 }, // Broad COOH O-H
        { center: 2860, amplitude: 0.34, fwhm: 220, eta: 0.4 },
        { center: 2665, amplitude: 0.26, fwhm: 145, eta: 0.45 },
        { center: 1754, amplitude: 0.89, fwhm: 22, eta: 0.72 }, // Ester C=O
        { center: 1690, amplitude: 0.94, fwhm: 28, eta: 0.70 }, // Acid C=O (overlaps wing with 1754!)
        { center: 1605, amplitude: 0.58, fwhm: 18, eta: 0.74 }, // Aromatic C=C
        { center: 1483, amplitude: 0.47, fwhm: 20, eta: 0.72 },
        { center: 1456, amplitude: 0.44, fwhm: 22, eta: 0.68 },
        { center: 1370, amplitude: 0.49, fwhm: 19, eta: 0.72 }, // CH3 umbrella
        { center: 1304, amplitude: 0.73, fwhm: 26, eta: 0.72 }, // Acid C-O
        { center: 1188, amplitude: 0.86, fwhm: 28, eta: 0.75 }, // Ester C-O-C
        { center: 1094, amplitude: 0.45, fwhm: 20, eta: 0.70 },
        { center: 917, amplitude: 0.42, fwhm: 36, eta: 0.60 }, // Acid O-H oop
        { center: 755, amplitude: 0.74, fwhm: 19, eta: 0.78 }, // Ortho-Ar C-H oop
        { center: 704, amplitude: 0.32, fwhm: 18, eta: 0.75 },
      ],
      101
    ),
  },
  {
    id: 'paracetamol',
    category: 'small_molecule',
    dataSource: 'NIST WebBook / SDBS 标定谱',
    formula: 'C₈H₉NO₂',
    molecularWeight: 151.16,
    state: '白色晶体 (ATR-ZnSe)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '对位二取代酚酰胺结构，兼具尖锐酰胺 N-H（3325 cm⁻¹）、宽缔合酚羟基 O-H（3160 cm⁻¹）、酰胺 I/II 带与 837 cm⁻¹ 对位苯环指纹峰。',
    graph: {
      id: 'paracetamol',
      name: '对乙酰氨基酚 (扑热息痛)',
      englishName: 'Paracetamol (Acetaminophen)',
      cas: '103-90-2',
      atoms: [
        { id: 'c1', element: 'C', x2d: 180, y2d: 155, x3d: -1.4, y3d: 0.0, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 215, y2d: 120, x3d: -0.7, y3d: 1.21, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 265, y2d: 120, x3d: 0.7, y3d: 1.21, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 300, y2d: 155, x3d: 1.4, y3d: 0.0, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 265, y2d: 190, x3d: 0.7, y3d: -1.21, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 215, y2d: 190, x3d: -0.7, y3d: -1.21, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 130, y2d: 155, x3d: -2.76, y3d: 0.0, z3d: 0.0 },
        { id: 'n1', element: 'N', x2d: 350, y2d: 155, x3d: 2.8, y3d: 0.0, z3d: 0.06 },
        { id: 'c7', element: 'C', x2d: 392, y2d: 124, x3d: 3.58, y3d: 1.12, z3d: 0.14 },
        { id: 'o2', element: 'O', x2d: 392, y2d: 76, x3d: 3.12, y3d: 2.26, z3d: 0.18 },
        { id: 'c8', element: 'C', x2d: 440, y2d: 148, x3d: 5.06, y3d: 0.86, z3d: 0.18 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 2 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'c4', order: 2 },
        { id: 'b4', from: 'c4', to: 'c5', order: 1 },
        { id: 'b5', from: 'c5', to: 'c6', order: 2 },
        { id: 'b6', from: 'c6', to: 'c1', order: 1 },
        { id: 'b7', from: 'c1', to: 'o1', order: 1 },
        { id: 'b8', from: 'c4', to: 'n1', order: 1 },
        { id: 'b9', from: 'n1', to: 'c7', order: 1 },
        { id: 'b10', from: 'c7', to: 'o2', order: 2 },
        { id: 'b11', from: 'c7', to: 'c8', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3325, amplitude: 0.72, fwhm: 28, eta: 0.65 }, // Amide N-H
        { center: 3162, amplitude: 0.66, fwhm: 155, eta: 0.45 }, // Phenol O-H
        { center: 3060, amplitude: 0.25, fwhm: 26, eta: 0.65 },
        { center: 2955, amplitude: 0.28, fwhm: 34, eta: 0.60 },
        { center: 1655, amplitude: 0.94, fwhm: 22, eta: 0.74 }, // Amide I C=O
        { center: 1610, amplitude: 0.68, fwhm: 20, eta: 0.72 }, // Ar C=C
        { center: 1564, amplitude: 0.80, fwhm: 24, eta: 0.72 }, // Amide II
        { center: 1506, amplitude: 0.74, fwhm: 22, eta: 0.74 }, // Ar C=C
        { center: 1442, amplitude: 0.56, fwhm: 26, eta: 0.70 },
        { center: 1370, amplitude: 0.52, fwhm: 22, eta: 0.72 }, // CH3 umbrella
        { center: 1226, amplitude: 0.82, fwhm: 26, eta: 0.74 }, // Phenol C-O
        { center: 1171, amplitude: 0.48, fwhm: 20, eta: 0.70 },
        { center: 837, amplitude: 0.84, fwhm: 18, eta: 0.78 }, // Para-Ar C-H oop
        { center: 685, amplitude: 0.42, fwhm: 22, eta: 0.72 },
      ],
      202
    ),
  },
  {
    id: 'benzoic-acid',
    category: 'small_molecule',
    dataSource: 'NIST WebBook / SDBS 标定谱',
    formula: 'C₇H₆O₂',
    molecularWeight: 122.12,
    state: '针状白色晶体 (KBr 压片)',
    measurementMethod: 'Transmission FTIR · 2 cm⁻¹ · 64 scans',
    summary:
      '经典芳香羧酸二聚体标样，具有典型的 2550–3100 cm⁻¹ 宽氢键 O-H 吸收、1685 cm⁻¹ 共轭羰基与 708 cm⁻¹ 单取代苯指纹强峰。',
    graph: {
      id: 'benzoic-acid',
      name: '苯甲酸',
      englishName: 'Benzoic Acid',
      cas: '65-85-0',
      atoms: [
        { id: 'c1', element: 'C', x2d: 260, y2d: 155, x3d: 0.75, y3d: 0.0, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 230, y2d: 108, x3d: 0.05, y3d: 1.21, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 175, y2d: 108, x3d: -1.34, y3d: 1.21, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 145, y2d: 155, x3d: -2.04, y3d: 0.0, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 175, y2d: 202, x3d: -1.34, y3d: -1.21, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 230, y2d: 202, x3d: 0.05, y3d: -1.21, z3d: 0.0 },
        { id: 'c7', element: 'C', x2d: 318, y2d: 155, x3d: 2.23, y3d: 0.0, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 348, y2d: 108, x3d: 2.86, y3d: 1.06, z3d: 0.05 },
        { id: 'o2', element: 'O', x2d: 348, y2d: 202, x3d: 2.86, y3d: -1.18, z3d: -0.05 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 2 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'c4', order: 2 },
        { id: 'b4', from: 'c4', to: 'c5', order: 1 },
        { id: 'b5', from: 'c5', to: 'c6', order: 2 },
        { id: 'b6', from: 'c6', to: 'c1', order: 1 },
        { id: 'b7', from: 'c1', to: 'c7', order: 1 },
        { id: 'b8', from: 'c7', to: 'o1', order: 2 },
        { id: 'b9', from: 'c7', to: 'o2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3068, amplitude: 0.34, fwhm: 34, eta: 0.6 },
        { center: 2940, amplitude: 0.44, fwhm: 265, eta: 0.45 },
        { center: 2670, amplitude: 0.31, fwhm: 135, eta: 0.5 },
        { center: 1685, amplitude: 0.96, fwhm: 24, eta: 0.74 },
        { center: 1601, amplitude: 0.48, fwhm: 16, eta: 0.75 },
        { center: 1583, amplitude: 0.38, fwhm: 16, eta: 0.75 },
        { center: 1495, amplitude: 0.32, fwhm: 18, eta: 0.72 },
        { center: 1424, amplitude: 0.62, fwhm: 24, eta: 0.72 },
        { center: 1292, amplitude: 0.85, fwhm: 24, eta: 0.74 },
        { center: 1180, amplitude: 0.34, fwhm: 18, eta: 0.72 },
        { center: 935, amplitude: 0.54, fwhm: 38, eta: 0.62 },
        { center: 750, amplitude: 0.35, fwhm: 18, eta: 0.74 },
        { center: 708, amplitude: 0.89, fwhm: 18, eta: 0.78 },
        { center: 667, amplitude: 0.52, fwhm: 16, eta: 0.75 },
      ],
      303
    ),
  },
  {
    id: 'ethyl-acetate',
    category: 'small_molecule',
    dataSource: 'NIST WebBook / Silverstein 标定谱',
    formula: 'C₄H₈O₂',
    molecularWeight: 88.11,
    state: '无色挥发性液体 (液膜法)',
    measurementMethod: 'Liquid Film FTIR · 4 cm⁻¹ · 16 scans',
    summary:
      '脂肪族酯类标准参照物，无芳环干扰，展现清晰的饱和烷烃 C-H 伸缩（2984 cm⁻¹）、强锐利酯羰基（1742 cm⁻¹）与 C-O-C 伸缩（1242 cm⁻¹）。',
    graph: {
      id: 'ethyl-acetate',
      name: '乙酸乙酯',
      englishName: 'Ethyl Acetate',
      cas: '141-78-6',
      atoms: [
        { id: 'c1', element: 'C', x2d: 140, y2d: 175, x3d: -2.4, y3d: -0.45, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 196, y2d: 142, x3d: -0.95, y3d: 0.0, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 196, y2d: 82, x3d: -0.62, y3d: 1.18, z3d: 0.0 },
        { id: 'o2', element: 'O', x2d: 254, y2d: 175, x3d: -0.04, y3d: -1.01, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 312, y2d: 142, x3d: 1.35, y3d: -0.64, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 368, y2d: 175, x3d: 2.18, y3d: -1.89, z3d: 0.2 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'o1', order: 2 },
        { id: 'b3', from: 'c2', to: 'o2', order: 1 },
        { id: 'b4', from: 'o2', to: 'c3', order: 1 },
        { id: 'b5', from: 'c3', to: 'c4', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2984, amplitude: 0.62, fwhm: 28, eta: 0.65 },
        { center: 2940, amplitude: 0.42, fwhm: 28, eta: 0.65 },
        { center: 2878, amplitude: 0.28, fwhm: 26, eta: 0.62 },
        { center: 1742, amplitude: 0.96, fwhm: 22, eta: 0.74 },
        { center: 1448, amplitude: 0.44, fwhm: 24, eta: 0.68 },
        { center: 1374, amplitude: 0.66, fwhm: 19, eta: 0.74 },
        { center: 1242, amplitude: 0.94, fwhm: 30, eta: 0.75 },
        { center: 1098, amplitude: 0.36, fwhm: 20, eta: 0.72 },
        { center: 1047, amplitude: 0.78, fwhm: 24, eta: 0.74 },
        { center: 938, amplitude: 0.25, fwhm: 20, eta: 0.7 },
        { center: 848, amplitude: 0.31, fwhm: 22, eta: 0.72 },
      ],
      404
    ),
  },
  {
    id: 'aminobenzonitrile',
    category: 'small_molecule',
    dataSource: 'SDBS / Socrates 标定谱',
    formula: 'C₇H₆N₂',
    molecularWeight: 118.14,
    state: '淡黄色针状晶体 (KBr 压片)',
    measurementMethod: 'Transmission FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '含伯氨基（3478/3368 cm⁻¹ 特征双峰）与强极性氰基（2213 cm⁻¹ 空白区尖峰）的对位取代芳腈，官能团诊断极其清晰。',
    graph: {
      id: 'aminobenzonitrile',
      name: '4-氨基苯甲腈',
      englishName: '4-Aminobenzonitrile',
      cas: '873-74-5',
      atoms: [
        { id: 'c1', element: 'C', x2d: 185, y2d: 155, x3d: -1.4, y3d: 0.0, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 218, y2d: 112, x3d: -0.7, y3d: 1.21, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 272, y2d: 112, x3d: 0.7, y3d: 1.21, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 305, y2d: 155, x3d: 1.4, y3d: 0.0, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 272, y2d: 198, x3d: 0.7, y3d: -1.21, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 218, y2d: 198, x3d: -0.7, y3d: -1.21, z3d: 0.0 },
        { id: 'n1', element: 'N', x2d: 132, y2d: 155, x3d: -2.78, y3d: 0.0, z3d: 0.0 },
        { id: 'c7', element: 'C', x2d: 360, y2d: 155, x3d: 2.83, y3d: 0.0, z3d: 0.0 },
        { id: 'n2', element: 'N', x2d: 414, y2d: 155, x3d: 3.99, y3d: 0.0, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 2 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'c4', order: 2 },
        { id: 'b4', from: 'c4', to: 'c5', order: 1 },
        { id: 'b5', from: 'c5', to: 'c6', order: 2 },
        { id: 'b6', from: 'c6', to: 'c1', order: 1 },
        { id: 'b7', from: 'c1', to: 'n1', order: 1 },
        { id: 'b8', from: 'c4', to: 'c7', order: 1 },
        { id: 'b9', from: 'c7', to: 'n2', order: 3 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3478, amplitude: 0.68, fwhm: 26, eta: 0.70 }, // NH2 asym
        { center: 3368, amplitude: 0.78, fwhm: 28, eta: 0.70 }, // NH2 sym
        { center: 3222, amplitude: 0.40, fwhm: 34, eta: 0.65 },
        { center: 3060, amplitude: 0.22, fwhm: 24, eta: 0.65 },
        { center: 2213, amplitude: 0.91, fwhm: 15, eta: 0.80 }, // C≡N sharp!
        { center: 1626, amplitude: 0.74, fwhm: 22, eta: 0.74 }, // NH2 scissor
        { center: 1603, amplitude: 0.85, fwhm: 19, eta: 0.74 }, // Ar C=C
        { center: 1515, amplitude: 0.76, fwhm: 20, eta: 0.74 },
        { center: 1314, amplitude: 0.64, fwhm: 22, eta: 0.72 }, // C-N stretch
        { center: 1175, amplitude: 0.56, fwhm: 20, eta: 0.72 },
        { center: 824, amplitude: 0.84, fwhm: 18, eta: 0.78 }, // Para-Ar C-H oop
      ],
      505
    ),
  },
  {
    id: 'caffeine',
    category: 'small_molecule',
    dataSource: 'NIST WebBook / SDBS 标定谱',
    formula: 'C₈H₁₀N₄O₂',
    molecularWeight: 194.19,
    state: '丝状白色结晶 (ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '黄嘌呤生物碱稠杂环体系，具有紧邻耦合的双酰亚胺羰基（1701 & 1658 cm⁻¹）、杂环 C=N（1548 cm⁻¹）及 N-甲基吸收特征。',
    graph: {
      id: 'caffeine',
      name: '咖啡因',
      englishName: 'Caffeine',
      cas: '58-08-2',
      atoms: [
        // 6-membered pyrimidinedione ring
        { id: 'n1', element: 'N', x2d: 176, y2d: 120, x3d: -1.45, y3d: 1.15, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 148, y2d: 168, x3d: -2.1, y3d: -0.08, z3d: 0.0 },
        { id: 'n3', element: 'N', x2d: 176, y2d: 214, x3d: -1.35, y3d: -1.25, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 232, y2d: 214, x3d: 0.02, y3d: -1.16, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 260, y2d: 168, x3d: 0.65, y3d: 0.08, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 232, y2d: 120, x3d: -0.05, y3d: 1.3, z3d: 0.0 },
        // 5-membered imidazole ring
        { id: 'n7', element: 'N', x2d: 314, y2d: 152, x3d: 2.02, y3d: 0.14, z3d: 0.0 },
        { id: 'c8', element: 'C', x2d: 332, y2d: 198, x3d: 2.26, y3d: -1.19, z3d: 0.0 },
        { id: 'n9', element: 'N', x2d: 282, y2d: 236, x3d: 1.07, y3d: -2.0, z3d: 0.0 },
        // Carbonyl oxygens
        { id: 'o2', element: 'O', x2d: 96, y2d: 168, x3d: -3.32, y3d: -0.14, z3d: 0.0 },
        { id: 'o6', element: 'O', x2d: 256, y2d: 74, x3d: 0.45, y3d: 2.43, z3d: 0.0 },
        // Three N-methyl groups
        { id: 'm1', element: 'C', x2d: 150, y2d: 74, x3d: -2.2, y3d: 2.4, z3d: 0.05 },
        { id: 'm3', element: 'C', x2d: 150, y2d: 260, x3d: -2.02, y3d: -2.54, z3d: -0.05 },
        { id: 'm7', element: 'C', x2d: 350, y2d: 108, x3d: 3.01, y3d: 1.2, z3d: 0.05 },
      ],
      bonds: [
        { id: 'b1', from: 'n1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'n3', order: 1 },
        { id: 'b3', from: 'n3', to: 'c4', order: 1 },
        { id: 'b4', from: 'c4', to: 'c5', order: 2 },
        { id: 'b5', from: 'c5', to: 'c6', order: 1 },
        { id: 'b6', from: 'c6', to: 'n1', order: 1 },
        { id: 'b7', from: 'c5', to: 'n7', order: 1 },
        { id: 'b8', from: 'n7', to: 'c8', order: 1 },
        { id: 'b9', from: 'c8', to: 'n9', order: 2 },
        { id: 'b10', from: 'n9', to: 'c4', order: 1 },
        { id: 'b11', from: 'c2', to: 'o2', order: 2 },
        { id: 'b12', from: 'c6', to: 'o6', order: 2 },
        { id: 'b13', from: 'n1', to: 'm1', order: 1 },
        { id: 'b14', from: 'n3', to: 'm3', order: 1 },
        { id: 'b15', from: 'n7', to: 'm7', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3112, amplitude: 0.30, fwhm: 26, eta: 0.65 },
        { center: 2955, amplitude: 0.44, fwhm: 32, eta: 0.65 },
        { center: 1701, amplitude: 0.88, fwhm: 22, eta: 0.74 }, // C=O (C2)
        { center: 1658, amplitude: 0.96, fwhm: 26, eta: 0.74 }, // C=O (C6)
        { center: 1598, amplitude: 0.48, fwhm: 20, eta: 0.72 },
        { center: 1548, amplitude: 0.68, fwhm: 22, eta: 0.72 }, // C=N
        { center: 1484, amplitude: 0.52, fwhm: 22, eta: 0.70 },
        { center: 1454, amplitude: 0.56, fwhm: 24, eta: 0.70 },
        { center: 1360, amplitude: 0.58, fwhm: 22, eta: 0.72 },
        { center: 1238, amplitude: 0.65, fwhm: 24, eta: 0.74 },
        { center: 1025, amplitude: 0.46, fwhm: 20, eta: 0.72 },
        { center: 745, amplitude: 0.78, fwhm: 18, eta: 0.78 },
      ],
      606
    ),
  },
  // ==================== 高分子聚合物重复单元标样 (OpenSpecy / Socrates Ch.22 / Bower & Maddams) ====================
  {
    id: 'polymer-pet',
    category: 'polymer',
    dataSource: 'OpenSpecy / Bower & Maddams 聚酯标定谱',
    formula: '[C₁₀H₈O₄]ₙ',
    molecularWeight: 192.17,
    state: '半结晶双向拉伸薄膜 (ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚对苯二甲酸乙二醇酯（PET）重复单元：共轭芳酯羰基 1715 cm⁻¹、酯 C-O 1242/1094 cm⁻¹、反式乙二醇摇摆 1340 cm⁻¹ 及对位芳环 723 cm⁻¹ 特征强峰。',
    graph: {
      id: 'polymer-pet',
      name: '聚对苯二甲酸乙二醇酯 (PET)',
      englishName: 'Poly(ethylene terephthalate) (PET)',
      cas: '25038-59-9',
      isPolymer: true,
      atoms: levelPolymerUnit([
        // Textbook trans-PET repeat unit: 120° sp² carbonyls & benzene ring, ~112° bent ester O & zig-zag -CH2-CH2-
        { id: 's1', element: '*', x2d: 26, y2d: 170, x3d: -5.32, y3d: -0.45, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 64, y2d: 148, x3d: -4.16, y3d: 0.25, z3d: 0.0 },
        { id: 'c7', element: 'C', x2d: 102, y2d: 170, x3d: -2.92, y3d: -0.35, z3d: 0.0 },
        { id: 'o2', element: 'O', x2d: 102, y2d: 214, x3d: -2.85, y3d: -1.58, z3d: 0.0 },
        // Para-phenylene ring (regular hexagon, 120° internal & external bond angles)
        { id: 'c1', element: 'C', x2d: 142, y2d: 148, x3d: -1.68, y3d: 0.45, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 142, y2d: 104, x3d: -1.68, y3d: 1.85, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 180, y2d: 82, x3d: -0.47, y3d: 2.55, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 218, y2d: 104, x3d: 0.74, y3d: 1.85, z3d: 0.0 },
        { id: 'c5', element: 'C', x2d: 218, y2d: 148, x3d: 0.74, y3d: 0.45, z3d: 0.0 },
        { id: 'c6', element: 'C', x2d: 180, y2d: 170, x3d: -0.47, y3d: -0.25, z3d: 0.0 },
        // Second conjugated ester + trans-ethylene glycol -O-CH2-CH2-
        { id: 'c8', element: 'C', x2d: 258, y2d: 82, x3d: 2.02, y3d: 2.58, z3d: 0.0 },
        { id: 'o3', element: 'O', x2d: 258, y2d: 38, x3d: 2.02, y3d: 3.81, z3d: 0.0 },
        { id: 'o4', element: 'O', x2d: 296, y2d: 104, x3d: 3.18, y3d: 1.88, z3d: 0.0 },
        { id: 'c9', element: 'C', x2d: 334, y2d: 82, x3d: 4.44, y3d: 2.55, z3d: 0.0 },
        { id: 'c10', element: 'C', x2d: 372, y2d: 104, x3d: 5.65, y3d: 1.65, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 410, y2d: 82, x3d: 6.82, y3d: 2.35, z3d: 0.0 },
      ]),
      bonds: [
        { id: 'b0', from: 's1', to: 'o1', order: 1 },
        { id: 'b1', from: 'o1', to: 'c7', order: 1 },
        { id: 'b2', from: 'c7', to: 'o2', order: 2 },
        { id: 'b3', from: 'c7', to: 'c1', order: 1 },
        { id: 'b4', from: 'c1', to: 'c2', order: 2 },
        { id: 'b5', from: 'c2', to: 'c3', order: 1 },
        { id: 'b6', from: 'c3', to: 'c4', order: 2 },
        { id: 'b7', from: 'c4', to: 'c5', order: 1 },
        { id: 'b8', from: 'c5', to: 'c6', order: 2 },
        { id: 'b9', from: 'c6', to: 'c1', order: 1 },
        { id: 'b10', from: 'c4', to: 'c8', order: 1 },
        { id: 'b11', from: 'c8', to: 'o3', order: 2 },
        { id: 'b12', from: 'c8', to: 'o4', order: 1 },
        { id: 'b13', from: 'o4', to: 'c9', order: 1 },
        { id: 'b14', from: 'c9', to: 'c10', order: 1 },
        { id: 'b15', from: 'c10', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3055, amplitude: 0.16, fwhm: 26, eta: 0.65 },
        { center: 2968, amplitude: 0.28, fwhm: 32, eta: 0.62 },
        { center: 2908, amplitude: 0.18, fwhm: 28, eta: 0.62 },
        { center: 1715, amplitude: 0.96, fwhm: 24, eta: 0.74 }, // Conjugated ester C=O
        { center: 1578, amplitude: 0.24, fwhm: 18, eta: 0.72 },
        { center: 1505, amplitude: 0.34, fwhm: 18, eta: 0.72 }, // Ar C=C
        { center: 1455, amplitude: 0.32, fwhm: 22, eta: 0.70 },
        { center: 1409, amplitude: 0.44, fwhm: 18, eta: 0.74 }, // Ar ring reference band
        { center: 1340, amplitude: 0.48, fwhm: 20, eta: 0.72 }, // Trans-CH2 wagging (crystalline)
        { center: 1242, amplitude: 0.94, fwhm: 30, eta: 0.75 }, // Ester C-O-C asym
        { center: 1094, amplitude: 0.88, fwhm: 28, eta: 0.74 }, // O-CH2 stretch
        { center: 1018, amplitude: 0.56, fwhm: 18, eta: 0.76 },
        { center: 872, amplitude: 0.54, fwhm: 18, eta: 0.76 }, // Para-Ar C-H oop
        { center: 723, amplitude: 0.92, fwhm: 19, eta: 0.78 }, // Terephthaloyl ring/C=O oop
      ],
      701
    ),
  },
  {
    id: 'polymer-ps',
    category: 'polymer',
    dataSource: 'OpenSpecy / NIST 聚苯乙烯校正薄膜标准',
    formula: '[C₈H₈]ₙ',
    molecularWeight: 104.15,
    state: '标准校正膜 (38 μm Transmission)',
    measurementMethod: 'Transmission FTIR · 2 cm⁻¹ · 32 scans',
    summary:
      '聚苯乙烯（PS）是红外光谱仪最经典的波数校准标准高分子，具有极其清晰的单取代苯环 3026、1601、1493、756、698 cm⁻¹ 与主链亚甲基 2924/2850 cm⁻¹ 峰组。',
    graph: {
      id: 'polymer-ps',
      name: '聚苯乙烯 (PS)',
      englishName: 'Polystyrene (PS)',
      cas: '9003-53-6',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 140, y2d: 112, x3d: -2.6, y3d: 1.5, z3d: 0.2 },
        { id: 'c7', element: 'C', x2d: 202, y2d: 90, x3d: -1.25, y3d: 1.85, z3d: -0.15 },
        { id: 'c8', element: 'C', x2d: 260, y2d: 116, x3d: 0.0, y3d: 1.25, z3d: 0.45 },
        { id: 's2', element: '*', x2d: 324, y2d: 92, x3d: 1.35, y3d: 1.68, z3d: 0.1 },
        // Pendant phenyl ring
        { id: 'c1', element: 'C', x2d: 260, y2d: 166, x3d: 0.0, y3d: -0.25, z3d: 0.2 },
        { id: 'c2', element: 'C', x2d: 302, y2d: 192, x3d: 1.2, y3d: -0.95, z3d: 0.1 },
        { id: 'c3', element: 'C', x2d: 302, y2d: 240, x3d: 1.2, y3d: -2.34, z3d: -0.1 },
        { id: 'c4', element: 'C', x2d: 260, y2d: 264, x3d: 0.0, y3d: -3.04, z3d: -0.2 },
        { id: 'c5', element: 'C', x2d: 218, y2d: 240, x3d: -1.2, y3d: -2.34, z3d: -0.1 },
        { id: 'c6', element: 'C', x2d: 218, y2d: 192, x3d: -1.2, y3d: -0.95, z3d: 0.1 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c7', order: 1 },
        { id: 'b1', from: 'c7', to: 'c8', order: 1 },
        { id: 'b2', from: 'c8', to: 's2', order: 1 },
        { id: 'b3', from: 'c8', to: 'c1', order: 1 },
        { id: 'b4', from: 'c1', to: 'c2', order: 2 },
        { id: 'b5', from: 'c2', to: 'c3', order: 1 },
        { id: 'b6', from: 'c3', to: 'c4', order: 2 },
        { id: 'b7', from: 'c4', to: 'c5', order: 1 },
        { id: 'b8', from: 'c5', to: 'c6', order: 2 },
        { id: 'b9', from: 'c6', to: 'c1', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3060, amplitude: 0.42, fwhm: 22, eta: 0.70 },
        { center: 3026, amplitude: 0.62, fwhm: 24, eta: 0.70 }, // Ar =C-H
        { center: 2924, amplitude: 0.78, fwhm: 26, eta: 0.68 }, // Backbone CH2 asym
        { center: 2850, amplitude: 0.48, fwhm: 22, eta: 0.68 }, // Backbone CH2 sym
        { center: 1601, amplitude: 0.56, fwhm: 16, eta: 0.76 }, // NIST cal peak 1601.4
        { center: 1493, amplitude: 0.76, fwhm: 18, eta: 0.76 }, // Ar C=C
        { center: 1452, amplitude: 0.72, fwhm: 20, eta: 0.74 }, // CH2 bend + Ar
        { center: 1069, amplitude: 0.28, fwhm: 18, eta: 0.72 },
        { center: 1028, amplitude: 0.40, fwhm: 16, eta: 0.74 },
        { center: 906, amplitude: 0.26, fwhm: 18, eta: 0.72 },
        { center: 756, amplitude: 0.84, fwhm: 20, eta: 0.78 }, // Mono-Ar C-H oop
        { center: 698, amplitude: 0.96, fwhm: 20, eta: 0.80 }, // Mono-Ar ring deformation
      ],
      702
    ),
  },
  {
    id: 'polymer-pmma',
    category: 'polymer',
    dataSource: 'OpenSpecy / Socrates Ch.22 聚丙烯酸酯标定谱',
    formula: '[C₅H₈O₂]ₙ',
    molecularWeight: 100.12,
    state: '透明无定形片材 (ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚甲基丙烯酸甲酯（有机玻璃 PMMA）重复单元：1728 cm⁻¹ 极强尖锐酯羰基峰与 1242/1148 cm⁻¹ 特征酯键双峰。',
    graph: {
      id: 'polymer-pmma',
      name: '聚甲基丙烯酸甲酯 (PMMA)',
      englishName: 'Poly(methyl methacrylate) (PMMA)',
      cas: '9011-14-7',
      isPolymer: true,
      atoms: [
        // PMMA repeat unit: tetrahedral quaternary C2 (~109.5° in 3D) and 120° trigonal planar ester C=O
        { id: 's1', element: '*', x2d: 132, y2d: 146, x3d: -2.42, y3d: -0.22, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 190, y2d: 114, x3d: -1.16, y3d: 0.48, z3d: -0.15 },
        { id: 'c2', element: 'C', x2d: 248, y2d: 146, x3d: 0.14, y3d: -0.25, z3d: 0.15 },
        { id: 's2', element: '*', x2d: 306, y2d: 114, x3d: 1.4, y3d: 0.45, z3d: 0.0 },
        // Alpha-methyl on C2 (splayed forward +Z in 3D, clean lower-left wedge in 2D)
        { id: 'c3', element: 'C', x2d: 218, y2d: 198, x3d: 0.14, y3d: -1.12, z3d: 1.41 },
        // Ester side group -C(=O)-O-CH3 on C2 (splayed -Z in 3D, clean lower-right in 2D)
        { id: 'c4', element: 'C', x2d: 282, y2d: 198, x3d: 0.18, y3d: -1.15, z3d: -1.08 },
        { id: 'o1', element: 'O', x2d: 254, y2d: 246, x3d: -0.82, y3d: -1.72, z3d: -1.48 },
        { id: 'o2', element: 'O', x2d: 334, y2d: 198, x3d: 1.38, y3d: -1.25, z3d: -1.68 },
        { id: 'c5', element: 'C', x2d: 362, y2d: 246, x3d: 1.54, y3d: -2.08, z3d: -2.84 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 's2', order: 1 },
        { id: 'b3', from: 'c2', to: 'c3', order: 1 },
        { id: 'b4', from: 'c2', to: 'c4', order: 1 },
        { id: 'b5', from: 'c4', to: 'o1', order: 2 },
        { id: 'b6', from: 'c4', to: 'o2', order: 1 },
        { id: 'b7', from: 'o2', to: 'c5', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2995, amplitude: 0.44, fwhm: 26, eta: 0.65 },
        { center: 2951, amplitude: 0.54, fwhm: 28, eta: 0.65 },
        { center: 2844, amplitude: 0.22, fwhm: 24, eta: 0.62 },
        { center: 1728, amplitude: 0.96, fwhm: 24, eta: 0.74 }, // Acrylate C=O
        { center: 1482, amplitude: 0.36, fwhm: 20, eta: 0.70 },
        { center: 1448, amplitude: 0.56, fwhm: 24, eta: 0.70 }, // CH3 / CH2 bend
        { center: 1388, amplitude: 0.38, fwhm: 20, eta: 0.72 }, // Alpha-CH3 umbrella
        { center: 1242, amplitude: 0.78, fwhm: 26, eta: 0.74 }, // C-O-C asym
        { center: 1192, amplitude: 0.74, fwhm: 24, eta: 0.74 },
        { center: 1148, amplitude: 0.95, fwhm: 30, eta: 0.76 }, // PMMA signature C-O
        { center: 988, amplitude: 0.44, fwhm: 20, eta: 0.74 },
        { center: 842, amplitude: 0.34, fwhm: 20, eta: 0.72 },
        { center: 750, amplitude: 0.42, fwhm: 20, eta: 0.74 },
      ],
      703
    ),
  },
  {
    id: 'polymer-pa6',
    category: 'polymer',
    dataSource: 'OpenSpecy / Bower & Maddams 聚酰胺标定谱',
    formula: '[C₆H₁₁NO]ₙ',
    molecularWeight: 113.16,
    state: '半结晶工程塑料粒料 (ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '尼龙-6（聚己内酰胺 PA6）重复单元：典型链间氢键酰胺 N-H（3298 cm⁻¹）、酰胺 I（1640 cm⁻¹）、酰胺 II（1542 cm⁻¹）与酰胺 V 晶型敏感峰（690 cm⁻¹）。',
    graph: {
      id: 'polymer-pa6',
      name: '尼龙-6 / 聚己内酰胺 (PA6)',
      englishName: 'Polyamide 6 (Nylon-6)',
      cas: '25038-54-4',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 72, y2d: 162, x3d: -4.2, y3d: -0.2, z3d: 0.0 },
        { id: 'n1', element: 'N', x2d: 120, y2d: 142, x3d: -3.0, y3d: 0.25, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 168, y2d: 168, x3d: -1.8, y3d: -0.45, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 216, y2d: 142, x3d: -0.5, y3d: 0.25, z3d: -0.1 },
        { id: 'c3', element: 'C', x2d: 264, y2d: 168, x3d: 0.75, y3d: -0.45, z3d: 0.1 },
        { id: 'c4', element: 'C', x2d: 312, y2d: 142, x3d: 2.0, y3d: 0.25, z3d: -0.1 },
        { id: 'c5', element: 'C', x2d: 360, y2d: 168, x3d: 3.25, y3d: -0.45, z3d: 0.05 },
        { id: 'c6', element: 'C', x2d: 408, y2d: 142, x3d: 4.5, y3d: 0.25, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 408, y2d: 90, x3d: 4.5, y3d: 1.48, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 458, y2d: 164, x3d: 5.75, y3d: -0.3, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'n1', order: 1 },
        { id: 'b1', from: 'n1', to: 'c1', order: 1 },
        { id: 'b2', from: 'c1', to: 'c2', order: 1 },
        { id: 'b3', from: 'c2', to: 'c3', order: 1 },
        { id: 'b4', from: 'c3', to: 'c4', order: 1 },
        { id: 'b5', from: 'c4', to: 'c5', order: 1 },
        { id: 'b6', from: 'c5', to: 'c6', order: 1 },
        { id: 'b7', from: 'c6', to: 'o1', order: 2 },
        { id: 'b8', from: 'c6', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3298, amplitude: 0.76, fwhm: 44, eta: 0.62 }, // H-bonded Amide N-H
        { center: 3082, amplitude: 0.26, fwhm: 32, eta: 0.62 }, // Amide B Fermi resonance
        { center: 2932, amplitude: 0.72, fwhm: 28, eta: 0.65 }, // CH2 asym
        { center: 2860, amplitude: 0.56, fwhm: 26, eta: 0.65 }, // CH2 sym
        { center: 1640, amplitude: 0.96, fwhm: 24, eta: 0.74 }, // Amide I C=O
        { center: 1542, amplitude: 0.88, fwhm: 26, eta: 0.74 }, // Amide II
        { center: 1464, amplitude: 0.46, fwhm: 22, eta: 0.70 }, // CH2 scissor
        { center: 1372, amplitude: 0.34, fwhm: 20, eta: 0.70 },
        { center: 1262, amplitude: 0.44, fwhm: 22, eta: 0.72 }, // Amide III
        { center: 1200, amplitude: 0.36, fwhm: 20, eta: 0.72 },
        { center: 930, amplitude: 0.28, fwhm: 22, eta: 0.70 },
        { center: 690, amplitude: 0.62, fwhm: 36, eta: 0.65 }, // Amide V N-H oop
      ],
      704
    ),
  },
  {
    id: 'polymer-pvc',
    category: 'polymer',
    dataSource: 'OpenSpecy / Socrates Ch.22 聚氯乙烯标定谱',
    formula: '[C₂H₃Cl]ₙ',
    molecularWeight: 62.5,
    state: '硬质无增塑树脂 (ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚氯乙烯（PVC）重复单元：1427 cm⁻¹ 亚甲基剪式、1255 cm⁻¹ CH-Cl 摇摆强峰，以及 690 / 615 cm⁻¹ 立构构象敏感 C-Cl 伸缩双峰。',
    graph: {
      id: 'polymer-pvc',
      name: '聚氯乙烯 (PVC)',
      englishName: 'Poly(vinyl chloride) (PVC)',
      cas: '9002-86-2',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 146, y2d: 156, x3d: -2.2, y3d: -0.2, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 214, y2d: 132, x3d: -0.75, y3d: 0.35, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 282, y2d: 156, x3d: 0.75, y3d: -0.25, z3d: -0.1 },
        { id: 'cl1', element: 'Cl', x2d: 282, y2d: 218, x3d: 0.9, y3d: -1.98, z3d: 0.35 },
        { id: 's2', element: '*', x2d: 350, y2d: 132, x3d: 2.2, y3d: 0.3, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'cl1', order: 1 },
        { id: 'b3', from: 'c2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2970, amplitude: 0.38, fwhm: 28, eta: 0.65 }, // CH-Cl stretch
        { center: 2912, amplitude: 0.56, fwhm: 30, eta: 0.65 }, // CH2 asym
        { center: 2848, amplitude: 0.30, fwhm: 26, eta: 0.65 }, // CH2 sym
        { center: 1427, amplitude: 0.72, fwhm: 22, eta: 0.72 }, // CH2 scissor
        { center: 1330, amplitude: 0.44, fwhm: 24, eta: 0.70 },
        { center: 1255, amplitude: 0.84, fwhm: 26, eta: 0.74 }, // CH-Cl wagging
        { center: 1096, amplitude: 0.42, fwhm: 24, eta: 0.72 }, // C-C stretch
        { center: 962, amplitude: 0.58, fwhm: 24, eta: 0.72 }, // CH2 rock
        { center: 834, amplitude: 0.36, fwhm: 24, eta: 0.72 },
        { center: 690, amplitude: 0.78, fwhm: 28, eta: 0.74 }, // Isotactic/gauche C-Cl
        { center: 615, amplitude: 0.94, fwhm: 30, eta: 0.76 }, // Syndiotactic trans C-Cl
      ],
      705
    ),
  },
  {
    id: 'polymer-pe',
    category: 'polymer',
    dataSource: 'OpenSpecy / Bower & Maddams 高密度聚乙烯标定谱',
    formula: '[C₂H₄]ₙ',
    molecularWeight: 28.05,
    state: '高密度半结晶薄膜 (HDPE · Transmission)',
    measurementMethod: 'Transmission FTIR · 2 cm⁻¹ · 32 scans',
    summary:
      '高密度聚乙烯（HDPE）最简烷烃长链模型：2916/2848 cm⁻¹ 强亚甲基伸缩、1472/1462 cm⁻¹ 正交晶胞剪式劈裂双峰与 730/720 cm⁻¹ 结晶摇摆双峰。',
    graph: {
      id: 'polymer-pe',
      name: '高密度聚乙烯 (HDPE)',
      englishName: 'High-Density Polyethylene (HDPE)',
      cas: '9002-88-4',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 112, y2d: 162, x3d: -3.2, y3d: -0.3, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 172, y2d: 134, x3d: -1.9, y3d: 0.4, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 232, y2d: 162, x3d: -0.6, y3d: -0.35, z3d: 0.0 },
        { id: 'c3', element: 'C', x2d: 292, y2d: 134, x3d: 0.7, y3d: 0.4, z3d: 0.0 },
        { id: 'c4', element: 'C', x2d: 352, y2d: 162, x3d: 2.0, y3d: -0.35, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 412, y2d: 134, x3d: 3.3, y3d: 0.35, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'c4', order: 1 },
        { id: 'b4', from: 'c4', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2916, amplitude: 0.96, fwhm: 22, eta: 0.72 }, // CH2 asym
        { center: 2848, amplitude: 0.86, fwhm: 20, eta: 0.72 }, // CH2 sym
        { center: 1472, amplitude: 0.72, fwhm: 11, eta: 0.78 }, // Crystalline split 1
        { center: 1462, amplitude: 0.68, fwhm: 11, eta: 0.78 }, // Crystalline split 2
        { center: 1376, amplitude: 0.14, fwhm: 18, eta: 0.65 }, // Trace chain-end CH3
        { center: 730, amplitude: 0.64, fwhm: 10, eta: 0.80 }, // Crystalline rocking split 1
        { center: 720, amplitude: 0.72, fwhm: 10, eta: 0.80 }, // Crystalline rocking split 2
      ],
      706
    ),
  },
  {
    id: 'polymer-pp',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP 等规聚丙烯标准库',
    formula: '[C₃H₆]ₙ',
    molecularWeight: 42.08,
    state: '等规聚丙烯模压片 (iPP · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '等规聚丙烯（iPP）重复单元：2950/2868 cm⁻¹ 强甲基伸缩、1456/1376 cm⁻¹ CH₃ 弯曲双峰，以及 1167 / 998 / 973 / 841 cm⁻¹ 等规螺旋构象特征指纹峰。',
    graph: {
      id: 'polymer-pp',
      name: '等规聚丙烯 (PP)',
      englishName: 'Isotactic Polypropylene (iPP)',
      cas: '9003-07-0',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 144, y2d: 158, x3d: -2.2, y3d: -0.25, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 212, y2d: 132, x3d: -0.75, y3d: 0.35, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 280, y2d: 158, x3d: 0.75, y3d: -0.25, z3d: -0.1 },
        { id: 'c3', element: 'C', x2d: 280, y2d: 218, x3d: 0.9, y3d: -1.78, z3d: 0.35 },
        { id: 's2', element: '*', x2d: 348, y2d: 132, x3d: 2.2, y3d: 0.35, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2950, amplitude: 0.92, fwhm: 24, eta: 0.70 }, // CH3 asym
        { center: 2917, amplitude: 0.88, fwhm: 22, eta: 0.72 }, // CH2 asym
        { center: 2868, amplitude: 0.62, fwhm: 20, eta: 0.70 }, // CH3 sym
        { center: 2838, amplitude: 0.66, fwhm: 20, eta: 0.70 }, // CH2 sym
        { center: 1456, amplitude: 0.84, fwhm: 18, eta: 0.74 }, // CH3 asym / CH2 scissor
        { center: 1376, amplitude: 0.94, fwhm: 15, eta: 0.76 }, // CH3 sym umbrella
        { center: 1167, amplitude: 0.44, fwhm: 16, eta: 0.74 }, // C-C / CH3 rock
        { center: 998, amplitude: 0.38, fwhm: 15, eta: 0.76 }, // Isotactic helix
        { center: 973, amplitude: 0.48, fwhm: 16, eta: 0.76 }, // CH3 rock / C-C
        { center: 841, amplitude: 0.34, fwhm: 16, eta: 0.74 }, // CH2 rock isotactic
      ],
      707
    ),
  },
  {
    id: 'polymer-pc',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP 双酚A聚碳酸酯标准库',
    formula: '[C₁₆H₁₄O₃]ₙ',
    molecularWeight: 254.28,
    state: '透明无定形光学板材 (PC · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '双酚A型聚碳酸酯（PC）：高波数碳酸酯羰基强峰 1770 cm⁻¹、对位苯环骨架 1504 cm⁻¹，以及 1220 / 1190 / 1160 cm⁻¹ 特征 O-C-O 三重强吸收带。',
    graph: {
      id: 'polymer-pc',
      name: '聚碳酸酯 (PC)',
      englishName: 'Bisphenol-A Polycarbonate (PC)',
      cas: '25037-45-0',
      isPolymer: true,
      atoms: levelPolymerUnit([
        // Bisphenol-A Polycarbonate: 120° carbonate & phenyl rings, 114° bent O, 109.5° tetrahedral C(CH3)2
        { id: 's1', element: '*', x2d: 28, y2d: 136, x3d: -5.3, y3d: 0.55, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 64, y2d: 158, x3d: -4.15, y3d: -0.15, z3d: 0.0 },
        { id: 'c0', element: 'C', x2d: 102, y2d: 136, x3d: -2.95, y3d: 0.52, z3d: 0.0 },
        { id: 'o0', element: 'O', x2d: 102, y2d: 92, x3d: -2.95, y3d: 1.75, z3d: 0.0 },
        { id: 'o2', element: 'O', x2d: 140, y2d: 158, x3d: -1.75, y3d: -0.15, z3d: 0.0 },
        // Benzene ring 1 (regular 120° hexagon tilted cleanly to match C-O angle)
        { id: 'r1', element: 'C', x2d: 178, y2d: 136, x3d: -0.5, y3d: 0.45, z3d: 0.0 },
        { id: 'r2', element: 'C', x2d: 216, y2d: 114, x3d: 0.71, y3d: 1.15, z3d: 0.0 },
        { id: 'r3', element: 'C', x2d: 254, y2d: 136, x3d: 1.92, y3d: 0.45, z3d: 0.0 },
        { id: 'r4', element: 'C', x2d: 254, y2d: 180, x3d: 1.92, y3d: -0.95, z3d: 0.0 },
        { id: 'r5', element: 'C', x2d: 216, y2d: 202, x3d: 0.71, y3d: -1.65, z3d: 0.0 },
        { id: 'r6', element: 'C', x2d: 178, y2d: 180, x3d: -0.5, y3d: -0.95, z3d: 0.0 },
        // Isopropylidene bridge C(CH3)2 (tetrahedral ~109.5°)
        { id: 'ci', element: 'C', x2d: 294, y2d: 202, x3d: 3.22, y3d: -1.68, z3d: 0.0 },
        { id: 'm1', element: 'C', x2d: 274, y2d: 242, x3d: 3.22, y3d: -2.55, z3d: 1.25 },
        { id: 'm2', element: 'C', x2d: 314, y2d: 242, x3d: 3.22, y3d: -2.55, z3d: -1.25 },
        // Benzene ring 2
        { id: 'p1', element: 'C', x2d: 334, y2d: 180, x3d: 4.52, y3d: -0.95, z3d: 0.0 },
        { id: 'p2', element: 'C', x2d: 334, y2d: 136, x3d: 4.52, y3d: 0.45, z3d: 0.25 },
        { id: 'p3', element: 'C', x2d: 372, y2d: 114, x3d: 5.73, y3d: 1.15, z3d: 0.25 },
        { id: 'p4', element: 'C', x2d: 410, y2d: 136, x3d: 6.94, y3d: 0.45, z3d: 0.0 },
        { id: 'p5', element: 'C', x2d: 410, y2d: 180, x3d: 6.94, y3d: -0.95, z3d: -0.25 },
        { id: 'p6', element: 'C', x2d: 372, y2d: 202, x3d: 5.73, y3d: -1.65, z3d: -0.25 },
        { id: 's2', element: '*', x2d: 448, y2d: 114, x3d: 8.15, y3d: 1.15, z3d: 0.0 },
      ]),
      bonds: [
        { id: 'b0', from: 's1', to: 'o1', order: 1 },
        { id: 'b1', from: 'o1', to: 'c0', order: 1 },
        { id: 'b2', from: 'c0', to: 'o0', order: 2 },
        { id: 'b3', from: 'c0', to: 'o2', order: 1 },
        { id: 'b4', from: 'o2', to: 'r1', order: 1 },
        { id: 'b5', from: 'r1', to: 'r2', order: 2 },
        { id: 'b6', from: 'r2', to: 'r3', order: 1 },
        { id: 'b7', from: 'r3', to: 'r4', order: 2 },
        { id: 'b8', from: 'r4', to: 'r5', order: 1 },
        { id: 'b9', from: 'r5', to: 'r6', order: 2 },
        { id: 'b10', from: 'r6', to: 'r1', order: 1 },
        { id: 'b11', from: 'r4', to: 'ci', order: 1 },
        { id: 'b12', from: 'ci', to: 'm1', order: 1 },
        { id: 'b13', from: 'ci', to: 'm2', order: 1 },
        { id: 'b14', from: 'ci', to: 'p1', order: 1 },
        { id: 'b15', from: 'p1', to: 'p2', order: 2 },
        { id: 'b16', from: 'p2', to: 'p3', order: 1 },
        { id: 'b17', from: 'p3', to: 'p4', order: 2 },
        { id: 'b18', from: 'p4', to: 'p5', order: 1 },
        { id: 'b19', from: 'p5', to: 'p6', order: 2 },
        { id: 'b20', from: 'p6', to: 'p1', order: 1 },
        { id: 'b21', from: 'p4', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2968, amplitude: 0.34, fwhm: 26, eta: 0.65 }, // CH3 stretch
        { center: 1770, amplitude: 0.92, fwhm: 22, eta: 0.76 }, // Carbonate C=O
        { center: 1504, amplitude: 0.80, fwhm: 16, eta: 0.78 }, // Para-phenyl C=C
        { center: 1220, amplitude: 0.96, fwhm: 24, eta: 0.76 }, // Carbonate O-C-O asym
        { center: 1190, amplitude: 0.94, fwhm: 22, eta: 0.76 }, // Carbonate C-O
        { center: 1160, amplitude: 0.88, fwhm: 22, eta: 0.76 }, // Carbonate C-O
        { center: 1080, amplitude: 0.56, fwhm: 18, eta: 0.74 },
        { center: 1014, amplitude: 0.72, fwhm: 16, eta: 0.76 }, // Para-ring in-plane
        { center: 829, amplitude: 0.76, fwhm: 18, eta: 0.76 }, // Para-substituted Ar-H oop
      ],
      708
    ),
  },
  {
    id: 'polymer-ptfe',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP-E 聚四氟乙烯标准库',
    formula: '[C₂F₄]ₙ',
    molecularWeight: 100.02,
    state: '全氟化高结晶薄膜 (PTFE · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚四氟乙烯（PTFE / 特氟龙）：3000 cm⁻¹ 附近无 C-H 吸收，指纹区以 1205 / 1150 cm⁻¹ 极强 CF₂ 反对称与对称伸缩双峰及 638 / 554 / 503 cm⁻¹ 摇摆弯曲为绝对标志。',
    graph: {
      id: 'polymer-ptfe',
      name: '聚四氟乙烯 (PTFE)',
      englishName: 'Polytetrafluoroethylene (PTFE)',
      cas: '9002-84-0',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 140, y2d: 154, x3d: -2.2, y3d: -0.2, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 210, y2d: 136, x3d: -0.75, y3d: 0.3, z3d: 0.1 },
        { id: 'f1', element: 'F', x2d: 194, y2d: 84, x3d: -0.8, y3d: 1.45, z3d: 0.75 },
        { id: 'f2', element: 'F', x2d: 234, y2d: 88, x3d: -0.8, y3d: 1.1, z3d: -0.95 },
        { id: 'c2', element: 'C', x2d: 280, y2d: 162, x3d: 0.75, y3d: -0.3, z3d: -0.1 },
        { id: 'f3', element: 'F', x2d: 262, y2d: 214, x3d: 0.8, y3d: -1.45, z3d: -0.75 },
        { id: 'f4', element: 'F', x2d: 304, y2d: 210, x3d: 0.8, y3d: -1.1, z3d: 0.95 },
        { id: 's2', element: '*', x2d: 352, y2d: 142, x3d: 2.2, y3d: 0.2, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'f1', order: 1 },
        { id: 'b2', from: 'c1', to: 'f2', order: 1 },
        { id: 'b3', from: 'c1', to: 'c2', order: 1 },
        { id: 'b4', from: 'c2', to: 'f3', order: 1 },
        { id: 'b5', from: 'c2', to: 'f4', order: 1 },
        { id: 'b6', from: 'c2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 1205, amplitude: 0.98, fwhm: 28, eta: 0.74 }, // CF2 asym stretch
        { center: 1150, amplitude: 0.94, fwhm: 26, eta: 0.74 }, // CF2 sym stretch
        { center: 638, amplitude: 0.44, fwhm: 18, eta: 0.76 }, // CF2 wagging (helix)
        { center: 554, amplitude: 0.40, fwhm: 20, eta: 0.74 }, // CF2 deformation
        { center: 503, amplitude: 0.56, fwhm: 22, eta: 0.76 }, // CF2 rocking
      ],
      709
    ),
  },
  {
    id: 'polymer-pla',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP 聚乳酸生物基高分子库',
    formula: '[C₃H₄O₂]ₙ',
    molecularWeight: 72.06,
    state: '生物可降解聚酯薄膜 (PLA · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚乳酸（PLA）脂肪族聚酯：1748 cm⁻¹ 强脂肪族酯羰基伸缩、1452/1382 cm⁻¹ 甲基弯曲、1180/1084 cm⁻¹ 酯键 C-O-C 强双峰与 868/756 cm⁻¹ 无定形/结晶相特征峰。',
    graph: {
      id: 'polymer-pla',
      name: '聚乳酸 (PLA)',
      englishName: 'Polylactic Acid (PLA)',
      cas: '26100-51-6',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 112, y2d: 158, x3d: -3.0, y3d: -0.2, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 174, y2d: 136, x3d: -1.65, y3d: 0.3, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 238, y2d: 158, x3d: -0.25, y3d: -0.2, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 238, y2d: 216, x3d: -0.15, y3d: -1.7, z3d: 0.35 },
        { id: 'c3', element: 'C', x2d: 302, y2d: 136, x3d: 1.15, y3d: 0.35, z3d: 0.0 },
        { id: 'o2', element: 'O', x2d: 302, y2d: 82, x3d: 1.15, y3d: 1.58, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 368, y2d: 158, x3d: 2.55, y3d: -0.2, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'o1', order: 1 },
        { id: 'b1', from: 'o1', to: 'c1', order: 1 },
        { id: 'b2', from: 'c1', to: 'c2', order: 1 },
        { id: 'b3', from: 'c1', to: 'c3', order: 1 },
        { id: 'b4', from: 'c3', to: 'o2', order: 2 },
        { id: 'b5', from: 'c3', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2995, amplitude: 0.28, fwhm: 24, eta: 0.65 }, // CH3 asym
        { center: 2945, amplitude: 0.22, fwhm: 24, eta: 0.65 }, // CH3 sym
        { center: 1748, amplitude: 0.96, fwhm: 22, eta: 0.76 }, // Aliphatic ester C=O
        { center: 1452, amplitude: 0.44, fwhm: 18, eta: 0.72 }, // CH3 asym bend
        { center: 1382, amplitude: 0.40, fwhm: 18, eta: 0.72 }, // CH3 sym bend
        { center: 1180, amplitude: 0.90, fwhm: 24, eta: 0.76 }, // C-O-C asym stretch
        { center: 1128, amplitude: 0.54, fwhm: 20, eta: 0.74 }, // CH3 rock
        { center: 1084, amplitude: 0.94, fwhm: 24, eta: 0.76 }, // C-O-C sym stretch
        { center: 1044, amplitude: 0.58, fwhm: 18, eta: 0.74 }, // C-CH3 stretch
        { center: 868, amplitude: 0.42, fwhm: 18, eta: 0.74 }, // Amorphous phase
        { center: 756, amplitude: 0.46, fwhm: 18, eta: 0.74 }, // Crystalline phase
      ],
      710
    ),
  },
  {
    id: 'polymer-pan',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP 聚丙烯腈纤维标准库',
    formula: '[C₃H₃N]ₙ',
    molecularWeight: 53.06,
    state: '腈纶纤维 / 碳纤维前驱体 (PAN · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚丙烯腈（PAN）：三键区 2243 cm⁻¹ 尖锐强氰基 C≡N 伸缩峰（完全避开干扰峰）配合 2938 cm⁻¹ CH₂ 伸缩与 1452 cm⁻¹ CH₂ 剪式弯曲。',
    graph: {
      id: 'polymer-pan',
      name: '聚丙烯腈 (PAN)',
      englishName: 'Polyacrylonitrile (PAN)',
      cas: '25014-41-9',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 144, y2d: 152, x3d: -2.2, y3d: -0.2, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 212, y2d: 128, x3d: -0.75, y3d: 0.35, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 280, y2d: 152, x3d: 0.75, y3d: -0.25, z3d: -0.1 },
        { id: 'c3', element: 'C', x2d: 280, y2d: 204, x3d: 0.85, y3d: -1.68, z3d: 0.2 },
        { id: 'n1', element: 'N', x2d: 280, y2d: 254, x3d: 0.92, y3d: -2.84, z3d: 0.35 },
        { id: 's2', element: '*', x2d: 348, y2d: 128, x3d: 2.2, y3d: 0.35, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'c3', order: 1 },
        { id: 'b3', from: 'c3', to: 'n1', order: 3 },
        { id: 'b4', from: 'c2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2938, amplitude: 0.62, fwhm: 26, eta: 0.68 }, // CH2 asym
        { center: 2870, amplitude: 0.34, fwhm: 24, eta: 0.68 }, // CH2 sym
        { center: 2243, amplitude: 0.94, fwhm: 14, eta: 0.80 }, // C≡N sharp stretch
        { center: 1452, amplitude: 0.84, fwhm: 20, eta: 0.74 }, // CH2 scissor
        { center: 1360, amplitude: 0.42, fwhm: 22, eta: 0.70 }, // CH bend
        { center: 1250, amplitude: 0.48, fwhm: 24, eta: 0.70 }, // CH2 wag
        { center: 1072, amplitude: 0.56, fwhm: 24, eta: 0.72 }, // C-CN / C-C stretch
      ],
      711
    ),
  },
  {
    id: 'polymer-pva',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP-E 聚乙烯醇标准库',
    formula: '[C₂H₄O]ₙ',
    molecularWeight: 44.05,
    state: '水溶性薄膜 (PVA · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚乙烯醇（PVA）：3310 cm⁻¹ 极宽分子间氢键 O-H 缔合带、2938/2908 cm⁻¹ 亚甲基伸缩、1420 cm⁻¹ CH₂/O-H 耦合弯曲及 1141（结晶敏感）/ 1090 cm⁻¹ 仲醇 C-O 强峰。',
    graph: {
      id: 'polymer-pva',
      name: '聚乙烯醇 (PVA)',
      englishName: 'Poly(vinyl alcohol) (PVA)',
      cas: '9002-89-5',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 144, y2d: 156, x3d: -2.2, y3d: -0.2, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 212, y2d: 132, x3d: -0.75, y3d: 0.35, z3d: 0.1 },
        { id: 'c2', element: 'C', x2d: 280, y2d: 156, x3d: 0.75, y3d: -0.25, z3d: -0.1 },
        { id: 'o1', element: 'O', x2d: 280, y2d: 216, x3d: 0.85, y3d: -1.65, z3d: 0.3 },
        { id: 's2', element: '*', x2d: 348, y2d: 132, x3d: 2.2, y3d: 0.35, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'c2', order: 1 },
        { id: 'b2', from: 'c2', to: 'o1', order: 1 },
        { id: 'b3', from: 'c2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3310, amplitude: 0.90, fwhm: 195, eta: 0.45 }, // Broad H-bonded O-H
        { center: 2938, amplitude: 0.56, fwhm: 26, eta: 0.65 }, // CH2 asym
        { center: 2908, amplitude: 0.48, fwhm: 24, eta: 0.65 }, // CH stretch
        { center: 1420, amplitude: 0.60, fwhm: 28, eta: 0.68 }, // CH2 / OH bend
        { center: 1326, amplitude: 0.48, fwhm: 22, eta: 0.70 }, // C-H + O-H bend
        { center: 1141, amplitude: 0.48, fwhm: 16, eta: 0.76 }, // Crystalline C-O-C/C-O
        { center: 1090, amplitude: 0.92, fwhm: 32, eta: 0.72 }, // Secondary alcohol C-O
        { center: 846, amplitude: 0.54, fwhm: 22, eta: 0.74 }, // C-C stretch
      ],
      712
    ),
  },
  {
    id: 'polymer-pom',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP-E 聚甲醛工程塑料库',
    formula: '[CH₂O]ₙ',
    molecularWeight: 30.03,
    state: '高结晶缩醛树脂 (POM · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚甲醛（POM / 赛钢）：无羰基而以 1090 / 895 cm⁻¹ 极强缩醛醚键 C-O-C 反对称与对称伸缩双峰、1236 cm⁻¹ CH₂ 扭摆和 630 cm⁻¹ 链弯曲为典型特征。',
    graph: {
      id: 'polymer-pom',
      name: '聚甲醛 / 赛钢 (POM)',
      englishName: 'Polyoxymethylene (POM)',
      cas: '9002-81-7',
      isPolymer: true,
      atoms: [
        { id: 's1', element: '*', x2d: 120, y2d: 158, x3d: -2.8, y3d: -0.25, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 184, y2d: 134, x3d: -1.4, y3d: 0.35, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 248, y2d: 158, x3d: 0.0, y3d: -0.25, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 312, y2d: 134, x3d: 1.4, y3d: 0.35, z3d: 0.0 },
        { id: 'o2', element: 'O', x2d: 376, y2d: 158, x3d: 2.8, y3d: -0.25, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 438, y2d: 134, x3d: 4.1, y3d: 0.3, z3d: 0.0 },
      ],
      bonds: [
        { id: 'b0', from: 's1', to: 'c1', order: 1 },
        { id: 'b1', from: 'c1', to: 'o1', order: 1 },
        { id: 'b2', from: 'o1', to: 'c2', order: 1 },
        { id: 'b3', from: 'c2', to: 'o2', order: 1 },
        { id: 'b4', from: 'o2', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 2978, amplitude: 0.36, fwhm: 26, eta: 0.68 }, // CH2 asym
        { center: 2922, amplitude: 0.44, fwhm: 26, eta: 0.68 }, // CH2 sym
        { center: 1470, amplitude: 0.30, fwhm: 20, eta: 0.72 }, // CH2 scissor
        { center: 1236, amplitude: 0.56, fwhm: 18, eta: 0.74 }, // CH2 twist/rock
        { center: 1090, amplitude: 0.96, fwhm: 26, eta: 0.76 }, // C-O-C asym stretch
        { center: 932, amplitude: 0.74, fwhm: 18, eta: 0.76 }, // C-O-C sym stretch
        { center: 895, amplitude: 0.94, fwhm: 22, eta: 0.78 }, // Acetal C-O-C skeletal
        { center: 630, amplitude: 0.62, fwhm: 18, eta: 0.76 }, // O-C-O bend
      ],
      713
    ),
  },
  {
    id: 'polymer-pu',
    category: 'polymer',
    dataSource: 'OpenSpecy / SLOPP-E 热塑性聚氨酯弹性体库',
    formula: '[C₉H₉NO₂]ₙ',
    molecularWeight: 163.17,
    state: '聚氨酯弹性体 (TPU · ATR-Diamond)',
    measurementMethod: 'ATR-FTIR · 4 cm⁻¹ · 32 scans',
    summary:
      '聚氨酯（PU / TPU）氨基甲酸酯重复单元：3325 cm⁻¹ 氢键 N-H、1728/1703 cm⁻¹ 游离与氢键氨酯羰基双峰、1530 cm⁻¹ 酰胺 II 与 1220/1075 cm⁻¹ C-O-C 伸缩。',
    graph: {
      id: 'polymer-pu',
      name: '聚氨酯 / 氨酯段 (PU/TPU)',
      englishName: 'Polyurethane Urethane Segment (PU)',
      cas: '9009-54-5',
      isPolymer: true,
      atoms: levelPolymerUnit([
        // Polyurethane urethane segment with clean 120° urethane/phenyl and ~112° zig-zag angles
        { id: 's1', element: '*', x2d: 36, y2d: 136, x3d: -4.85, y3d: 0.45, z3d: 0.0 },
        { id: 'n1', element: 'N', x2d: 74, y2d: 158, x3d: -3.62, y3d: -0.25, z3d: 0.0 },
        { id: 'c0', element: 'C', x2d: 112, y2d: 136, x3d: -2.4, y3d: 0.45, z3d: 0.0 },
        { id: 'o0', element: 'O', x2d: 112, y2d: 92, x3d: -2.4, y3d: 1.68, z3d: 0.0 },
        { id: 'o1', element: 'O', x2d: 150, y2d: 158, x3d: -1.18, y3d: -0.25, z3d: 0.0 },
        { id: 'c1', element: 'C', x2d: 188, y2d: 136, x3d: 0.08, y3d: 0.45, z3d: 0.0 },
        { id: 'c2', element: 'C', x2d: 226, y2d: 158, x3d: 1.35, y3d: -0.35, z3d: 0.0 },
        // Para-phenylene ring (regular 120° hexagon)
        { id: 'r1', element: 'C', x2d: 266, y2d: 136, x3d: 2.62, y3d: 0.4, z3d: 0.0 },
        { id: 'r2', element: 'C', x2d: 266, y2d: 92, x3d: 2.62, y3d: 1.8, z3d: 0.0 },
        { id: 'r3', element: 'C', x2d: 304, y2d: 70, x3d: 3.83, y3d: 2.5, z3d: 0.0 },
        { id: 'r4', element: 'C', x2d: 342, y2d: 92, x3d: 5.04, y3d: 1.8, z3d: 0.0 },
        { id: 'r5', element: 'C', x2d: 342, y2d: 136, x3d: 5.04, y3d: 0.4, z3d: 0.0 },
        { id: 'r6', element: 'C', x2d: 304, y2d: 158, x3d: 3.83, y3d: -0.3, z3d: 0.0 },
        { id: 's2', element: '*', x2d: 380, y2d: 70, x3d: 6.26, y3d: 2.5, z3d: 0.0 },
      ]),
      bonds: [
        { id: 'b0', from: 's1', to: 'n1', order: 1 },
        { id: 'b1', from: 'n1', to: 'c0', order: 1 },
        { id: 'b2', from: 'c0', to: 'o0', order: 2 },
        { id: 'b3', from: 'c0', to: 'o1', order: 1 },
        { id: 'b4', from: 'o1', to: 'c1', order: 1 },
        { id: 'b5', from: 'c1', to: 'c2', order: 1 },
        { id: 'b6', from: 'c2', to: 'r1', order: 1 },
        { id: 'b7', from: 'r1', to: 'r2', order: 2 },
        { id: 'b8', from: 'r2', to: 'r3', order: 1 },
        { id: 'b9', from: 'r3', to: 'r4', order: 2 },
        { id: 'b10', from: 'r4', to: 'r5', order: 1 },
        { id: 'b11', from: 'r5', to: 'r6', order: 2 },
        { id: 'b12', from: 'r6', to: 'r1', order: 1 },
        { id: 'b13', from: 'r4', to: 's2', order: 1 },
      ],
    },
    rawSpectrum: synthesizeExperimentalIR(
      [
        { center: 3325, amplitude: 0.62, fwhm: 48, eta: 0.60 }, // Urethane N-H stretch
        { center: 2936, amplitude: 0.52, fwhm: 28, eta: 0.66 }, // CH2 asym
        { center: 2860, amplitude: 0.38, fwhm: 26, eta: 0.66 }, // CH2 sym
        { center: 1728, amplitude: 0.86, fwhm: 20, eta: 0.74 }, // Free urethane C=O
        { center: 1703, amplitude: 0.92, fwhm: 22, eta: 0.74 }, // H-bonded urethane C=O
        { center: 1598, amplitude: 0.46, fwhm: 18, eta: 0.76 }, // Aromatic C=C
        { center: 1530, amplitude: 0.88, fwhm: 24, eta: 0.74 }, // Amide II (N-H + C-N)
        { center: 1220, amplitude: 0.86, fwhm: 26, eta: 0.74 }, // C-O-C / C-N
        { center: 1075, amplitude: 0.80, fwhm: 28, eta: 0.72 }, // Ether C-O-C
        { center: 816, amplitude: 0.42, fwhm: 18, eta: 0.76 }, // Para Ar-H oop
      ],
      714
    ),
  },
];
