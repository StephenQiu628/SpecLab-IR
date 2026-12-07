import type {
  AnomalyPeakReport,
  AtomNode,
  BondEdge,
  DetectedPeak,
  ElementSymbol,
  FingerprintVerificationResult,
  GroupVerificationCheck,
  LibraryMatchCandidate,
  MolecularGraph,
  MoleculePreset,
  PredictedBand,
  SpectralFitMetrics,
  SpectrumPoint,
  VibrationalAssignment,
} from '../types/spectroscopy';

const ATOMIC_MASS: Record<ElementSymbol, number> = {
  C: 12.011,
  H: 1.008,
  O: 15.999,
  N: 14.007,
  S: 32.06,
  Cl: 35.45,
  F: 18.998,
  Br: 79.904,
  P: 30.974,
  '*': 0,
};

const STANDARD_VALENCE: Record<ElementSymbol, number> = {
  C: 4,
  H: 1,
  O: 2,
  N: 3,
  S: 2,
  Cl: 1,
  F: 1,
  Br: 1,
  P: 3,
  '*': 1,
};

interface AdjacencyEntry {
  neighbor: AtomNode;
  bond: BondEdge;
}

function buildAdjacency(graph: MolecularGraph): Map<string, AdjacencyEntry[]> {
  const atomMap = new Map<string, AtomNode>();
  for (const a of graph.atoms) atomMap.set(a.id, a);
  const adj = new Map<string, AdjacencyEntry[]>();
  for (const a of graph.atoms) adj.set(a.id, []);
  for (const b of graph.bonds) {
    const a1 = atomMap.get(b.from);
    const a2 = atomMap.get(b.to);
    if (!a1 || !a2) continue;
    adj.get(a1.id)!.push({ neighbor: a2, bond: b });
    adj.get(a2.id)!.push({ neighbor: a1, bond: b });
  }
  return adj;
}

export function isPolymerGraph(graph: MolecularGraph): boolean {
  if (graph.isPolymer) return true;
  return graph.atoms.filter((a) => a.element === '*').length >= 1;
}

/**
 * Expand a single polymer repeat unit (*-M-*) into N seamlessly linked repeat units
 * (*-M-M-...-*) for 2D & 3D macromolecular visualization. Unit 0 retains original atom/bond IDs;
 * subsequent units prefix IDs with `u{k}_` so active vibrations can animate synchronously across all units.
 */
export function expandPolymerRepeatUnits(
  graph: MolecularGraph,
  repeatCount = 2
): MolecularGraph {
  if (repeatCount <= 1 || !isPolymerGraph(graph)) return graph;
  const stars = graph.atoms
    .filter((a) => a.element === '*')
    .sort((a, b) => a.x2d - b.x2d);
  if (stars.length < 2) return graph;

  const sLeft = stars[0];
  const sRight = stars[stars.length - 1];
  const leftBond = graph.bonds.find((b) => b.from === sLeft.id || b.to === sLeft.id);
  const rightBond = graph.bonds.find((b) => b.from === sRight.id || b.to === sRight.id);
  if (!leftBond || !rightBond) return graph;

  const leftAnchorId = leftBond.from === sLeft.id ? leftBond.to : leftBond.from;
  const rightAnchorId = rightBond.from === sRight.id ? rightBond.to : rightBond.from;
  const leftAnchor = graph.atoms.find((a) => a.id === leftAnchorId);
  const rightAnchor = graph.atoms.find((a) => a.id === rightAnchorId);
  if (!leftAnchor || !rightAnchor) return graph;

  const has3D = graph.atoms.every(
    (a) => typeof a.x3d === 'number' && typeof a.y3d === 'number' && typeof a.z3d === 'number'
  );

  // Detect whether odd repeat units require glide reflection across the chain axis
  // (e.g. odd-backbone polymers like PA6, PLA, PC, PU) to preserve ~120° zig-zag junction angles.
  const vStartX = leftAnchor.x2d - sLeft.x2d;
  const vStartY = leftAnchor.y2d - sLeft.y2d;
  const vStartLen = Math.hypot(vStartX, vStartY) || 1;
  const vEndX = sRight.x2d - rightAnchor.x2d;
  const vEndY = sRight.y2d - rightAnchor.y2d;
  const vEndLen = Math.hypot(vEndX, vEndY) || 1;
  const dotSame = (vStartX * vEndX + vStartY * vEndY) / (vStartLen * vEndLen);
  const dotFlip = (vStartX * vEndX - vStartY * vEndY) / (vStartLen * vEndLen);
  const useGlideFlip = dotFlip > dotSame + 0.12;

  const outAtoms: AtomNode[] = [];
  const outBonds: BondEdge[] = [];
  const mapId = (unitIdx: number, id: string) => (unitIdx === 0 ? id : `u${unitIdx + 1}_${id}`);

  let prevEndX2d = sRight.x2d;
  let prevEndY2d = sRight.y2d;
  let prevEndX3d = has3D ? sRight.x3d! : 0;
  let prevEndY3d = has3D ? sRight.y3d! : 0;
  let prevEndZ3d = has3D ? sRight.z3d! : 0;

  for (let u = 0; u < repeatCount; u++) {
    const flip = useGlideFlip && u % 2 === 1;

    // Transform helper: for flipped odd units, mirror Y in 2D and apply proper C2 rotation around X in 3D
    const transformLocal = (a: AtomNode) => {
      const lx2d = a.x2d;
      const ly2d = flip ? 2 * leftAnchor.y2d - a.y2d : a.y2d;
      const lx3d = has3D ? a.x3d! : 0;
      const ly3d = has3D ? (flip ? 2 * leftAnchor.y3d! - a.y3d! : a.y3d!) : 0;
      const lz3d = has3D ? (flip ? 2 * leftAnchor.z3d! - a.z3d! : a.z3d!) : 0;
      return { lx2d, ly2d, lx3d, ly3d, lz3d };
    };

    const anchorLocal = transformLocal(leftAnchor);
    const shiftX2d = u === 0 ? 0 : prevEndX2d - anchorLocal.lx2d;
    const shiftY2d = u === 0 ? 0 : prevEndY2d - anchorLocal.ly2d;
    const shiftX3d = u === 0 ? 0 : prevEndX3d - anchorLocal.lx3d;
    const shiftY3d = u === 0 ? 0 : prevEndY3d - anchorLocal.ly3d;
    const shiftZ3d = u === 0 ? 0 : prevEndZ3d - anchorLocal.lz3d;

    for (const a of graph.atoms) {
      if (u > 0 && a.id === sLeft.id) continue;
      if (u < repeatCount - 1 && a.id === sRight.id) continue;
      const loc = transformLocal(a);
      outAtoms.push({
        ...a,
        id: mapId(u, a.id),
        x2d: loc.lx2d + shiftX2d,
        y2d: loc.ly2d + shiftY2d,
        ...(has3D
          ? {
              x3d: loc.lx3d + shiftX3d,
              y3d: loc.ly3d + shiftY3d,
              z3d: loc.lz3d + shiftZ3d,
            }
          : {}),
      });
    }

    // Track this unit's transformed tail '*' so the next unit stitches seamlessly onto it
    const rightLocal = transformLocal(sRight);
    prevEndX2d = rightLocal.lx2d + shiftX2d;
    prevEndY2d = rightLocal.ly2d + shiftY2d;
    prevEndX3d = rightLocal.lx3d + shiftX3d;
    prevEndY3d = rightLocal.ly3d + shiftY3d;
    prevEndZ3d = rightLocal.lz3d + shiftZ3d;

    for (const b of graph.bonds) {
      const touchesLeft = b.from === sLeft.id || b.to === sLeft.id;
      const touchesRight = b.from === sRight.id || b.to === sRight.id;
      if (u > 0 && touchesLeft) continue;
      if (u < repeatCount - 1 && touchesRight) continue;
      outBonds.push({
        ...b,
        id: mapId(u, b.id),
        from: mapId(u, b.from),
        to: mapId(u, b.to),
      });
    }

    // Fuse unit u's rightAnchor to unit (u+1)'s leftAnchor with an inter-unit covalent bond
    if (u < repeatCount - 1) {
      outBonds.push({
        id: `poly-link-${u}`,
        from: mapId(u, rightAnchorId),
        to: mapId(u + 1, leftAnchorId),
        order: 1,
      });
    }
  }

  // Rigidly level the expanded polymer chain along +X in 3D (Unit 0 2D stays anchored for exact sketcher hit-testing)
  const firstStar = outAtoms.find((a) => a.id === sLeft.id);
  const lastStar = outAtoms.find((a) => a.id === mapId(repeatCount - 1, sRight.id));
  if (firstStar && lastStar && has3D && outAtoms.length > 2) {
    const axis3dX = lastStar.x3d! - firstStar.x3d!;
    const axis3dY = lastStar.y3d! - firstStar.y3d!;
    const angle3d = Math.atan2(axis3dY, axis3dX);
    if (Math.abs(angle3d) > 0.015) {
      let cx3d = 0;
      let cy3d = 0;
      for (const a of outAtoms) {
        cx3d += a.x3d!;
        cy3d += a.y3d!;
      }
      cx3d /= outAtoms.length;
      cy3d /= outAtoms.length;
      const c3 = Math.cos(-angle3d);
      const s3 = Math.sin(-angle3d);
      for (const a of outAtoms) {
        const rx = a.x3d! - cx3d;
        const ry = a.y3d! - cy3d;
        a.x3d = cx3d + rx * c3 - ry * s3;
        a.y3d = cy3d + rx * s3 + ry * c3;
      }
    }
  }

  return {
    ...graph,
    isPolymer: true,
    atoms: outAtoms,
    bonds: outBonds,
  };
}

export function getImplicitHCount(atom: AtomNode, neighbors: AdjacencyEntry[]): number {
  if (atom.element === 'H' || atom.element === '*') return 0;
  const bondOrderSum = neighbors.reduce((sum, e) => sum + e.bond.order, 0);
  const valence = STANDARD_VALENCE[atom.element] ?? 0;
  return Math.max(0, Math.round(valence - bondOrderSum));
}

/**
 * Compute exact molecular formula (Hill system, or polymer repeat-unit [Formula]n)
 * and molecular weight (or repeat-unit mass) including implicit hydrogens.
 */
export function computeFormulaAndMW(graph: MolecularGraph): {
  formula: string;
  molecularWeight: number;
  heavyAtomCount: number;
  totalAtomCount: number;
  isPolymer: boolean;
} {
  const adj = buildAdjacency(graph);
  const counts: Partial<Record<ElementSymbol, number>> = {};
  const polymer = isPolymerGraph(graph);

  for (const atom of graph.atoms) {
    if (atom.implicitH || atom.element === '*') continue;
    counts[atom.element] = (counts[atom.element] ?? 0) + 1;
    const impH = getImplicitHCount(atom, adj.get(atom.id) ?? []);
    if (impH > 0) {
      counts.H = (counts.H ?? 0) + impH;
    }
  }

  let mw = 0;
  let totalAtoms = 0;
  for (const [el, cnt] of Object.entries(counts) as Array<[ElementSymbol, number]>) {
    mw += (ATOMIC_MASS[el] ?? 0) * cnt;
    totalAtoms += cnt;
  }

  const order: ElementSymbol[] = ['C', 'H', 'Br', 'Cl', 'F', 'N', 'O', 'P', 'S'];
  const sub = (n: number) =>
    n === 1
      ? ''
      : String(n)
          .split('')
          .map((d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)] ?? d)
          .join('');

  const coreFormula = order
    .filter((el) => (counts[el] ?? 0) > 0)
    .map((el) => `${el}${sub(counts[el]!)}`)
    .join('');

  const heavyAtomCount = graph.atoms.filter(
    (a) => a.element !== 'H' && a.element !== '*' && !a.implicitH
  ).length;

  return {
    formula: coreFormula ? (polymer ? `[${coreFormula}]ₙ` : coreFormula) : '—',
    molecularWeight: Number(mw.toFixed(2)),
    heavyAtomCount,
    totalAtomCount: totalAtoms,
    isPolymer: polymer,
  };
}

function findSixMemberedRings(graph: MolecularGraph, adj: Map<string, AdjacencyEntry[]>): string[][] {
  const rings: string[][] = [];
  const seenKeys = new Set<string>();
  const heavyIds = graph.atoms
    .filter((a) => a.element !== 'H' && a.element !== '*')
    .map((a) => a.id);

  for (const start of heavyIds) {
    const dfs = (curr: string, path: string[]) => {
      const entries = adj.get(curr) ?? [];
      for (const { neighbor } of entries) {
        if (neighbor.element === 'H' || neighbor.element === '*') continue;
        if (neighbor.id === start && path.length === 6) {
          const key = [...path].sort().join('|');
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            rings.push([...path]);
          }
        } else if (path.length < 6 && !path.includes(neighbor.id)) {
          dfs(neighbor.id, [...path, neighbor.id]);
        }
      }
    };
    dfs(start, [start]);
  }
  return rings;
}

type HybridizationType = 'sp' | 'sp2' | 'sp3';

function findSmallRings(
  graph: MolecularGraph,
  adj: Map<string, AdjacencyEntry[]>,
  size: number
): string[][] {
  const rings: string[][] = [];
  const seenKeys = new Set<string>();
  const heavyIds = graph.atoms
    .filter((a) => a.element !== 'H' && a.element !== '*')
    .map((a) => a.id);

  for (const start of heavyIds) {
    const dfs = (curr: string, path: string[]) => {
      const entries = adj.get(curr) ?? [];
      for (const { neighbor } of entries) {
        if (neighbor.element === 'H' || neighbor.element === '*') continue;
        if (neighbor.id === start && path.length === size) {
          const key = [...path].sort().join('|');
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            rings.push([...path]);
          }
        } else if (path.length < size && !path.includes(neighbor.id)) {
          dfs(neighbor.id, [...path, neighbor.id]);
        }
      }
    };
    dfs(start, [start]);
  }
  return rings;
}

function getIdealBondLength(a: AtomNode, b: AtomNode, order: number, inAromatic: boolean): number {
  if (a.element === '*' || b.element === '*') return 1.42;
  if (order === 3) return 1.18;
  if (inAromatic) return 1.4;
  if (order === 2) {
    if (a.element === 'O' || b.element === 'O') return 1.23;
    if (a.element === 'N' || b.element === 'N') return 1.3;
    return 1.34;
  }
  const pair = [a.element, b.element].sort().join('-');
  if (pair === 'C-F') return 1.35;
  if (pair === 'C-Cl') return 1.77;
  if (pair === 'Br-C') return 1.94;
  if (pair === 'C-O') return 1.4;
  if (pair === 'C-N') return 1.43;
  if (pair === 'C-S') return 1.81;
  if (pair === 'N-O') return 1.36;
  return 1.52;
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  if (l < 1e-6) return [0, 1, 0];
  return [x / l, y / l, z / l];
}

function cross3(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function pickPerpendicular3(ux: number, uy: number, uz: number): [number, number, number] {
  const rx = Math.abs(uz) < 0.85 ? 0 : 1;
  const ry = 0;
  const rz = Math.abs(uz) < 0.85 ? 1 : 0;
  const [px, py, pz] = cross3(ux, uy, uz, rx, ry, rz);
  return normalize3(px, py, pz);
}

/**
 * Fast, deterministic VSEPR 3D geometry relaxer for heavy atoms.
 * Enforces chemically realistic bond angles (180° sp, 120° sp², 109.5° sp³, ~112° bent O/S,
 * 108° five-membered ring) and sp² planarity on both preset and user-drawn structures.
 */
function relaxHeavyAtoms3D(
  atoms: Array<AtomNode & { x3d: number; y3d: number; z3d: number }>,
  bonds: BondEdge[],
  adj: Map<string, AdjacencyEntry[]>,
  graph: MolecularGraph
): Map<string, HybridizationType> {
  const n = atoms.length;
  const idxById = new Map<string, number>();
  atoms.forEach((a, i) => idxById.set(a.id, i));

  // Identify 5- and 6-membered rings for aromatic / ring-angle awareness
  const sixRings = findSmallRings(graph, adj, 6);
  const fiveRings = findSmallRings(graph, adj, 5);
  const aromaticAtomSet = new Set<string>();
  const fiveRingAtomSet = new Set<string>();
  const ringPairFive = new Set<string>();

  for (const ring of sixRings) {
    let unsat = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const e = (adj.get(a) ?? []).find((x) => x.neighbor.id === b);
      if (e && e.bond.order >= 1.5) unsat++;
    }
    if (unsat >= 2) ring.forEach((id) => aromaticAtomSet.add(id));
  }
  for (const ring of fiveRings) {
    ring.forEach((id) => fiveRingAtomSet.add(id));
    for (let i = 0; i < ring.length; i++) {
      const prev = ring[(i + 4) % 5];
      const curr = ring[i];
      const next = ring[(i + 1) % 5];
      ringPairFive.add(`${curr}|${[prev, next].sort().join('|')}`);
    }
    let unsat = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const e = (adj.get(a) ?? []).find((x) => x.neighbor.id === b);
      if (e && e.bond.order >= 1.5) unsat++;
    }
    if (unsat >= 1) ring.forEach((id) => aromaticAtomSet.add(id));
  }

  // Detect carbonyl carbons so adjacent amide N & ester O get proper conjugated angles
  const carbonylCarbonSet = new Set<string>();
  for (const a of atoms) {
    if (a.element !== 'C') continue;
    const nbs = adj.get(a.id) ?? [];
    if (nbs.some((e) => e.neighbor.element === 'O' && e.bond.order === 2)) {
      carbonylCarbonSet.add(a.id);
    }
  }

  const hybMap = new Map<string, HybridizationType>();
  for (const a of atoms) {
    const nbs = adj.get(a.id) ?? [];
    const numDbl = nbs.filter((e) => e.bond.order === 2).length;
    const numTrp = nbs.filter((e) => e.bond.order === 3).length;
    if (numTrp > 0 || numDbl >= 2) {
      hybMap.set(a.id, 'sp');
    } else if (
      numDbl === 1 ||
      aromaticAtomSet.has(a.id) ||
      (a.element === 'N' &&
        nbs.some((e) => carbonylCarbonSet.has(e.neighbor.id) || aromaticAtomSet.has(e.neighbor.id)))
    ) {
      hybMap.set(a.id, 'sp2');
    } else {
      hybMap.set(a.id, 'sp3');
    }
  }

  if (n < 3) return hybMap;

  // Break planar Z=0 symmetry gently on tetrahedral sp3 centers with >=3 heavy neighbors (e.g. user-drawn 2D)
  for (let i = 0; i < n; i++) {
    const a = atoms[i];
    if (hybMap.get(a.id) !== 'sp3') continue;
    const nbs = adj.get(a.id) ?? [];
    if (nbs.length < 3) continue;
    const maxDz = nbs.reduce((m, e) => {
      const ni = idxById.get(e.neighbor.id);
      return ni !== undefined ? Math.max(m, Math.abs(atoms[ni].z3d - a.z3d)) : m;
    }, 0);
    if (maxDz < 0.08) {
      let toggle = 1;
      for (const e of nbs) {
        const ni = idxById.get(e.neighbor.id);
        if (ni === undefined) continue;
        if (aromaticAtomSet.has(e.neighbor.id) || e.neighbor.element === '*') continue;
        atoms[ni].z3d += toggle * 0.42;
        toggle = -toggle;
      }
    }
  }

  // Precompute bond specs & triplet specs for fast relaxation loop
  const bondSpecs: Array<{ i: number; j: number; ideal: number }> = [];
  const bondedPairSet = new Set<string>();
  const angle13PairSet = new Set<string>();
  for (const b of bonds) {
    const i = idxById.get(b.from);
    const j = idxById.get(b.to);
    if (i === undefined || j === undefined) continue;
    const inAr = aromaticAtomSet.has(b.from) && aromaticAtomSet.has(b.to);
    bondSpecs.push({
      i,
      j,
      ideal: getIdealBondLength(atoms[i], atoms[j], b.order, inAr),
    });
    bondedPairSet.add(i < j ? `${i}-${j}` : `${j}-${i}`);
  }

  const angleSpecs: Array<{ c: number; i: number; j: number; cosTarget: number; weight: number }> = [];
  const planarSp2Specs: Array<{ c: number; n0: number; n1: number; n2: number }> = [];

  for (let c = 0; c < n; c++) {
    const atom = atoms[c];
    const nbs = (adj.get(atom.id) ?? [])
      .map((e) => idxById.get(e.neighbor.id))
      .filter((idx): idx is number => idx !== undefined);
    if (nbs.length < 2) continue;

    const hyb = hybMap.get(atom.id) ?? 'sp3';
    const isConjO =
      atom.element === 'O' &&
      (adj.get(atom.id) ?? []).some(
        (e) => carbonylCarbonSet.has(e.neighbor.id) || aromaticAtomSet.has(e.neighbor.id)
      );

    if (hyb === 'sp2' && nbs.length === 3) {
      planarSp2Specs.push({ c, n0: nbs[0], n1: nbs[1], n2: nbs[2] });
    }

    for (let p = 0; p < nbs.length; p++) {
      for (let q = p + 1; q < nbs.length; q++) {
        const i = nbs[p];
        const j = nbs[q];
        angle13PairSet.add(i < j ? `${i}-${j}` : `${j}-${i}`);

        let targetDeg = 109.47;
        let weight = 0.22;
        if (hyb === 'sp') {
          targetDeg = 180;
          weight = 0.34;
        } else if (hyb === 'sp2') {
          const pairKey = `${atom.id}|${[atoms[i].id, atoms[j].id].sort().join('|')}`;
          if (ringPairFive.has(pairKey)) {
            targetDeg = 108;
            weight = 0.28;
          } else if (fiveRingAtomSet.has(atom.id)) {
            targetDeg = 126;
            weight = 0.24;
          } else {
            targetDeg = 120;
            weight = 0.28;
          }
        } else if (atom.element === 'O' || atom.element === 'S') {
          targetDeg = isConjO ? 115 : 110;
          weight = 0.24;
        } else {
          targetDeg = 109.47;
          weight = 0.22;
        }

        angleSpecs.push({
          c,
          i,
          j,
          cosTarget: Math.cos((targetDeg * Math.PI) / 180),
          weight,
        });
      }
    }
  }

  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  const fz = new Float64Array(n);

  const ITERATIONS = 56;
  for (let iter = 0; iter < ITERATIONS; iter++) {
    fx.fill(0);
    fy.fill(0);
    fz.fill(0);

    // 1. Bond-length harmonic springs
    for (const { i, j, ideal } of bondSpecs) {
      const dx = atoms[j].x3d - atoms[i].x3d;
      const dy = atoms[j].y3d - atoms[i].y3d;
      const dz = atoms[j].z3d - atoms[i].z3d;
      const dist = Math.hypot(dx, dy, dz) || 0.01;
      const pull = ((dist - ideal) / dist) * 0.28;
      fx[i] += dx * pull;
      fy[i] += dy * pull;
      fz[i] += dz * pull;
      fx[j] -= dx * pull;
      fy[j] -= dy * pull;
      fz[j] -= dz * pull;
    }

    // 2. VSEPR bond-angle springs
    for (const { c, i, j, cosTarget, weight } of angleSpecs) {
      const ux0 = atoms[i].x3d - atoms[c].x3d;
      const uy0 = atoms[i].y3d - atoms[c].y3d;
      const uz0 = atoms[i].z3d - atoms[c].z3d;
      const vx0 = atoms[j].x3d - atoms[c].x3d;
      const vy0 = atoms[j].y3d - atoms[c].y3d;
      const vz0 = atoms[j].z3d - atoms[c].z3d;
      const lu = Math.hypot(ux0, uy0, uz0) || 0.01;
      const lv = Math.hypot(vx0, vy0, vz0) || 0.01;
      const ux = ux0 / lu;
      const uy = uy0 / lu;
      const uz = uz0 / lu;
      const vx = vx0 / lv;
      const vy = vy0 / lv;
      const vz = vz0 / lv;

      const cosT = Math.max(-0.999, Math.min(0.999, ux * vx + uy * vy + uz * vz));
      const err = cosT - cosTarget; // >0 means angle too acute (push apart), <0 means too obtuse (pull together)
      if (Math.abs(err) < 0.002) continue;

      let dIx = ux * cosT - vx;
      let dIy = uy * cosT - vy;
      let dIz = uz * cosT - vz;
      let dJx = vx * cosT - ux;
      let dJy = vy * cosT - uy;
      let dJz = vz * cosT - uz;

      let lenI = Math.hypot(dIx, dIy, dIz);
      let lenJ = Math.hypot(dJx, dJy, dJz);

      // Escape exact 180° linear trap when target angle is bent (<170°)
      if (lenI < 0.02 && cosTarget > -0.98) {
        const [px, py, pz] = pickPerpendicular3(ux, uy, uz);
        dIx = px;
        dIy = py;
        dIz = pz;
        dJx = px;
        dJy = py;
        dJz = pz;
        lenI = 1;
        lenJ = 1;
      }

      if (lenI > 1e-4 && lenJ > 1e-4) {
        const mag = err * weight;
        const sIx = (dIx / lenI) * mag;
        const sIy = (dIy / lenI) * mag;
        const sIz = (dIz / lenI) * mag;
        const sJx = (dJx / lenJ) * mag;
        const sJy = (dJy / lenJ) * mag;
        const sJz = (dJz / lenJ) * mag;

        fx[i] += sIx;
        fy[i] += sIy;
        fz[i] += sIz;
        fx[j] += sJx;
        fy[j] += sJy;
        fz[j] += sJz;
        fx[c] -= (sIx + sJx) * 0.5;
        fy[c] -= (sIy + sJy) * 0.5;
        fz[c] -= (sIz + sJz) * 0.5;
      }
    }

    // 3. Planarity springs for trigonal planar sp2 centers (carbonyls, aromatic rings, amides)
    for (const { c, n0, n1, n2 } of planarSp2Specs) {
      const e1x = atoms[n1].x3d - atoms[n0].x3d;
      const e1y = atoms[n1].y3d - atoms[n0].y3d;
      const e1z = atoms[n1].z3d - atoms[n0].z3d;
      const e2x = atoms[n2].x3d - atoms[n0].x3d;
      const e2y = atoms[n2].y3d - atoms[n0].y3d;
      const e2z = atoms[n2].z3d - atoms[n0].z3d;
      const [nx, ny, nz] = cross3(e1x, e1y, e1z, e2x, e2y, e2z);
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-4) continue;
      const unx = nx / nLen;
      const uny = ny / nLen;
      const unz = nz / nLen;
      const h =
        (atoms[c].x3d - atoms[n0].x3d) * unx +
        (atoms[c].y3d - atoms[n0].y3d) * uny +
        (atoms[c].z3d - atoms[n0].z3d) * unz;
      const corr = h * 0.34;
      fx[c] -= unx * corr;
      fy[c] -= uny * corr;
      fz[c] -= unz * corr;
      const nbCorr = corr / 3;
      fx[n0] += unx * nbCorr;
      fy[n0] += uny * nbCorr;
      fz[n0] += unz * nbCorr;
      fx[n1] += unx * nbCorr;
      fy[n1] += uny * nbCorr;
      fz[n1] += unz * nbCorr;
      fx[n2] += unx * nbCorr;
      fy[n2] += uny * nbCorr;
      fz[n2] += unz * nbCorr;
    }

    // 4. Gentle short-range steric repulsion for non-bonded heavy pairs (<2.25 Å)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const key = `${i}-${j}`;
        if (bondedPairSet.has(key) || angle13PairSet.has(key)) continue;
        const dx = atoms[j].x3d - atoms[i].x3d;
        const dy = atoms[j].y3d - atoms[i].y3d;
        const dz = atoms[j].z3d - atoms[i].z3d;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq >= 2.25 * 2.25) continue;
        const dist = Math.sqrt(distSq) || 0.05;
        const push = ((2.25 - dist) / dist) * 0.06;
        fx[i] -= dx * push;
        fy[i] -= dy * push;
        fz[i] -= dz * push;
        fx[j] += dx * push;
        fy[j] += dy * push;
        fz[j] += dz * push;
      }
    }

    // Integrate with per-step displacement clamp for unconditional stability
    for (let i = 0; i < n; i++) {
      const step = Math.hypot(fx[i], fy[i], fz[i]);
      const scale = step > 0.16 ? 0.16 / step : 1;
      atoms[i].x3d += fx[i] * scale;
      atoms[i].y3d += fy[i] * scale;
      atoms[i].z3d += fz[i] * scale;
    }
  }

  // Re-center heavy atoms around origin
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const a of atoms) {
    cx += a.x3d;
    cy += a.y3d;
    cz += a.z3d;
  }
  cx /= n;
  cy /= n;
  cz /= n;
  for (const a of atoms) {
    a.x3d -= cx;
    a.y3d -= cy;
    a.z3d -= cz;
  }

  return hybMap;
}

/**
 * Generate full 3D ball-and-stick coordinates with VSEPR bond-angle relaxation and
 * exact tetrahedral / trigonal planar explicit hydrogen placement.
 * Preserves '*' polymer repeat-unit end-caps for clear 3D macromolecular chain visualization.
 */
export function buildFull3DMolecularGraph(graph: MolecularGraph): {
  atoms: Array<AtomNode & { x3d: number; y3d: number; z3d: number }>;
  bonds: BondEdge[];
} {
  if (graph.atoms.length === 0) return { atoms: [], bonds: [] };

  const hasAll3D = graph.atoms.every(
    (a) => typeof a.x3d === 'number' && typeof a.y3d === 'number' && typeof a.z3d === 'number'
  );

  const scale2d = 1.45 / 44;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const baseAtoms = graph.atoms.map((a) => {
    const x3d = hasAll3D ? a.x3d! : a.x2d * scale2d;
    const y3d = hasAll3D ? a.y3d! : -a.y2d * scale2d;
    const z3d = hasAll3D ? a.z3d! : 0;
    cx += x3d;
    cy += y3d;
    cz += z3d;
    return { ...a, x3d, y3d, z3d };
  });
  cx /= baseAtoms.length;
  cy /= baseAtoms.length;
  cz /= baseAtoms.length;

  const centeredAtoms = baseAtoms.map((a) => ({
    ...a,
    x3d: a.x3d - cx,
    y3d: a.y3d - cy,
    z3d: a.z3d - cz,
  }));

  const adj = buildAdjacency(graph);

  // Relax heavy-atom geometry so both presets and user-drawn 2D structures obey VSEPR angles
  const hybMap = relaxHeavyAtoms3D(centeredAtoms, graph.bonds, adj, graph);

  const atomMap = new Map(centeredAtoms.map((a) => [a.id, a]));
  const fullAtoms = [...centeredAtoms];
  const fullBonds = [...graph.bonds];

  const COS_TET_HALF = Math.cos((54.7356 * Math.PI) / 180); // 1 / sqrt(3) ≈ 0.57735
  const SIN_TET_HALF = Math.sin((54.7356 * Math.PI) / 180); // sqrt(2/3) ≈ 0.81650
  const COS_TET_CONE = 1 / 3; // cos(70.5288°) -> 109.4712° from neighbor bond
  const SIN_TET_CONE = Math.sqrt(8 / 9); // sin(70.5288°) ≈ 0.94281

  let hIdx = 0;
  for (const atom of centeredAtoms) {
    if (atom.element === '*') continue;
    const neighbors = adj.get(atom.id) ?? [];
    const impH = getImplicitHCount(atom, neighbors);
    if (impH <= 0) continue;

    const hyb = hybMap.get(atom.id) ?? 'sp3';
    const bondLen = atom.element === 'O' ? 0.97 : atom.element === 'N' ? 1.01 : 1.09;

    // Unit vectors pointing FROM atom TO each heavy neighbor
    const uVecs: Array<[number, number, number]> = [];
    for (const n of neighbors) {
      const nb = atomMap.get(n.neighbor.id);
      if (!nb) continue;
      uVecs.push(normalize3(nb.x3d - atom.x3d, nb.y3d - atom.y3d, nb.z3d - atom.z3d));
    }

    // Helper: pick a clean perpendicular reference aligned with neighbor's adjacent bond (for staggered conformation)
    const getStaggeredBasis = (u: [number, number, number]) => {
      let refVec: [number, number, number] | null = null;
      if (neighbors.length >= 1) {
        const nb = neighbors[0].neighbor;
        const nbPos = atomMap.get(nb.id);
        const nbNext = (adj.get(nb.id) ?? []).find((e) => e.neighbor.id !== atom.id);
        const nextPos = nbNext ? atomMap.get(nbNext.neighbor.id) : undefined;
        if (nbPos && nextPos) {
          const rx = nextPos.x3d - nbPos.x3d;
          const ry = nextPos.y3d - nbPos.y3d;
          const rz = nextPos.z3d - nbPos.z3d;
          const dot = rx * u[0] + ry * u[1] + rz * u[2];
          const px = rx - u[0] * dot;
          const py = ry - u[1] * dot;
          const pz = rz - u[2] * dot;
          if (Math.hypot(px, py, pz) > 0.08) {
            // Negate so first substituent lies anti-periplanar (trans/staggered) to neighbor's bond!
            refVec = normalize3(-px, -py, -pz);
          }
        }
      }
      const p1 = refVec ?? pickPerpendicular3(u[0], u[1], u[2]);
      const p2 = normalize3(...cross3(u[0], u[1], u[2], p1[0], p1[1], p1[2]));
      return { p1, p2 };
    };

    const addH = (dx: number, dy: number, dz: number) => {
      const [nx, ny, nz] = normalize3(dx, dy, dz);
      const hid = `impH-${atom.id}-${hIdx++}`;
      fullAtoms.push({
        id: hid,
        element: 'H',
        x2d: atom.x2d,
        y2d: atom.y2d,
        x3d: atom.x3d + nx * bondLen,
        y3d: atom.y3d + ny * bondLen,
        z3d: atom.z3d + nz * bondLen,
        implicitH: true,
      });
      fullBonds.push({
        id: `impB-${atom.id}-${hid}`,
        from: atom.id,
        to: hid,
        order: 1,
      });
    };

    if (impH === 1) {
      if (uVecs.length >= 3) {
        // sp3 -CH- (3 heavy neighbors): exact 4th tetrahedral apex
        const sx = -(uVecs[0][0] + uVecs[1][0] + uVecs[2][0]);
        const sy = -(uVecs[0][1] + uVecs[1][1] + uVecs[2][1]);
        const sz = -(uVecs[0][2] + uVecs[1][2] + uVecs[2][2]);
        if (Math.hypot(sx, sy, sz) > 0.08) {
          addH(sx, sy, sz);
        } else {
          const nrm = cross3(
            uVecs[1][0] - uVecs[0][0],
            uVecs[1][1] - uVecs[0][1],
            uVecs[1][2] - uVecs[0][2],
            uVecs[2][0] - uVecs[0][0],
            uVecs[2][1] - uVecs[0][1],
            uVecs[2][2] - uVecs[0][2]
          );
          addH(nrm[0], nrm[1], nrm[2]);
        }
      } else if (uVecs.length === 2) {
        // Outward bisector of the two heavy bonds
        let bx = -(uVecs[0][0] + uVecs[1][0]);
        let by = -(uVecs[0][1] + uVecs[1][1]);
        let bz = -(uVecs[0][2] + uVecs[1][2]);
        if (Math.hypot(bx, by, bz) < 0.08) {
          const p = pickPerpendicular3(uVecs[0][0], uVecs[0][1], uVecs[0][2]);
          bx = p[0];
          by = p[1];
          bz = p[2];
        } else {
          [bx, by, bz] = normalize3(bx, by, bz);
        }

        if (hyb === 'sp2') {
          // Exact 120° trigonal planar (=CH-, amide -NH-, aldehyde -CHO)
          addH(bx, by, bz);
        } else {
          // Pyramidal sp3 -NH- (~109.5°)
          const [nx, ny, nz] = normalize3(
            ...cross3(
              uVecs[0][0],
              uVecs[0][1],
              uVecs[0][2],
              uVecs[1][0],
              uVecs[1][1],
              uVecs[1][2]
            )
          );
          addH(bx * 0.85 + nx * 0.52, by * 0.85 + ny * 0.52, bz * 0.85 + nz * 0.52);
        }
      } else if (uVecs.length === 1) {
        const u = uVecs[0];
        if (hyb === 'sp') {
          // Linear 180° terminal alkyne ≡C-H
          addH(-u[0], -u[1], -u[2]);
        } else {
          // Bent 109.5° -OH / -SH staggered anti to adjacent bond
          const { p1 } = getStaggeredBasis(u);
          addH(
            -u[0] * COS_TET_CONE + p1[0] * SIN_TET_CONE,
            -u[1] * COS_TET_CONE + p1[1] * SIN_TET_CONE,
            -u[2] * COS_TET_CONE + p1[2] * SIN_TET_CONE
          );
        }
      } else {
        addH(0, 1, 0);
      }
    } else if (impH === 2) {
      if (uVecs.length === 2) {
        // Exact tetrahedral -CH2- (109.47° between H1, H2, and both backbone bonds!)
        let bx = -(uVecs[0][0] + uVecs[1][0]);
        let by = -(uVecs[0][1] + uVecs[1][1]);
        let bz = -(uVecs[0][2] + uVecs[1][2]);
        const cVec = cross3(
          uVecs[0][0],
          uVecs[0][1],
          uVecs[0][2],
          uVecs[1][0],
          uVecs[1][1],
          uVecs[1][2]
        );
        let nx = cVec[0];
        let ny = cVec[1];
        let nz = cVec[2];

        if (Math.hypot(bx, by, bz) < 0.08 || Math.hypot(nx, ny, nz) < 0.05) {
          const p1 = pickPerpendicular3(uVecs[0][0], uVecs[0][1], uVecs[0][2]);
          const p2 = normalize3(
            ...cross3(uVecs[0][0], uVecs[0][1], uVecs[0][2], p1[0], p1[1], p1[2])
          );
          bx = p1[0];
          by = p1[1];
          bz = p1[2];
          nx = p2[0];
          ny = p2[1];
          nz = p2[2];
        } else {
          [bx, by, bz] = normalize3(bx, by, bz);
          [nx, ny, nz] = normalize3(nx, ny, nz);
        }

        addH(
          bx * COS_TET_HALF + nx * SIN_TET_HALF,
          by * COS_TET_HALF + ny * SIN_TET_HALF,
          bz * COS_TET_HALF + nz * SIN_TET_HALF
        );
        addH(
          bx * COS_TET_HALF - nx * SIN_TET_HALF,
          by * COS_TET_HALF - ny * SIN_TET_HALF,
          bz * COS_TET_HALF - nz * SIN_TET_HALF
        );
      } else if (uVecs.length === 1) {
        const u = uVecs[0];
        const { p1, p2 } = getStaggeredBasis(u);
        if (hyb === 'sp2') {
          // Exact 120° planar =CH2 or conjugated -NH2
          const c120 = 0.5;
          const s120 = Math.sqrt(3) / 2;
          addH(-u[0] * c120 + p1[0] * s120, -u[1] * c120 + p1[1] * s120, -u[2] * c120 + p1[2] * s120);
          addH(-u[0] * c120 - p1[0] * s120, -u[1] * c120 - p1[1] * s120, -u[2] * c120 - p1[2] * s120);
        } else {
          // Pyramidal sp3 -NH2 (109.5° to C-N bond, 107° H-N-H)
          for (const angle of [Math.PI / 3, -Math.PI / 3]) {
            const c = Math.cos(angle);
            const s = Math.sin(angle);
            addH(
              -u[0] * COS_TET_CONE + (p1[0] * c + p2[0] * s) * SIN_TET_CONE,
              -u[1] * COS_TET_CONE + (p1[1] * c + p2[1] * s) * SIN_TET_CONE,
              -u[2] * COS_TET_CONE + (p1[2] * c + p2[2] * s) * SIN_TET_CONE
            );
          }
        }
      } else {
        // Free H2O-like bent 104.5°
        addH(0.79, 0.61, 0);
        addH(-0.79, 0.61, 0);
      }
    } else if (impH === 3) {
      const u = uVecs[0] ?? ([0, -1, 0] as [number, number, number]);
      const { p1, p2 } = getStaggeredBasis(u);
      // Exact 109.47° staggered tetrahedral -CH3
      for (let k = 0; k < 3; k++) {
        const theta = (k * 2 * Math.PI) / 3;
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        addH(
          -u[0] * COS_TET_CONE + (p1[0] * c + p2[0] * s) * SIN_TET_CONE,
          -u[1] * COS_TET_CONE + (p1[1] * c + p2[1] * s) * SIN_TET_CONE,
          -u[2] * COS_TET_CONE + (p1[2] * c + p2[2] * s) * SIN_TET_CONE
        );
      }
    } else if (impH === 4) {
      addH(1, 1, 1);
      addH(1, -1, -1);
      addH(-1, 1, -1);
      addH(-1, -1, 1);
    }
  }

  return { atoms: fullAtoms, bonds: fullBonds };
}

/**
 * Predict physically grounded IR vibrational bands from any small-molecule or polymer repeat-unit graph.
 * Incorporates Socrates / Silverstein / OpenSpecy / Bower & Maddams polymer spectroscopy rules.
 */
export function predictBandsFromGraph(graph: MolecularGraph): {
  functionalGroups: string[];
  bands: PredictedBand[];
} {
  const adj = buildAdjacency(graph);
  const full3D = buildFull3DMolecularGraph(graph);
  const fullAdj = buildAdjacency({ ...graph, atoms: full3D.atoms, bonds: full3D.bonds });
  const polymer = isPolymerGraph(graph);

  const bands: PredictedBand[] = [];
  const groups = new Set<string>();
  const usedCarbonylIds = new Set<string>();

  if (polymer) {
    groups.add('高分子重复单元 (-[...]-ₙ)');
  }

  const helperFindAttachedH = (atomId: string) =>
    (fullAdj.get(atomId) ?? []).filter((e) => e.neighbor.element === 'H');

  // 1. Aromatic 6-membered ring detection
  const sixRings = findSixMemberedRings(graph, adj);
  const aromaticRingAtomSet = new Set<string>();

  for (const ringIds of sixRings) {
    let unsatBonds = 0;
    const ringBondIds: string[] = [];
    for (let i = 0; i < ringIds.length; i++) {
      const a = ringIds[i];
      const b = ringIds[(i + 1) % ringIds.length];
      const entry = (adj.get(a) ?? []).find((e) => e.neighbor.id === b);
      if (entry) {
        ringBondIds.push(entry.bond.id);
        if (entry.bond.order >= 1.5) unsatBonds++;
      }
    }
    if (unsatBonds < 3) continue;

    ringIds.forEach((id) => aromaticRingAtomSet.add(id));
    groups.add('苯环 (Aromatic Ring)');

    const ringHIds: string[] = [];
    const ringHBonds: string[] = [];
    const substitutedIndices: number[] = [];

    ringIds.forEach((id, idx) => {
      const extHeavy = (adj.get(id) ?? []).filter(
        (e) => e.neighbor.element !== 'H' && !ringIds.includes(e.neighbor.id)
      );
      if (extHeavy.length > 0) substitutedIndices.push(idx);
      for (const h of helperFindAttachedH(id)) {
        ringHIds.push(h.neighbor.id);
        ringHBonds.push(h.bond.id);
      }
    });

    if (ringHIds.length > 0) {
      bands.push({
        id: `band-arch-${ringIds[0]}`,
        center: polymer ? 3028 : 3062,
        rangeMin: 3005,
        rangeMax: 3105,
        intensity: polymer ? 0.42 : 0.24,
        fwhm: 26,
        eta: 0.65,
        groupName: '芳环 =C-H',
        vibrationLabel: 'ν(=C-H) 芳环碳氢伸缩振动',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [...ringIds.slice(0, 4), ...ringHIds],
        bondIds: ringHBonds,
        description: 'sp² 杂化芳环碳氢伸缩，位于 3000 cm⁻¹ 左侧，可清晰区分芳环与饱和主链。',
        sourceRef: polymer ? 'OpenSpecy / Socrates Ch.8' : 'NIST / Silverstein',
      });
    }

    bands.push(
      {
        id: `band-arcc1-${ringIds[0]}`,
        center: 1602,
        rangeMin: 1580,
        rangeMax: 1625,
        intensity: 0.56,
        fwhm: 20,
        eta: 0.72,
        groupName: '苯环骨架 C=C',
        vibrationLabel: 'ν(C=C) 芳环骨架伸缩振动 (8a/8b)',
        modeType: 'ring_breath',
        intensityClass: 'm',
        atomIds: ringIds,
        bondIds: ringBondIds,
        description: '共轭芳环双键骨架呼吸伸缩，受环上取代基电子效应调制。',
        sourceRef: 'Socrates Ch.8 / NIST',
      },
      {
        id: `band-arcc2-${ringIds[0]}`,
        center: 1492,
        rangeMin: 1455,
        rangeMax: 1520,
        intensity: 0.52,
        fwhm: 22,
        eta: 0.72,
        groupName: '苯环骨架 C=C',
        vibrationLabel: 'ν(C=C) 芳环半圆骨架伸缩 (19a)',
        modeType: 'ring_breath',
        intensityClass: 'm',
        atomIds: ringIds,
        bondIds: ringBondIds,
        description: '特征芳环骨架振动，与 1600 cm⁻¹ 成对出现，验证苯环骨架存在。',
        sourceRef: 'Socrates Ch.8 / NIST',
      }
    );

    if (substitutedIndices.length === 1) {
      groups.add('单取代苯环 (Monosubstituted Ar)');
      bands.push(
        {
          id: `band-aroop1-${ringIds[0]}`,
          center: 755,
          rangeMin: 730,
          rangeMax: 775,
          intensity: 0.72,
          fwhm: 22,
          eta: 0.75,
          groupName: '单取代苯环 C-H',
          vibrationLabel: 'γ(C-H) 单取代苯环面外弯曲',
          modeType: 'bend_oop',
          intensityClass: 's',
          atomIds: [...ringIds, ...ringHIds],
          bondIds: [...ringBondIds, ...ringHBonds],
          description: '5 个相邻芳氢同相面外摆动，与 700 cm⁻¹ 共同构成单取代苯（如聚苯乙烯、苯甲酸）特征双峰。',
          sourceRef: polymer ? 'OpenSpecy (PS) / Socrates' : 'NIST / SDBS',
        },
        {
          id: `band-aroop2-${ringIds[0]}`,
          center: 699,
          rangeMin: 682,
          rangeMax: 716,
          intensity: 0.85,
          fwhm: 20,
          eta: 0.78,
          groupName: '单取代苯环骨架',
          vibrationLabel: 'Φ(C-C) 单取代苯环面外变形',
          modeType: 'bend_oop',
          intensityClass: 'vs',
          atomIds: ringIds,
          bondIds: ringBondIds,
          description: '单取代芳环特征 700 cm⁻¹ 极强吸收峰，指纹区判据最明确。',
          sourceRef: polymer ? 'OpenSpecy (PS) / Socrates' : 'NIST / SDBS',
        }
      );
    } else if (substitutedIndices.length === 2) {
      const diff = Math.abs(substitutedIndices[1] - substitutedIndices[0]);
      const dist = Math.min(diff, 6 - diff);
      if (dist === 1) {
        groups.add('邻二取代苯环 (ortho-Ar)');
        bands.push({
          id: `band-aroop-ortho-${ringIds[0]}`,
          center: 755,
          rangeMin: 735,
          rangeMax: 775,
          intensity: 0.74,
          fwhm: 22,
          eta: 0.75,
          groupName: '邻二取代苯环 C-H',
          vibrationLabel: 'γ(C-H) 邻二取代四相邻芳氢面外弯曲',
          modeType: 'bend_oop',
          intensityClass: 's',
          atomIds: [...ringIds, ...ringHIds],
          bondIds: [...ringBondIds, ...ringHBonds],
          description: '邻位二取代苯环 4 个相邻 C-H 键同相面外弯曲振动（750±20 cm⁻¹）。',
          sourceRef: 'NIST / Socrates Ch.8',
        });
      } else if (dist === 3) {
        groups.add('对二取代苯环 (para-Ar)');
        const hasParaCarbonyl = ringIds.some((rid) =>
          (adj.get(rid) ?? []).some(
            (e) =>
              e.neighbor.element === 'C' &&
              !ringIds.includes(e.neighbor.id) &&
              (adj.get(e.neighbor.id) ?? []).some(
                (ce) => ce.neighbor.element === 'O' && ce.bond.order === 2
              )
          )
        );
        if (hasParaCarbonyl) {
          // PET-type terephthaloyl para-disubstituted ring bands
          bands.push(
            {
              id: `band-aroop-para-pet1-${ringIds[0]}`,
              center: 872,
              rangeMin: 855,
              rangeMax: 890,
              intensity: 0.56,
              fwhm: 18,
              eta: 0.75,
              groupName: '对苯二甲酰环 C-H',
              vibrationLabel: 'γ(C-H) 对苯二甲酰芳环面外摇摆',
              modeType: 'bend_oop',
              intensityClass: 'm',
              atomIds: [...ringIds, ...ringHIds],
              bondIds: [...ringBondIds, ...ringHBonds],
              description: '受对位双吸电子羰基影响，对二取代芳环 γ(C-H) 蓝移至 ~872 cm⁻¹（PET 特征峰）。',
              sourceRef: 'OpenSpecy (PET) / Bower & Maddams',
            },
            {
              id: `band-aroop-para-pet2-${ringIds[0]}`,
              center: 724,
              rangeMin: 710,
              rangeMax: 740,
              intensity: 0.88,
              fwhm: 18,
              eta: 0.78,
              groupName: '对苯二甲酰环/C=O 耦合',
              vibrationLabel: 'γ(C=O) + Φ(Ar) 极性酯环面外弯曲',
              modeType: 'bend_oop',
              intensityClass: 'vs',
              atomIds: [...ringIds, ...ringHIds],
              bondIds: ringBondIds,
              description: 'PET 等芳香聚酯在 ~723 cm⁻¹ 处的强锐利特征指纹峰。',
              sourceRef: 'OpenSpecy (PET) / Socrates Ch.22',
            }
          );
        } else {
          bands.push({
            id: `band-aroop-para-${ringIds[0]}`,
            center: 832,
            rangeMin: 805,
            rangeMax: 855,
            intensity: 0.76,
            fwhm: 20,
            eta: 0.75,
            groupName: '对二取代苯环 C-H',
            vibrationLabel: 'γ(C-H) 对二取代两相邻芳氢面外弯曲',
            modeType: 'bend_oop',
            intensityClass: 's',
            atomIds: [...ringIds, ...ringHIds],
            bondIds: [...ringBondIds, ...ringHBonds],
            description: '对位二取代苯环两组 2 个相邻芳氢的面外弯曲特征峰（810–850 cm⁻¹）。',
            sourceRef: 'NIST / Socrates Ch.8',
          });
        }
      } else {
        groups.add('间二取代苯环 (meta-Ar)');
        bands.push({
          id: `band-aroop-meta-${ringIds[0]}`,
          center: 785,
          rangeMin: 765,
          rangeMax: 810,
          intensity: 0.65,
          fwhm: 22,
          eta: 0.75,
          groupName: '间二取代苯环 C-H',
          vibrationLabel: 'γ(C-H) 间二取代芳氢面外弯曲',
          modeType: 'bend_oop',
          intensityClass: 's',
          atomIds: [...ringIds, ...ringHIds],
          bondIds: [...ringBondIds, ...ringHBonds],
          description: '间位二取代苯环 3 个相邻芳氢面外弯曲特征吸收。',
          sourceRef: 'NIST / Socrates Ch.8',
        });
      }
    }
  }

  // 2. Carbonyl-derived groups
  let esterCount = 0;
  for (const atom of graph.atoms) {
    if (atom.element !== 'C') continue;
    const nbs = adj.get(atom.id) ?? [];
    const dblO = nbs.find((e) => e.neighbor.element === 'O' && e.bond.order === 2);
    if (!dblO) continue;

    usedCarbonylIds.add(atom.id);
    const singleOs = nbs.filter((e) => e.neighbor.element === 'O' && e.bond.order === 1);
    const singleNs = nbs.filter((e) => e.neighbor.element === 'N' && e.bond.order === 1);
    const attachedToAryl = nbs.some((e) => aromaticRingAtomSet.has(e.neighbor.id));

    // 2a. Carboxylic acid -COOH
    const ohOxygen = singleOs.find((o) => {
      const oNbs = adj.get(o.neighbor.id) ?? [];
      return oNbs.filter((e) => e.neighbor.element !== 'H').length === 1;
    });

    if (ohOxygen) {
      groups.add('羧基 (-COOH)');
      const ohHs = helperFindAttachedH(ohOxygen.neighbor.id);
      const coCenter = attachedToAryl ? 1688 : 1712;

      bands.push(
        {
          id: `band-cooh-oh-${atom.id}`,
          center: 2940,
          rangeMin: 2550,
          rangeMax: 3300,
          intensity: 0.44,
          fwhm: 290,
          eta: 0.45,
          groupName: '羧酸羟基 O-H',
          vibrationLabel: 'ν(O-H) 羧酸二聚体缔合伸缩',
          modeType: 'stretch_sym',
          intensityClass: 'br',
          atomIds: [ohOxygen.neighbor.id, ...ohHs.map((h) => h.neighbor.id)],
          bondIds: ohHs.map((h) => h.bond.id),
          description: '羧酸分子间强氢键二聚形成宽散吸收带（2500–3300 cm⁻¹）。',
          sourceRef: 'Silverstein / NIST',
        },
        {
          id: `band-cooh-co-${atom.id}`,
          center: coCenter,
          rangeMin: coCenter - 25,
          rangeMax: coCenter + 25,
          intensity: 0.92,
          fwhm: 26,
          eta: 0.72,
          groupName: '羧酸羰基 C=O',
          vibrationLabel: 'ν(C=O) 羧基羰基伸缩振动',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, dblO.neighbor.id],
          bondIds: [dblO.bond.id],
          description: attachedToAryl
            ? '与芳环共轭且受氢键二聚体影响，羧酸羰基红移至 ~1688 cm⁻¹。'
            : '脂肪族羧酸二聚体强羰基伸缩振动（~1712 cm⁻¹）。',
          sourceRef: 'Silverstein / NIST',
        },
        {
          id: `band-cooh-c-o-${atom.id}`,
          center: 1295,
          rangeMin: 1250,
          rangeMax: 1325,
          intensity: 0.68,
          fwhm: 28,
          eta: 0.7,
          groupName: '羧酸 C-O',
          vibrationLabel: 'ν(C-O) 羧基单键伸缩与 δ(O-H) 耦合',
          modeType: 'stretch_asym',
          intensityClass: 's',
          atomIds: [atom.id, ohOxygen.neighbor.id, ...ohHs.map((h) => h.neighbor.id)],
          bondIds: [ohOxygen.bond.id, ...ohHs.map((h) => h.bond.id)],
          description: '羧基 C-O 伸缩与面内 O-H 弯曲耦合产生的强吸收带。',
          sourceRef: 'Socrates Ch.10 / NIST',
        },
        {
          id: `band-cooh-oop-${atom.id}`,
          center: 925,
          rangeMin: 895,
          rangeMax: 960,
          intensity: 0.38,
          fwhm: 44,
          eta: 0.55,
          groupName: '羧酸二聚体 O-H',
          vibrationLabel: 'γ(O-H) 氢键二聚体面外弯曲',
          modeType: 'bend_oop',
          intensityClass: 'm',
          atomIds: [atom.id, ohOxygen.neighbor.id, ...ohHs.map((h) => h.neighbor.id)],
          bondIds: [ohOxygen.bond.id, ...ohHs.map((h) => h.bond.id)],
          description: '羧酸环状氢键二聚体特有的宽中强 O-H 面外弯曲峰（920±30 cm⁻¹）。',
          sourceRef: 'Socrates Ch.10',
        }
      );
      continue;
    }

    // 2a-bis. Carbonate -O-C(=O)-O- (e.g., Polycarbonate PC)
    if (singleOs.length >= 2 && !ohOxygen) {
      groups.add('碳酸酯基 (-O-COO-)');
      const oIds = singleOs.map((o) => o.neighbor.id);
      const oBonds = singleOs.map((o) => o.bond.id);
      bands.push(
        {
          id: `band-carb-co-${atom.id}`,
          center: 1770,
          rangeMin: 1750,
          rangeMax: 1790,
          intensity: 0.92,
          fwhm: 22,
          eta: 0.76,
          groupName: '碳酸酯羰基 C=O',
          vibrationLabel: 'ν(C=O) 碳酸酯高波数羰基伸缩',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, dblO.neighbor.id],
          bondIds: [dblO.bond.id],
          description: '碳酸酯两侧氧原子强诱导效应使 C=O 蓝移至 ~1770 cm⁻¹（聚碳酸酯 PC 标志峰）。',
          sourceRef: 'OpenSpecy (PC) / SLOPP',
        },
        {
          id: `band-carb-oco1-${atom.id}`,
          center: 1220,
          rangeMin: 1195,
          rangeMax: 1245,
          intensity: 0.94,
          fwhm: 24,
          eta: 0.75,
          groupName: '碳酸酯 O-C-O',
          vibrationLabel: 'ν_as(O-C-O) 碳酸酯反对称伸缩',
          modeType: 'stretch_asym',
          intensityClass: 'vs',
          atomIds: [atom.id, ...oIds],
          bondIds: oBonds,
          description: '聚碳酸酯指纹区极强 O-C-O 骨架反对称伸缩（~1220 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PC) / SLOPP',
        },
        {
          id: `band-carb-oco2-${atom.id}`,
          center: 1162,
          rangeMin: 1145,
          rangeMax: 1195,
          intensity: 0.86,
          fwhm: 24,
          eta: 0.75,
          groupName: '碳酸酯 C-O',
          vibrationLabel: 'ν(C-O) 碳酸酯对称偶合伸缩',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, ...oIds],
          bondIds: oBonds,
          description: '碳酸酯与芳环偶合的强 C-O 伸缩吸收（1160–1190 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PC) / SLOPP',
        }
      );
      continue;
    }

    // 2a-ter. Urethane / Carbamate -NH-C(=O)-O- (e.g., Polyurethane PU / TPU)
    if (singleOs.length >= 1 && singleNs.length >= 1 && !ohOxygen) {
      groups.add('氨基甲酸酯 / 聚氨酯 (-NH-COO-)');
      const nEntry = singleNs[0];
      const oEntry = singleOs[0];
      const nHs = helperFindAttachedH(nEntry.neighbor.id);
      bands.push(
        {
          id: `band-pu-nh-${atom.id}`,
          center: 3325,
          rangeMin: 3260,
          rangeMax: 3380,
          intensity: 0.62,
          fwhm: 48,
          eta: 0.6,
          groupName: '氨酯 N-H',
          vibrationLabel: 'ν(N-H) 聚氨酯氢键氨基伸缩',
          modeType: 'stretch_sym',
          intensityClass: 'm',
          atomIds: [nEntry.neighbor.id, ...nHs.map((h) => h.neighbor.id)],
          bondIds: nHs.map((h) => h.bond.id),
          description: '聚氨酯硬段分子间氢键缔合 N-H 伸缩带（~3325 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PU) / SLOPP-E',
        },
        {
          id: `band-pu-co-${atom.id}`,
          center: 1712,
          rangeMin: 1692,
          rangeMax: 1738,
          intensity: 0.92,
          fwhm: 24,
          eta: 0.74,
          groupName: '氨酯羰基 C=O',
          vibrationLabel: 'ν(C=O) 聚氨酯氨酯羰基伸缩',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, dblO.neighbor.id],
          bondIds: [dblO.bond.id],
          description: '聚氨酯游离（~1728）与氢键缔合（~1703 cm⁻¹）氨酯羰基特征带。',
          sourceRef: 'OpenSpecy (PU) / SLOPP-E',
        },
        {
          id: `band-pu-am2-${atom.id}`,
          center: 1530,
          rangeMin: 1510,
          rangeMax: 1555,
          intensity: 0.85,
          fwhm: 24,
          eta: 0.74,
          groupName: '氨酯酰胺 II 带',
          vibrationLabel: 'δ(N-H)+ν(C-N) 氨酯酰胺 II 耦合带',
          modeType: 'bend_scissor',
          intensityClass: 's',
          atomIds: [atom.id, nEntry.neighbor.id, ...nHs.map((h) => h.neighbor.id)],
          bondIds: [nEntry.bond.id, ...nHs.map((h) => h.bond.id)],
          description: '聚氨酯 N-H 弯曲与 C-N 伸缩耦合强带（~1530 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PU) / SLOPP-E',
        },
        {
          id: `band-pu-co-single-${atom.id}`,
          center: 1220,
          rangeMin: 1195,
          rangeMax: 1245,
          intensity: 0.82,
          fwhm: 26,
          eta: 0.74,
          groupName: '氨酯 C-O-C',
          vibrationLabel: 'ν(C-O-C) 氨酯碳氧伸缩振动',
          modeType: 'stretch_asym',
          intensityClass: 's',
          atomIds: [atom.id, oEntry.neighbor.id],
          bondIds: [oEntry.bond.id],
          description: '氨酯键 C-O-C 与 C-N 偶合强吸收（~1220 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PU) / SLOPP-E',
        }
      );
      continue;
    }

    // 2b. Ester -C(=O)-O-R (handles Phenolic ester, Conjugated aryl ester like PET, Acrylate like PMMA, & Aliphatic ester!)
    const esterO = singleOs.find((o) => {
      const oNbs = adj.get(o.neighbor.id) ?? [];
      return oNbs.filter((e) => e.neighbor.element !== 'H').length >= 2;
    });
    if (esterO) {
      esterCount++;
      // Deduplicate symmetric diester (like PET) so we don't stack double identical bands
      if (polymer && esterCount > 1 && attachedToAryl) continue;

      const esterOOther = (adj.get(esterO.neighbor.id) ?? []).find(
        (e) => e.neighbor.id !== atom.id && e.neighbor.element !== 'H'
      );
      const isPhenolicEster = Boolean(
        esterOOther && aromaticRingAtomSet.has(esterOOther.neighbor.id)
      );
      const isConjugatedArylEster = attachedToAryl && !isPhenolicEster;
      const isMethacrylate = polymer && !attachedToAryl && !isPhenolicEster;

      groups.add(
        isConjugatedArylEster
          ? '芳酸酯键 (Ar-COO-)'
          : isMethacrylate
            ? '丙烯酸酯/聚酯侧基 (-COOR)'
            : '酯基 (-COO-)'
      );

      const coCenter = isPhenolicEster
        ? 1754
        : isConjugatedArylEster
          ? 1715
          : isMethacrylate
            ? 1728
            : 1740;
      const cocCenter = isPhenolicEster ? 1190 : 1242;

      bands.push(
        {
          id: `band-ester-co-${atom.id}`,
          center: coCenter,
          rangeMin: coCenter - 22,
          rangeMax: coCenter + 22,
          intensity: 0.94,
          fwhm: 22,
          eta: 0.72,
          groupName: isConjugatedArylEster ? '共轭芳酯羰基 C=O' : '酯羰基 C=O',
          vibrationLabel: 'ν(C=O) 酯基羰基伸缩振动',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, dblO.neighbor.id],
          bondIds: [dblO.bond.id],
          description: isPhenolicEster
            ? '酚酯氧孤对向苯环离域削弱对羰基共轭，使 ν(C=O) 蓝移至 ~1754 cm⁻¹。'
            : isConjugatedArylEster
              ? '羰基直接与苯环共轭（如 PET 聚酯），键级降低使 ν(C=O) 红移至 ~1715 cm⁻¹。'
              : isMethacrylate
                ? '高分子聚甲基丙烯酸酯（如 PMMA）在 ~1728 cm⁻¹ 呈极强尖锐酯羰基吸收。'
                : '典型脂肪酸酯强锐利羰基伸缩吸收峰（1735–1750 cm⁻¹）。',
          sourceRef: polymer ? 'OpenSpecy / Bower & Maddams' : 'NIST / Socrates Ch.10',
        },
        {
          id: `band-ester-coc-${atom.id}`,
          center: cocCenter,
          rangeMin: cocCenter - 32,
          rangeMax: cocCenter + 32,
          intensity: 0.88,
          fwhm: 28,
          eta: 0.74,
          groupName: '酯基 C-O-C',
          vibrationLabel: 'ν_as(C-O-C) 酯键反对称伸缩振动',
          modeType: 'stretch_asym',
          intensityClass: 'vs',
          atomIds: [
            atom.id,
            esterO.neighbor.id,
            ...(esterOOther && esterOOther.neighbor.element !== '*' ? [esterOOther.neighbor.id] : []),
          ],
          bondIds: [
            esterO.bond.id,
            ...(esterOOther ? [esterOOther.bond.id] : []),
          ],
          description: '酯类最具辨识度的强 C-O 伸缩带（1180–1260 cm⁻¹）。',
          sourceRef: polymer ? 'OpenSpecy / Socrates Ch.22' : 'NIST / Silverstein',
        }
      );

      if (isConjugatedArylEster || isMethacrylate) {
        bands.push({
          id: `band-ester-oc2-${atom.id}`,
          center: isConjugatedArylEster ? 1096 : 1148,
          rangeMin: isConjugatedArylEster ? 1070 : 1120,
          rangeMax: isConjugatedArylEster ? 1125 : 1175,
          intensity: 0.82,
          fwhm: 28,
          eta: 0.74,
          groupName: isConjugatedArylEster ? '酯氧烷键 O-CH₂' : '酯氧烷键 O-CH₃',
          vibrationLabel: 'ν_s(O-C-C) 酯烷氧单键伸缩振动',
          modeType: 'stretch_sym',
          intensityClass: 's',
          atomIds: [
            esterO.neighbor.id,
            ...(esterOOther && esterOOther.neighbor.element !== '*' ? [esterOOther.neighbor.id] : []),
          ],
          bondIds: esterOOther ? [esterOOther.bond.id] : [esterO.bond.id],
          description: isConjugatedArylEster
            ? 'PET 等聚酯乙二醇链段 O-CH₂ 伸缩强峰（~1096 cm⁻¹），与 1242 cm⁻¹ 成对确认聚酯主链。'
            : 'PMMA 酯基在 1148 cm⁻¹ 的特征强吸收，与 1242 cm⁻¹ 构成聚丙烯酸酯双峰。',
          sourceRef: 'OpenSpecy / Socrates Ch.22',
        });
      }
      continue;
    }

    // 2c. Amide / Polyamide / Imide -C(=O)-N-
    if (singleNs.length > 0 || (polymer && nbs.some((e) => e.neighbor.element === '*'))) {
      // Check if polymer polyamide has N at the other end of the repeat unit!
      const directN = singleNs[0];
      const repeatUnitN =
        !directN && polymer
          ? graph.atoms.find(
              (a) =>
                a.element === 'N' &&
                (adj.get(a.id) ?? []).some((e) => e.neighbor.element === '*')
            )
          : undefined;
      const nAtom = directN?.neighbor ?? repeatUnitN;
      if (nAtom) {
        const nhs = helperFindAttachedH(nAtom.id);
        const isTertiary = nhs.length === 0;
        groups.add(
          polymer
            ? '聚酰胺链节 (-CONH-)'
            : isTertiary
              ? '叔酰胺/酰亚胺 (-CONR₂)'
              : '酰胺基 (-CONH-)'
        );

        const coCenter = polymer
          ? 1640
          : isTertiary
            ? usedCarbonylIds.size % 2 === 1
              ? 1700
              : 1658
            : 1655;

        bands.push({
          id: `band-amide1-${atom.id}`,
          center: coCenter,
          rangeMin: coCenter - 25,
          rangeMax: coCenter + 25,
          intensity: 0.94,
          fwhm: 22,
          eta: 0.72,
          groupName: polymer ? '聚酰胺 I 带 (C=O)' : isTertiary ? '环状酰亚胺 C=O' : '酰胺 I 带 (C=O)',
          vibrationLabel: 'ν(C=O) 酰胺 I 羰基伸缩振动',
          modeType: 'stretch_sym',
          intensityClass: 'vs',
          atomIds: [atom.id, dblO.neighbor.id, nAtom.id],
          bondIds: [dblO.bond.id, ...(directN ? [directN.bond.id] : [])],
          description: polymer
            ? '尼龙/聚酰胺链间强氢键作用使酰胺 I 带红移至 ~1640 cm⁻¹。'
            : '氮孤对电子与羰基 π 键强烈 p-π 共轭，降低 C=O 键级，使羰基峰低移至 1650–1700 cm⁻¹。',
          sourceRef: polymer ? 'OpenSpecy (PA6) / Socrates Ch.22' : 'NIST / Silverstein',
        });

        if (!isTertiary) {
          bands.push(
            {
              id: `band-amide-nh-${atom.id}`,
              center: polymer ? 3298 : 3322,
              rangeMin: 3260,
              rangeMax: 3375,
              intensity: 0.72,
              fwhm: 36,
              eta: 0.65,
              groupName: '酰胺 N-H',
              vibrationLabel: 'ν(N-H) 氢键缔合酰胺氮氢伸缩',
              modeType: 'stretch_sym',
              intensityClass: 's',
              atomIds: [nAtom.id, ...nhs.map((h) => h.neighbor.id)],
              bondIds: nhs.map((h) => h.bond.id),
              description: '分子间氢键缔合仲酰胺 N-H 伸缩峰，尖锐且对称。',
              sourceRef: polymer ? 'OpenSpecy (PA6) / Bower & Maddams' : 'NIST / SDBS',
            },
            {
              id: `band-amide2-${atom.id}`,
              center: polymer ? 1542 : 1562,
              rangeMin: 1520,
              rangeMax: 1585,
              intensity: 0.78,
              fwhm: 26,
              eta: 0.72,
              groupName: '酰胺 II 带 (N-H/C-N)',
              vibrationLabel: 'δ(N-H) + ν(C-N) 酰胺 II 耦合弯曲',
              modeType: 'bend_scissor',
              intensityClass: 's',
              atomIds: [atom.id, nAtom.id, ...nhs.map((h) => h.neighbor.id)],
              bondIds: [...(directN ? [directN.bond.id] : []), ...nhs.map((h) => h.bond.id)],
              description: '仲酰胺特有的面内 N-H 弯曲与 C-N 伸缩耦合吸收（~1540–1565 cm⁻¹）。',
              sourceRef: polymer ? 'OpenSpecy (PA6) / Socrates Ch.22' : 'NIST / Silverstein',
            }
          );
          if (polymer) {
            bands.push({
              id: `band-amide5-${atom.id}`,
              center: 690,
              rangeMin: 665,
              rangeMax: 725,
              intensity: 0.54,
              fwhm: 34,
              eta: 0.62,
              groupName: '酰胺 V 带 (N-H)',
              vibrationLabel: 'γ(N-H) 聚酰胺氢键面外弯曲',
              modeType: 'bend_oop',
              intensityClass: 'm',
              atomIds: [nAtom.id, ...nhs.map((h) => h.neighbor.id)],
              bondIds: nhs.map((h) => h.bond.id),
              description: '聚酰胺晶体 α/γ 晶型特征酰胺 V 带面外弯曲振动（~690 cm⁻¹）。',
              sourceRef: 'Bower & Maddams (Polymers)',
            });
          }
        } else {
          bands.push({
            id: `band-amide-cn-${atom.id}`,
            center: 1240,
            rangeMin: 1210,
            rangeMax: 1280,
            intensity: 0.52,
            fwhm: 24,
            eta: 0.7,
            groupName: '酰胺 C-N',
            vibrationLabel: 'ν(C-N) 叔酰胺碳氮伸缩振动',
            modeType: 'stretch_asym',
            intensityClass: 'm',
            atomIds: [atom.id, nAtom.id],
            bondIds: directN ? [directN.bond.id] : [],
            description: '环状叔酰胺/嘌呤骨架 C-N 伸缩吸收。',
            sourceRef: 'NIST / SDBS',
          });
        }
        continue;
      }
    }

    // 2d. Ketone / Aldehyde C=O
    const attachedH = helperFindAttachedH(atom.id);
    const isAldehyde = attachedH.length > 0;
    groups.add(isAldehyde ? '醛基 (-CHO)' : '酮羰基 (C=O)');
    const coCenter = attachedToAryl ? 1685 : isAldehyde ? 1725 : 1715;
    bands.push({
      id: `band-ketone-${atom.id}`,
      center: coCenter,
      rangeMin: coCenter - 25,
      rangeMax: coCenter + 25,
      intensity: 0.9,
      fwhm: 22,
      eta: 0.72,
      groupName: isAldehyde ? '醛羰基 C=O' : '酮羰基 C=O',
      vibrationLabel: 'ν(C=O) 羰基伸缩振动',
      modeType: 'stretch_sym',
      intensityClass: 'vs',
      atomIds: [atom.id, dblO.neighbor.id],
      bondIds: [dblO.bond.id],
      description: '强偶极矩变化引起的特征强羰基伸缩峰。',
      sourceRef: 'Silverstein / NIST',
    });

    if (isAldehyde) {
      bands.push({
        id: `band-ald-ch-${atom.id}`,
        center: 2735,
        rangeMin: 2700,
        rangeMax: 2830,
        intensity: 0.36,
        fwhm: 24,
        eta: 0.65,
        groupName: '醛基 C-H',
        vibrationLabel: 'ν(C-H) 醛基费米共振双峰',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [atom.id, attachedH[0].neighbor.id],
        bondIds: [attachedH[0].bond.id],
        description: '醛基 C-H 伸缩与 C-H 弯曲倍频发生费米共振（2820/2720 cm⁻¹）。',
        sourceRef: 'Silverstein / Socrates',
      });
    }
  }

  // 3. Hydroxyl groups
  for (const atom of graph.atoms) {
    if (atom.element !== 'O') continue;
    const nbs = adj.get(atom.id) ?? [];
    const heavyNbs = nbs.filter((e) => e.neighbor.element !== 'H');
    if (heavyNbs.length !== 1 || heavyNbs[0].bond.order !== 1) continue;
    if (usedCarbonylIds.has(heavyNbs[0].neighbor.id) || heavyNbs[0].neighbor.element === '*') continue;

    const ohHs = helperFindAttachedH(atom.id);
    const isPhenol = aromaticRingAtomSet.has(heavyNbs[0].neighbor.id);
    groups.add(isPhenol ? '酚羟基 (Ar-OH)' : '醇羟基 (-OH)');

    bands.push(
      {
        id: `band-oh-${atom.id}`,
        center: isPhenol ? 3190 : 3350,
        rangeMin: isPhenol ? 3100 : 3220,
        rangeMax: isPhenol ? 3420 : 3550,
        intensity: 0.68,
        fwhm: isPhenol ? 140 : 175,
        eta: 0.45,
        groupName: isPhenol ? '酚羟基 O-H' : '醇羟基 O-H',
        vibrationLabel: 'ν(O-H) 分子间氢键缔合伸缩',
        modeType: 'stretch_sym',
        intensityClass: 'br',
        atomIds: [atom.id, ...ohHs.map((h) => h.neighbor.id)],
        bondIds: ohHs.map((h) => h.bond.id),
        description: '分子间氢键网络展宽的 O-H 伸缩吸收带，峰形宽钝。',
        sourceRef: 'NIST / Silverstein',
      },
      {
        id: `band-co-oh-${atom.id}`,
        center: isPhenol ? 1230 : 1065,
        rangeMin: isPhenol ? 1190 : 1020,
        rangeMax: isPhenol ? 1265 : 1120,
        intensity: 0.65,
        fwhm: 26,
        eta: 0.72,
        groupName: isPhenol ? '酚 C-O' : '醇 C-O',
        vibrationLabel: 'ν(C-O) 羟基碳氧伸缩振动',
        modeType: 'stretch_asym',
        intensityClass: 's',
        atomIds: [heavyNbs[0].neighbor.id, atom.id],
        bondIds: [heavyNbs[0].bond.id],
        description: isPhenol
          ? '氧孤对电子与苯环共轭增强 C-O 键力常数，使酚 C-O 蓝移至 ~1230 cm⁻¹。'
          : '饱和醇类强 C-O 伸缩特征吸收（1030–1120 cm⁻¹）。',
        sourceRef: 'NIST / Socrates Ch.6',
      }
    );
  }

  // 4. Nitrile -C≡N & Alkyne -C≡C-
  for (const b of graph.bonds) {
    if (b.order !== 3) continue;
    const a1 = graph.atoms.find((a) => a.id === b.from);
    const a2 = graph.atoms.find((a) => a.id === b.to);
    if (!a1 || !a2) continue;
    if (
      (a1.element === 'C' && a2.element === 'N') ||
      (a1.element === 'N' && a2.element === 'C')
    ) {
      groups.add('氰基 (-C≡N)');
      bands.push({
        id: `band-cn-${b.id}`,
        center: 2218,
        rangeMin: 2200,
        rangeMax: 2260,
        intensity: 0.86,
        fwhm: 15,
        eta: 0.78,
        groupName: '氰基 C≡N',
        vibrationLabel: 'ν(C≡N) 叁键伸缩振动',
        modeType: 'stretch_sym',
        intensityClass: 'vs',
        atomIds: [a1.id, a2.id],
        bondIds: [b.id],
        description: '位于 2200–2260 cm⁻¹ 空白窗口内的极尖锐强吸收峰，几乎无其他基团干扰。',
        sourceRef: 'NIST / Socrates Ch.12',
      });
    } else if (a1.element === 'C' && a2.element === 'C') {
      groups.add('炔基 (-C≡C-)');
      bands.push({
        id: `band-cc3-${b.id}`,
        center: 2125,
        rangeMin: 2100,
        rangeMax: 2260,
        intensity: 0.42,
        fwhm: 18,
        eta: 0.75,
        groupName: '炔烃 C≡C',
        vibrationLabel: 'ν(C≡C) 碳碳叁键伸缩振动',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [a1.id, a2.id],
        bondIds: [b.id],
        description: '末端或不对称内炔烃在 2100–2260 cm⁻¹ 处的特征叁键伸缩。',
        sourceRef: 'Silverstein / NIST',
      });
    }
  }

  // 5. Amines / Imine / Nitro
  for (const atom of graph.atoms) {
    if (atom.element !== 'N') continue;
    const nbs = adj.get(atom.id) ?? [];
    if (
      nbs.some(
        (e) =>
          usedCarbonylIds.has(e.neighbor.id) ||
          e.bond.order === 3 ||
          (polymer && e.neighbor.element === '*' && usedCarbonylIds.size > 0)
      )
    ) {
      continue;
    }

    const dblC = nbs.find((e) => e.neighbor.element === 'C' && e.bond.order === 2);
    if (dblC) {
      groups.add('亚胺/杂环 (C=N)');
      bands.push({
        id: `band-imine-${atom.id}`,
        center: 1550,
        rangeMin: 1530,
        rangeMax: 1650,
        intensity: 0.56,
        fwhm: 22,
        eta: 0.72,
        groupName: '杂环/亚胺 C=N',
        vibrationLabel: 'ν(C=N) 碳氮双键伸缩振动',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [atom.id, dblC.neighbor.id],
        bondIds: [dblC.bond.id],
        description: '含氮芳杂环或亚胺 C=N 骨架伸缩吸收。',
        sourceRef: 'Socrates Ch.12 / NIST',
      });
      continue;
    }

    const oxyNbs = nbs.filter((e) => e.neighbor.element === 'O');
    if (oxyNbs.length >= 2) {
      groups.add('硝基 (-NO₂)');
      bands.push(
        {
          id: `band-no2-as-${atom.id}`,
          center: 1525,
          rangeMin: 1500,
          rangeMax: 1560,
          intensity: 0.86,
          fwhm: 22,
          eta: 0.74,
          groupName: '硝基 NO₂',
          vibrationLabel: 'ν_as(NO₂) 硝基反对称伸缩',
          modeType: 'stretch_asym',
          intensityClass: 'vs',
          atomIds: [atom.id, ...oxyNbs.map((o) => o.neighbor.id)],
          bondIds: oxyNbs.map((o) => o.bond.id),
          description: '强吸电子硝基反对称伸缩吸收（1515–1560 cm⁻¹）。',
          sourceRef: 'Silverstein / NIST',
        },
        {
          id: `band-no2-s-${atom.id}`,
          center: 1348,
          rangeMin: 1320,
          rangeMax: 1375,
          intensity: 0.76,
          fwhm: 24,
          eta: 0.72,
          groupName: '硝基 NO₂',
          vibrationLabel: 'ν_s(NO₂) 硝基对称伸缩',
          modeType: 'stretch_sym',
          intensityClass: 's',
          atomIds: [atom.id, ...oxyNbs.map((o) => o.neighbor.id)],
          bondIds: oxyNbs.map((o) => o.bond.id),
          description: '硝基对称伸缩振动（1330–1370 cm⁻¹）。',
          sourceRef: 'Silverstein / NIST',
        }
      );
      continue;
    }

    const nhs = helperFindAttachedH(atom.id);
    if (nhs.length === 2) {
      groups.add('伯氨基 (-NH₂)');
      bands.push(
        {
          id: `band-nh2-as-${atom.id}`,
          center: 3472,
          rangeMin: 3430,
          rangeMax: 3510,
          intensity: 0.64,
          fwhm: 28,
          eta: 0.68,
          groupName: '伯氨基 NH₂',
          vibrationLabel: 'ν_as(NH₂) 伯胺反对称伸缩',
          modeType: 'stretch_asym',
          intensityClass: 's',
          atomIds: [atom.id, ...nhs.map((h) => h.neighbor.id)],
          bondIds: nhs.map((h) => h.bond.id),
          description: '伯胺特征双峰中的高频反对称伸缩带。',
          sourceRef: 'NIST / Socrates Ch.7',
        },
        {
          id: `band-nh2-s-${atom.id}`,
          center: 3368,
          rangeMin: 3325,
          rangeMax: 3410,
          intensity: 0.72,
          fwhm: 30,
          eta: 0.68,
          groupName: '伯氨基 NH₂',
          vibrationLabel: 'ν_s(NH₂) 伯胺对称伸缩',
          modeType: 'stretch_sym',
          intensityClass: 's',
          atomIds: [atom.id, ...nhs.map((h) => h.neighbor.id)],
          bondIds: nhs.map((h) => h.bond.id),
          description: '伯胺特征双峰中的低频对称伸缩带。',
          sourceRef: 'NIST / Socrates Ch.7',
        },
        {
          id: `band-nh2-scis-${atom.id}`,
          center: 1622,
          rangeMin: 1590,
          rangeMax: 1650,
          intensity: 0.62,
          fwhm: 24,
          eta: 0.72,
          groupName: '伯氨基 NH₂',
          vibrationLabel: 'δ(NH₂) 氨基面内剪式弯曲',
          modeType: 'bend_scissor',
          intensityClass: 'm',
          atomIds: [atom.id, ...nhs.map((h) => h.neighbor.id)],
          bondIds: nhs.map((h) => h.bond.id),
          description: '两个 N-H 键夹角对称开合的面内剪式弯曲振动。',
          sourceRef: 'NIST / Socrates Ch.7',
        }
      );
    } else if (nhs.length === 1) {
      groups.add('仲氨基 (-NH-)');
      bands.push({
        id: `band-nh-${atom.id}`,
        center: 3340,
        rangeMin: 3290,
        rangeMax: 3420,
        intensity: 0.52,
        fwhm: 36,
        eta: 0.65,
        groupName: '仲氨基 N-H',
        vibrationLabel: 'ν(N-H) 仲胺单峰伸缩',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [atom.id, nhs[0].neighbor.id],
        bondIds: [nhs[0].bond.id],
        description: '仲胺单峰 N-H 伸缩吸收。',
        sourceRef: 'NIST / Socrates Ch.7',
      });
    }
  }

  // 6. Aliphatic C-H & Polymer -(CH2)n- Backbone Modes
  const sp3Carbons = graph.atoms.filter((a) => {
    if (a.element !== 'C' || aromaticRingAtomSet.has(a.id)) return false;
    const nbs = adj.get(a.id) ?? [];
    if (nbs.some((e) => e.bond.order > 1)) return false;
    return helperFindAttachedH(a.id).length > 0;
  });

  if (sp3Carbons.length > 0) {
    const cIds = sp3Carbons.map((c) => c.id);
    const chHIds: string[] = [];
    const chBonds: string[] = [];
    let ch2Count = 0;
    let hasCh3 = false;

    for (const c of sp3Carbons) {
      const hs = helperFindAttachedH(c.id);
      if (hs.length >= 3) hasCh3 = true;
      if (hs.length === 2) ch2Count++;
      hs.forEach((h) => {
        chHIds.push(h.neighbor.id);
        chBonds.push(h.bond.id);
      });
    }

    groups.add(
      polymer && ch2Count >= 1
        ? '聚合物亚甲基主链 (-(CH₂)ₙ-)'
        : hasCh3
          ? '饱和烷基 (-CH₃ / -CH₂-)'
          : '亚甲基 (-CH₂-)'
    );

    if (polymer && ch2Count >= 1) {
      // Dedicated polymer CH2 asymmetric + symmetric stretch
      bands.push(
        {
          id: 'band-poly-ch2-as',
          center: 2922,
          rangeMin: 2905,
          rangeMax: 2948,
          intensity: Math.min(0.92, 0.45 + ch2Count * 0.16),
          fwhm: 26,
          eta: 0.65,
          groupName: '主链亚甲基 CH₂',
          vibrationLabel: 'ν_as(CH₂) 高分子主链亚甲基反对称伸缩',
          modeType: 'stretch_asym',
          intensityClass: 'vs',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: '聚合物碳链骨架亚甲基反对称伸缩（PE 2916 / PS 2924 / PA6 2932 cm⁻¹）。',
          sourceRef: 'OpenSpecy / Bower & Maddams',
        },
        {
          id: 'band-poly-ch2-s',
          center: 2852,
          rangeMin: 2838,
          rangeMax: 2872,
          intensity: Math.min(0.84, 0.36 + ch2Count * 0.14),
          fwhm: 24,
          eta: 0.65,
          groupName: '主链亚甲基 CH₂',
          vibrationLabel: 'ν_s(CH₂) 高分子主链亚甲基对称伸缩',
          modeType: 'stretch_sym',
          intensityClass: 's',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: '聚合物主链亚甲基对称伸缩，与 2922 cm⁻¹ 构成特征双峰。',
          sourceRef: 'OpenSpecy / Bower & Maddams',
        },
        {
          id: 'band-poly-ch2-scis',
          center: 1464,
          rangeMin: 1435,
          rangeMax: 1480,
          intensity: Math.min(0.74, 0.38 + ch2Count * 0.12),
          fwhm: 22,
          eta: 0.72,
          groupName: '主链亚甲基 CH₂',
          vibrationLabel: 'δ(CH₂) 亚甲基剪式弯曲（结晶敏感带）',
          modeType: 'bend_scissor',
          intensityClass: 's',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: '在聚乙烯等半结晶高分子中，正交晶胞链间相互作用使其劈裂为 1472/1462 cm⁻¹ 双峰。',
          sourceRef: 'OpenSpecy / Socrates Ch.22',
        }
      );

      // Long-chain -(CH2)n- rocking doublet (PE, PA6, etc.)
      if (ch2Count >= 2 && aromaticRingAtomSet.size === 0 && !graph.atoms.some((a) => a.element === 'Cl')) {
        bands.push({
          id: 'band-poly-ch2-rock',
          center: 722,
          rangeMin: 712,
          rangeMax: 738,
          intensity: 0.66,
          fwhm: 16,
          eta: 0.78,
          groupName: '长链亚甲基 -(CH₂)ₙ-',
          vibrationLabel: 'ρ(CH₂) 长亚甲基链面内摇摆（结晶双峰）',
          modeType: 'bend_rock',
          intensityClass: 's',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: 'n ≥ 4 连续亚甲基骨架的特征摇摆振动（730/720 cm⁻¹），常用于评估聚乙烯结晶度。',
          sourceRef: 'OpenSpecy (PE) / Bower & Maddams',
        });
      }
    } else {
      bands.push(
        {
          id: 'band-aliph-chas',
          center: hasCh3 ? 2962 : 2928,
          rangeMin: 2910,
          rangeMax: 2995,
          intensity: Math.min(0.75, 0.34 + sp3Carbons.length * 0.1),
          fwhm: 32,
          eta: 0.62,
          groupName: hasCh3 ? '甲基/亚甲基 C-H' : '亚甲基 CH₂',
          vibrationLabel: 'ν_as(C-H) 饱和烷烃反对称伸缩',
          modeType: 'stretch_asym',
          intensityClass: 'm',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: 'sp³ 杂化饱和碳氢键反对称伸缩，位于 3000 cm⁻¹ 右侧。',
          sourceRef: 'Silverstein / NIST',
        },
        {
          id: 'band-aliph-chbend',
          center: 1452,
          rangeMin: 1425,
          rangeMax: 1478,
          intensity: 0.44,
          fwhm: 26,
          eta: 0.68,
          groupName: '烷基 C-H 弯曲',
          vibrationLabel: 'δ(CH₂/CH₃) 剪式与反对称变角振动',
          modeType: 'bend_scissor',
          intensityClass: 'm',
          atomIds: [...cIds, ...chHIds],
          bondIds: chBonds,
          description: '亚甲基剪式弯曲或甲基反对称弯曲（~1455 cm⁻¹）。',
          sourceRef: 'Silverstein / NIST',
        }
      );
    }

    if (hasCh3) {
      bands.push({
        id: 'band-ch3-umbrella',
        center: 1378,
        rangeMin: 1355,
        rangeMax: 1400,
        intensity: 0.48,
        fwhm: 22,
        eta: 0.72,
        groupName: '甲基 -CH₃',
        vibrationLabel: 'δ_s(CH₃) 甲基伞形对称弯曲',
        modeType: 'bend_wag',
        intensityClass: 'm',
        atomIds: [...cIds, ...chHIds],
        bondIds: chBonds,
        description: '甲基三个 C-H 键同步张合的伞形对称弯曲峰（~1375–1388 cm⁻¹）。',
        sourceRef: polymer ? 'OpenSpecy / Socrates' : 'NIST / Silverstein',
      });
    }
  }

  // 7. Non-aromatic Alkene C=C & Halogens (including PVC tacticity bands!) & Ether
  for (const b of graph.bonds) {
    const a1 = graph.atoms.find((a) => a.id === b.from);
    const a2 = graph.atoms.find((a) => a.id === b.to);
    if (!a1 || !a2) continue;

    if (
      b.order === 2 &&
      a1.element === 'C' &&
      a2.element === 'C' &&
      (!aromaticRingAtomSet.has(a1.id) || !aromaticRingAtomSet.has(a2.id))
    ) {
      groups.add('烯烃双键 (C=C)');
      bands.push({
        id: `band-alkene-${b.id}`,
        center: 1646,
        rangeMin: 1620,
        rangeMax: 1680,
        intensity: 0.45,
        fwhm: 20,
        eta: 0.72,
        groupName: '烯烃 C=C',
        vibrationLabel: 'ν(C=C) 碳碳双键伸缩振动',
        modeType: 'stretch_sym',
        intensityClass: 'm',
        atomIds: [a1.id, a2.id],
        bondIds: [b.id],
        description: '非芳香碳碳双键伸缩吸收（1620–1680 cm⁻¹）。',
        sourceRef: 'Silverstein / NIST',
      });
    }

    if (a1.element === 'Cl' || a2.element === 'Cl') {
      const cAtom = a1.element === 'C' ? a1 : a2;
      const cHs = helperFindAttachedH(cAtom.id);
      groups.add(polymer ? '氯代高分子链节 (-CHCl-)' : '氯代键 (C-Cl)');

      if (polymer) {
        bands.push(
          {
            id: `band-pvc-wag-${b.id}`,
            center: 1255,
            rangeMin: 1235,
            rangeMax: 1278,
            intensity: 0.78,
            fwhm: 26,
            eta: 0.72,
            groupName: '次甲基氯 CH-Cl',
            vibrationLabel: 'δ(CH-Cl) 氯代次甲基面内弯曲摇摆',
            modeType: 'bend_wag',
            intensityClass: 's',
            atomIds: [a1.id, a2.id, ...cHs.map((h) => h.neighbor.id)],
            bondIds: [b.id, ...cHs.map((h) => h.bond.id)],
            description: '聚氯乙烯（PVC）极具辨识度的 1255 cm⁻¹ 强吸收带，来自 -CHCl- 碳氢摇摆振动。',
            sourceRef: 'OpenSpecy (PVC) / Socrates Ch.22',
          },
          {
            id: `band-pvc-ccl1-${b.id}`,
            center: 690,
            rangeMin: 672,
            rangeMax: 715,
            intensity: 0.76,
            fwhm: 26,
            eta: 0.74,
            groupName: '等规/构象 C-Cl',
            vibrationLabel: 'ν(C-Cl) 反式/旁式构象碳氯伸缩',
            modeType: 'stretch_sym',
            intensityClass: 's',
            atomIds: [a1.id, a2.id],
            bondIds: [b.id],
            description: 'PVC 链段中邻位为碳原子的 C-Cl 构象敏感伸缩峰（~690 cm⁻¹）。',
            sourceRef: 'OpenSpecy (PVC) / Bower & Maddams',
          },
          {
            id: `band-pvc-ccl2-${b.id}`,
            center: 615,
            rangeMin: 595,
            rangeMax: 642,
            intensity: 0.88,
            fwhm: 28,
            eta: 0.74,
            groupName: '间规结晶 C-Cl',
            vibrationLabel: 'ν(C-Cl) 间规全反式碳氯伸缩振动',
            modeType: 'stretch_sym',
            intensityClass: 'vs',
            atomIds: [a1.id, a2.id],
            bondIds: [b.id],
            description: 'PVC 间规立构全反式链段强 ν(C-Cl) 伸缩吸收（~615 cm⁻¹），615/690 峰强比可表征立构规整度。',
            sourceRef: 'OpenSpecy (PVC) / Bower & Maddams',
          }
        );
      } else {
        bands.push({
          id: `band-ccl-${b.id}`,
          center: 738,
          rangeMin: 680,
          rangeMax: 790,
          intensity: 0.62,
          fwhm: 24,
          eta: 0.74,
          groupName: '卤代烃 C-Cl',
          vibrationLabel: 'ν(C-Cl) 碳氯键伸缩振动',
          modeType: 'stretch_sym',
          intensityClass: 's',
          atomIds: [a1.id, a2.id],
          bondIds: [b.id],
          description: '重原子氯导致折合质量大，C-Cl 伸缩落在低波数指纹区（680–780 cm⁻¹）。',
          sourceRef: 'NIST / Socrates Ch.18',
        });
      }
    }

  }

  // Fluorocarbon CF2 / C-F modes (PTFE / PVDF)
  const cfBonds = graph.bonds.filter((b) => {
    const a1 = graph.atoms.find((a) => a.id === b.from);
    const a2 = graph.atoms.find((a) => a.id === b.to);
    return (
      (a1?.element === 'C' && a2?.element === 'F') ||
      (a1?.element === 'F' && a2?.element === 'C')
    );
  });
  if (cfBonds.length > 0) {
    const cfAtomIds = Array.from(new Set(cfBonds.flatMap((b) => [b.from, b.to])));
    const cfBondIds = cfBonds.map((b) => b.id);
    const isCf2Rich = cfBonds.length >= 2;
    groups.add(isCf2Rich ? '全氟亚甲基 (-CF₂-)' : '氟代键 (C-F)');
    bands.push(
      {
        id: 'band-cf2-asym',
        center: 1205,
        rangeMin: 1180,
        rangeMax: 1240,
        intensity: 0.96,
        fwhm: 28,
        eta: 0.74,
        groupName: isCf2Rich ? '全氟亚甲基 CF₂' : '氟代键 C-F',
        vibrationLabel: isCf2Rich ? 'ν_as(CF₂) 氟碳反对称伸缩' : 'ν(C-F) 强极性碳氟伸缩',
        modeType: 'stretch_asym',
        intensityClass: 'vs',
        atomIds: cfAtomIds,
        bondIds: cfBondIds,
        description: '强极性 C-F 键偶极矩极大，在 1205 cm⁻¹ 产生极强反对称伸缩吸收（PTFE 核心标志峰）。',
        sourceRef: 'OpenSpecy (PTFE) / SLOPP-E',
      },
      {
        id: 'band-cf2-sym',
        center: 1150,
        rangeMin: 1125,
        rangeMax: 1175,
        intensity: 0.92,
        fwhm: 26,
        eta: 0.74,
        groupName: '全氟亚甲基 CF₂',
        vibrationLabel: 'ν_s(CF₂) 氟碳对称伸缩',
        modeType: 'stretch_sym',
        intensityClass: 'vs',
        atomIds: cfAtomIds,
        bondIds: cfBondIds,
        description: 'CF₂ 对称伸缩强吸收（~1150 cm⁻¹），与 1205 cm⁻¹ 组成 PTFE 核心双峰。',
        sourceRef: 'OpenSpecy (PTFE) / SLOPP-E',
      }
    );
    if (isCf2Rich) {
      bands.push(
        {
          id: 'band-cf2-wag',
          center: 638,
          rangeMin: 618,
          rangeMax: 658,
          intensity: 0.44,
          fwhm: 18,
          eta: 0.76,
          groupName: 'CF₂ 螺旋构象',
          vibrationLabel: 'ω(CF₂) 氟碳摇摆（螺旋晶型带）',
          modeType: 'bend_wag',
          intensityClass: 'm',
          atomIds: cfAtomIds,
          bondIds: cfBondIds,
          description: 'PTFE 室温螺旋链结晶相特征 CF₂ 摇摆振动（~638 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PTFE) / SLOPP-E',
        },
        {
          id: 'band-cf2-rock',
          center: 503,
          rangeMin: 485,
          rangeMax: 525,
          intensity: 0.56,
          fwhm: 22,
          eta: 0.76,
          groupName: 'CF₂ 弯曲',
          vibrationLabel: 'ρ(CF₂) 氟碳平面摇摆弯曲',
          modeType: 'bend_rock',
          intensityClass: 'm',
          atomIds: cfAtomIds,
          bondIds: cfBondIds,
          description: '低波数区 CF₂ 骨架弯曲特征吸收（~503 cm⁻¹）。',
          sourceRef: 'OpenSpecy (PTFE) / SLOPP-E',
        }
      );
    }
  }

  // Ether C-O-C (non-ester)
  for (const atom of graph.atoms) {
    if (atom.element !== 'O') continue;
    const nbs = adj.get(atom.id) ?? [];
    if (
      nbs.length === 2 &&
      nbs.every((e) => e.bond.order === 1 && !usedCarbonylIds.has(e.neighbor.id)) &&
      !nbs.some((e) => e.neighbor.element === '*')
    ) {
      groups.add('醚键 (C-O-C)');
      bands.push({
        id: `band-ether-${atom.id}`,
        center: 1125,
        rangeMin: 1070,
        rangeMax: 1220,
        intensity: 0.72,
        fwhm: 30,
        eta: 0.72,
        groupName: '醚键 C-O-C',
        vibrationLabel: 'ν_as(C-O-C) 醚键反对称伸缩',
        modeType: 'stretch_asym',
        intensityClass: 's',
        atomIds: [atom.id, nbs[0].neighbor.id, nbs[1].neighbor.id],
        bondIds: [nbs[0].bond.id, nbs[1].bond.id],
        description: '醚氧桥反对称伸缩特征吸收（1070–1150 cm⁻¹）。',
        sourceRef: 'NIST / Socrates Ch.9',
      });
    }
  }

  bands.sort((a, b) => b.center - a.center);
  return {
    functionalGroups: Array.from(groups),
    bands,
  };
}

export function simulateSpectrumFromBands(
  bands: PredictedBand[],
  wavenumbers: number[]
): SpectrumPoint[] {
  if (wavenumbers.length === 0) return [];
  const raw = wavenumbers.map((wn) => {
    let val = 0;
    for (const b of bands) {
      const dx = wn - b.center;
      const g = b.fwhm / 2;
      if (Math.abs(dx) > g * 9) continue;
      const lorentz = 1 / (1 + (dx / g) * (dx / g));
      const gauss = Math.exp(-Math.LN2 * (dx / g) * (dx / g));
      val += b.intensity * (b.eta * lorentz + (1 - b.eta) * gauss);
    }
    return val;
  });

  const maxV = Math.max(...raw, 1e-6);
  const scale = maxV > 1.05 ? 1.0 / maxV : 1;
  return wavenumbers.map((wavenumber, idx) => ({
    wavenumber,
    value: raw[idx] * scale,
  }));
}

export function computeSpectralSimilarity(
  a: number[],
  b: number[]
): { hqi: number; pearsonR: number } {
  const n = Math.min(a.length, b.length);
  if (n < 3) return { hqi: 0, pearsonR: 0 };

  let dot = 0;
  let normA = 0;
  let normB = 0;
  let meanA = 0;
  let meanB = 0;

  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= n;
  meanB /= n;

  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const hqi = normA > 1e-9 && normB > 1e-9 ? ((dot * dot) / (normA * normB)) * 100 : 0;
  const pearsonR = varA > 1e-9 && varB > 1e-9 ? cov / Math.sqrt(varA * varB) : 0;
  return {
    hqi: Number(Math.max(0, Math.min(100, hqi)).toFixed(1)),
    pearsonR: Number(Math.max(-1, Math.min(1, pearsonR)).toFixed(3)),
  };
}

export function computeFitMetrics(
  experimentalAbs: SpectrumPoint[],
  simulatedAbs: SpectrumPoint[],
  detectedPeaks: DetectedPeak[],
  predictedBands: PredictedBand[],
  confidenceInterval: number
): SpectralFitMetrics {
  const expY = experimentalAbs.map((p) => p.value);
  const simY = simulatedAbs.map((p) => p.value);

  const overall = computeSpectralSimilarity(expY, simY);

  const fgExp: number[] = [];
  const fgSim: number[] = [];
  const fpExp: number[] = [];
  const fpSim: number[] = [];

  for (let i = 0; i < experimentalAbs.length && i < simulatedAbs.length; i++) {
    const wn = experimentalAbs[i].wavenumber;
    if (wn >= 1500) {
      fgExp.push(expY[i]);
      fgSim.push(simY[i]);
    } else {
      fpExp.push(expY[i]);
      fpSim.push(simY[i]);
    }
  }

  const fgSimScore = computeSpectralSimilarity(fgExp, fgSim).hqi;
  const fpSimScore = computeSpectralSimilarity(fpExp, fpSim).hqi;

  let matchedPeaksCount = 0;
  for (const band of predictedBands) {
    const tol = Math.max(confidenceInterval, (band.rangeMax - band.rangeMin) * 0.5);
    const hasMatch = detectedPeaks.some((pk) => Math.abs(pk.wavenumber - band.center) <= tol);
    if (hasMatch) matchedPeaksCount++;
  }

  return {
    hqi: overall.hqi,
    pearsonR: overall.pearsonR,
    functionalGroupMatch: fgSimScore,
    fingerprintMatch: fpSimScore,
    matchedPeaksCount,
    totalPredictedCount: predictedBands.length,
  };
}

export function assignWavenumberWithConfidence(
  wavenumber: number,
  predictedBands: PredictedBand[],
  confidenceInterval: number,
  observedAbsorbance = 0.5
): VibrationalAssignment[] {
  const sigma = Math.max(10, confidenceInterval * 0.65);
  const searchRadius = Math.max(confidenceInterval * 2.1, 75);

  const candidates: VibrationalAssignment[] = [];

  for (const band of predictedBands) {
    const delta = wavenumber - band.center;
    const absDelta = Math.abs(delta);
    const insideRange = wavenumber >= band.rangeMin && wavenumber <= band.rangeMax;
    const effectiveRadius = Math.max(searchRadius, (band.rangeMax - band.rangeMin) * 0.75);

    if (absDelta > effectiveRadius && !insideRange) continue;

    const posScore = Math.exp(-0.5 * (absDelta / sigma) ** 2);
    const rangeBonus = insideRange ? 0.14 : 0;
    const intensityDiff = Math.abs(observedAbsorbance - band.intensity);
    const intensityFactor = Math.max(0.75, 1 - intensityDiff * 0.25);

    const rawConf = Math.min(
      99,
      Math.round((posScore * 0.88 + rangeBonus) * intensityFactor * 100)
    );
    if (rawConf < 18) continue;

    candidates.push({
      id: `asgn-${band.id}-${Math.round(wavenumber)}`,
      wavenumber: Number(wavenumber.toFixed(1)),
      predictedWavenumber: band.center,
      rangeMin: band.rangeMin,
      rangeMax: band.rangeMax,
      groupName: band.groupName,
      vibrationLabel: band.vibrationLabel,
      modeType: band.modeType,
      confidence: rawConf,
      deltaCm1: Number(delta.toFixed(1)),
      intensityClass: band.intensityClass,
      atomIds: band.atomIds,
      bondIds: band.bondIds,
      description: band.description,
      source: 'rule',
      sourceRef: band.sourceRef,
    });
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  return candidates;
}

export function runLocalFingerprintVerification(
  currentGraph: MolecularGraph,
  experimentalAbs: SpectrumPoint[],
  detectedPeaks: DetectedPeak[],
  confidenceInterval: number,
  libraryPresets: MoleculePreset[]
): FingerprintVerificationResult {
  const { functionalGroups, bands } = predictBandsFromGraph(currentGraph);
  const wns = experimentalAbs.map((p) => p.wavenumber);
  const simPoints = simulateSpectrumFromBands(bands, wns);
  const fit = computeFitMetrics(
    experimentalAbs,
    simPoints,
    detectedPeaks,
    bands,
    confidenceInterval
  );

  const diff = (arr: number[]) => arr.slice(1).map((v, i) => v - arr[i]);
  const expDiff = diff(experimentalAbs.map((p) => p.value));
  const simDiff = diff(simPoints.map((p) => p.value));
  const derivCorr = Math.max(0, computeSpectralSimilarity(expDiff, simDiff).pearsonR) * 100;

  const groupChecks: GroupVerificationCheck[] = bands.map((band) => {
    let bestPeak: DetectedPeak | null = null;
    let bestDist = Infinity;
    for (const pk of detectedPeaks) {
      const d = Math.abs(pk.wavenumber - band.center);
      if (d < bestDist) {
        bestDist = d;
        bestPeak = pk;
      }
    }
    const tightTol = Math.max(confidenceInterval, (band.rangeMax - band.rangeMin) * 0.5);
    const looseTol = tightTol * 1.65;
    if (bestPeak && bestDist <= tightTol) {
      return {
        groupName: `${band.groupName} (${band.vibrationLabel.split(' ')[0]})`,
        expectedRange: `${band.rangeMin}–${band.rangeMax} cm⁻¹`,
        matchedWavenumber: bestPeak.wavenumber,
        deltaCm1: Number((bestPeak.wavenumber - band.center).toFixed(1)),
        status: 'verified',
      };
    }
    if (bestPeak && bestDist <= looseTol) {
      return {
        groupName: `${band.groupName} (${band.vibrationLabel.split(' ')[0]})`,
        expectedRange: `${band.rangeMin}–${band.rangeMax} cm⁻¹`,
        matchedWavenumber: bestPeak.wavenumber,
        deltaCm1: Number((bestPeak.wavenumber - band.center).toFixed(1)),
        status: 'shifted',
      };
    }
    return {
      groupName: `${band.groupName} (${band.vibrationLabel.split(' ')[0]})`,
      expectedRange: `${band.rangeMin}–${band.rangeMax} cm⁻¹`,
      matchedWavenumber: null,
      deltaCm1: null,
      status: 'missing',
    };
  });

  const autoAnnotations: VibrationalAssignment[] = [];
  const anomalyPeaks: AnomalyPeakReport[] = [];

  for (const pk of detectedPeaks) {
    const candidates = assignWavenumberWithConfidence(
      pk.wavenumber,
      bands,
      confidenceInterval,
      pk.absorbance
    );
    if (candidates.length > 0 && candidates[0].confidence >= 38) {
      autoAnnotations.push(candidates[0]);
    } else if (pk.absorbance >= 0.14) {
      let likelyCause = '当前结构未覆盖该波数特征振动，可能存在未绘制官能团、共聚单体或添加剂';
      let suggestion = '可在「结构绘制与拟合」中核对取代基/重复单元，或检查增塑剂/残留溶剂。';
      if (pk.wavenumber >= 2300 && pk.wavenumber <= 2395) {
        likelyCause = '环境大气 CO₂ 反对称伸缩干扰峰（2349/2360 cm⁻¹ 双峰）';
        suggestion = '在左侧 OMNIC 工具栏开启「CO₂ 大气扣除」即可消除。';
      } else if (pk.wavenumber >= 3350 && pk.wavenumber <= 3650) {
        likelyCause = '痕量吸附水分 O-H 伸缩或样品吸潮';
        suggestion = '干燥样品并在 1640 cm⁻¹ 附近核查水剪式弯曲峰。';
      } else if (pk.wavenumber >= 1660 && pk.wavenumber <= 1780) {
        likelyCause = '强烈羰基吸收（C=O），但候选结构缺少相应微环境的羰基（或发生了高分子氧化降解）';
        suggestion = '核查是否含酯基/酰胺基、增塑剂或氧化羰基峰。';
      }
      anomalyPeaks.push({
        wavenumber: pk.wavenumber,
        intensity: Number(pk.absorbance.toFixed(3)),
        likelyCause,
        suggestion,
      });
    }
  }

  const expVals = experimentalAbs.map((p) => p.value);
  const expFpVals = experimentalAbs.filter((p) => p.wavenumber <= 1500).map((p) => p.value);

  const libraryRanking: LibraryMatchCandidate[] = libraryPresets
    .map((preset) => {
      const refVals = preset.rawSpectrum.map((p) => p.value);
      const refFpVals = preset.rawSpectrum
        .filter((p) => p.wavenumber <= 1500)
        .map((p) => p.value);
      const refDiff = diff(refVals);

      const hqi = computeSpectralSimilarity(expVals, refVals).hqi;
      const fpHqi = computeSpectralSimilarity(expFpVals, refFpVals).hqi;
      const dCorr = Number(
        (Math.max(0, computeSpectralSimilarity(expDiff, refDiff).pearsonR) * 100).toFixed(1)
      );
      const presetBands = predictBandsFromGraph(preset.graph).bands;
      const matchedBands = presetBands.filter((b) =>
        detectedPeaks.some((pk) => Math.abs(pk.wavenumber - b.center) <= confidenceInterval)
      ).length;

      return {
        presetId: preset.id,
        name: preset.graph.name,
        englishName: preset.graph.englishName,
        formula: preset.formula,
        hqi,
        fingerprintHqi: fpHqi,
        derivativeCorr: dCorr,
        matchedBands,
      };
    })
    .sort((a, b) => b.hqi * 0.55 + b.fingerprintHqi * 0.45 - (a.hqi * 0.55 + a.fingerprintHqi * 0.45));

  const verifiedRatio =
    groupChecks.length > 0
      ? groupChecks.filter((c) => c.status === 'verified').length / groupChecks.length
      : 0;
  const overallScore = Number(
    Math.min(100, fit.hqi * 0.42 + fit.fingerprintMatch * 0.28 + verifiedRatio * 100 * 0.3).toFixed(
      1
    )
  );

  const verdict: 'MATCH' | 'PARTIAL' | 'MISMATCH' =
    overallScore >= 72 && verifiedRatio >= 0.65
      ? 'MATCH'
      : overallScore >= 46
        ? 'PARTIAL'
        : 'MISMATCH';

  const summary =
    verdict === 'MATCH'
      ? `实验红外图谱与「${currentGraph.name}」理论特征高度吻合（综合置信度 ${overallScore}%），已自动完成 ${autoAnnotations.length} 个特征吸收峰的振动归属。`
      : verdict === 'PARTIAL'
        ? `实验图谱与当前结构部分吻合（综合匹配 ${overallScore}%），关键官能团存在一定波数偏移或结晶/氢键差异，建议核查偏移峰与指纹区。`
        : `实验图谱与当前结构匹配度偏低（${overallScore}%），存在显著未归属峰或关键官能团缺失，建议参考下方谱库指纹检索排行重新比对。`;

  const structuralDiagnosis = `官能团区（4000–1500 cm⁻¹）相关性为 ${fit.functionalGroupMatch.toFixed(
    1
  )}%，指纹区（1500–400 cm⁻¹）余弦相似度为 ${fit.fingerprintMatch.toFixed(
    1
  )}%，一阶导数谱形相关系数为 ${derivCorr.toFixed(1)}%。共识别 ${
    functionalGroups.length
  } 类目标官能团/链节（${functionalGroups.join('、') || '无'}），在 ±${confidenceInterval} cm⁻¹ 置信区间内成功验证 ${
    groupChecks.filter((g) => g.status === 'verified').length
  }/${groupChecks.length} 项预期振动带。`;

  return {
    verdict,
    overallScore,
    functionalGroupScore: fit.functionalGroupMatch,
    fingerprintScore: fit.fingerprintMatch,
    derivativeScore: Number(derivCorr.toFixed(1)),
    summary,
    structuralDiagnosis,
    groupChecks,
    autoAnnotations,
    anomalyPeaks,
    libraryRanking,
  };
}
