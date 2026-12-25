import {
  ACadVersion,
  Arc,
  CadDocument,
  Color,
  DwgWriter,
  DxfWriter,
  Layer,
  Line,
  LineType,
  LineTypeSegment,
  LwPolyline,
  LwPolylineVertex,
  MeasurementUnits,
  TextEntity,
  UnitsType,
  XY,
  XYZ,
} from '@node-projects/acad-ts';
import {
  mapToOfficialBuildNowLayer,
  OFFICIAL_BUILDNOW_LAYER_NAMES,
  OFFICIAL_BUILDNOW_LAYERS,
  OFFICIAL_LAYER_MAP,
} from '../data/buildNowOfficialLayers';
import {
  BUILDNOW_LAYERS,
  getSheetsForProjectType,
  LAYER_MAP,
  SHEET_META,
} from '../data/layers';
import { CadEntity, CadProject, Point2D, SheetId } from '../types/cad';
import { entityBounds, getRectCorners, round2 } from './geometry';

export type CadExportVersion = 'AC1015' | 'AC1027' | 'AC1032';

const VERSION_MAP: Record<CadExportVersion, ACadVersion> = {
  AC1015: ACadVersion.AC1015,
  AC1027: ACadVersion.AC1027,
  AC1032: ACadVersion.AC1032,
};

const SHEET_CONTAINER_LAYER: Record<SheetId, string> = {
  site_plan: '__BN_SitePlan',
  building_section: '__BN_BuildingPlan',
  floor_plan: '__BN_FloorPlan',
  terrace_plan: '__BN_FloorPlan',
  basement_stilt: '__BN_FloorPlan',
  location_contour: '__BN_PrintAdditionalDetails',
  master_layout: '__BN_SubPlotSitePlan',
};

function safeNum(v: number): number {
  return Number.isFinite(v) ? round2(v) : 0;
}

function sanitizeText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 250);
}

function dedupePoints(pts: Point2D[], closed: boolean): Point2D[] {
  const clean: Point2D[] = [];
  for (const p of pts) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.001) {
      clean.push({ x: safeNum(p.x), y: safeNum(p.y) });
    }
  }
  if (closed && clean.length >= 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.001) {
      clean.pop();
    }
  }
  return clean;
}

interface DocBuilder {
  doc: CadDocument;
  entities: NonNullable<CadDocument['entities']>;
  layers: Map<string, Layer>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function touchExtent(b: DocBuilder, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x < b.minX) b.minX = x;
  if (y < b.minY) b.minY = y;
  if (x > b.maxX) b.maxX = x;
  if (y > b.maxY) b.maxY = y;
}

function getLayer(b: DocBuilder, name: string): Layer {
  return b.layers.get(name) ?? b.layers.get('_Hidden') ?? b.layers.get('0')!;
}

function addLwPolyline(b: DocBuilder, layerName: string, pts: Point2D[], closed = true): void {
  const clean = dedupePoints(pts, closed);
  if (closed ? clean.length < 3 : clean.length < 2) return;

  const poly = new LwPolyline();
  poly.layer = getLayer(b, layerName);
  poly.isClosed = closed;
  for (const p of clean) {
    touchExtent(b, p.x, p.y);
    poly.vertices.push(new LwPolylineVertex(new XY(p.x, p.y)));
  }
  b.entities.add(poly);
}

function addLine(
  b: DocBuilder,
  layerName: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return;
  }
  const sx1 = safeNum(x1);
  const sy1 = safeNum(y1);
  const sx2 = safeNum(x2);
  const sy2 = safeNum(y2);
  if (Math.hypot(sx2 - sx1, sy2 - sy1) <= 0.001) return;

  touchExtent(b, sx1, sy1);
  touchExtent(b, sx2, sy2);

  const line = new Line();
  line.layer = getLayer(b, layerName);
  line.startPoint = new XYZ(sx1, sy1, 0);
  line.endPoint = new XYZ(sx2, sy2, 0);
  b.entities.add(line);
}

function addText(
  b: DocBuilder,
  layerName: string,
  x: number,
  y: number,
  height: number,
  text: string
): void {
  const clean = sanitizeText(text);
  if (
    !clean ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return;
  }
  const sx = safeNum(x);
  const sy = safeNum(y);
  const sh = Math.max(0.05, safeNum(height));
  touchExtent(b, sx, sy);
  touchExtent(b, sx + clean.length * sh * 0.5, sy + sh);

  const ent = new TextEntity();
  ent.layer = getLayer(b, layerName);
  ent.value = clean;
  ent.insertPoint = new XYZ(sx, sy, 0);
  ent.height = sh;
  b.entities.add(ent);
}

function addArc(
  b: DocBuilder,
  layerName: string,
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radius) ||
    radius <= 0.001
  ) {
    return;
  }
  const scx = safeNum(cx);
  const scy = safeNum(cy);
  const sr = safeNum(radius);
  touchExtent(b, scx - sr, scy - sr);
  touchExtent(b, scx + sr, scy + sr);

  const arc = new Arc();
  arc.layer = getLayer(b, layerName);
  arc.center = new XYZ(scx, scy, 0);
  arc.radius = sr;
  arc.startAngle = (startDeg * Math.PI) / 180;
  arc.endAngle = (endDeg * Math.PI) / 180;
  b.entities.add(arc);
}

/**
 * Resolves the exact official BuildNow PreDCR layer for a NagarDraft entity.
 * Ensures zero non-official layers ever enter the exported DWG/DXF.
 */
function resolveEntityOfficialLayer(
  e: CadEntity,
  project: CadProject
): string {
  if (e.layer === 'BN_OpenSpace' && project.projectType !== 'building_permission') {
    return '__BN_OrganizedOpenSpace';
  }
  return mapToOfficialBuildNowLayer(e.layer, project.projectType);
}

function renderEntity(
  b: DocBuilder,
  e: CadEntity,
  ox: number,
  oy: number,
  project: CadProject
): void {
  const officialLayer = resolveEntityOfficialLayer(e, project);

  // Non-scrutiny drafting walls & furniture always go on _Hidden
  if (e.kind === 'wall' || e.kind === 'fixture') {
    addLwPolyline(
      b,
      '_Hidden',
      getRectCorners(e.x + ox, e.y + oy, e.width ?? 0.23, e.height ?? 1),
      true
    );
    return;
  }

  // Dimensions routed to official BuildNow dimension layers (or _Hidden on site plans)
  if (e.kind === 'dimension' && e.points && e.points.length >= 2) {
    const dimLayer =
      e.sheet === 'floor_plan'
        ? '__BN_RoomDimensions'
        : e.sheet === 'building_section'
        ? '__BN_SectionDimensions'
        : '_Hidden';
    const textLayer =
      e.sheet === 'floor_plan'
        ? '__BN_RoomDimensions'
        : e.sheet === 'building_section'
        ? '__BN_SectionDimensions'
        : '_Text';
    const x1 = e.points[0].x + ox;
    const y1 = e.points[0].y + oy;
    const x2 = e.points[1].x + ox;
    const y2 = e.points[1].y + oy;
    addLine(b, dimLayer, x1, y1, x2, y2);
    addLine(b, dimLayer, x1 - 0.14, y1 - 0.14, x1 + 0.14, y1 + 0.14);
    addLine(b, dimLayer, x2 - 0.14, y2 - 0.14, x2 + 0.14, y2 + 0.14);
    addText(b, textLayer, (x1 + x2) / 2, (y1 + y2) / 2 + 0.16, 0.26, e.meta?.dimText ?? e.label);
    return;
  }

  // Ground/road datum indicators -> geometry on __BN_GroundLevel, text on _Text
  if (e.kind === 'datum') {
    const dx = e.x + ox;
    const dy = e.y + oy;
    addLine(b, '__BN_GroundLevel', dx - 2.5, dy, dx + 0.8, dy);
    addLwPolyline(
      b,
      '_Hidden',
      [
        { x: dx, y: dy },
        { x: dx - 0.25, y: dy + 0.35 },
        { x: dx + 0.25, y: dy + 0.35 },
      ],
      true
    );
    addText(b, '_Text', dx - 2.4, dy + 0.16, 0.26, e.label);
    return;
  }

  // Detailed stair flight graphics inside sections -> _Hidden (envelope is on __BN_FloorInSection)
  if (e.kind === 'stair_section') {
    const width = e.width ?? 3;
    const height = e.height ?? 3;
    const sx = e.x + ox;
    const sy = e.y + oy;
    const midY = sy + height / 2;
    addLine(b, '_Hidden', sx, sy, sx + width * 0.72, midY);
    addLine(b, '_Hidden', sx + width * 0.72, midY, sx + width, midY);
    addLine(b, '_Hidden', sx + width * 0.72, midY, sx, sy + height);
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const rx = sx + (width * 0.72 * i) / steps;
      const ry = sy + (height * 0.5 * i) / steps;
      addLine(b, '_Hidden', rx, ry, rx, ry + (height * 0.5) / steps);
      addLine(
        b,
        '_Hidden',
        rx,
        ry + (height * 0.5) / steps,
        rx + (width * 0.72) / steps,
        ry + (height * 0.5) / steps
      );
    }
    return;
  }

  // Annotations -> strictly on _Text (title text on __BN_ProjectTitle)
  if (e.kind === 'annotation') {
    const isTitle = e.label.toUpperCase().includes('ELEVATION') || e.label.toUpperCase().includes('SECTION A-A');
    addText(
      b,
      isTitle ? '__BN_ProjectTitle' : '_Text',
      e.x + ox,
      e.y + oy,
      e.label.includes('SCALE') ? 0.55 : 0.3,
      e.label
    );
    return;
  }

  // BuildNow: these layers accept only closed shapes / GroundLevel only open ones
  if (e.kind === 'line' && (officialLayer === '__BN_LocationPlan' || officialLayer === '__BN_ContourPlan')) {
    addLwPolyline(b, '_Hidden', (e.points ?? []).map((p) => ({ x: p.x + ox, y: p.y + oy })), false);
    if (e.label && e.points?.[0]) addText(b, '_Text', e.points[0].x + ox, e.points[0].y + oy + 0.25, 0.3, e.label);
    return;
  }
  if (e.kind !== 'line' && officialLayer === '__BN_GroundLevel') {
    addLwPolyline(b, '_Hidden', (e.points ?? getRectCorners(e.x, e.y, e.width ?? 1, e.height ?? 1)).map((p) => ({ x: p.x + ox, y: p.y + oy })), true);
    return;
  }

  // Closed polygon entities -> strictly closed LWPOLYLINE on official __BN_* layer, label on _Text!
  if (e.kind === 'polygon' && e.points && e.points.length >= 3) {
    const shifted = e.points.map((p) => ({ x: p.x + ox, y: p.y + oy }));
    addLwPolyline(b, officialLayer, shifted, true);
    if (e.label) {
      const eb = entityBounds(e);
      addText(
        b,
        '_Text',
        (eb.minX + eb.maxX) / 2 + ox - 1.2,
        (eb.minY + eb.maxY) / 2 + oy,
        0.38,
        e.label
      );
    }
    return;
  }

  // Open line entities -> PreDCR closed-only layers keep polylines closed; otherwise open polyline
  if (e.kind === 'line' && e.points && e.points.length >= 2) {
    const shifted = e.points.map((p) => ({ x: p.x + ox, y: p.y + oy }));
    const meta = OFFICIAL_LAYER_MAP.get(officialLayer);
    const shouldClose = Boolean(meta?.closedPolygonOnly && shifted.length >= 3);
    addLwPolyline(b, officialLayer, shifted, shouldClose);
    if (e.label) {
      addText(b, '_Text', shifted[0].x + 0.2, shifted[0].y + 0.25, 0.3, e.label);
    }
    return;
  }

  // Door -> closed opening LWPOLYLINE on __BN_Door; swing leaf & arc on _Hidden; label on _Text
  if ((e.kind === 'door' || e.kind === 'window') && e.rotation === 90) {
    const len = e.width ?? 1;
    addLwPolyline(b, e.kind === 'door' ? '__BN_Door' : '__BN_Window', getRectCorners(e.x + ox - 0.115, e.y + oy, 0.23, len), true);
    addText(b, '_Text', e.x + ox + 0.18, e.y + oy + len / 2, 0.22, e.label);
    return;
  }

  if (e.kind === 'door') {
    const width = e.width ?? 1.0;
    const dx = e.x + ox;
    const dy = e.y + oy;
    addLwPolyline(b, '__BN_Door', getRectCorners(dx, dy - 0.115, width, 0.23), true);
    addLine(b, '_Hidden', dx, dy, dx, dy + width);
    addArc(b, '_Hidden', dx, dy, width, 0, 90);
    addText(b, '_Text', dx + 0.12, dy + 0.18, 0.22, e.label);
    return;
  }

  // Window -> closed opening LWPOLYLINE on __BN_Window; glazing lines on _Hidden; label on _Text
  if (e.kind === 'window') {
    const width = e.width ?? 1.2;
    const wx = e.x + ox;
    const wy = e.y + oy;
    addLwPolyline(b, '__BN_Window', getRectCorners(wx, wy - 0.115, width, 0.23), true);
    addLine(b, '_Hidden', wx, wy - 0.05, wx + width, wy - 0.05);
    addLine(b, '_Hidden', wx, wy + 0.05, wx + width, wy + 0.05);
    addText(b, '_Text', wx + width / 2 - 0.18, wy + 0.16, 0.22, e.label);
    return;
  }

  // North arrow -> lines on __BN_DirectionRef, "N" text on _Text
  if (e.kind === 'north_arrow') {
    const nx = e.x + ox;
    const ny = e.y + oy;
    addLine(b, '__BN_DirectionRef', nx, ny - 1.2, nx, ny + 1.2);
    addLine(b, '__BN_DirectionRef', nx, ny + 1.2, nx - 0.45, ny + 0.3);
    addLine(b, '__BN_DirectionRef', nx, ny + 1.2, nx + 0.45, ny + 0.3);
    addText(b, '_Text', nx - 0.2, ny + 1.45, 0.55, 'N');
    return;
  }

  // Standard rectangular entity -> strictly closed LWPOLYLINE on official __BN_* layer
  const width = e.width ?? 1;
  const height = e.height ?? 1;
  addLwPolyline(b, officialLayer, getRectCorners(e.x + ox, e.y + oy, width, height), true);

  // Staircase treads on _Hidden + mandatory UP direction line on __BN_StaircaseDirection
  if (e.layer === 'BN_Staircase') {
    const steps = Math.max(4, Math.min(10, Math.floor(height / 0.38)));
    for (let i = 1; i < steps; i++) {
      const sy = e.y + oy + (height / steps) * i;
      addLine(b, '_Hidden', e.x + ox, sy, e.x + ox + width, sy);
    }
    const cx = e.x + ox + width * 0.5;
    addLine(
      b,
      '__BN_StaircaseDirection',
      cx,
      e.y + oy + 0.3,
      cx,
      e.y + oy + Math.max(0.6, height - 0.3)
    );
  }

  // Ramp slope direction line on __BN_RampDirection
  if (e.layer === 'BN_Ramp') {
    if (width >= height) {
      addLine(
        b,
        '__BN_RampDirection',
        e.x + ox + 0.3,
        e.y + oy + height / 2,
        e.x + ox + Math.max(0.6, width - 0.3),
        e.y + oy + height / 2
      );
    } else {
      addLine(
        b,
        '__BN_RampDirection',
        e.x + ox + width / 2,
        e.y + oy + 0.3,
        e.x + ox + width / 2,
        e.y + oy + Math.max(0.6, height - 0.3)
      );
    }
  }

  // Lift diagonal cross lines strictly on _Hidden (keeping __BN_Lift purely closed LWPOLYLINE)
  if (e.layer === 'BN_Lift') {
    addLine(b, '_Hidden', e.x + ox, e.y + oy, e.x + ox + width, e.y + oy + height);
    addLine(b, '_Hidden', e.x + ox + width, e.y + oy, e.x + ox, e.y + oy + height);
  }

  // All entity labels go strictly on _Text (or __BN_RoomDimensions for room area lines)
  if (e.kind !== 'column' && e.label) {
    const textH = Math.max(0.22, Math.min(0.38, Math.min(width, height) * 0.12));
    addText(b, '_Text', e.x + ox + 0.2, e.y + oy + height / 2 - textH / 2, textH, e.label);
    if (e.layer === 'BN_Room') {
      addText(
        b,
        '__BN_RoomDimensions',
        e.x + ox + 0.2,
        e.y + oy + height / 2 - textH * 1.75,
        Math.max(0.18, textH * 0.78),
        `${round2(width).toFixed(2)}m x ${round2(height).toFixed(2)}m`
      );
    }
  }
}

function getOrCreateLineType(
  lineTypes: NonNullable<CadDocument['lineTypes']>,
  name: string,
  description: string,
  segments: number[]
): LineType {
  for (const existing of lineTypes) {
    if (existing.name.toUpperCase() === name.toUpperCase()) return existing;
  }
  const lt = new LineType(name);
  lt.description = description;
  for (const seg of segments) {
    const segment = new LineTypeSegment();
    segment.length = seg;
    lt.addSegment(segment);
  }
  lineTypes.add(lt);
  return lt;
}

/**
 * Builds a strict Telangana BuildNow PreDCR-compliant CadDocument containing:
 * - ALL 115 official BuildNow plugin layers (__BN_*, _Hidden, _Text, 0)
 * - ZERO foreign/custom layers (no A-*, no single-underscore BN_*)
 * - Strictly closed LWPOLYLINEs on all polygon layers
 * - All labels isolated on _Text, dims on __BN_RoomDimensions / __BN_SectionDimensions
 * - Mandatory sheet containers (__BN_SitePlan, __BN_BuildingPlan, __BN_FloorPlan, __BN_PrintAdditionalDetails, __BN_SubPlotSitePlan)
 * - Mandatory direction lines (__BN_StaircaseDirection, __BN_RampDirection, __BN_SectionLine, __BN_DirectionRef)
 */
function buildCadDocument(project: CadProject, version: CadExportVersion): CadDocument {
  const doc = new CadDocument(VERSION_MAP[version]);
  const header = doc.header;
  const lineTypes = doc.lineTypes;
  const layers = doc.layers;
  const entities = doc.entities;
  if (!header || !lineTypes || !layers || !entities) {
    throw new Error('Failed to initialize CAD document tables.');
  }

  header.insUnits = UnitsType.Meters;
  header.measurementUnits = MeasurementUnits.Metric;
  header.textSize = 0.35;

  const ltContinuous = getOrCreateLineType(lineTypes, 'Continuous', 'Solid line', []);
  const ltDashed = getOrCreateLineType(lineTypes, 'DASHED', 'Dashed __ __ __', [0.5, -0.25]);
  const ltDashDot = getOrCreateLineType(
    lineTypes,
    'DASHDOT',
    'Dash dot __ . __',
    [0.5, -0.25, 0.0, -0.25]
  );

  const pickLt = (raw: string): LineType => {
    const up = raw.toUpperCase();
    if (up === 'DASHED') return ltDashed;
    if (up === 'DASHDOT') return ltDashDot;
    return ltContinuous;
  };

  const layerMap = new Map<string, Layer>();
  for (const existing of layers) {
    layerMap.set(existing.name, existing);
  }

  // Register EVERY official BuildNow PreDCR layer (114 named layers + layer 0 = 115 total)
  for (const official of OFFICIAL_BUILDNOW_LAYERS) {
    if (layerMap.has(official.name)) continue;
    const layer = new Layer(official.name);
    layer.color = new Color(official.aci);
    layer.lineType = pickLt(official.lineType);
    layers.add(layer);
    layerMap.set(official.name, layer);
  }

  const builder: DocBuilder = {
    doc,
    entities,
    layers: layerMap,
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };

  const sheets: SheetId[] = getSheetsForProjectType(project.projectType);
  let cursorX = 0;
  const gap = 18;

  for (const sheetId of sheets) {
    const sheetEntities = project.entities.filter((e) => e.sheet === sheetId);
    if (sheetEntities.length === 0) continue;

    const levelGroups = new Map<number, CadEntity[]>();
    for (const e of sheetEntities) {
      const idx = e.levelIndex ?? 0;
      if (!levelGroups.has(idx)) levelGroups.set(idx, []);
      levelGroups.get(idx)!.push(e);
    }

    const sortedLevels = Array.from(levelGroups.keys()).sort((a, b) => a - b);
    for (const lvlIdx of sortedLevels) {
      const ents = levelGroups.get(lvlIdx)!;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const e of ents) {
        const eb = entityBounds(e);
        if (Number.isFinite(eb.minX) && eb.minX < minX) minX = eb.minX;
        if (Number.isFinite(eb.minY) && eb.minY < minY) minY = eb.minY;
        if (Number.isFinite(eb.maxX) && eb.maxX > maxX) maxX = eb.maxX;
        if (Number.isFinite(eb.maxY) && eb.maxY > maxY) maxY = eb.maxY;
      }
      if (!Number.isFinite(minX)) {
        minX = 0;
        minY = 0;
        maxX = 20;
        maxY = 18;
      }

      const ox = cursorX - minX + 4;
      const oy = -minY + 4;
      const frameW = Math.max(20, maxX - minX + 8);
      const frameH = Math.max(18, maxY - minY + 10);

      // Official BuildNow sheet container box (e.g. __BN_SitePlan, __BN_FloorPlan, __BN_BuildingPlan)
      const containerLayer = SHEET_CONTAINER_LAYER[sheetId] ?? '__BN_PrintAdditionalDetails';
      addLwPolyline(builder, containerLayer, getRectCorners(cursorX, 0, frameW, frameH), true);

      const meta = SHEET_META[sheetId];
      const levelSuffix =
        sheetId === 'floor_plan'
          ? ` - ${project.floorLevels.find((f) => f.index === lvlIdx)?.name ?? `Floor ${lvlIdx}`}`
          : sheetId === 'basement_stilt'
          ? lvlIdx < 0
            ? ' - Basement 1'
            : ' - Stilt Floor'
          : sheetId === 'terrace_plan'
          ? ' - Terrace Floor'
          : '';
      addText(
        builder,
        '__BN_ProjectTitle',
        cursorX + 1.0,
        frameH - 1.8,
        0.75,
        `${project.meta.projectName} | ${meta.code} ${meta.label}${levelSuffix}`
      );

      // Mandatory BuildNow Section Cut Line across each floor plan
      if (sheetId === 'floor_plan') {
        const midY = frameH * 0.48;
        addLine(builder, '__BN_SectionLine', cursorX + 1.5, midY, cursorX + frameW - 1.5, midY);
        addText(builder, '_Text', cursorX + 1.2, midY + 0.3, 0.45, 'A');
        addText(builder, '_Text', cursorX + frameW - 1.8, midY + 0.3, 0.45, 'A');
      }

      for (const e of ents) {
        renderEntity(builder, e, ox, oy, project);
      }
      cursorX += frameW + gap;
    }
  }

  if (Number.isFinite(builder.minX) && Number.isFinite(builder.maxX)) {
    header.modelSpaceExtMin = new XYZ(builder.minX, builder.minY, 0);
    header.modelSpaceExtMax = new XYZ(builder.maxX, builder.maxY, 0);
  }

  return doc;
}

export interface PreDcrAuditReport {
  totalLayers: number;
  nonOfficialLayers: string[];
  entityCount: number;
  textOnPolygonLayers: string[];
  openOnClosedLayers: string[];
  presentContainers: string[];
  hasDirectionRef: boolean;
  hasStairDirection: boolean;
  hasRampDirection: boolean;
  hasSectionLine: boolean;
  ready: boolean;
}

/**
 * Verifies the exported BuildNow CadDocument against strict PreDCR plugin rules.
 */
export function auditPreDcrExport(project: CadProject): PreDcrAuditReport {
  const doc = buildCadDocument(project, 'AC1027');
  const layerNames = Array.from(doc.layers ?? []).map((l) => l.name);
  const nonOfficialLayers = layerNames.filter(
    (name) => !OFFICIAL_BUILDNOW_LAYER_NAMES.has(name) && name !== 'Defpoints'
  );

  const textOnPolygonLayers: string[] = [];
  const openOnClosedLayers: string[] = [];
  const presentContainersSet = new Set<string>();
  let hasDirectionRef = false;
  let hasStairDirection = false;
  let hasRampDirection = false;
  let hasSectionLine = false;

  const ents = Array.from(doc.entities ?? []);
  for (const ent of ents) {
    const lName = ent.layer?.name ?? '0';
    const meta = OFFICIAL_LAYER_MAP.get(lName);
    if (
      lName === '__BN_SitePlan' ||
      lName === '__BN_BuildingPlan' ||
      lName === '__BN_FloorPlan' ||
      lName === '__BN_PrintAdditionalDetails' ||
      lName === '__BN_SubPlotSitePlan'
    ) {
      presentContainersSet.add(lName);
    }
    if (lName === '__BN_DirectionRef') hasDirectionRef = true;
    if (lName === '__BN_StaircaseDirection') hasStairDirection = true;
    if (lName === '__BN_RampDirection') hasRampDirection = true;
    if (lName === '__BN_SectionLine') hasSectionLine = true;

    if (meta?.closedPolygonOnly) {
      if (ent instanceof TextEntity) {
        if (!textOnPolygonLayers.includes(lName)) textOnPolygonLayers.push(lName);
      } else if (ent instanceof LwPolyline && !ent.isClosed) {
        if (!openOnClosedLayers.includes(lName)) openOnClosedLayers.push(lName);
      }
    }
  }

  const ready =
    nonOfficialLayers.length === 0 &&
    textOnPolygonLayers.length === 0 &&
    openOnClosedLayers.length === 0 &&
    hasDirectionRef &&
    presentContainersSet.size >= 2;

  return {
    totalLayers: layerNames.length,
    nonOfficialLayers,
    entityCount: ents.length,
    textOnPolygonLayers,
    openOnClosedLayers,
    presentContainers: Array.from(presentContainersSet),
    hasDirectionRef,
    hasStairDirection,
    hasRampDirection,
    hasSectionLine,
    ready,
  };
}

/**
 * Generates a native binary AutoCAD DWG file using ACadSharp (acad-ts)
 * formatted strictly for the Telangana BuildNow PreDCR Plugin.
 */
export function exportProjectToDwg(
  project: CadProject,
  version: CadExportVersion = 'AC1027'
): Uint8Array {
  const doc = buildCadDocument(project, version);
  return DwgWriter.writeToBuffer(doc);
}

/**
 * Generates a BuildNow PreDCR-compliant AutoCAD ASCII DXF file using ACadSharp (acad-ts).
 */
export function exportProjectToDxf(
  project: CadProject,
  version: CadExportVersion = 'AC1027'
): string {
  const doc = buildCadDocument(project, version);
  const chunks: string[] = [];
  DxfWriter.writeToStream({ write: (chunk: string) => chunks.push(chunk) }, doc, false);
  return chunks.join('');
}

export function exportLayerScheduleCsv(project: CadProject): string {
  const rows = [
    ['Official BuildNow Layer', 'Internal ID', 'Group', 'ACI Color', 'Line Type', 'Closed Required', 'Entity Count', 'Description'].join(','),
  ];
  for (const layer of BUILDNOW_LAYERS) {
    if (!layer.projectTypes.includes(project.projectType)) continue;
    const officialName = mapToOfficialBuildNowLayer(layer.id, project.projectType);
    const count = project.entities.filter((e) => e.layer === layer.id).length;
    rows.push(
      [
        officialName,
        layer.id,
        `"${layer.group}"`,
        layer.aci,
        layer.lineType,
        layer.closedRequired ? 'Yes' : 'No',
        count,
        `"${layer.description}"`,
      ].join(',')
    );
  }
  return rows.join('\n');
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadBinaryFile(
  filename: string,
  data: Uint8Array,
  mimeType = 'application/acad'
): void {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getLayerColorHex(layerId: string): string {
  return LAYER_MAP[layerId as keyof typeof LAYER_MAP]?.color ?? '#94A3B8';
}
