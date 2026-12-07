import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  MoveUpRight,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type {
  ElementSymbol,
  MolecularGraph,
  VibrationalAssignment,
} from '../types/spectroscopy';
import {
  buildFull3DMolecularGraph,
  expandPolymerRepeatUnits,
  isPolymerGraph,
} from '../engine/chemistryEngine';

interface Molecule3DViewerProps {
  graph: MolecularGraph;
  activeAssignment: VibrationalAssignment | null;
  darkMode: boolean;
}

const CPK_COLORS: Record<ElementSymbol, number> = {
  C: 0x334155,
  H: 0xf1f5f9,
  O: 0xdc2626,
  N: 0x2563eb,
  S: 0xd97706,
  Cl: 0x16a34a,
  F: 0x0d9488,
  Br: 0x991b1b,
  P: 0xea580c,
  '*': 0x7c3aed,
};

const CPK_RADIUS: Record<ElementSymbol, number> = {
  C: 0.36,
  H: 0.22,
  O: 0.33,
  N: 0.34,
  S: 0.42,
  Cl: 0.4,
  F: 0.3,
  Br: 0.43,
  P: 0.4,
  '*': 0.21,
};

const INV_SQRT_MASS: Record<ElementSymbol, number> = {
  H: 1.0,
  C: 0.32,
  N: 0.29,
  O: 0.27,
  F: 0.24,
  P: 0.2,
  S: 0.19,
  Cl: 0.18,
  Br: 0.14,
  '*': 0.12,
};

// Module-scoped reusable vectors to ensure zero GC inside the render loop
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _arrowDir = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface AtomVisualEntry {
  id: string;
  element: ElementSymbol;
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  dispVec: THREE.Vector3;
  active: boolean;
  arrow?: THREE.ArrowHelper;
}

interface BondVisualEntry {
  id: string;
  fromId: string;
  toId: string;
  order: number;
  meshes: THREE.Mesh[];
  active: boolean;
}

export const Molecule3DViewer: React.FC<Molecule3DViewerProps> = ({
  graph,
  activeAssignment,
  darkMode,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [amplitude, setAmplitude] = useState(1.0);
  const [speed, setSpeed] = useState(1.0);
  const [showVectors, setShowVectors] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [repeatUnits, setRepeatUnits] = useState<1 | 2>(2);

  const isPoly = useMemo(() => isPolymerGraph(graph), [graph]);
  const displayGraph = useMemo(
    () => (isPoly ? expandPolymerRepeatUnits(graph, repeatUnits) : graph),
    [graph, isPoly, repeatUnits]
  );
  const full3D = useMemo(() => buildFull3DMolecularGraph(displayGraph), [displayGraph]);

  // Mutable refs for live render loop without tearing down WebGL context
  const stateRef = useRef({
    isPlaying,
    amplitude,
    speed,
    showVectors,
    darkMode,
    activeAssignment,
  });
  stateRef.current = {
    isPlaying,
    amplitude,
    speed,
    showVectors,
    darkMode,
    activeAssignment,
  };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    moleculeGroup: THREE.Group;
    atomEntries: Map<string, AtomVisualEntry>;
    bondEntries: BondVisualEntry[];
    bgColor: THREE.Color;
    groundMesh: THREE.Mesh;
    resetCameraTarget: boolean;
    idealCameraZ: number;
  } | null>(null);

  // Initialize Three.js WebGLRenderer, RoomEnvironment PBR, lighting rig & animation loop ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(240, container.clientWidth);
    const height = Math.max(200, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const initBg = stateRef.current.darkMode ? 0x0d1119 : 0xf8fafc;
    scene.background = new THREE.Color(initBg);
    scene.fog = new THREE.Fog(initBg, 14, 32);

    // Procedural Studio Environment Reflection (RoomEnvironment)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 1.4, 8.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.6;
    controls.maxDistance = 22;

    // 3-Point Warm/Cool Studio Rig
    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.65);
    keyLight.position.set(6, 9, 7);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
    rimLight.position.set(-7, -3, -6);
    scene.add(rimLight);

    // Subtle studio contact shadow plane beneath molecule
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.24)');
      grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.08)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const groundGeo = new THREE.PlaneGeometry(8.5, 8.5);
    const groundMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = -2.65;
    scene.add(groundMesh);

    const moleculeGroup = new THREE.Group();
    scene.add(moleculeGroup);

    sceneRefs.current = {
      scene,
      camera,
      controls,
      moleculeGroup,
      atomEntries: new Map(),
      bondEntries: [],
      bgColor: new THREE.Color(initBg),
      groundMesh,
      resetCameraTarget: false,
      idealCameraZ: 10.2,
    };

    // ResizeObserver for crisp layout sync
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(180, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    // Animation loop with software-WebGL fenceSync afterDraw pacing
    const clock = new THREE.Clock();
    let phase = 0;
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(0.06, clock.getDelta());
      const st = stateRef.current;
      const refs = sceneRefs.current;

      if (refs) {
        // Sync theme background smoothly
        const targetHex = st.darkMode ? 0x0d1119 : 0xf8fafc;
        if (refs.bgColor.getHex() !== targetHex) {
          refs.bgColor.setHex(targetHex);
          refs.scene.background = refs.bgColor;
          if (refs.scene.fog instanceof THREE.Fog) {
            refs.scene.fog.color.copy(refs.bgColor);
          }
          (refs.groundMesh.material as THREE.MeshBasicMaterial).opacity = st.darkMode ? 0.35 : 0.72;
        }

        // Smooth camera reset damping if requested
        if (refs.resetCameraTarget) {
          const tz = refs.idealCameraZ;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, 0, 7, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, 1.5, 7, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, tz, 7, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, 0, 7, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, 0, 7, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, 0, 7, dt);
          if (camera.position.distanceTo(_vA.set(0, 1.5, tz)) < 0.06) {
            refs.resetCameraTarget = false;
          }
        }

        if (st.isPlaying && st.activeAssignment) {
          phase += dt * 5.8 * st.speed;
        }
        const wave = st.activeAssignment ? Math.sin(phase) * 0.34 * st.amplitude : 0;

        // Update atomic positions along normal-mode displacement vectors
        for (const entry of refs.atomEntries.values()) {
          if (entry.active && st.activeAssignment) {
            entry.mesh.position.set(
              entry.basePos.x + entry.dispVec.x * wave,
              entry.basePos.y + entry.dispVec.y * wave,
              entry.basePos.z + entry.dispVec.z * wave
            );
            if (entry.arrow) {
              entry.arrow.visible = st.showVectors && entry.dispVec.lengthSq() > 0.004;
              if (entry.arrow.visible) {
                entry.arrow.position.copy(entry.mesh.position);
                const sign = wave >= 0 ? 1 : -1;
                _arrowDir.copy(entry.dispVec).multiplyScalar(sign).normalize();
                entry.arrow.setDirection(_arrowDir);
                const arrowLen = Math.max(
                  0.32,
                  entry.dispVec.length() * (0.55 + Math.abs(wave) * 1.4)
                );
                entry.arrow.setLength(arrowLen, 0.16, 0.1);
              }
            }
          } else {
            entry.mesh.position.copy(entry.basePos);
            if (entry.arrow) entry.arrow.visible = false;
          }
        }

        // Update dynamic bond cylinders to stay locked to vibrating atoms
        for (const bond of refs.bondEntries) {
          const fromEntry = refs.atomEntries.get(bond.fromId);
          const toEntry = refs.atomEntries.get(bond.toId);
          if (!fromEntry || !toEntry) continue;

          _vA.copy(fromEntry.mesh.position);
          _vB.copy(toEntry.mesh.position);
          _dir.subVectors(_vB, _vA);
          const len = _dir.length();
          if (len < 0.001) continue;
          _mid.addVectors(_vA, _vB).multiplyScalar(0.5);
          _dir.divideScalar(len);
          _quat.setFromUnitVectors(_up, _dir);

          // Perpendicular offset vector for double/triple bonds
          if (Math.abs(_dir.z) < 0.9) {
            _perp.set(0, 0, 1).cross(_dir).normalize();
          } else {
            _perp.set(1, 0, 0).cross(_dir).normalize();
          }

          const count = bond.meshes.length;
          const spacing = count === 2 ? 0.105 : count === 3 ? 0.115 : 0;
          for (let i = 0; i < count; i++) {
            const offset = count === 1 ? 0 : (i - (count - 1) / 2) * spacing;
            const m = bond.meshes[i];
            m.position.copy(_mid).addScaledVector(_perp, offset);
            m.quaternion.copy(_quat);
            m.scale.set(1, len, 1);
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const onControlsStart = () => {
      if (sceneRefs.current) sceneRefs.current.resetCameraTarget = false;
    };
    controls.addEventListener('start', onControlsStart);

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.removeEventListener('start', onControlsStart);
      ro.disconnect();
      controls.dispose();
      envTex.dispose();
      shadowTex.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      renderer.dispose();
    };
  }, []);

  // Rebuild 3D Ball-and-Stick meshes & compute physics-based normal-mode displacement vectors
  // whenever molecular structure or active vibrational assignment changes!
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    // Dispose old meshes cleanly
    refs.moleculeGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    refs.moleculeGroup.clear();
    refs.atomEntries.clear();
    refs.bondEntries = [];

    const activeAtoms = new Set(activeAssignment?.atomIds ?? []);
    const activeBonds = new Set(activeAssignment?.bondIds ?? []);
    // Mirror active vibration selection onto all expanded polymer repeat units (u2_, ...)
    if (isPoly && repeatUnits > 1) {
      for (const id of Array.from(activeAtoms)) {
        for (let u = 2; u <= repeatUnits; u++) activeAtoms.add(`u${u}_${id}`);
      }
      for (const id of Array.from(activeBonds)) {
        for (let u = 2; u <= repeatUnits; u++) activeBonds.add(`u${u}_${id}`);
      }
    }

    // If a parent heavy atom is active, also include its directly attached implicit H when mode involves X-H
    const modeLabel = activeAssignment?.vibrationLabel ?? '';
    const involvesH = /H\)|-H|CH|NH|OH/i.test(modeLabel);
    if (involvesH) {
      for (const b of full3D.bonds) {
        const aFrom = full3D.atoms.find((a) => a.id === b.from);
        const aTo = full3D.atoms.find((a) => a.id === b.to);
        if (!aFrom || !aTo) continue;
        if (activeAtoms.has(aFrom.id) && aTo.element === 'H') {
          activeAtoms.add(aTo.id);
          activeBonds.add(b.id);
        } else if (activeAtoms.has(aTo.id) && aFrom.element === 'H') {
          activeAtoms.add(aFrom.id);
          activeBonds.add(b.id);
        }
      }
    }

    const sphereGeo = new THREE.SphereGeometry(1, 28, 22);
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 16);

    // Compute centroid of active atoms (used for ring breathing & bending modes)
    const activeCentroid = new THREE.Vector3();
    let activeCount = 0;
    for (const atom of full3D.atoms) {
      if (activeAtoms.has(atom.id)) {
        activeCentroid.x += atom.x3d;
        activeCentroid.y += atom.y3d;
        activeCentroid.z += atom.z3d;
        activeCount++;
      }
    }
    if (activeCount > 0) activeCentroid.divideScalar(activeCount);

    // 1. Create Atom Spheres (CPK Ceramic/Lacquer PBR; polymer '*' chain ends use translucent violet cap)
    for (const atom of full3D.atoms) {
      const isAct = activeAtoms.has(atom.id);
      const isLinker = atom.element === '*';
      const radius = CPK_RADIUS[atom.element] ?? 0.34;
      const mat = new THREE.MeshPhysicalMaterial({
        color: CPK_COLORS[atom.element] ?? 0x64748b,
        roughness: isLinker ? 0.35 : atom.element === 'C' ? 0.34 : 0.22,
        metalness: isLinker ? 0.25 : atom.element === 'C' ? 0.12 : 0.05,
        clearcoat: isLinker ? 0.3 : 0.7,
        clearcoatRoughness: 0.18,
        transparent: isLinker,
        opacity: isLinker ? 0.62 : 1.0,
        emissive: isAct ? new THREE.Color(0x2563eb) : isLinker ? new THREE.Color(0x6d28d9) : new THREE.Color(0x000000),
        emissiveIntensity: isAct ? 0.42 : isLinker ? 0.22 : 0,
      });

      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.scale.setScalar(radius);
      mesh.position.set(atom.x3d, atom.y3d, atom.z3d);
      mesh.castShadow = !isLinker;
      mesh.receiveShadow = true;
      refs.moleculeGroup.add(mesh);

      let arrow: THREE.ArrowHelper | undefined;
      if (isAct) {
        arrow = new THREE.ArrowHelper(
          new THREE.Vector3(0, 1, 0),
          mesh.position,
          0.5,
          0x06b6d4,
          0.16,
          0.1
        );
        arrow.visible = false;
        refs.moleculeGroup.add(arrow);
      }

      refs.atomEntries.set(atom.id, {
        id: atom.id,
        element: atom.element,
        mesh,
        basePos: new THREE.Vector3(atom.x3d, atom.y3d, atom.z3d),
        dispVec: new THREE.Vector3(),
        active: isAct,
        arrow,
      });
    }

    // 2. Create Bond Cylinders (Brushed Metallic Rods — 0.35 roughness delta vs atoms!)
    for (const bond of full3D.bonds) {
      const isAct =
        activeBonds.has(bond.id) ||
        (activeAtoms.has(bond.from) && activeAtoms.has(bond.to));
      const rodCount = bond.order === 3 ? 3 : bond.order >= 1.5 ? 2 : 1;
      const rodRadius = rodCount === 1 ? 0.088 : rodCount === 2 ? 0.056 : 0.044;
      const meshes: THREE.Mesh[] = [];

      for (let i = 0; i < rodCount; i++) {
        const mat = new THREE.MeshStandardMaterial({
          color: isAct ? 0x3b82f6 : 0x94a3b8,
          roughness: isAct ? 0.26 : 0.58,
          metalness: isAct ? 0.45 : 0.38,
          emissive: isAct ? new THREE.Color(0x0ea5e9) : new THREE.Color(0x000000),
          emissiveIntensity: isAct ? 0.38 : 0,
        });
        const m = new THREE.Mesh(cylGeo, mat);
        m.geometry = new THREE.CylinderGeometry(rodRadius, rodRadius, 1, 14);
        m.castShadow = true;
        refs.moleculeGroup.add(m);
        meshes.push(m);
      }

      refs.bondEntries.push({
        id: bond.id,
        fromId: bond.from,
        toId: bond.to,
        order: bond.order,
        meshes,
        active: isAct,
      });
    }

    // 3. Compute Physically-Motivated Normal-Mode Displacement Vectors for Active Vibration
    if (activeAssignment && activeCount > 0) {
      const mode = activeAssignment.modeType;
      const activeBondObjs = refs.bondEntries.filter((b) => b.active);

      if (mode === 'ring_breath') {
        for (const entry of refs.atomEntries.values()) {
          if (!entry.active) continue;
          const radial = entry.basePos.clone().sub(activeCentroid);
          if (radial.lengthSq() > 0.001) {
            radial.normalize().multiplyScalar(0.82);
            entry.dispVec.copy(radial);
          }
        }
      } else if (mode === 'bend_oop') {
        // Out-of-plane oscillation perpendicular to molecular plane (+Z / -Z)
        for (const entry of refs.atomEntries.values()) {
          if (!entry.active) continue;
          const sign = entry.element === 'H' ? 1.0 : -0.35;
          entry.dispVec.set(0, 0, sign * (entry.element === 'H' ? 1.15 : 0.42));
        }
      } else if (mode === 'bend_scissor' || mode === 'bend_rock' || mode === 'bend_wag') {
        // Perpendicular in-plane bending vectors around active bonds
        activeBondObjs.forEach((b, idx) => {
          const e1 = refs.atomEntries.get(b.fromId);
          const e2 = refs.atomEntries.get(b.toId);
          if (!e1 || !e2) return;
          const v = e2.basePos.clone().sub(e1.basePos).normalize();
          const perp = new THREE.Vector3(-v.y, v.x, 0.2).normalize();
          const parity = mode === 'bend_scissor' ? (idx % 2 === 0 ? 1 : -1) : 1;
          const w1 = INV_SQRT_MASS[e1.element] ?? 0.3;
          const w2 = INV_SQRT_MASS[e2.element] ?? 0.3;
          e1.dispVec.addScaledVector(perp, -parity * w1 * 0.75);
          e2.dispVec.addScaledVector(perp, parity * w2 * 1.15);
        });
      } else {
        // stretch_sym or stretch_asym along bond axes scaled by inverse sqrt(mass)
        activeBondObjs.forEach((b, idx) => {
          const e1 = refs.atomEntries.get(b.fromId);
          const e2 = refs.atomEntries.get(b.toId);
          if (!e1 || !e2) return;
          const axis = e2.basePos.clone().sub(e1.basePos).normalize();
          const parity = mode === 'stretch_asym' ? (idx % 2 === 0 ? 1 : -1) : 1;
          const w1 = INV_SQRT_MASS[e1.element] ?? 0.3;
          const w2 = INV_SQRT_MASS[e2.element] ?? 0.3;
          e1.dispVec.addScaledVector(axis, -parity * w1 * 1.2);
          e2.dispVec.addScaledVector(axis, parity * w2 * 1.2);
        });
      }

      // Normalize maximum displacement amplitude so motion looks physically crisp
      let maxDisp = 0;
      for (const entry of refs.atomEntries.values()) {
        maxDisp = Math.max(maxDisp, entry.dispVec.length());
      }
      if (maxDisp > 1.25) {
        for (const entry of refs.atomEntries.values()) {
          entry.dispVec.multiplyScalar(1.25 / maxDisp);
        }
      }
    }

    // Center & auto-position contact shadow below lowest atom + auto-fit camera distance to bounding radius
    let minY = 0;
    let maxRadius = 2.5;
    for (const a of full3D.atoms) {
      if (a.y3d < minY) minY = a.y3d;
      const r = Math.hypot(a.x3d, a.y3d, a.z3d);
      if (r > maxRadius) maxRadius = r;
    }
    refs.groundMesh.position.y = minY - 1.15;
    const desiredZ = Math.max(7.2, Math.min(26, maxRadius * 1.95 + 2.4));
    refs.controls.maxDistance = Math.max(24, desiredZ * 2.2);
    if (Math.abs(refs.idealCameraZ - desiredZ) > 0.6) {
      refs.idealCameraZ = desiredZ;
      refs.resetCameraTarget = true;
    }

    // Clean up temporary shared base geometries
    sphereGeo.dispose();
    cylGeo.dispose();
  }, [full3D, activeAssignment, isPoly, repeatUnits]);

  const handleResetCamera = () => {
    if (sceneRefs.current) {
      sceneRefs.current.resetCameraTarget = true;
    }
  };

  return (
    <div className="relative flex flex-col h-full bg-slate-50 dark:bg-[#0D1119] border-l border-slate-200 dark:border-slate-800 overflow-hidden">
      {/* Minimal Top-Left Spec Header + Polymer Repeat Unit Toggle */}
      <div className="pointer-events-none absolute top-2.5 left-3.5 right-3.5 z-10 flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            3D 球棍模型与振动可视化
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {activeAssignment
              ? `${activeAssignment.wavenumber.toFixed(1)} cm⁻¹ · ${activeAssignment.vibrationLabel}`
              : '拖拽旋转 · 滚轮缩放 · 点击光谱峰启动振动模式'}
          </div>
        </div>
        {isPoly && (
          <div className="pointer-events-auto flex items-center gap-0.5 p-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#141925]/95 text-[10px] font-medium">
            {([2, 1] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRepeatUnits(n)}
                className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap ${
                  repeatUnits === n
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {n} 重复单元
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Isolated Dedicated WebGL Canvas Container */}
      <div ref={mountRef} className="flex-1 w-full h-full min-h-[240px]" />

      {/* Collapsible Bottom Control Dock (Zero backdrop-filter over WebGL!) */}
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[95%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-medium rounded-t-md border border-b-0 border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#141925]/95 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" /> 展开控制
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" /> 隐藏控制
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="flex items-center gap-3 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#141925]/95 shadow-sm text-xs">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              title={isPlaying ? '暂停振动' : '播放振动'}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-[11px] font-medium whitespace-nowrap transition-colors"
            >
              {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {isPlaying ? '暂停' : '播放'}
            </button>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                振幅
              </span>
              <input
                type="range"
                min={0.3}
                max={2.0}
                step={0.1}
                value={amplitude}
                onChange={(e) => setAmplitude(parseFloat(e.target.value))}
                className="w-16 precision-slider"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                频率
              </span>
              <input
                type="range"
                min={0.3}
                max={2.2}
                step={0.1}
                value={speed}
                onChange={(e) => setSpeed(parseFloat(e.target.value))}
                className="w-16 precision-slider"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowVectors((v) => !v)}
              title="显示/隐藏原子位移矢量箭头"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                showVectors
                  ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              <MoveUpRight className="w-3 h-3" />
              矢量
            </button>

            <button
              type="button"
              onClick={handleResetCamera}
              title="复位 3D 视角"
              className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
