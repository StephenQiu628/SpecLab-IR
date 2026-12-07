export type ElementSymbol = 'C' | 'H' | 'O' | 'N' | 'S' | 'Cl' | 'F' | 'Br' | 'P' | '*';

export type BondOrder = 1 | 2 | 3 | 1.5;

export interface AtomNode {
  id: string;
  element: ElementSymbol;
  /** 2D editor coordinates (px in 520x320 coordinate space) */
  x2d: number;
  y2d: number;
  /** Optional 3D Angstrom coordinates */
  x3d?: number;
  y3d?: number;
  z3d?: number;
  /** Whether atom was auto-generated as explicit H for 3D display */
  implicitH?: boolean;
}

export interface BondEdge {
  id: string;
  from: string;
  to: string;
  order: BondOrder;
}

export interface MolecularGraph {
  id: string;
  name: string;
  englishName: string;
  cas?: string;
  isPolymer?: boolean;
  atoms: AtomNode[];
  bonds: BondEdge[];
}

export type VibrationModeType =
  | 'stretch_sym'
  | 'stretch_asym'
  | 'bend_scissor'
  | 'bend_rock'
  | 'bend_wag'
  | 'bend_oop'
  | 'ring_breath';

export interface SpectrumPoint {
  wavenumber: number; // cm^-1, 4000 -> 400
  value: number; // Absorbance (raw) or transformed value
}

export interface DetectedPeak {
  id: string;
  wavenumber: number;
  intensity: number; // In current display units
  absorbance: number; // Always absorbance for chemistry scoring
  fwhm: number;
  prominence: number;
  label?: string;
  isManual?: boolean;
}

export interface VibrationalAssignment {
  id: string;
  wavenumber: number; // Experimental peak or queried wavenumber
  predictedWavenumber: number;
  rangeMin: number;
  rangeMax: number;
  groupName: string;
  vibrationLabel: string;
  modeType: VibrationModeType;
  confidence: number; // 0-100
  deltaCm1: number;
  intensityClass: 'vs' | 's' | 'm' | 'w' | 'br';
  atomIds: string[];
  bondIds: string[];
  description: string;
  source: 'rule' | 'ai';
  sourceRef?: string;
}

export interface PredictedBand {
  id: string;
  center: number;
  rangeMin: number;
  rangeMax: number;
  intensity: number; // 0.05 - 1.0
  fwhm: number;
  eta: number; // Lorentzian mixing (0=Gaussian, 1=Lorentzian)
  groupName: string;
  vibrationLabel: string;
  modeType: VibrationModeType;
  intensityClass: 'vs' | 's' | 'm' | 'w' | 'br';
  atomIds: string[];
  bondIds: string[];
  description: string;
  sourceRef: string;
}

export interface SpectralFitMetrics {
  hqi: number; // Hit Quality Index 0-100
  pearsonR: number; // -1 to 1
  functionalGroupMatch: number; // 0-100 (4000-1500 cm^-1)
  fingerprintMatch: number; // 0-100 (1500-400 cm^-1)
  matchedPeaksCount: number;
  totalPredictedCount: number;
}

export type DisplayMode = 'absorbance' | 'transmittance';
export type BaselineMethod = 'none' | 'linear' | 'rubberband' | 'als';
export type NormalizeMethod = 'none' | 'minmax' | 'vector' | 'peak' | 'area';
export type DerivativeOrder = 0 | 1 | 2;
export type SmoothWindow = 0 | 5 | 9 | 15;

export interface ProcessingPipeline {
  displayMode: DisplayMode;
  baselineMethod: BaselineMethod;
  smoothWindow: SmoothWindow;
  atrCorrection: boolean;
  co2Suppression: boolean;
  normalize: NormalizeMethod;
  /** Target wavenumber (cm^-1) when normalize === 'peak' (scaled so this peak = 1.0) */
  normPeakWn: number;
  /** Integration window [minWn, maxWn] (cm^-1) when normalize === 'area' (scaled so integral = 1.0) */
  normAreaRange: [number, number];
  derivative: DerivativeOrder;
}

export type PeakProfileType = 'voigt' | 'lorentzian' | 'gaussian';

export interface DeconvPeak {
  id: string;
  center: number;
  amplitude: number;
  fwhm: number;
  eta: number; // 0..1 Lorentzian fraction (used for voigt)
  profile: PeakProfileType;
  color: string;
  area?: number;
  areaPercent?: number;
}

export interface DeconvResult {
  peaks: DeconvPeak[];
  wavenumbers: number[];
  experimentalY: number[];
  compositeY: number[];
  subCurvesY: number[][];
  residualY: number[];
  rSquared: number;
  rmse: number;
  iterations: number;
}

export interface LibraryMatchCandidate {
  presetId: string;
  name: string;
  englishName: string;
  formula: string;
  hqi: number;
  fingerprintHqi: number;
  derivativeCorr: number;
  matchedBands: number;
}

export interface GroupVerificationCheck {
  groupName: string;
  expectedRange: string;
  matchedWavenumber: number | null;
  deltaCm1: number | null;
  status: 'verified' | 'shifted' | 'missing';
}

export interface AnomalyPeakReport {
  wavenumber: number;
  intensity: number;
  likelyCause: string;
  suggestion: string;
}

export interface FingerprintVerificationResult {
  verdict: 'MATCH' | 'PARTIAL' | 'MISMATCH';
  overallScore: number; // 0-100
  functionalGroupScore: number;
  fingerprintScore: number;
  derivativeScore: number;
  summary: string;
  structuralDiagnosis: string;
  groupChecks: GroupVerificationCheck[];
  autoAnnotations: VibrationalAssignment[];
  anomalyPeaks: AnomalyPeakReport[];
  libraryRanking: LibraryMatchCandidate[];
}

export interface MoleculePreset {
  id: string;
  category: 'small_molecule' | 'polymer';
  dataSource: string;
  graph: MolecularGraph;
  formula: string;
  molecularWeight: number;
  state: string;
  measurementMethod: string;
  summary: string;
  rawSpectrum: SpectrumPoint[]; // Raw absorbance 4000 -> 400 cm^-1
}

export type WorkspaceTab = 'assignment' | 'sketcher' | 'deconvolution' | 'fingerprint';
