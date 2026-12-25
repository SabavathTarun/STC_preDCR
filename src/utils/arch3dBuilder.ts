import * as THREE from 'three';
import { CadProject, Point2D } from '../types/cad';
import {
  computeCornerSplayPolygon,
  computeOutwardStripPolygon,
  computePerpendicularOffsetPolygon,
  getPolygonEdges,
  getRectCorners,
  isPointInPolygon,
  polygonCentroid,
  resolveEdgeConfigs,
  sanitizePolygon,
} from './geometry';

export type RenderStyleId =
  | 'modern_teak'
  | 'glass_concrete'
  | 'telangana_warm'
  | 'clay_model';

export type FloorSliceMode = 'all' | 'no_roof' | 'ground' | 'stilt';

export interface StylePalette {
  id: RenderStyleId;
  label: string;
  swatch: string;
  wallColor: number;
  wallRoughness: number;
  slabColor: number;
  accentColor: number;
  accentRoughness: number;
  accentMetalness: number;
  glassColor: number;
  glassOpacity: number;
  frameColor: number;
  parapetColor: number;
  coreColor: number;
}

export const STYLE_PALETTES: StylePalette[] = [
  {
    id: 'modern_teak',
    label: 'Modern Teak',
    swatch: '#e8e4dc',
    wallColor: 0xedeae2,
    wallRoughness: 0.86,
    slabColor: 0x4b5563,
    accentColor: 0x92542b,
    accentRoughness: 0.58,
    accentMetalness: 0.08,
    glassColor: 0x7dd3fc,
    glassOpacity: 0.52,
    frameColor: 0x1f2937,
    parapetColor: 0xd8d3c8,
    coreColor: 0xcbd5e1,
  },
  {
    id: 'glass_concrete',
    label: 'Glass Concrete',
    swatch: '#94a3b8',
    wallColor: 0x9aa3ad,
    wallRoughness: 0.78,
    slabColor: 0x334155,
    accentColor: 0x1e293b,
    accentRoughness: 0.32,
    accentMetalness: 0.72,
    glassColor: 0x38bdf8,
    glassOpacity: 0.62,
    frameColor: 0x0f172a,
    parapetColor: 0x64748b,
    coreColor: 0x475569,
  },
  {
    id: 'telangana_warm',
    label: 'Warm Plaster',
    swatch: '#d6b995',
    wallColor: 0xf1e1cb,
    wallRoughness: 0.9,
    slabColor: 0x8b6f55,
    accentColor: 0xa45d36,
    accentRoughness: 0.68,
    accentMetalness: 0.05,
    glassColor: 0x93c5fd,
    glassOpacity: 0.48,
    frameColor: 0x433022,
    parapetColor: 0xe6d2b6,
    coreColor: 0xd7bfa2,
  },
  {
    id: 'clay_model',
    label: 'Clay Model',
    swatch: '#d4d4d8',
    wallColor: 0xf4f4f5,
    wallRoughness: 0.94,
    slabColor: 0xd4d4d8,
    accentColor: 0xa1a1aa,
    accentRoughness: 0.88,
    accentMetalness: 0.02,
    glassColor: 0xe4e4e7,
    glassOpacity: 0.62,
    frameColor: 0x71717a,
    parapetColor: 0xe4e4e7,
    coreColor: 0xe4e4e7,
  },
];

// Convert CAD (x, y) [Y-up 2D plan] to Three.js (x, z) [Y-up 3D world]
// Note: Negating plan Y so North (+Y in plan) points toward -Z in 3D,
// keeping East (+X) to the right and South (-Y) facing the +Z front camera.
function toShape(pts: Point2D[], cx: number, cz: number): THREE.Shape {
  const s = new THREE.Shape();
  pts.forEach((p, i) => {
    const sx = p.x - cx;
    const sy = p.y - cz; // Shape lives in XY; rotated -PI/2 around X maps +Y -> -Z
    if (i === 0) s.moveTo(sx, sy);
    else s.lineTo(sx, sy);
  });
  s.closePath();
  return s;
}

function makeHorizontalPolyGeo(
  pts: Point2D[],
  thickness: number,
  cx: number,
  cz: number,
  bevel = false
): THREE.ExtrudeGeometry {
  const shape = toShape(pts, cx, cz);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel,
    bevelThickness: bevel ? 0.03 : 0,
    bevelSize: bevel ? 0.03 : 0,
    bevelSegments: bevel ? 1 : 0,
  });
  // Rotate so extrusion depth rises upward along +Y
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function makePlasterTexture(hex: number, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const col = new THREE.Color(hex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 256, 256);

  // Deterministic subtle trowel grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1800; i++) {
    const d = Math.round((rand() - 0.5) * 14);
    ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r + d))},${Math.max(
      0,
      Math.min(255, g + d)
    )},${Math.max(0, Math.min(255, b + d))})`;
    ctx.fillRect(rand() * 256, rand() * 256, 3, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.25, 0.25);
  tex.anisotropy = maxAniso;
  return tex;
}

function makeAsphaltTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2d333d';
  ctx.fillRect(0, 0, 256, 256);
  let seed = 4201;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const v = 38 + Math.round(rand() * 22);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  for (let x = 8; x < 256; x += 64) {
    ctx.fillRect(x, 125, 32, 6);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.18, 0.18);
  tex.anisotropy = maxAniso;
  return tex;
}

function makeWoodLouverTexture(hex: number, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const col = new THREE.Color(hex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  for (let x = 0; x < 128; x += 16) {
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, 0, 12, 128);
    ctx.fillStyle = `rgb(${Math.max(0, r - 35)},${Math.max(0, g - 28)},${Math.max(0, b - 20)})`;
    ctx.fillRect(x + 12, 0, 4, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.6, 0.5);
  tex.anisotropy = maxAniso;
  return tex;
}

function createTreeGroup(
  trunkMat: THREE.Material,
  foliageMat: THREE.Material,
  foliageDarkMat: THREE.Material,
  scale = 1
): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 2.2, 7), trunkMat);
  trunk.position.y = 1.1;
  trunk.castShadow = true;
  g.add(trunk);

  const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 1), foliageMat);
  c1.position.set(0, 2.8, 0);
  c1.scale.set(1.0, 0.85, 1.0);
  c1.castShadow = true;
  g.add(c1);

  const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 1), foliageDarkMat);
  c2.position.set(0.65, 2.45, 0.45);
  c2.castShadow = true;
  g.add(c2);

  const c3 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 1), foliageMat);
  c3.position.set(-0.6, 2.35, -0.4);
  c3.castShadow = true;
  g.add(c3);

  g.scale.setScalar(scale);
  return g;
}

function createCarGroup(bodyColor: number, isClay: boolean): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xe4e4e7 : bodyColor,
    roughness: isClay ? 0.9 : 0.28,
    metalness: isClay ? 0.05 : 0.62,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xd4d4d8 : 0x1e293b,
    roughness: 0.12,
    metalness: 0.85,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.85 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfde047,
    emissiveIntensity: 0.4,
    roughness: 0.2,
  });

  // Lower chassis
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.56, 4.1), bodyMat);
  lower.position.y = 0.56;
  lower.castShadow = true;
  g.add(lower);

  // Upper cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.54, 2.15), bodyMat);
  cabin.position.set(0, 1.06, -0.15);
  cabin.castShadow = true;
  g.add(cabin);

  // Windscreen strip
  const wind = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.38, 1.85), glassMat);
  wind.position.set(0, 1.05, -0.15);
  g.add(wind);

  // 4 wheels + rims
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.24, 10);
  rimGeo.rotateZ(Math.PI / 2);
  [
    [-0.86, 0.32, 1.25],
    [0.86, 0.32, 1.25],
    [-0.86, 0.32, -1.25],
    [0.86, 0.32, -1.25],
  ].forEach(([wx, wy, wz]) => {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, wy, wz);
    g.add(w);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(wx, wy, wz);
    g.add(r);
  });

  // Headlights
  [-0.6, 0.6].forEach((hx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.08), lampMat);
    hl.position.set(hx, 0.62, 2.05);
    g.add(hl);
  });

  return g;
}

export interface BuiltModelInfo {
  group: THREE.Group;
  center: THREE.Vector3;
  size: THREE.Vector3;
  radius: number;
  totalHeight: number;
  disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  };
}

export function buildArchitectural3DModel(
  project: CadProject,
  styleId: RenderStyleId,
  sliceMode: FloorSliceMode,
  maxAniso: number
): BuiltModelInfo {
  const palette = STYLE_PALETTES.find((p) => p.id === styleId) ?? STYLE_PALETTES[0];
  const isClay = styleId === 'clay_model';
  const group = new THREE.Group();

  const textures: THREE.Texture[] = [];
  const wallTex = makePlasterTexture(palette.wallColor, maxAniso);
  const woodTex = makeWoodLouverTexture(palette.accentColor, maxAniso);
  const roadTex = makeAsphaltTexture(maxAniso);
  textures.push(wallTex, woodTex, roadTex);

  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    roughness: palette.wallRoughness,
    metalness: 0.04,
  });
  const slabMat = new THREE.MeshStandardMaterial({
    color: palette.slabColor,
    roughness: isClay ? 0.92 : 0.72,
    metalness: isClay ? 0.02 : 0.1,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    map: styleId === 'modern_teak' || styleId === 'telangana_warm' ? woodTex : undefined,
    color: styleId === 'modern_teak' || styleId === 'telangana_warm' ? 0xffffff : palette.accentColor,
    roughness: palette.accentRoughness,
    metalness: palette.accentMetalness,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: palette.glassColor,
    transparent: true,
    opacity: palette.glassOpacity,
    roughness: 0.12,
    metalness: 0.25,
    reflectivity: 0.9,
    clearcoat: 0.85,
  });
  const railingGlassMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xd4d4d8 : 0xbae6fd,
    transparent: true,
    opacity: isClay ? 0.55 : 0.36,
    roughness: 0.15,
    metalness: 0.35,
    depthWrite: false,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: palette.frameColor,
    roughness: 0.38,
    metalness: isClay ? 0.05 : 0.65,
  });
  const parapetMat = new THREE.MeshStandardMaterial({
    color: palette.parapetColor,
    roughness: 0.85,
    metalness: 0.04,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: palette.coreColor,
    roughness: 0.82,
    metalness: 0.08,
  });
  const roadMat = new THREE.MeshStandardMaterial({
    map: isClay ? undefined : roadTex,
    color: isClay ? 0xd1d5db : 0xffffff,
    roughness: 0.9,
    metalness: 0.04,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xc4c4cc : 0x94a3b8,
    roughness: 0.85,
  });
  const groundMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xe5e7eb : 0x6b7f5a,
    roughness: 0.96,
    metalness: 0.0,
  });
  const plotPadMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xdedee3 : 0xd6d3cb,
    roughness: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const parkMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xd4d4d8 : 0x4d7c43,
    roughness: 0.94,
  });
  const contextMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xd8d8df : 0x9ca3af,
    roughness: 0.9,
    transparent: true,
    opacity: isClay ? 0.55 : 0.34,
  });
  const trunkMat = new THREE.MeshStandardMaterial({ color: isClay ? 0xa1a1aa : 0x6b4c35, roughness: 0.94 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: isClay ? 0xd4d4d8 : 0x4f7c42, roughness: 0.88 });
  const foliageDarkMat = new THREE.MeshStandardMaterial({ color: isClay ? 0xbebec6 : 0x3b6132, roughness: 0.9 });
  const solarMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xa1a1aa : 0x1d4ed8,
    roughness: 0.2,
    metalness: 0.72,
  });
  const tankMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xe4e4e7 : 0x1e293b,
    roughness: 0.55,
    metalness: 0.15,
  });
  const setbackLineMat = new THREE.LineBasicMaterial({ color: 0x0ea5e9 });

  const { site, floorLevels, projectType, entities } = project;
  const keepExplicit =
    Array.isArray(site.edgeConfigs) && site.edgeConfigs.length === site.plotPolygon.length;
  const rawPlot =
    site.plotPolygon.length >= 3 ? site.plotPolygon : getRectCorners(0, 0, site.plotWidth, site.plotDepth);
  const plotPoly = sanitizePolygon(rawPlot, 0.05, !keepExplicit);
  const edges = getPolygonEdges(plotPoly);
  const edgeCfgs = resolveEdgeConfigs(plotPoly, site);

  const pc = polygonCentroid(plotPoly);
  const cx = pc.x;
  const cz = pc.y; // mapped into Shape Y -> -Z in Three.js

  // 1. Extended natural ground plane (never floats in empty void!)
  const groundSize = Math.max(260, Math.max(site.plotWidth, site.plotDepth) * 9);
  const groundPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(groundSize, groundSize).rotateX(-Math.PI / 2),
    groundMat
  );
  groundPlane.position.y = -0.08;
  groundPlane.receiveShadow = true;
  group.add(groundPlane);

  // 2. Plot courtyard pad (exact polygon, follows any slanted edge!)
  const plotPad = new THREE.Mesh(makeHorizontalPolyGeo(plotPoly, 0.12, cx, cz), plotPadMat);
  plotPad.position.y = -0.02;
  plotPad.receiveShadow = true;
  group.add(plotPad);

  // 3. Parallel inclined roads + curbs + abutting plot context buildings
  edges.forEach((edge, i) => {
    const cfg = edgeCfgs[i] ?? { roadWidth: 0, setback: 1.5 };
    if (cfg.roadWidth > 0) {
      const visualRd = Math.max(5.5, Math.min(cfg.roadWidth, 14));
      const rdPts = computeOutwardStripPolygon(edge, visualRd, 18, 18);
      const rdMesh = new THREE.Mesh(makeHorizontalPolyGeo(rdPts, 0.08, cx, cz), roadMat);
      rdMesh.position.y = -0.05;
      rdMesh.receiveShadow = true;
      group.add(rdMesh);

      // Raised concrete curb along plot edge
      const curbPts = computeOutwardStripPolygon(edge, 0.45, 0.2, 0.2);
      const curbMesh = new THREE.Mesh(makeHorizontalPolyGeo(curbPts, 0.16, cx, cz), curbMat);
      curbMesh.position.y = -0.02;
      curbMesh.receiveShadow = true;
      group.add(curbMesh);

      // Street avenue trees along outer edge of wide roads
      if (edge.length >= 10) {
        const treeCount = Math.min(4, Math.max(1, Math.floor(edge.length / 9)));
        for (let t = 0; t < treeCount; t++) {
          const frac = (t + 0.5) / treeCount;
          const px = edge.start.x + (edge.end.x - edge.start.x) * frac + edge.outwardNormal.x * (visualRd + 1.4);
          const py = edge.start.y + (edge.end.y - edge.start.y) * frac + edge.outwardNormal.y * (visualRd + 1.4);
          const tree = createTreeGroup(trunkMat, foliageMat, foliageDarkMat, 0.85 + (t % 2) * 0.18);
          tree.position.set(px - cx, -0.05, -(py - cz));
          group.add(tree);
        }
      }
    } else if (projectType === 'building_permission') {
      // Subtle translucent neighbor massing on non-road sides
      const nPts = computeOutwardStripPolygon(edge, 7.5, -0.8, -0.8);
      const ctxMesh = new THREE.Mesh(
        makeHorizontalPolyGeo(nPts, 4.2 + (i % 2) * 2.4, cx, cz),
        contextMat
      );
      ctxMesh.position.y = 0;
      group.add(ctxMesh);
    }
  });

  // Corner splays visual triangles
  for (let i = 0; i < edges.length; i++) {
    const prev = (i - 1 + edges.length) % edges.length;
    if ((edgeCfgs[prev]?.roadWidth ?? 0) > 0 && (edgeCfgs[i]?.roadWidth ?? 0) > 0 && site.splaySize > 0) {
      const spPts = computeCornerSplayPolygon(edges[prev], edges[i], Math.max(1.5, site.splaySize));
      const spMesh = new THREE.Mesh(makeHorizontalPolyGeo(spPts, 0.14, cx, cz), curbMat);
      spMesh.position.y = -0.01;
      group.add(spMesh);
    }
  }

  // Compound wall along non-road edges & flanking entry gate
  edges.forEach((edge, i) => {
    const isRoad = (edgeCfgs[i]?.roadWidth ?? 0) > 0;
    const wH = isRoad ? 1.55 : 1.95;
    const wallThickness = 0.2;
    const wallPts = computeOutwardStripPolygon(
      { ...edge, outwardNormal: edge.inwardNormal },
      wallThickness,
      0,
      0
    );
    if (isRoad && i === 0 && edge.length > 8) {
      // Leave a 4.5m entry gate opening on first road edge
      const gap = Math.min(4.5, edge.length * 0.35);
      const leftLen = (edge.length - gap) / 2;
      const midA = {
        x: edge.start.x + edge.unitDir.x * leftLen,
        y: edge.start.y + edge.unitDir.y * leftLen,
      };
      const midB = {
        x: edge.end.x - edge.unitDir.x * leftLen,
        y: edge.end.y - edge.unitDir.y * leftLen,
      };
      [
        { s: edge.start, e: midA },
        { s: midB, e: edge.end },
      ].forEach((seg) => {
        const subEdge = { ...edge, start: seg.s, end: seg.e, outwardNormal: edge.inwardNormal };
        const pts = computeOutwardStripPolygon(subEdge, wallThickness, 0, 0);
        const m = new THREE.Mesh(makeHorizontalPolyGeo(pts, wH, cx, cz), parapetMat);
        m.position.y = 0.1;
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
      });
      // Gate pillars
      [midA, midB].forEach((gp) => {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.05, 0.45), accentMat);
        pil.position.set(gp.x - cx, 1.12, -(gp.y - cz));
        pil.castShadow = true;
        group.add(pil);
      });
    } else {
      const m = new THREE.Mesh(makeHorizontalPolyGeo(wallPts, wH, cx, cz), parapetMat);
      m.position.y = 0.1;
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
  });

  let totalHeight = 6;

  // =========================================================================
  // CASE A: LAYOUT / GATED COMMUNITY MASTER PLAN 3D
  // =========================================================================
  if (projectType === 'layout_permission' || projectType === 'gated_community') {
    const layoutEnts = entities.filter((e) => e.sheet === 'master_layout');
    layoutEnts.forEach((ent, idx) => {
      const w = ent.width ?? 0;
      const h = ent.height ?? 0;
      if (w < 0.5 || h < 0.5) return;
      const ex = ent.x + w / 2 - cx;
      const ez = -(ent.y + h / 2 - cz);
      if (ent.layer === 'BN_InternalRoad') {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, h), roadMat);
        m.position.set(ex, 0.1, ez);
        m.receiveShadow = true;
        group.add(m);
      } else if (ent.layer === 'BN_OpenSpace') {
        const park = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, h), parkMat);
        park.position.set(ex, 0.12, ez);
        park.receiveShadow = true;
        group.add(park);
        for (let t = 0; t < 4; t++) {
          const tree = createTreeGroup(trunkMat, foliageMat, foliageDarkMat, 0.9 + (t % 2) * 0.2);
          tree.position.set(
            ex + (t % 2 === 0 ? -w * 0.26 : w * 0.26),
            0.16,
            ez + (t < 2 ? -h * 0.25 : h * 0.25)
          );
          group.add(tree);
        }
      } else if (ent.layer === 'BN_Amenity' || ent.layer === 'BN_SocialInfra') {
        const club = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 6.2, h * 0.82), wallMat);
        club.position.set(ex, 3.2, ez);
        club.castShadow = true;
        club.receiveShadow = true;
        group.add(club);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.45, h * 0.88), slabMat);
        roof.position.set(ex, 6.42, ez);
        roof.castShadow = true;
        group.add(roof);
      } else if (ent.layer === 'BN_SubPlot') {
        if (projectType === 'gated_community') {
          const vh = 5.8 + (idx % 3) * 0.5;
          const villa = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, vh, h * 0.68), wallMat);
          villa.position.set(ex, vh / 2 + 0.1, ez);
          villa.castShadow = true;
          villa.receiveShadow = true;
          group.add(villa);
          const vRoof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.36, h * 0.74), slabMat);
          vRoof.position.set(ex, vh + 0.28, ez);
          vRoof.castShadow = true;
          group.add(vRoof);
        } else {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(w - 0.3, 0.16, h - 0.3), parapetMat);
          pad.position.set(ex, 0.14, ez);
          pad.receiveShadow = true;
          group.add(pad);
        }
      }
    });
    totalHeight = 10;
  } else {
    // =========================================================================
    // CASE B: BUILDING PERMISSION (Exact Polygon + Inclined Facades + Floors)
    // =========================================================================
    const sbOffsets = edgeCfgs.map((c) => Math.max(0, c.setback));
    const sbPoly = computePerpendicularOffsetPolygon(plotPoly, sbOffsets);

    // Draw crisp cyan setback boundary line on courtyard floor
    if (sbPoly.length >= 3) {
      const linePts = [...sbPoly, sbPoly[0]].map((p) => new THREE.Vector3(p.x - cx, 0.16, -(p.y - cz)));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
      group.add(new THREE.Line(lineGeo, setbackLineMat));
    }

    const sanitizedBua =
      site.builtUpPolygon && site.builtUpPolygon.length >= 3
        ? sanitizePolygon(site.builtUpPolygon)
        : undefined;
    const buaFits =
      sanitizedBua &&
      sanitizedBua.length >= 3 &&
      sanitizedBua.every((pt) => isPointInPolygon(pt, plotPoly, 0.3));
    const bldgPoly = buaFits ? sanitizedBua! : sbPoly;
    const bldgEdges = getPolygonEdges(bldgPoly);
    const bldgCentroid = polygonCentroid(bldgPoly);

    let yCursor = 0.1;

    // Plinth Base
    const plinthH = Math.max(0.3, site.plinthHeight || 0.6);
    const plinth = new THREE.Mesh(makeHorizontalPolyGeo(bldgPoly, plinthH, cx, cz, true), slabMat);
    plinth.position.y = yCursor;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);
    yCursor += plinthH;

    // Stilt Floor Parking (Open RCC columns + parked sedans!)
    if (site.hasStilt) {
      const stiltH = Math.max(2.4, site.stiltHeight || 2.8);
      // Columns along perimeter corners & center
      bldgPoly.forEach((pt) => {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.42, stiltH, 0.42), coreMat);
        col.position.set(pt.x - cx, yCursor + stiltH / 2, -(pt.y - cz));
        col.castShadow = true;
        col.receiveShadow = true;
        group.add(col);
      });
      // Midpoint columns on long edges
      bldgEdges.forEach((e) => {
        if (e.length > 7) {
          const steps = Math.max(1, Math.floor(e.length / 6));
          for (let k = 1; k < steps; k++) {
            const f = k / steps;
            const px = e.start.x + (e.end.x - e.start.x) * f + e.inwardNormal.x * 0.25;
            const py = e.start.y + (e.end.y - e.start.y) * f + e.inwardNormal.y * 0.25;
            const col = new THREE.Mesh(new THREE.BoxGeometry(0.38, stiltH, 0.38), coreMat);
            col.position.set(px - cx, yCursor + stiltH / 2, -(py - cz));
            col.castShadow = true;
            group.add(col);
          }
        }
      });

      // Central elevator & stair core block inside stilt
      const coreMesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, stiltH, 2.8), coreMat);
      coreMesh.position.set(bldgCentroid.x - cx, yCursor + stiltH / 2, -(bldgCentroid.y - cz));
      coreMesh.castShadow = true;
      coreMesh.receiveShadow = true;
      group.add(coreMesh);

      // Composite parked cars inside stilt bays
      const carColors = [0x1d4ed8, 0xdc2626, 0x334155, 0xf8fafc];
      const carOffsets = [
        [-4.2, -2.5],
        [-1.2, -2.5],
        [4.2, -2.5],
        [-3.8, 2.6],
      ];
      carOffsets.forEach(([ox, oz], ci) => {
        const testPt = { x: bldgCentroid.x + ox, y: bldgCentroid.y + oz };
        if (isPointInPolygon(testPt, bldgPoly, 0)) {
          const car = createCarGroup(carColors[ci % carColors.length], isClay);
          car.position.set(testPt.x - cx, yCursor, -(testPt.y - cz));
          group.add(car);
        }
      });

      yCursor += stiltH;
      // Stilt soffit slab
      const stiltSlab = new THREE.Mesh(makeHorizontalPolyGeo(bldgPoly, 0.24, cx, cz, true), slabMat);
      stiltSlab.position.y = yCursor;
      stiltSlab.castShadow = true;
      stiltSlab.receiveShadow = true;
      group.add(stiltSlab);
      yCursor += 0.24;
    }

    // Filter visible habitable floors based on sliceMode
    const visibleFloors =
      sliceMode === 'stilt'
        ? []
        : sliceMode === 'ground'
        ? floorLevels.slice(0, 1)
        : floorLevels;

    visibleFloors.forEach((lvl, fIdx) => {
      const fH = Math.max(2.7, lvl.height || site.floorHeight || 3.0);
      const isTopSlice = sliceMode === 'ground' || (sliceMode === 'no_roof' && fIdx === visibleFloors.length - 1);

      // Slightly recessed inner shell so floor slab ledges pop crisply!
      const wallH = fH - 0.22;
      const bodyGeo = makeHorizontalPolyGeo(bldgPoly, wallH, cx, cz);

      if (sliceMode === 'ground' && fIdx === 0) {
        // Cutaway open-top walls + interior room blocks so user sees 3D floor plan!
        const roomEnts = entities.filter(
          (e) => e.sheet === 'floor_plan' && (e.levelIndex ?? 0) === lvl.index && e.layer === 'BN_Room'
        );
        const lowShell = new THREE.Mesh(makeHorizontalPolyGeo(bldgPoly, 1.35, cx, cz), wallMat);
        lowShell.position.y = yCursor;
        lowShell.castShadow = true;
        lowShell.receiveShadow = true;
        group.add(lowShell);
        roomEnts.forEach((rm) => {
          const rw = rm.width ?? 2;
          const rh = rm.height ?? 2;
          const rmFloor = new THREE.Mesh(
            new THREE.BoxGeometry(rw - 0.14, 0.08, rh - 0.14),
            rm.label.toLowerCase().includes('bath') || rm.label.toLowerCase().includes('toilet')
              ? glassMat
              : parapetMat
          );
          rmFloor.position.set(rm.x + rw / 2 - cx, yCursor + 1.38, -(rm.y + rh / 2 - cz));
          group.add(rmFloor);
        });
      } else {
        const bodyMesh = new THREE.Mesh(bodyGeo, wallMat);
        bodyMesh.position.y = yCursor;
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);

        // Add windows, chajjas, vertical wood louvers, & cantilevered balconies along EVERY edge (inclined too!)
        bldgEdges.forEach((edge, ei) => {
          if (edge.length < 3.4) return;
          // In Three.js rotateY(θ): local +X -> (cos θ, 0, -sin θ) and local +Z -> (sin θ, 0, cos θ).
          // With CAD (x, y) mapped to 3D (x, 0, -y), outwardNormal (uy, -ux) maps to (uy, 0, ux).
          const edgeAngle = Math.atan2(edge.unitDir.y, edge.unitDir.x);
          const matchedPlotEdgeIdx =
            bldgEdges.length === edges.length
              ? ei
              : edges.reduce((bestIdx, pe, pi) => {
                  const dot =
                    pe.outwardNormal.x * edge.outwardNormal.x +
                    pe.outwardNormal.y * edge.outwardNormal.y;
                  const bestDot =
                    edges[bestIdx].outwardNormal.x * edge.outwardNormal.x +
                    edges[bestIdx].outwardNormal.y * edge.outwardNormal.y;
                  return dot > bestDot ? pi : bestIdx;
                }, 0);
          const edgeHasRoad = (edgeCfgs[matchedPlotEdgeIdx]?.roadWidth ?? 0) > 0;
          const winCount = Math.max(1, Math.min(6, Math.floor(edge.length / 4.2)));

          for (let wi = 0; wi < winCount; wi++) {
            const frac = (wi + 0.5) / winCount;
            const wx = edge.start.x + (edge.end.x - edge.start.x) * frac + edge.outwardNormal.x * 0.04;
            const wy = edge.start.y + (edge.end.y - edge.start.y) * frac + edge.outwardNormal.y * 0.04;

            const winW = Math.min(2.1, edge.length / (winCount * 1.48));
            const winH = Math.max(1.25, wallH * 0.52);

            const wg = new THREE.Group();
            wg.position.set(wx - cx, yCursor + wallH * 0.52, -(wy - cz));
            wg.rotation.y = edgeAngle;

            // Dark anodized window frame
            const fr = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.14, winH + 0.14, 0.1), frameMat);
            wg.add(fr);

            // Reflective glass pane
            const pane = new THREE.Mesh(new THREE.BoxGeometry(winW, winH, 0.12), glassMat);
            wg.add(pane);

            // Vertical center mullion
            const mull = new THREE.Mesh(new THREE.BoxGeometry(0.05, winH, 0.14), frameMat);
            wg.add(mull);

            // Projecting chajja sunshade hood (local +Z faces outward)
            const hood = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.45, 0.1, 0.58), slabMat);
            hood.position.set(0, winH / 2 + 0.1, 0.26);
            hood.castShadow = true;
            wg.add(hood);

            // Architectural teakwood vertical fin beside primary facade windows
            if (edgeHasRoad && wi % 2 === 0 && !isClay) {
              const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, wallH, 0.55), accentMat);
              fin.position.set(winW / 2 + 0.28, -0.05, 0.24);
              fin.castShadow = true;
              wg.add(fin);
            }

            group.add(wg);
          }

          // Projecting cantilever balcony on wide road-facing facades (upper floors)
          if (edgeHasRoad && edge.length >= 6.5 && fIdx < visibleFloors.length) {
            const balW = Math.min(5.2, edge.length * 0.42);
            const balD = 1.25;
            const bx = edge.mid.x + edge.outwardNormal.x * (balD / 2);
            const by = edge.mid.y + edge.outwardNormal.y * (balD / 2);

            const bg = new THREE.Group();
            bg.position.set(bx - cx, yCursor, -(by - cz));
            bg.rotation.y = edgeAngle;

            const bSlab = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.18, balD), slabMat);
            bSlab.position.y = 0.09;
            bSlab.castShadow = true;
            bSlab.receiveShadow = true;
            bg.add(bSlab);

            const gRail = new THREE.Mesh(new THREE.BoxGeometry(balW - 0.1, 0.96, 0.06), railingGlassMat);
            gRail.position.set(0, 0.66, balD / 2 - 0.05);
            gRail.renderOrder = 2;
            bg.add(gRail);

            const topRail = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.06, 0.09), frameMat);
            topRail.position.set(0, 1.15, balD / 2 - 0.05);
            bg.add(topRail);

            // Side glass rails
            [-balW / 2 + 0.04, balW / 2 - 0.04].forEach((sx) => {
              const sRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.96, balD), railingGlassMat);
              sRail.position.set(sx, 0.66, 0);
              sRail.renderOrder = 2;
              bg.add(sRail);
            });

            // Warm soffit accent strip under upper slab
            const accentBand = new THREE.Mesh(new THREE.BoxGeometry(balW + 0.08, 0.12, balD + 0.04), accentMat);
            accentBand.position.set(0, 0.01, 0);
            bg.add(accentBand);

            group.add(bg);
          }
        });
      }

      yCursor += wallH;

      if (!isTopSlice) {
        // Projecting floor slab ledge with crisp shadow band
        const ledgePoly = computePerpendicularOffsetPolygon(bldgPoly, bldgPoly.map(() => -0.28));
        const slab = new THREE.Mesh(
          makeHorizontalPolyGeo(ledgePoly.length >= 3 ? ledgePoly : bldgPoly, 0.24, cx, cz, true),
          slabMat
        );
        slab.position.y = yCursor;
        slab.castShadow = true;
        slab.receiveShadow = true;
        group.add(slab);
        yCursor += 0.24;
      }
    });

    // Terrace Parapet + Staircase Cabin + Lift Machine Room + OHT + Solar PV Array
    if (sliceMode === 'all') {
      const pH = Math.max(0.95, site.parapetHeight || 1.05);
      bldgEdges.forEach((e) => {
        const paraPts = computeOutwardStripPolygon(
          { ...e, outwardNormal: e.inwardNormal },
          0.22,
          0.02,
          0.02
        );
        const pm = new THREE.Mesh(makeHorizontalPolyGeo(paraPts, pH, cx, cz), parapetMat);
        pm.position.y = yCursor;
        pm.castShadow = true;
        pm.receiveShadow = true;
        group.add(pm);
      });

      // Staircase Cabin Headroom
      const stairX = bldgCentroid.x - 1.4 - cx;
      const stairZ = -(bldgCentroid.y - cz);
      const stairCabin = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.75, 4.1), wallMat);
      stairCabin.position.set(stairX, yCursor + 1.37, stairZ);
      stairCabin.castShadow = true;
      stairCabin.receiveShadow = true;
      group.add(stairCabin);

      const stairRoof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 4.7), slabMat);
      stairRoof.position.set(stairX, yCursor + 2.86, stairZ);
      stairRoof.castShadow = true;
      group.add(stairRoof);

      // Lift Machine Room
      const lmrX = stairX + 2.85;
      const lmr = new THREE.Mesh(new THREE.BoxGeometry(2.3, 3.15, 2.6), coreMat);
      lmr.position.set(lmrX, yCursor + 1.57, stairZ);
      lmr.castShadow = true;
      lmr.receiveShadow = true;
      group.add(lmr);

      const lmrRoof = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.22, 3.0), accentMat);
      lmrRoof.position.set(lmrX, yCursor + 3.25, stairZ);
      lmrRoof.castShadow = true;
      group.add(lmrRoof);

      // Overhead Water Tank (composite stand + cylinder tank + dome lid!)
      const ohtX = lmrX;
      const ohtZ = stairZ;
      const ohtY = yCursor + 3.36;
      [
        [-0.6, -0.6],
        [0.6, -0.6],
        [-0.6, 0.6],
        [0.6, 0.6],
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.75, 0.14), frameMat);
        leg.position.set(ohtX + lx, ohtY + 0.37, ohtZ + lz);
        group.add(leg);
      });
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.45, 16), tankMat);
      tank.position.set(ohtX, ohtY + 1.48, ohtZ);
      tank.castShadow = true;
      group.add(tank);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.92, 0.18, 16), frameMat);
      lid.position.set(ohtX, ohtY + 2.28, ohtZ);
      group.add(lid);

      // Tilted Solar PV Panel Array on roof
      const solarX = stairX - 3.6;
      const solarTest = { x: solarX + cx, y: -(stairZ - cz) };
      if (isPointInPolygon(solarTest, bldgPoly, 0)) {
        const sg = new THREE.Group();
        sg.position.set(solarX, yCursor + 0.55, stairZ);
        for (let pi = 0; pi < 3; pi++) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 1.75), solarMat);
          panel.position.set((pi - 1) * 1.32, 0.25, 0);
          panel.rotation.x = 0.28;
          panel.castShadow = true;
          sg.add(panel);
          const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.08), frameMat);
          strut.position.set((pi - 1) * 1.32, -0.05, 0.4);
          sg.add(strut);
        }
        group.add(sg);
      }

      yCursor += 5.5;
    }

    totalHeight = yCursor;
  }

  // Compute tight building/plot bounds for crisp camera framing
  const plotXs = plotPoly.map((p) => p.x - cx);
  const plotZs = plotPoly.map((p) => -(p.y - cz));
  const sizeX = Math.max(...plotXs) - Math.min(...plotXs);
  const sizeZ = Math.max(...plotZs) - Math.min(...plotZs);
  const size = new THREE.Vector3(sizeX, totalHeight, sizeZ);
  const center = new THREE.Vector3(0, totalHeight * 0.36, 0);
  const radius = Math.max(sizeX, sizeZ, totalHeight) * 0.65;

  // Collect disposables cleanly
  const geometries: THREE.BufferGeometry[] = [];
  const materialsSet = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      if (obj.geometry) geometries.push(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m && materialsSet.add(m));
    }
  });

  return {
    group,
    center,
    size,
    radius,
    totalHeight,
    disposables: {
      geometries,
      materials: Array.from(materialsSet),
      textures,
    },
  };
}
