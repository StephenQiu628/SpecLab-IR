import React, { useMemo, useRef, useState } from 'react';
import { Eraser, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import type {
  AtomNode,
  BondEdge,
  BondOrder,
  ElementSymbol,
  MolecularGraph,
  SpectralFitMetrics,
} from '../types/spectroscopy';
import {
  computeFormulaAndMW,
  expandPolymerRepeatUnits,
  getImplicitHCount,
} from '../engine/chemistryEngine';

interface MoleculeSketcherProps {
  graph: MolecularGraph;
  onChangeGraph: (next: MolecularGraph) => void;
  onResetToPreset: () => void;
  functionalGroups: string[];
  fitMetrics: SpectralFitMetrics;
  activeAtomIds: string[];
  activeBondIds: string[];
  darkMode: boolean;
}

type ToolMode =
  | 'draw'
  | 'erase'
  | 'benzene'
  | 'cyclohexane'
  | 'cyclopentane'
  | 'carbonyl'
  | 'cooh'
  | 'ester'
  | 'amide'
  | 'oh'
  | 'nh2'
  | 'cn'
  | 'no2'
  | 'ether'
  | 'polymer_chain';

const ELEMENTS: ElementSymbol[] = ['C', 'O', 'N', 'S', 'Cl', 'F', '*'];

const ELEMENT_COLORS: Record<ElementSymbol, string> = {
  C: '#334155',
  H: '#64748B',
  O: '#DC2626',
  N: '#2563EB',
  S: '#CA8A04',
  Cl: '#16A34A',
  F: '#0D9488',
  Br: '#991B1B',
  P: '#EA580C',
  '*': '#7C3AED',
};

const BOND_LEN = 46;

const STAMP_TEMPLATES: Array<{ id: ToolMode; label: string; title: string }> = [
  { id: 'benzene', label: '苯环', title: '点击空白放置苯环，或点击已有原子嫁接苯环' },
  { id: 'cyclohexane', label: '六元环', title: '点击空白放置环己烷六元环，或点击已有原子嫁接' },
  { id: 'cyclopentane', label: '五元环', title: '点击空白放置五元环，或点击已有原子嫁接' },
  { id: 'carbonyl', label: '羰基 C=O', title: '在空白处生成 C=O，或点击已有碳原子添加 =O' },
  { id: 'cooh', label: '-COOH', title: '羧基 (-COOH)' },
  { id: 'ester', label: '-COO-', title: '酯基 (-C(=O)-O-C)' },
  { id: 'amide', label: '-CONH-', title: '酰胺基 (-C(=O)-NH-)' },
  { id: 'oh', label: '-OH', title: '羟基 (-OH)' },
  { id: 'nh2', label: '-NH₂', title: '氨基 (-NH₂)' },
  { id: 'cn', label: '-C≡N', title: '氰基 (-C≡N)' },
  { id: 'no2', label: '-NO₂', title: '硝基 (-NO₂)' },
  { id: 'ether', label: '-O-', title: '醚键 (-O-C)' },
  { id: 'polymer_chain', label: '-[CH₂]₂-ₙ', title: '插入带 * 链端的高分子重复单元骨架' },
];

export const MoleculeSketcher: React.FC<MoleculeSketcherProps> = ({
  graph,
  onChangeGraph,
  onResetToPreset,
  functionalGroups,
  fitMetrics,
  activeAtomIds,
  activeBondIds,
  darkMode,
}) => {
  const [element, setElement] = useState<ElementSymbol>('C');
  const [bondOrder, setBondOrder] = useState<1 | 2 | 3>(1);
  const [tool, setTool] = useState<ToolMode>('draw');
  const [showPolymerDimer, setShowPolymerDimer] = useState(true);
  const [history, setHistory] = useState<MolecularGraph[]>([]);
  const [dragFromId, setDragFromId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<{ x: number; y: number } | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);

  const { formula, molecularWeight, isPolymer } = useMemo(
    () => computeFormulaAndMW(graph),
    [graph]
  );

  // Render at least 2 linked repeat units for polymers when dimer preview is active
  const displayGraph = useMemo(
    () => (isPolymer && showPolymerDimer ? expandPolymerRepeatUnits(graph, 2) : graph),
    [graph, isPolymer, showPolymerDimer]
  );

  // Auto-fit SVG viewBox so wide 2-repeat-unit chains (PET, PC, etc.) never clip
  const viewBox = useMemo(() => {
    if (displayGraph.atoms.length === 0) {
      return { x: 0, y: 0, w: 520, h: 300 };
    }
    const xs = displayGraph.atoms.map((a) => a.x2d);
    const ys = displayGraph.atoms.map((a) => a.y2d);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const padX = 56;
    const padY = 48;
    const rawW = Math.max(520, maxX - minX + padX * 2);
    const rawH = Math.max(300, maxY - minY + padY * 2);

    // Keep reasonable aspect ratio
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const w = Math.max(rawW, rawH * 1.55);
    const h = Math.max(rawH, w / 2.25);

    // If standard single-unit fits comfortably in default 0..520 x 0..300, keep stable coordinates for smooth drawing
    if (minX >= 18 && maxX <= 502 && minY >= 18 && maxY <= 282) {
      return { x: 0, y: 0, w: 520, h: 300 };
    }
    return {
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
    };
  }, [displayGraph.atoms]);

  const commitGraph = (next: MolecularGraph) => {
    setHistory((prev) => [...prev.slice(-18), graph]);
    const cleanAtoms = next.atoms.map(({ id, element: el, x2d, y2d }) => ({
      id,
      element: el,
      x2d,
      y2d,
    }));
    const hasStars = cleanAtoms.some((a) => a.element === '*');
    onChangeGraph({
      ...next,
      isPolymer: hasStars,
      name: next.name.includes('(已编辑)') ? next.name : `${next.name} (已编辑)`,
      atoms: cleanAtoms,
    });
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onChangeGraph(prev);
  };

  // Accurate SVG coordinate projection respecting dynamic viewBox & preserveAspectRatio
  const getSvgCoords = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 260, y: 150 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const local = pt.matrixTransform(ctm.inverse());
      return { x: local.x, y: local.y };
    }
    const rect = svg.getBoundingClientRect();
    return {
      x: viewBox.x + ((e.clientX - rect.left) / rect.width) * viewBox.w,
      y: viewBox.y + ((e.clientY - rect.top) / rect.height) * viewBox.h,
    };
  };

  // Hit-test editable atoms in Unit 1 (graph.atoms)
  const findEditableAtomAt = (x: number, y: number, radius = 18): AtomNode | undefined => {
    return graph.atoms.find((a) => Math.hypot(a.x2d - x, a.y2d - y) <= radius);
  };

  const uid = (prefix: string) =>
    `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  // Stamp prebuilt rings & functional groups onto empty space or attach onto an existing atom
  const applyStamp = (x: number, y: number, anchorAtom?: AtomNode) => {
    const atoms = [...graph.atoms];
    const bonds = [...graph.bonds];

    const addAtom = (el: ElementSymbol, ax: number, ay: number) => {
      const node: AtomNode = {
        id: uid(el === '*' ? 'star' : el.toLowerCase()),
        element: el,
        x2d: ax,
        y2d: ay,
      };
      atoms.push(node);
      return node;
    };

    const addBond = (a: string, b: string, order: BondOrder) => {
      bonds.push({ id: uid('b'), from: a, to: b, order });
    };

    // Outward attachment direction away from anchorAtom's existing bonds
    let dirX = 1;
    let dirY = 0;
    if (anchorAtom) {
      const nbs = bonds
        .filter((b) => b.from === anchorAtom.id || b.to === anchorAtom.id)
        .map((b) => atoms.find((a) => a.id === (b.from === anchorAtom.id ? b.to : b.from)))
        .filter(Boolean) as AtomNode[];
      if (nbs.length > 0) {
        let vx = 0;
        let vy = 0;
        for (const n of nbs) {
          const dx = anchorAtom.x2d - n.x2d;
          const dy = anchorAtom.y2d - n.y2d;
          const l = Math.hypot(dx, dy) || 1;
          vx += dx / l;
          vy += dy / l;
        }
        const vl = Math.hypot(vx, vy);
        if (vl > 0.1) {
          dirX = vx / vl;
          dirY = vy / vl;
        }
      }
    }
    const perpX = -dirY;
    const perpY = dirX;

    const stampRing = (sides: 5 | 6, aromatic: boolean) => {
      const r = BOND_LEN * (sides === 6 ? 1.0 : 0.85);
      const cx = anchorAtom ? anchorAtom.x2d + dirX * (BOND_LEN + r) : x;
      const cy = anchorAtom ? anchorAtom.y2d + dirY * (BOND_LEN + r) : y;
      // Align first vertex directly facing anchorAtom so the substituent bond bisects the ring vertex at 120°
      const startAngle = anchorAtom ? Math.atan2(-dirY, -dirX) : -Math.PI / 2;
      const ring: AtomNode[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = startAngle + (i * 2 * Math.PI) / sides;
        ring.push(addAtom('C', cx + Math.cos(angle) * r, cy + Math.sin(angle) * r));
      }
      for (let i = 0; i < sides; i++) {
        addBond(ring[i].id, ring[(i + 1) % sides].id, aromatic && i % 2 === 0 ? 2 : 1);
      }
      if (anchorAtom) {
        addBond(anchorAtom.id, ring[0].id, 1);
      }
    };

    const COS60 = 0.5;
    const SIN60 = Math.sqrt(3) / 2;

    if (tool === 'benzene') {
      stampRing(6, true);
    } else if (tool === 'cyclohexane') {
      stampRing(6, false);
    } else if (tool === 'cyclopentane') {
      stampRing(5, false);
    } else if (tool === 'carbonyl') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const o = addAtom('O', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN);
      addBond(base.id, o.id, 2);
    } else if (tool === 'cooh') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const cCar = anchorAtom
        ? addAtom('C', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN)
        : base;
      if (anchorAtom) addBond(anchorAtom.id, cCar.id, 1);
      const o1 = addAtom(
        'O',
        cCar.x2d + (dirX * COS60 + perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 + perpY * SIN60) * BOND_LEN
      );
      const o2 = addAtom(
        'O',
        cCar.x2d + (dirX * COS60 - perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 - perpY * SIN60) * BOND_LEN
      );
      addBond(cCar.id, o1.id, 2);
      addBond(cCar.id, o2.id, 1);
    } else if (tool === 'ester') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const cCar = anchorAtom
        ? addAtom('C', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN)
        : base;
      if (anchorAtom) addBond(anchorAtom.id, cCar.id, 1);
      const oDbl = addAtom(
        'O',
        cCar.x2d + (dirX * COS60 + perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 + perpY * SIN60) * BOND_LEN
      );
      const oEst = addAtom(
        'O',
        cCar.x2d + (dirX * COS60 - perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 - perpY * SIN60) * BOND_LEN
      );
      const cMe = addAtom('C', oEst.x2d + dirX * BOND_LEN, oEst.y2d + dirY * BOND_LEN);
      addBond(cCar.id, oDbl.id, 2);
      addBond(cCar.id, oEst.id, 1);
      addBond(oEst.id, cMe.id, 1);
    } else if (tool === 'amide') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const cCar = anchorAtom
        ? addAtom('C', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN)
        : base;
      if (anchorAtom) addBond(anchorAtom.id, cCar.id, 1);
      const oDbl = addAtom(
        'O',
        cCar.x2d + (dirX * COS60 + perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 + perpY * SIN60) * BOND_LEN
      );
      const nAm = addAtom(
        'N',
        cCar.x2d + (dirX * COS60 - perpX * SIN60) * BOND_LEN,
        cCar.y2d + (dirY * COS60 - perpY * SIN60) * BOND_LEN
      );
      const cSub = addAtom('C', nAm.x2d + dirX * BOND_LEN, nAm.y2d + dirY * BOND_LEN);
      addBond(cCar.id, oDbl.id, 2);
      addBond(cCar.id, nAm.id, 1);
      addBond(nAm.id, cSub.id, 1);
    } else if (tool === 'oh') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const o = addAtom('O', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN);
      addBond(base.id, o.id, 1);
    } else if (tool === 'nh2') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const n = addAtom('N', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN);
      addBond(base.id, n.id, 1);
    } else if (tool === 'cn') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const c = anchorAtom
        ? addAtom('C', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN)
        : base;
      if (anchorAtom) addBond(anchorAtom.id, c.id, 1);
      const n = addAtom('N', c.x2d + dirX * BOND_LEN, c.y2d + dirY * BOND_LEN);
      addBond(c.id, n.id, 3);
    } else if (tool === 'no2') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const n = addAtom('N', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN);
      addBond(base.id, n.id, 1);
      const o1 = addAtom(
        'O',
        n.x2d + (dirX * COS60 + perpX * SIN60) * BOND_LEN,
        n.y2d + (dirY * COS60 + perpY * SIN60) * BOND_LEN
      );
      const o2 = addAtom(
        'O',
        n.x2d + (dirX * COS60 - perpX * SIN60) * BOND_LEN,
        n.y2d + (dirY * COS60 - perpY * SIN60) * BOND_LEN
      );
      addBond(n.id, o1.id, 2);
      addBond(n.id, o2.id, 1);
    } else if (tool === 'ether') {
      const base = anchorAtom ?? addAtom('C', x, y);
      const o = addAtom('O', base.x2d + dirX * BOND_LEN, base.y2d + dirY * BOND_LEN);
      const c2 = addAtom(
        'C',
        o.x2d + (dirX * COS60 + perpX * SIN60) * BOND_LEN,
        o.y2d + (dirY * COS60 + perpY * SIN60) * BOND_LEN
      );
      addBond(base.id, o.id, 1);
      addBond(o.id, c2.id, 1);
    } else if (tool === 'polymer_chain') {
      const startX = x - 70;
      const baseY = y;
      const s1 = addAtom('*', startX, baseY);
      const c1 = addAtom('C', startX + 46, baseY - 18);
      const c2 = addAtom('C', startX + 92, baseY + 18);
      const s2 = addAtom('*', startX + 138, baseY);
      addBond(s1.id, c1.id, 1);
      addBond(c1.id, c2.id, 1);
      addBond(c2.id, s2.id, 1);
    }

    commitGraph({
      ...graph,
      isPolymer: atoms.some((a) => a.element === '*'),
      atoms,
      bonds,
    });
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const { x, y } = getSvgCoords(e);
    const hitAtom = findEditableAtomAt(x, y);

    if (tool === 'erase') {
      if (hitAtom) {
        commitGraph({
          ...graph,
          atoms: graph.atoms.filter((a) => a.id !== hitAtom.id),
          bonds: graph.bonds.filter((b) => b.from !== hitAtom.id && b.to !== hitAtom.id),
        });
      }
      return;
    }

    if (tool !== 'draw') {
      applyStamp(x, y, hitAtom);
      return;
    }

    if (hitAtom) {
      setDragFromId(hitAtom.id);
      setDragPreview({ x: hitAtom.x2d, y: hitAtom.y2d });
    } else {
      const newAtom: AtomNode = {
        id: uid(element === '*' ? 'star' : element.toLowerCase()),
        element,
        x2d: x,
        y2d: y,
      };
      commitGraph({ ...graph, atoms: [...graph.atoms, newAtom] });
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!dragFromId) return;
    const { x, y } = getSvgCoords(e);
    const src = graph.atoms.find((a) => a.id === dragFromId);
    if (!src) return;
    const dx = x - src.x2d;
    const dy = y - src.y2d;
    const dist = Math.hypot(dx, dy);
    if (dist < 14) {
      setDragPreview({ x: src.x2d, y: src.y2d });
      return;
    }
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 6)) * (Math.PI / 6);
    setDragPreview({
      x: src.x2d + Math.cos(angle) * BOND_LEN,
      y: src.y2d + Math.sin(angle) * BOND_LEN,
    });
  };

  const handleCanvasMouseUp = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!dragFromId) return;
    const src = graph.atoms.find((a) => a.id === dragFromId);
    const { x, y } = getSvgCoords(e);
    setDragFromId(null);
    setDragPreview(null);
    if (!src) return;

    const dist = Math.hypot(x - src.x2d, y - src.y2d);
    if (dist < 14) {
      if (src.element !== element) {
        commitGraph({
          ...graph,
          atoms: graph.atoms.map((a) => (a.id === src.id ? { ...a, element } : a)),
        });
      }
      return;
    }

    const hitTarget = findEditableAtomAt(x, y, 20);
    if (hitTarget && hitTarget.id !== src.id) {
      const existing = graph.bonds.find(
        (b) =>
          (b.from === src.id && b.to === hitTarget.id) ||
          (b.from === hitTarget.id && b.to === src.id)
      );
      if (existing) {
        commitGraph({
          ...graph,
          bonds: graph.bonds.map((b) => (b.id === existing.id ? { ...b, order: bondOrder } : b)),
        });
      } else {
        commitGraph({
          ...graph,
          bonds: [...graph.bonds, { id: uid('b'), from: src.id, to: hitTarget.id, order: bondOrder }],
        });
      }
      return;
    }

    const angle = Math.round(Math.atan2(y - src.y2d, x - src.x2d) / (Math.PI / 6)) * (Math.PI / 6);
    const nx = src.x2d + Math.cos(angle) * BOND_LEN;
    const ny = src.y2d + Math.sin(angle) * BOND_LEN;
    const newAtom: AtomNode = {
      id: uid(element === '*' ? 'star' : element.toLowerCase()),
      element,
      x2d: nx,
      y2d: ny,
    };
    commitGraph({
      ...graph,
      atoms: [...graph.atoms, newAtom],
      bonds: [...graph.bonds, { id: uid('b'), from: src.id, to: newAtom.id, order: bondOrder }],
    });
  };

  const handleBondClick = (e: React.MouseEvent, bond: BondEdge) => {
    // Only edit bonds belonging to unit 1 (not mirrored u2_ bonds or inter-unit link)
    if (bond.id.startsWith('u2_') || bond.id.startsWith('poly-link-')) return;
    e.stopPropagation();
    if (tool === 'erase') {
      commitGraph({
        ...graph,
        bonds: graph.bonds.filter((b) => b.id !== bond.id),
      });
      return;
    }
    const nextOrder: BondOrder = bond.order === 1 ? 2 : bond.order === 2 ? 3 : 1;
    commitGraph({
      ...graph,
      bonds: graph.bonds.map((b) => (b.id === bond.id ? { ...b, order: nextOrder } : b)),
    });
  };

  // Precompute implicit H labels across displayGraph (including 2nd linked polymer unit)
  const atomDisplayLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of displayGraph.atoms) {
      if (a.element === '*') {
        map.set(a.id, '*');
        continue;
      }
      const nbs = displayGraph.bonds
        .filter((b) => b.from === a.id || b.to === a.id)
        .map((b) => ({
          bond: b,
          neighbor: displayGraph.atoms.find((x) => x.id === (b.from === a.id ? b.to : b.from))!,
        }))
        .filter((e) => Boolean(e.neighbor));
      const hCount = getImplicitHCount(a, nbs);
      if (a.element === 'C' && nbs.length >= 2) {
        map.set(a.id, '');
      } else {
        const hStr = hCount === 0 ? '' : hCount === 1 ? 'H' : `H${hCount}`;
        map.set(a.id, `${a.element}${hStr}`);
      }
    }
    return map;
  }, [displayGraph]);

  const activeAtomSet = useMemo(() => {
    const s = new Set(activeAtomIds);
    if (isPolymer && showPolymerDimer) {
      for (const id of activeAtomIds) s.add(`u2_${id}`);
    }
    return s;
  }, [activeAtomIds, isPolymer, showPolymerDimer]);

  const activeBondSet = useMemo(() => {
    const s = new Set(activeBondIds);
    if (isPolymer && showPolymerDimer) {
      for (const id of activeBondIds) s.add(`u2_${id}`);
    }
    return s;
  }, [activeBondIds, isPolymer, showPolymerDimer]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#10141D] overflow-hidden">
      {/* Row 1: Elements, Bond Orders & Canvas Actions */}
      <div className="px-3 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1119] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap">
          {ELEMENTS.map((el) => (
            <button
              key={el}
              type="button"
              onClick={() => {
                setElement(el);
                setTool('draw');
              }}
              title={el === '*' ? '高分子链端连接点 (*)' : `元素 ${el}`}
              className={`w-6.5 h-6.5 text-xs font-mono font-semibold rounded transition-colors ${
                tool === 'draw' && element === el
                  ? el === '*'
                    ? 'bg-violet-600 text-white'
                    : 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              {el}
            </button>
          ))}

          <span className="mx-1 text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>

          {([1, 2, 3] as const).map((ord) => (
            <button
              key={ord}
              type="button"
              onClick={() => {
                setBondOrder(ord);
                setTool('draw');
              }}
              className={`px-2 h-6.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                tool === 'draw' && bondOrder === ord
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              {ord === 1 ? '单键' : ord === 2 ? '双键' : '叁键'}
            </button>
          ))}

          {isPolymer && (
            <>
              <span className="mx-1 text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setShowPolymerDimer((v) => !v)}
                className={`px-2 h-6.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  showPolymerDimer
                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {showPolymerDimer ? '2 重复单元' : '单单元编辑'}
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setTool(tool === 'erase' ? 'draw' : 'erase')}
            title="橡皮擦（点击原子或化学键删除）"
            className={`p-1.5 rounded transition-colors ${
              tool === 'erase'
                ? 'bg-rose-600 text-white'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            title="撤销上一步"
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              commitGraph({
                ...graph,
                name: '自定义新结构',
                englishName: 'Custom Structure',
                isPolymer: false,
                atoms: [],
                bonds: [],
              })
            }
            title="清空画布以绘制全新结构并实时预测红外光谱"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-600 hover:text-rose-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            新建空白
          </button>
          <button
            type="button"
            onClick={onResetToPreset}
            title="恢复当前标样结构"
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Pre-Built Ring & Functional Group Template Stamps */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10141D] flex items-center gap-1 overflow-x-auto">
        <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mr-1 whitespace-nowrap shrink-0">
          预制片段:
        </span>
        {STAMP_TEMPLATES.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setTool(tool === st.id ? 'draw' : st.id)}
            title={st.title}
            className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
              tool === st.id
                ? st.id === 'polymer_chain'
                  ? 'bg-violet-600 text-white'
                  : 'bg-amber-600 text-white'
                : 'bg-slate-100/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* Interactive 2D Skeletal Canvas */}
      <div className="relative flex-1 min-h-[180px] bg-white dark:bg-[#0F131C] overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          className="w-full h-full select-none cursor-crosshair"
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          onMouseLeave={() => {
            setDragFromId(null);
            setDragPreview(null);
          }}
        >
          {/* Subtle technical dot grid */}
          <defs>
            <pattern id="chem-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle
                cx="12"
                cy="12"
                r="0.8"
                fill={darkMode ? '#1E293B' : '#E2E8F0'}
              />
            </pattern>
          </defs>
          <rect
            x={viewBox.x - 100}
            y={viewBox.y - 100}
            width={viewBox.w + 200}
            height={viewBox.h + 200}
            fill="url(#chem-grid)"
          />

          {/* Drag preview line */}
          {dragFromId && dragPreview && (() => {
            const src = graph.atoms.find((a) => a.id === dragFromId);
            if (!src) return null;
            return (
              <line
                x1={src.x2d}
                y1={src.y2d}
                x2={dragPreview.x}
                y2={dragPreview.y}
                stroke="#2563EB"
                strokeWidth={2}
                strokeDasharray="4,3"
              />
            );
          })()}

          {/* Bonds */}
          {displayGraph.bonds.map((bond) => {
            const a1 = displayGraph.atoms.find((a) => a.id === bond.from);
            const a2 = displayGraph.atoms.find((a) => a.id === bond.to);
            if (!a1 || !a2) return null;

            const dx = a2.x2d - a1.x2d;
            const dy = a2.y2d - a1.y2d;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            const isPolymerEndBond = a1.element === '*' || a2.element === '*';
            const isMirrorUnit = bond.id.startsWith('u2_');
            const isInterLink = bond.id.startsWith('poly-link-');
            const isHighlighted = activeBondSet.has(bond.id);

            const stroke = isHighlighted
              ? '#2563EB'
              : isPolymerEndBond || isInterLink
                ? '#7C3AED'
                : darkMode
                  ? '#CBD5E1'
                  : '#1E293B';

            const offsets =
              bond.order === 1
                ? [0]
                : bond.order === 2 || bond.order === 1.5
                  ? [-2.6, 2.6]
                  : [-4.2, 0, 4.2];

            return (
              <g
                key={bond.id}
                className={isMirrorUnit || isInterLink ? undefined : 'cursor-pointer'}
                opacity={isMirrorUnit ? 0.72 : 1}
                onClick={(e) => handleBondClick(e, bond)}
              >
                <line
                  x1={a1.x2d}
                  y1={a1.y2d}
                  x2={a2.x2d}
                  y2={a2.y2d}
                  stroke="transparent"
                  strokeWidth={12}
                />
                {offsets.map((off, idx) => (
                  <line
                    key={idx}
                    x1={a1.x2d + nx * off}
                    y1={a1.y2d + ny * off}
                    x2={a2.x2d + nx * off}
                    y2={a2.y2d + ny * off}
                    stroke={stroke}
                    strokeWidth={isHighlighted ? 2.8 : 1.9}
                    strokeDasharray={isPolymerEndBond ? '4,3' : undefined}
                    strokeLinecap="round"
                  />
                ))}
              </g>
            );
          })}

          {/* Polymer Repeat-Unit Brackets [ Unit 1 — Unit 2 ]n */}
          {isPolymer && (() => {
            const coreAtoms = displayGraph.atoms.filter((a) => a.element !== '*');
            if (coreAtoms.length === 0) return null;
            const minX = Math.min(...coreAtoms.map((a) => a.x2d)) - 22;
            const maxX = Math.max(...coreAtoms.map((a) => a.x2d)) + 22;
            const minY = Math.min(...coreAtoms.map((a) => a.y2d)) - 22;
            const maxY = Math.max(...coreAtoms.map((a) => a.y2d)) + 22;
            const bracketColor = darkMode ? '#A78BFA' : '#7C3AED';
            return (
              <g pointerEvents="none" opacity={0.78}>
                <path
                  d={`M${minX + 12},${minY} L${minX},${minY} L${minX},${maxY} L${minX + 12},${maxY}`}
                  fill="none"
                  stroke={bracketColor}
                  strokeWidth={1.7}
                />
                <path
                  d={`M${maxX - 12},${minY} L${maxX},${minY} L${maxX},${maxY} L${maxX - 12},${maxY}`}
                  fill="none"
                  stroke={bracketColor}
                  strokeWidth={1.7}
                />
                <text
                  x={maxX + 7}
                  y={maxY + 4}
                  fontSize={13}
                  fontWeight={600}
                  fontStyle="italic"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={bracketColor}
                >
                  n
                </text>
              </g>
            );
          })()}

          {/* Atoms */}
          {displayGraph.atoms.map((atom) => {
            const label = atomDisplayLabels.get(atom.id) ?? '';
            const isHighlighted = activeAtomSet.has(atom.id);
            const isLinker = atom.element === '*';
            const isMirrorUnit = atom.id.startsWith('u2_');
            const col =
              atom.element === 'C'
                ? darkMode
                  ? '#E2E8F0'
                  : '#0F172A'
                : ELEMENT_COLORS[atom.element];

            return (
              <g
                key={atom.id}
                opacity={isMirrorUnit ? 0.78 : 1}
                className={isMirrorUnit ? undefined : 'cursor-pointer'}
              >
                {isHighlighted && (
                  <circle
                    cx={atom.x2d}
                    cy={atom.y2d}
                    r={12}
                    fill="rgba(37, 99, 235, 0.16)"
                    stroke="#2563EB"
                    strokeWidth={1.2}
                  />
                )}
                {isLinker ? (
                  <>
                    <circle
                      cx={atom.x2d}
                      cy={atom.y2d}
                      r={9}
                      fill={darkMode ? '#1E1B4B' : '#F5F3FF'}
                      stroke="#7C3AED"
                      strokeWidth={1.2}
                      strokeDasharray="2,2"
                    />
                    <text
                      x={atom.x2d}
                      y={atom.y2d + 5}
                      textAnchor="middle"
                      fontSize={14}
                      fontWeight={700}
                      fontFamily="IBM Plex Mono, monospace"
                      fill="#7C3AED"
                    >
                      *
                    </text>
                  </>
                ) : label ? (
                  <>
                    <circle
                      cx={atom.x2d}
                      cy={atom.y2d}
                      r={10.5}
                      fill={darkMode ? '#0F131C' : '#FFFFFF'}
                    />
                    <text
                      x={atom.x2d}
                      y={atom.y2d + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fontFamily="IBM Plex Mono, monospace"
                      fill={col}
                    >
                      {label}
                    </text>
                  </>
                ) : (
                  <circle
                    cx={atom.x2d}
                    cy={atom.y2d}
                    r={3.5}
                    fill={isHighlighted ? '#2563EB' : 'transparent'}
                  />
                )}
              </g>
            );
          })}
        </svg>

        <div className="pointer-events-none absolute top-2 left-3 text-[10.5px] text-slate-400 dark:text-slate-500">
          {graph.atoms.length === 0
            ? '点击上方预制片段（苯环/六元环/羰基等）或空白处自由绘制，实时预测理论红外光谱'
            : isPolymer && showPolymerDimer
              ? '当前展示 2 个相连重复单元（编辑左侧第 1 单元时，第 2 单元与预测光谱将同步实时更新）'
              : '选中预制片段后点击已有原子可直接嫁接；拖拽原子拉伸成键；点击化学键切换单/双/叁键'}
        </div>
      </div>

      {/* Real-time Structural Fitting Telemetry Strip */}
      <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1119] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span className="font-semibold text-slate-900 dark:text-slate-100">{formula}</span>
          <span aria-hidden="true">·</span>
          <span>MW {molecularWeight.toFixed(1)}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate max-w-[210px] font-sans">
            {functionalGroups.length > 0 ? functionalGroups.join(' / ') : '未检测到典型官能团'}
          </span>
        </div>

        <div className="flex items-center gap-3 font-mono tabular-nums">
          <span className="text-slate-500 dark:text-slate-400">
            实时 HQI{' '}
            <strong className="text-blue-600 dark:text-blue-400">{fitMetrics.hqi.toFixed(1)}%</strong>
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            官能团区 <strong className="text-slate-900 dark:text-slate-100">{fitMetrics.functionalGroupMatch.toFixed(1)}%</strong>
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            指纹区 <strong className="text-slate-900 dark:text-slate-100">{fitMetrics.fingerprintMatch.toFixed(1)}%</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
