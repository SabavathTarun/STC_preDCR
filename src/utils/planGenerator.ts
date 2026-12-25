import { AiFloorLayout, checkLayouts, touches } from './aiLayout';
import { getDefaultVisibleLayers } from '../data/layers';
import {
  BNLayerId,
  CadEntity,
  CadProject,
  FloorLevelInfo,
  ProjectType,
  SiteConfig,
} from '../types/cad';
import {
  calculateRequiredSetbacks,
  getSetbackEnvelopeBounds,
} from './compliance';
import {
  computeCornerSplayPolygon,
  computeOutwardStripPolygon,
  computePerpendicularOffsetPolygon,
  generateId,
  getPolygonEdges,
  getRectCorners,
  isPointInPolygon,
  largestInscribedRect,
  polygonArea,
  resolveEdgeConfigs,
  round2,
  sanitizePolygon,
} from './geometry';

export interface AiPlanBlueprint {
  floorLayouts?: AiFloorLayout[];
  planTitle?: string;
  typology?:
    | '3bhk_single'
    | '2bhk_single'
    | 'twin_2bhk'
    | 'duplex_villa'
    | 'commercial_office'
    | 'clinic_mixed'
    | 'mixed_ground_commercial';
  architecturalSummary?: string;
  vastuNotes?: string;
  recommendedSetbacks?: {
    front: number;
    rear: number;
    left: number;
    right: number;
  };
  groundFloorUse?: 'residential' | 'commercial' | 'mixed';
  typicalFloorUse?: 'residential' | 'commercial' | 'mixed';
  includeStilt?: boolean;
  includeBasement?: boolean;
  floorsAbove?: number;
  floorHeight?: number;
  corePlacement?: 'center_rear' | 'center_mid' | 'left_side' | 'right_side';
  elevationStyle?:
    | 'modern_cantilever'
    | 'contemporary_fins'
    | 'minimal_glass'
    | 'classic_telangana';
  roomProgram?: { name: string; vastuZone: string; minAreaSqm: number }[];
  roomLabels?: string[];
  commercialLabels?: string[];
  terraceAccessories?: string[];
  layoutPlotRows?: number;
  layoutPlotCols?: number;
  complianceTips?: string[];
}

const EXT_WALL = 0.23; // 9" brick masonry exterior wall
const INT_WALL = 0.115; // 4.5" brick partition wall
const SLAB_THK = 0.15; // 6" RCC floor slab

function addWall(
  entities: CadEntity[],
  sheet: CadEntity['sheet'],
  levelIndex: number | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  layer: BNLayerId = 'BN_FloorPlan',
  subView?: CadEntity['subView']
) {
  if (w <= 0.02 || h <= 0.02) return;
  entities.push({
    id: generateId('wl'),
    sheet,
    levelIndex,
    layer,
    kind: 'wall',
    label: '',
    x: round2(x),
    y: round2(y),
    width: round2(w),
    height: round2(h),
    drawGroup: 'arch',
    subView,
  });
}

function addRoomWithWall(
  entities: CadEntity[],
  sheet: CadEntity['sheet'],
  levelIndex: number | undefined,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  layer: BNLayerId = 'BN_Room',
  vastuZone?: string,
  fixture?: {
    type: NonNullable<CadEntity['meta']>['fixtureType'];
    fx: number;
    fy: number;
    fw: number;
    fh: number;
    rot?: number;
  }[]
) {
  if (w <= 0.4 || h <= 0.4) return;
  entities.push({
    id: generateId('rm'),
    sheet,
    levelIndex,
    layer,
    kind: 'rect',
    label,
    x: round2(x),
    y: round2(y),
    width: round2(w),
    height: round2(h),
    drawGroup: 'shared',
    meta: { vastuZone },
  });

  // Interior partition outline along right & top seams
  addWall(entities, sheet, levelIndex, x, y, w, INT_WALL, 'BN_FloorPlan');
  addWall(entities, sheet, levelIndex, x, y + h - INT_WALL, w, INT_WALL, 'BN_FloorPlan');
  addWall(entities, sheet, levelIndex, x, y, INT_WALL, h, 'BN_FloorPlan');
  addWall(entities, sheet, levelIndex, x + w - INT_WALL, y, INT_WALL, h, 'BN_FloorPlan');

  if (fixture) {
    for (const f of fixture) {
      entities.push({
        id: generateId('fx'),
        sheet,
        levelIndex,
        layer: 'BN_Room',
        kind: 'fixture',
        label: f.type ?? '',
        x: round2(f.fx),
        y: round2(f.fy),
        width: round2(f.fw),
        height: round2(f.fh),
        rotation: f.rot ?? 0,
        drawGroup: 'arch',
        meta: { fixtureType: f.type },
      });
    }
  }
}

function addDim(
  entities: CadEntity[],
  sheet: CadEntity['sheet'],
  levelIndex: number | undefined,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  subView?: CadEntity['subView']
) {
  entities.push({
    id: generateId('dm'),
    sheet,
    levelIndex,
    layer: 'BN_PrintDetails',
    kind: 'dimension',
    label: text,
    x: round2(x1),
    y: round2(y1),
    points: [
      { x: round2(x1), y: round2(y1) },
      { x: round2(x2), y: round2(y2) },
    ],
    drawGroup: 'arch',
    subView,
    meta: { dimText: text },
  });
}

function addDatum(
  entities: CadEntity[],
  x: number,
  y: number,
  label: string,
  subView: CadEntity['subView'] = 'all'
) {
  entities.push({
    id: generateId('dt'),
    sheet: 'building_section',
    layer: 'BN_GroundLevel',
    kind: 'datum',
    label,
    x: round2(x),
    y: round2(y),
    drawGroup: 'shared',
    subView,
    meta: { rlValue: round2(y) },
  });
}

function addRect(
  entities: CadEntity[],
  sheet: CadEntity['sheet'],
  layer: BNLayerId,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  opts?: {
    levelIndex?: number;
    drawGroup?: CadEntity['drawGroup'];
    subView?: CadEntity['subView'];
    meta?: CadEntity['meta'];
  }
) {
  entities.push({
    id: generateId('el'),
    sheet,
    levelIndex: opts?.levelIndex,
    layer,
    kind: 'rect',
    label,
    x: round2(x),
    y: round2(y),
    width: round2(w),
    height: round2(h),
    drawGroup: opts?.drawGroup ?? 'shared',
    subView: opts?.subView,
    meta: opts?.meta,
  });
}

export function buildFloorLevels(
  site: SiteConfig,
  blueprint?: AiPlanBlueprint
): FloorLevelInfo[] {
  const levels: FloorLevelInfo[] = [];
  const count = Math.max(
    1,
    Math.min(8, blueprint?.floorsAbove ?? site.floorsAbove)
  );
  const gfUse =
    blueprint?.groundFloorUse ??
    (site.buildingUse === 'mixed' ? 'commercial' : site.buildingUse);
  const typUse =
    blueprint?.typicalFloorUse ??
    (site.buildingUse === 'mixed' ? 'residential' : site.buildingUse);
  const baseH = blueprint?.floorHeight
    ? Math.max(2.9, Math.min(4.2, blueprint.floorHeight))
    : site.floorHeight;

  for (let i = 0; i < count; i++) {
    const use = i === 0 ? gfUse : typUse;
    const isCommercial = use === 'commercial';
    const ordinal =
      i === 0
        ? site.hasStilt
          ? 'First Floor (Over Stilt)'
          : 'Ground Floor'
        : i === 1
        ? site.hasStilt
          ? 'Second Floor'
          : 'First Floor'
        : i === 2
        ? site.hasStilt
          ? 'Third Floor'
          : 'Second Floor'
        : i === 3
        ? site.hasStilt
          ? 'Fourth Floor'
          : 'Third Floor'
        : `Floor ${i + (site.hasStilt ? 1 : 0)}`;
    const shortName =
      i === 0
        ? site.hasStilt
          ? '1F'
          : 'GF'
        : `${i + (site.hasStilt ? 1 : 0)}F`;
    levels.push({
      index: i,
      name: ordinal,
      shortName,
      height: round2(isCommercial ? Math.max(baseH, 3.4) : baseH),
      use,
    });
  }
  return levels;
}

/**
 * Generates exterior perimeter walls with 0.23m brick masonry thickness.
 */
function addPerimeterWalls(
  entities: CadEntity[],
  sheet: CadEntity['sheet'],
  levelIndex: number | undefined,
  x: number,
  y: number,
  w: number,
  h: number
) {
  addWall(entities, sheet, levelIndex, x, y, w, EXT_WALL); // bottom
  addWall(entities, sheet, levelIndex, x, y + h - EXT_WALL, w, EXT_WALL); // top
  addWall(entities, sheet, levelIndex, x, y, EXT_WALL, h); // left
  addWall(entities, sheet, levelIndex, x + w - EXT_WALL, y, EXT_WALL, h); // right
}

/**
 * Builds a single high-detail Residential floor (2BHK or 3BHK) inside (bX, bY, bW, bD)
 */
function buildResidentialFloor(
  entities: CadEntity[],
  lvl: FloorLevelInfo,
  bX: number,
  bY: number,
  bW: number,
  bD: number,
  blueprint?: AiPlanBlueprint
) {
  const isTwin =
    blueprint?.typology === 'twin_2bhk' || (bW >= 15.5 && blueprint?.typology !== '3bhk_single');

  const balDepth = bD >= 9 ? round2(Math.min(1.5, bD * 0.11)) : 0;
  const fY = round2(bY + balDepth);
  const fD = round2(bD - balDepth);

  // BuildNow Floor Outline + Residential BUA (bn-only so it never clutters arch view)
  addRect(
    entities,
    'floor_plan',
    'BN_ResidentialBUA',
    bX,
    fY,
    bW,
    fD,
    `Residential BUA (${round2(bW * fD)} m²)`,
    { levelIndex: lvl.index, drawGroup: 'bn' }
  );

  // Outer 230mm Brick Masonry Shell
  addPerimeterWalls(entities, 'floor_plan', lvl.index, bX, fY, bW, fD);

  // Interior usable clear rectangle inside 230mm exterior walls
  const inX = round2(bX + EXT_WALL);
  const inY = round2(fY + EXT_WALL);
  const inW = round2(bW - 2 * EXT_WALL);
  const inD = round2(fD - 2 * EXT_WALL);

  if (isTwin && inW >= 12.5) {
    // TWIN 2BHK APARTMENT PLAN with central Staircase + Lift + Lobby
    addRect(entities, 'floor_plan', 'BN_UnitBUA', bX + 0.08, fY + 0.08, bW / 2 - 0.16, fD - 0.16, `Flat ${lvl.shortName}-A`, {
      levelIndex: lvl.index,
      drawGroup: 'bn',
    });
    addRect(entities, 'floor_plan', 'BN_UnitBUA', bX + bW / 2 + 0.08, fY + 0.08, bW / 2 - 0.16, fD - 0.16, `Flat ${lvl.shortName}-B`, {
      levelIndex: lvl.index,
      drawGroup: 'bn',
    });

    const coreW = round2(Math.min(3.6, Math.max(2.9, inW * 0.22)));
    const coreX = round2(inX + (inW - coreW) / 2);
    const stairH = round2(Math.min(5.0, Math.max(4.0, inD * 0.36)));
    const liftW = round2(Math.min(1.6, coreW * 0.44));
    const liftH = round2(Math.min(1.75, stairH * 0.42));
    const lobbyH = round2(Math.max(1.8, inD - stairH - 3.6));

    // Staircase (Dog-legged)
    addRect(entities, 'floor_plan', 'BN_Staircase', coreX, inY + inD - stairH, round2(coreW - liftW), stairH, 'Staircase', {
      levelIndex: lvl.index,
      drawGroup: 'shared',
      meta: { subType: 'DOG_LEGGED' },
    });
    // Lift
    addRect(entities, 'floor_plan', 'BN_Lift', round2(coreX + coreW - liftW), inY + inD - liftH, liftW, liftH, 'Lift 6P', {
      levelIndex: lvl.index,
      drawGroup: 'shared',
    });
    // OTS / Duct below lift
    addRect(entities, 'floor_plan', 'BN_VentilationDuct', round2(coreX + coreW - liftW), inY + inD - stairH, liftW, round2(stairH - liftH), 'OTS', {
      levelIndex: lvl.index,
      drawGroup: 'shared',
    });
    // Central Lobby
    addRect(entities, 'floor_plan', 'BN_Passage', coreX, inY + inD - stairH - lobbyH, coreW, lobbyH, 'Lobby', {
      levelIndex: lvl.index,
      drawGroup: 'shared',
    });

    // Helper for each symmetrical 2BHK wing
    const buildWing = (wx: number, ww: number, tag: string, mirror: boolean) => {
      const fBandH = round2(inD * 0.52);
      const rBandY = round2(inY + fBandH);
      const rBandH = round2(inD - fBandH);

      // Front: Living/Dining + Kitchen
      const kitW = round2(Math.max(2.3, ww * 0.4));
      const livW = round2(ww - kitW);
      const livX = mirror ? round2(wx + kitW) : wx;
      const kitX = mirror ? wx : round2(wx + livW);

      addRoomWithWall(entities, 'floor_plan', lvl.index, `Living / Dining ${tag}`, livX, inY, livW, fBandH, 'BN_Room', 'NE/Center', [
        { type: 'sofa', fx: livX + 0.3, fy: inY + 0.45, fw: Math.min(2.2, livW - 0.6), fh: 0.78 },
        { type: 'dining', fx: livX + 0.35, fy: inY + fBandH - 1.5, fw: Math.min(1.8, livW - 0.7), fh: 1.0 },
      ]);
      addRoomWithWall(entities, 'floor_plan', lvl.index, `Kitchen ${tag}`, kitX, inY, kitW, round2(fBandH * 0.66), 'BN_Room', 'SE Agni', [
        { type: 'kitchen', fx: kitX + 0.16, fy: inY + 0.16, fw: kitW - 0.32, fh: round2(fBandH * 0.66 - 0.32) },
      ]);
      addRoomWithWall(entities, 'floor_plan', lvl.index, 'Utility', kitX, round2(inY + fBandH * 0.66), kitW, round2(fBandH * 0.34), 'BN_Room', undefined, [
        { type: 'washing', fx: kitX + 0.25, fy: round2(inY + fBandH * 0.66 + 0.25), fw: 0.6, fh: 0.6 },
      ]);

      // Rear: Master Bed + Attach Toilet | Bed 2 + Common Toilet
      const tH = round2(Math.min(1.65, rBandH * 0.32));
      const bedH = round2(rBandH - tH);
      const halfW = round2(ww / 2);

      addRoomWithWall(entities, 'floor_plan', lvl.index, `Master Bed ${tag}`, wx, rBandY, halfW, bedH, 'BN_Room', 'SW Nairuthi', [
        { type: 'bed', fx: wx + 0.25, fy: rBandY + 0.4, fw: Math.min(1.85, halfW - 0.5), fh: Math.min(2.0, bedH - 0.7) },
        { type: 'wardrobe', fx: wx + halfW - 0.68, fy: rBandY + 0.22, fw: 0.52, fh: Math.min(1.8, bedH - 0.45) },
      ]);
      addRoomWithWall(entities, 'floor_plan', lvl.index, 'Att. Toilet', wx, round2(rBandY + bedH), halfW, tH, 'BN_Room', undefined, [
        { type: 'wc', fx: wx + 0.25, fy: rBandY + bedH + 0.2, fw: 0.48, fh: 0.65 },
        { type: 'sink', fx: wx + halfW - 0.68, fy: rBandY + bedH + 0.2, fw: 0.45, fh: 0.38 },
      ]);

      addRoomWithWall(entities, 'floor_plan', lvl.index, `Bed 2 ${tag}`, round2(wx + halfW), rBandY, round2(ww - halfW), bedH, 'BN_Room', 'NW Vayu', [
        { type: 'bed_single', fx: wx + halfW + 0.28, fy: rBandY + 0.38, fw: Math.min(1.5, ww - halfW - 0.55), fh: Math.min(1.9, bedH - 0.65) },
      ]);
      addRoomWithWall(entities, 'floor_plan', lvl.index, 'Toilet', round2(wx + halfW), round2(rBandY + bedH), round2(ww - halfW), tH, 'BN_Room', undefined, [
        { type: 'wc', fx: wx + halfW + 0.25, fy: rBandY + bedH + 0.2, fw: 0.46, fh: 0.62 },
        { type: 'shower', fx: wx + ww - 0.85, fy: rBandY + bedH + 0.2, fw: 0.62, fh: 0.62 },
      ]);

      // Balcony in front of living room
      if (balDepth > 0) {
        addRect(entities, 'floor_plan', 'BN_Balcony', livX, bY, livW, balDepth, `Balcony ${tag}`, {
          levelIndex: lvl.index,
          drawGroup: 'shared',
        });
      }

      // Main Door + Internal Doors + Windows
      entities.push({
        id: generateId('md'),
        sheet: 'floor_plan',
        levelIndex: lvl.index,
        layer: 'BN_Door',
        kind: 'door',
        label: 'MD',
        x: round2(mirror ? wx + 0.4 : wx + ww - 1.4),
        y: round2(inY + inD - stairH - lobbyH + 0.3),
        width: 1.05,
        height: 2.1,
        rotation: 0,
        drawGroup: 'shared',
        meta: { presetCode: 'MD' },
      });
      entities.push({
        id: generateId('w1'),
        sheet: 'floor_plan',
        levelIndex: lvl.index,
        layer: 'BN_Window',
        kind: 'window',
        label: 'W1',
        x: round2(livX + livW / 2 - 0.85),
        y: round2(fY + EXT_WALL / 2),
        width: 1.7,
        height: 1.2,
        rotation: 0,
        drawGroup: 'shared',
        meta: { presetCode: 'W1' },
      });
      entities.push({
        id: generateId('v1'),
        sheet: 'floor_plan',
        levelIndex: lvl.index,
        layer: 'BN_Window',
        kind: 'window',
        label: 'V1',
        x: round2(wx + 0.6),
        y: round2(fY + fD - EXT_WALL / 2),
        width: 0.6,
        height: 0.6,
        rotation: 0,
        drawGroup: 'shared',
        meta: { presetCode: 'V1' },
      });
    };

    buildWing(inX, round2(coreX - inX), 'A', false);
    buildWing(round2(coreX + coreW), round2(inX + inW - (coreX + coreW)), 'B', true);
  } else {
    // SINGLE LARGE 3BHK / 2BHK VASTU-COMPLIANT RESIDENCE
    addRect(entities, 'floor_plan', 'BN_UnitBUA', bX + 0.08, fY + 0.08, bW - 0.16, fD - 0.16, `Unit ${lvl.shortName}-01`, {
      levelIndex: lvl.index,
      drawGroup: 'bn',
    });

    // Core sits cleanly at right-front or center-left based on AI corePlacement
    const coreW = round2(Math.min(3.5, Math.max(2.6, inW * 0.28)));
    const stairH = round2(Math.min(4.8, Math.max(3.6, inD * 0.34)));
    const liftW = round2(Math.min(1.5, coreW * 0.44));
    const liftH = round2(Math.min(1.65, stairH * 0.45));

    const coreOnLeft = blueprint?.corePlacement === 'left_side';
    const coreX = coreOnLeft
      ? inX
      : blueprint?.corePlacement === 'right_side'
      ? round2(inX + inW - coreW)
      : round2(inX + inW - coreW);
    const coreY = round2(inY + inD * 0.34);

    // Front Band: Foyer + Living Hall (NE/Center) + Kitchen (SE) + Sit-out Balcony
    const frontH = round2(inD * 0.36);
    const midY = round2(inY + frontH);
    const midH = round2(inD * 0.28);
    const rearY = round2(midY + midH);
    const rearH = round2(inD - frontH - midH);

    // Living / Drawing Hall
    const livW = round2(inW * 0.6);
    const kitW = round2(inW - livW);
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Drawing / Living',
      inX,
      inY,
      livW,
      frontH,
      'BN_Room',
      'NE Ishanya',
      [
        { type: 'sofa', fx: inX + 0.35, fy: inY + 0.45, fw: Math.min(2.6, livW - 0.8), fh: 0.85 },
        { type: 'pooja', fx: inX + livW - 1.1, fy: inY + 0.25, fw: 0.85, fh: 0.75 },
      ]
    );

    // Kitchen + Utility in SE (Agni corner)
    const utilH = round2(Math.min(1.3, frontH * 0.3));
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Kitchen',
      round2(inX + livW),
      inY,
      kitW,
      round2(frontH - utilH),
      'BN_Room',
      'SE Agni',
      [
        {
          type: 'kitchen',
          fx: round2(inX + livW + 0.16),
          fy: inY + 0.16,
          fw: round2(kitW - 0.32),
          fh: round2(frontH - utilH - 0.32),
        },
      ]
    );
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Wash / Utility',
      round2(inX + livW),
      round2(inY + frontH - utilH),
      kitW,
      utilH,
      'BN_Room',
      undefined,
      [
        {
          type: 'washing',
          fx: round2(inX + livW + 0.3),
          fy: round2(inY + frontH - utilH + 0.25),
          fw: 0.65,
          fh: 0.65,
        },
      ]
    );

    // Middle Band: Dining Hall + Dog-Legged Staircase + Lift + Corridor
    const diningW = round2(inW - coreW);
    const dinX = coreOnLeft ? round2(inX + coreW) : inX;
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Dining Hall',
      dinX,
      midY,
      diningW,
      midH,
      'BN_Room',
      'Center',
      [
        {
          type: 'dining',
          fx: round2(dinX + diningW / 2 - 0.95),
          fy: round2(midY + midH / 2 - 0.55),
          fw: Math.min(1.9, diningW - 0.8),
          fh: Math.min(1.15, midH - 0.7),
        },
      ]
    );

    // Passage strip between Dining and Bedrooms
    addRect(
      entities,
      'floor_plan',
      'BN_Passage',
      dinX,
      round2(rearY - 0.95),
      diningW,
      0.95,
      'Passage',
      { levelIndex: lvl.index, drawGroup: 'bn' }
    );

    // Staircase + Lift + OTS
    addRect(
      entities,
      'floor_plan',
      'BN_Staircase',
      coreX,
      coreY,
      round2(coreW - liftW),
      round2(Math.min(stairH, inY + inD - coreY)),
      'Common Staircase',
      { levelIndex: lvl.index, drawGroup: 'shared', meta: { subType: 'DOG_LEGGED' } }
    );
    addRect(
      entities,
      'floor_plan',
      'BN_Lift',
      round2(coreX + coreW - liftW),
      coreY,
      liftW,
      liftH,
      'Lift 6P',
      { levelIndex: lvl.index, drawGroup: 'shared' }
    );
    addRect(
      entities,
      'floor_plan',
      'BN_VentilationDuct',
      round2(coreX + coreW - liftW),
      round2(coreY + liftH),
      liftW,
      round2(Math.max(0.85, Math.min(1.4, inY + inD - (coreY + liftH)))),
      'OTS Duct',
      { levelIndex: lvl.index, drawGroup: 'shared' }
    );

    // Rear Band: Master Bedroom (SW) + Att. Toilet | Bedroom 2 + Common Toilet
    const tH = round2(Math.min(1.75, rearH * 0.34));
    const bedH = round2(rearH - tH);
    const mBedW = round2(inW * 0.52);
    const b2W = round2(inW - mBedW);

    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Master Bedroom',
      inX,
      rearY,
      mBedW,
      bedH,
      'BN_Room',
      'SW Nairuthi',
      [
        {
          type: 'bed',
          fx: round2(inX + 0.35),
          fy: round2(rearY + 0.45),
          fw: Math.min(1.9, mBedW - 0.7),
          fh: Math.min(2.05, bedH - 0.75),
        },
        {
          type: 'wardrobe',
          fx: round2(inX + mBedW - 0.72),
          fy: round2(rearY + 0.25),
          fw: 0.55,
          fh: Math.min(2.0, bedH - 0.5),
        },
      ]
    );
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Att. Toilet',
      inX,
      round2(rearY + bedH),
      round2(mBedW * 0.58),
      tH,
      'BN_Room',
      undefined,
      [
        { type: 'wc', fx: inX + 0.24, fy: round2(rearY + bedH + 0.22), fw: 0.48, fh: 0.65 },
        { type: 'sink', fx: inX + 1.05, fy: round2(rearY + bedH + 0.22), fw: 0.46, fh: 0.38 },
        { type: 'shower', fx: round2(inX + mBedW * 0.58 - 0.85), fy: round2(rearY + bedH + 0.22), fw: 0.68, fh: 0.68 },
      ]
    );
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Dress / Store',
      round2(inX + mBedW * 0.58),
      round2(rearY + bedH),
      round2(mBedW * 0.42),
      tH,
      'BN_Room'
    );

    const is3Bhk = blueprint?.typology === '3bhk_single' || b2W >= 6.0;
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      is3Bhk ? 'Children / Bed 2' : 'Bedroom 2',
      round2(inX + mBedW),
      rearY,
      b2W,
      bedH,
      'BN_Room',
      'NW Vayu',
      [
        {
          type: 'bed_single',
          fx: round2(inX + mBedW + 0.35),
          fy: round2(rearY + 0.45),
          fw: Math.min(1.65, b2W - 0.7),
          fh: Math.min(1.95, bedH - 0.7),
        },
      ]
    );
    addRoomWithWall(
      entities,
      'floor_plan',
      lvl.index,
      'Common Toilet',
      round2(inX + mBedW),
      round2(rearY + bedH),
      b2W,
      tH,
      'BN_Room',
      undefined,
      [
        { type: 'wc', fx: round2(inX + mBedW + 0.25), fy: round2(rearY + bedH + 0.22), fw: 0.48, fh: 0.65 },
        { type: 'sink', fx: round2(inX + mBedW + 1.0), fy: round2(rearY + bedH + 0.22), fw: 0.44, fh: 0.36 },
      ]
    );

    // Front Sit-out Balcony
    if (balDepth > 0) {
      addRect(entities, 'floor_plan', 'BN_Balcony', bX + 0.4, bY, round2(livW), balDepth, 'Sit-Out Balcony', {
        levelIndex: lvl.index,
        drawGroup: 'shared',
      });
    }

    // Properly positioned Doors on walls
    const doors = [
      { label: 'MD', x: round2(inX + livW * 0.45), y: round2(fY + EXT_WALL / 2), w: 1.2, rot: 0 },
      { label: 'D1', x: round2(inX + 0.5), y: rearY, w: 1.0, rot: 0 },
      { label: 'D1', x: round2(inX + mBedW + 0.45), y: rearY, w: 1.0, rot: 0 },
      { label: 'D2', x: round2(inX + 0.4), y: round2(rearY + bedH), w: 0.75, rot: 0 },
      { label: 'D2', x: round2(inX + mBedW + 0.4), y: round2(rearY + bedH), w: 0.75, rot: 0 },
    ];
    for (const d of doors) {
      entities.push({
        id: generateId('dr'),
        sheet: 'floor_plan',
        levelIndex: lvl.index,
        layer: 'BN_Door',
        kind: 'door',
        label: d.label,
        x: d.x,
        y: d.y,
        width: d.w,
        height: 2.1,
        rotation: d.rot,
        drawGroup: 'shared',
        meta: { presetCode: d.label },
      });
    }

    // Properly positioned Windows on outer 230mm perimeter walls
    const windows = [
      { label: 'W3', x: round2(inX + 0.8), y: round2(fY + EXT_WALL / 2), w: 1.8, rot: 0 },
      { label: 'W2', x: round2(inX + livW + kitW * 0.3), y: round2(fY + EXT_WALL / 2), w: 1.2, rot: 0 },
      { label: 'W1', x: round2(inX + 1.0), y: round2(fY + fD - EXT_WALL / 2), w: 1.5, rot: 0 },
      { label: 'V1', x: round2(inX + mBedW * 0.25), y: round2(fY + fD - EXT_WALL / 2), w: 0.6, rot: 0 },
      { label: 'V1', x: round2(inX + mBedW + b2W * 0.5), y: round2(fY + fD - EXT_WALL / 2), w: 0.6, rot: 0 },
      { label: 'W1', x: round2(bX + EXT_WALL / 2), y: round2(midY + midH * 0.4), w: 1.4, rot: 90 },
    ];
    for (const w of windows) {
      entities.push({
        id: generateId('wn'),
        sheet: 'floor_plan',
        levelIndex: lvl.index,
        layer: 'BN_Window',
        kind: 'window',
        label: w.label,
        x: w.x,
        y: w.y,
        width: w.w,
        height: w.label === 'V1' ? 0.6 : 1.2,
        rotation: w.rot,
        drawGroup: 'shared',
        meta: { presetCode: w.label },
      });
    }
  }
}

/**
 * Builds a realistic Commercial / Clinic / Office floor plan
 */
/** Single source of truth for the commercial stair + lift core, so all levels align. */
function commercialCore(bX: number, bY: number, bW: number, bD: number, road: string) {
  const inD = bD - 2 * EXT_WALL;
  const passH = 1.8;
  const coreD = round2((inD - passH) * 0.55);
  const coreW = round2(Math.min(6, bW * 0.3));
  const liftW = round2(Math.min(2.4, coreW * 0.42));
  const north = road !== 'south';
  const coreX = round2(bX + (bW - coreW) / 2);
  const coreY = round2(north ? bY + EXT_WALL : bY + bD - EXT_WALL - coreD);
  return { coreX, coreY, coreW, coreD, liftW, passH, north };
}

function buildAiFloor(entities: CadEntity[], lvl: FloorLevelInfo, bX: number, bY: number, bW: number, bD: number, layout: AiFloorLayout) {
  const at = { levelIndex: lvl.index, drawGroup: 'shared' as const };
  addRect(entities, 'floor_plan', lvl.use === 'commercial' ? 'BN_CommercialBUA' : 'BN_ResidentialBUA', bX, bY, bW, bD, `${lvl.name} BUA`, at);
  addRect(entities, 'floor_plan', 'BN_UnitBUA', bX + 0.1, bY + 0.1, bW - 0.2, bD - 0.2, `Unit ${lvl.shortName}`, at);
  addPerimeterWalls(entities, 'floor_plan', lvl.index, bX, bY, bW, bD);
  const iX = bX + EXT_WALL, iY = bY + EXT_WALL, iW = bW - 2 * EXT_WALL, iD = bD - 2 * EXT_WALL;
  const open = (kind: 'door' | 'window', code: string, x: number, y: number, width: number, rotation: number) =>
    entities.push({ id: generateId(kind), sheet: 'floor_plan', layer: kind === 'door' ? 'BN_Door' : 'BN_Window', kind, label: code,
      x: round2(x), y: round2(y), width, height: kind === 'door' ? 2.1 : 1.2, rotation, meta: { presetCode: code }, ...at });
  const passages = layout.rooms.filter((r) => r.type === 'passage');
  for (const r of layout.rooms) {
    const x = round2(iX + r.x * iW), y = round2(iY + r.y * iD), w = round2(r.w * iW), d = round2(r.d * iD);
    if (r.type === 'passage') addRect(entities, 'floor_plan', 'BN_Passage', x, y, w, d, r.name, at);
    else if (r.type === 'stair') addRect(entities, 'floor_plan', 'BN_Staircase', x, y, w, d, r.name, { ...at, meta: { subType: 'DOG_LEGGED' } });
    else if (r.type === 'lift') addRect(entities, 'floor_plan', 'BN_Lift', x, y, w, d, r.name, at);
    else {
      addRoomWithWall(entities, 'floor_plan', lvl.index, r.name, x, y, w, d, 'BN_Room');
      const p = passages.find((q) => touches(r, q));
      const dw = r.type === 'toilet' ? 0.75 : 1.0;
      if (p) {
        if (Math.abs(p.y - (r.y + r.d)) < 0.006 || Math.abs(p.y + p.d - r.y) < 0.006)
          open('door', 'D', iX + Math.max(r.x, p.x) * iW + 0.2, p.y > r.y ? y + d : y, dw, 0);
        else open('door', 'D', p.x > r.x ? x + w : x, iY + Math.max(r.y, p.y) * iD + 0.2, dw, 90);
      }
      const ww = r.type === 'toilet' ? 0.6 : Math.min(1.8, w * 0.5);
      const vw = Math.min(1.8, d * 0.5);
      if (r.y < 0.005) open('window', 'W', x + (w - ww) / 2, bY + EXT_WALL / 2, ww, 0);
      else if (r.y + r.d > 0.995) open('window', 'W', x + (w - ww) / 2, bY + bD - EXT_WALL / 2, ww, 0);
      else if (r.x < 0.005) open('window', 'W', bX + EXT_WALL / 2, y + (d - vw) / 2, vw, 90);
      else if (r.x + r.w > 0.995) open('window', 'W', bX + bW - EXT_WALL / 2, y + (d - vw) / 2, vw, 90);
    }
  }
}

function buildCommercialFloor(
  entities: CadEntity[],
  lvl: FloorLevelInfo,
  bX: number,
  bY: number,
  bW: number,
  bD: number,
  blueprint?: AiPlanBlueprint,
  road: string = 'north'
) {
  const comLabels = blueprint?.commercialLabels ?? [
    'Consultation 1',
    'Consultation 2',
    'Retail Showroom',
    'Reception & Waiting',
  ];
  addRect(
    entities,
    'floor_plan',
    'BN_CommercialBUA',
    bX,
    bY,
    bW,
    bD,
    `Commercial BUA (${round2(bW * bD)} m²)`,
    { levelIndex: lvl.index, drawGroup: 'bn' }
  );
  addRect(entities, 'floor_plan', 'BN_UnitBUA', bX + 0.1, bY + 0.1, bW - 0.2, bD - 0.2, `Comm Unit ${lvl.shortName}`, {
    levelIndex: lvl.index,
    drawGroup: 'bn',
  });

  addPerimeterWalls(entities, 'floor_plan', lvl.index, bX, bY, bW, bD);

  const inX = round2(bX + EXT_WALL);
  const inY = round2(bY + EXT_WALL);
  const inW = round2(bW - 2 * EXT_WALL);
  const inD = round2(bD - 2 * EXT_WALL);

  const c = commercialCore(bX, bY, bW, bD, road);
  const passY = round2(c.north ? c.coreY + c.coreD : c.coreY - c.passH);
  const frontY = round2(c.north ? passY + c.passH : inY);
  const frontH = round2(inD - c.coreD - c.passH);
  const sideW = round2((inW - c.coreW) / 2);
  const rightX = round2(c.coreX + c.coreW);
  const room = (i: number, fallback: string, x: number, y: number, h: number) =>
    addRoomWithWall(entities, 'floor_plan', lvl.index, comLabels[i] || fallback, x, y, sideW, h, 'BN_Room', undefined, []);
  room(2, 'Retail Showroom', inX, frontY, frontH);
  room(3, 'Reception & Waiting', rightX, frontY, frontH);
  room(0, 'Office 1', inX, c.coreY, c.coreD);
  room(1, 'Pantry & Toilet', rightX, c.coreY, c.coreD);
  const pass = (x: number, y: number, w: number, h: number, label: string) =>
    addRect(entities, 'floor_plan', 'BN_Passage', x, y, w, h, label, { levelIndex: lvl.index, drawGroup: 'shared' });
  pass(inX, passY, inW, c.passH, 'Common Corridor (1.8m)');
  pass(c.coreX, frontY, c.coreW, frontH, 'Entrance Lobby');
  addRect(entities, 'floor_plan', 'BN_Staircase', c.coreX, c.coreY, round2(c.coreW - c.liftW), c.coreD, 'Fire Staircase', {
    levelIndex: lvl.index, drawGroup: 'shared', meta: { subType: 'DOG_LEGGED' },
  });
  addRect(entities, 'floor_plan', 'BN_Lift', round2(c.coreX + c.coreW - c.liftW), round2(c.north ? c.coreY + c.coreD - 2.2 : c.coreY), c.liftW, 2.2, 'Lift', {
    levelIndex: lvl.index, drawGroup: 'shared',
  });
  const doorY = round2(c.north ? bY + bD - EXT_WALL / 2 : bY + EXT_WALL / 2);
  const winY = round2(c.north ? bY + EXT_WALL / 2 : bY + bD - EXT_WALL / 2);

  // Commercial Glazing + Doors
  entities.push(
    {
      id: generateId('md'),
      sheet: 'floor_plan',
      levelIndex: lvl.index,
      layer: 'BN_Door',
      kind: 'door',
      label: 'MD',
      x: round2(bX + bW / 2 - 0.75),
      y: doorY,
      width: 1.5,
      height: 2.4,
      rotation: 0,
      drawGroup: 'shared',
      meta: { presetCode: 'MD' },
    },
    {
      id: generateId('cw1'),
      sheet: 'floor_plan',
      levelIndex: lvl.index,
      layer: 'BN_Window',
      kind: 'window',
      label: 'W3',
      x: round2(inX + 0.8),
      y: doorY,
      width: 2.4,
      height: 1.8,
      rotation: 0,
      drawGroup: 'shared',
      meta: { presetCode: 'W3' },
    },
    {
      id: generateId('cw2'),
      sheet: 'floor_plan',
      levelIndex: lvl.index,
      layer: 'BN_Window',
      kind: 'window',
      label: 'W1',
      x: round2(inX + 0.7),
      y: winY,
      width: 1.5,
      height: 1.2,
      rotation: 0,
      drawGroup: 'shared',
      meta: { presetCode: 'W1' },
    }
  );
}

/**
 * Generates high-detail Section A-A, Front Elevation, and Side Elevation with
 * footings, earth hatch, RCC slabs, dog-legged staircase flights, chajjas,
 * balcony railings, datum level markers, and vertical dimension chains.
 */
function buildSectionAndElevations(
  entities: CadEntity[],
  site: SiteConfig,
  floorLevels: FloorLevelInfo[],
  bW: number,
  bD: number,
  blueprint?: AiPlanBlueprint
) {
  const secX = 4;
  const secW = round2(Math.max(10, Math.min(18, bW)));
  const groundY = 0;
  const floorTops: { y: number; label: string; height: number }[] = [];

  // Calculate all vertical slab levels cleanly
  let curY = groundY;
  const basementDepth = site.basementCount > 0 ? site.basementHeight * site.basementCount : 0;

  if (site.hasStilt) {
    floorTops.push({ y: 0, label: 'GL / STILT FFL ±0.00m', height: site.stiltHeight });
    curY = site.stiltHeight;
  } else {
    floorTops.push({ y: site.plinthHeight, label: `PLINTH +${site.plinthHeight.toFixed(2)}m`, height: 0 });
    curY = site.plinthHeight;
  }

  for (const lvl of floorLevels) {
    const startY = round2(curY);
    curY = round2(curY + lvl.height);
    floorTops.push({ y: curY, label: `${lvl.shortName} SLAB +${curY.toFixed(2)}m`, height: lvl.height });
    // Store floor-in-section BuildNow box
    addRect(
      entities,
      'building_section',
      'BN_FloorInSection',
      secX,
      startY,
      secW,
      lvl.height,
      `${lvl.name} (${lvl.height.toFixed(1)}m)`,
      { subView: 'section_aa', drawGroup: 'bn', meta: { clearHeight: lvl.height } }
    );
  }

  const terraceY = round2(curY);
  const parapetTopY = round2(terraceY + site.parapetHeight);
  const cabinH = 2.4;
  const lmrH = 3.0;
  const secBottomY = basementDepth > 0 ? -basementDepth : -1.5;

  const elevX = round2(secX + secW + 10);
  const sideElevX = round2(elevX + secW + 10);
  const sideElevW = round2(Math.max(10, Math.min(20, bD)));

  // Continuous Natural Ground Level line (BN_GroundLevel) across all 3 drawings
  entities.push({
    id: generateId('gl'),
    sheet: 'building_section',
    layer: 'BN_GroundLevel',
    kind: 'line',
    label: 'NATURAL GROUND LEVEL (GL ±0.00m)',
    x: secX - 4,
    y: groundY,
    points: [
      { x: secX - 4, y: groundY },
      { x: sideElevX + sideElevW + 4, y: groundY },
    ],
    drawGroup: 'shared',
    subView: 'all',
    meta: { rlValue: 0, strokeWidth: 2.5 },
  });

  // ==================================================================
  // A. SECTION A-A (Architectural Structural Section)
  // ==================================================================
  // Earth hatch strata below Ground Level
  addRect(entities, 'building_section', 'BN_GroundLevel', secX - 2.6, -1.6, secW + 5.2, 1.6, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'earth' },
  });

  // Footings + PCC bed beneath walls/columns
  const footingPositions = [secX, secX + secW / 2 - 0.15, secX + secW - 0.23];
  for (const fx of footingPositions) {
    const fBase = basementDepth > 0 ? -basementDepth - 1.2 : -1.5;
    // PCC bed
    addRect(entities, 'building_section', 'BN_Section', fx - 0.75, fBase, 1.75, 0.15, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'pcc' },
    });
    // RCC Footing pad
    addRect(entities, 'building_section', 'BN_Section', fx - 0.55, fBase + 0.15, 1.35, 0.45, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });
    // Column Pedestal
    addRect(entities, 'building_section', 'BN_Section', fx, fBase + 0.6, 0.28, round2(groundY - (fBase + 0.6)), '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });
  }

  // Basement floor in section if enabled
  if (basementDepth > 0) {
    addRect(
      entities,
      'building_section',
      'BN_FloorInSection',
      secX,
      -basementDepth,
      secW,
      site.basementHeight,
      `Basement 1 (${site.basementHeight.toFixed(1)}m)`,
      { subView: 'section_aa', drawGroup: 'shared', meta: { clearHeight: site.basementHeight } }
    );
    addRect(entities, 'building_section', 'BN_Section', secX - 0.2, -basementDepth - 0.2, secW + 0.4, 0.2, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });
  }

  // Stilt or Plinth Fill
  if (site.hasStilt) {
    addRect(
      entities,
      'building_section',
      'BN_FloorInSection',
      secX,
      0,
      secW,
      site.stiltHeight,
      `STILT PARKING (${site.stiltHeight.toFixed(1)}m — Exempt)`,
      { subView: 'section_aa', drawGroup: 'shared', meta: { clearHeight: site.stiltHeight } }
    );
    // Side car silhouette inside Stilt
    entities.push({
      id: generateId('scar'),
      sheet: 'building_section',
      layer: 'BN_ParkingUnit',
      kind: 'fixture',
      label: '',
      x: round2(secX + 1.2),
      y: 0.05,
      width: 3.6,
      height: 1.45,
      drawGroup: 'arch',
      subView: 'section_aa',
      meta: { fixtureType: 'car_side' },
    });
  } else {
    addRect(
      entities,
      'building_section',
      'BN_FloorInSection',
      secX,
      0,
      secW,
      site.plinthHeight,
      `Plinth Fill (+${site.plinthHeight.toFixed(2)}m)`,
      { subView: 'section_aa', drawGroup: 'shared', meta: { hatchType: 'earth' } }
    );
    // Entrance Steps on left side
    for (let s = 0; s < 3; s++) {
      const sh = site.plinthHeight / 3;
      addRect(
        entities,
        'building_section',
        'BN_Section',
        secX - 0.9 + s * 0.3,
        0,
        0.3,
        round2(sh * (s + 1)),
        '',
        { subView: 'section_aa', drawGroup: 'arch', meta: { hatchType: 'concrete' } }
      );
    }
  }

  // BuildNow Section Overall Envelope
  addRect(entities, 'building_section', 'BN_Section', secX, basementDepth > 0 ? -basementDepth : 0, secW, round2(terraceY + basementDepth), '', {
    subView: 'section_aa',
    drawGroup: 'bn',
  });

  // Cut RCC Floor Slabs + Brick Cut Walls + Chajja + Staircase Flights + Lift Shaft
  const stairX = round2(secX + secW * 0.44);
  const stairW = round2(Math.min(3.4, secW * 0.3));
  const liftX = round2(stairX + stairW + 0.15);
  const liftW = round2(Math.min(1.65, secW * 0.16));

  let yPtr = site.hasStilt ? site.stiltHeight : site.plinthHeight;

  // Ground/Plinth slab
  addRect(entities, 'building_section', 'BN_Section', secX, round2(yPtr - SLAB_THK), secW, SLAB_THK, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'concrete' },
  });

  for (const lvl of floorLevels) {
    const flBottom = round2(yPtr);
    const flTop = round2(yPtr + lvl.height);

    // Cut exterior brick walls (left & right 0.23m)
    addRect(entities, 'building_section', 'BN_Section', secX, flBottom, EXT_WALL, lvl.height, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'brick' },
    });
    addRect(entities, 'building_section', 'BN_Section', round2(secX + secW - EXT_WALL), flBottom, EXT_WALL, lvl.height, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'brick' },
    });

    // Cut interior window & chajja projection on left wall
    addRect(entities, 'building_section', 'BN_Section', secX - 0.65, round2(flBottom + 2.1), 0.72, 0.1, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });
    addRect(entities, 'building_section', 'BN_Window', secX - 0.02, round2(flBottom + 0.9), 0.26, 1.2, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });

    // Cantilever balcony slab projection on front (left)
    addRect(entities, 'building_section', 'BN_Balcony', secX - 1.2, round2(flBottom - SLAB_THK), 1.2, SLAB_THK, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });
    addRect(entities, 'building_section', 'BN_Balcony', secX - 1.2, flBottom, 1.2, 1.0, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'metal' },
    });

    // RCC Ceiling Slab above floor
    addRect(entities, 'building_section', 'BN_Section', secX, round2(flTop - SLAB_THK), secW, SLAB_THK, '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { hatchType: 'concrete' },
    });

    // Architectural Cut Dog-Legged Staircase Flights (waist slab + steps + mid-landing!)
    entities.push({
      id: generateId('stsec'),
      sheet: 'building_section',
      layer: 'BN_Staircase',
      kind: 'stair_section',
      label: '',
      x: stairX,
      y: flBottom,
      width: stairW,
      height: lvl.height,
      drawGroup: 'arch',
      subView: 'section_aa',
    });

    // Room label in clear area left of staircase
    entities.push({
      id: generateId('slbl'),
      sheet: 'building_section',
      layer: 'BN_FloorInSection',
      kind: 'annotation',
      label: `${lvl.use === 'commercial' ? 'COMMERCIAL / HALL' : 'LIVING / BEDROOM'} (${lvl.shortName})`,
      x: round2(secX + 0.55),
      y: round2(flBottom + lvl.height * 0.52),
      drawGroup: 'arch',
      subView: 'section_aa',
    });

    // Lift Shaft vertical walls & car outline
    addRect(entities, 'building_section', 'BN_Lift', liftX, flBottom, liftW, lvl.height, lvl.index === 0 ? 'LIFT' : '', {
      subView: 'section_aa',
      drawGroup: 'arch',
      meta: { dashed: true },
    });

    // Vertical floor-to-floor dimension on right of Section A-A
    addDim(entities, 'building_section', undefined, secX + secW + 1.2, flBottom, secX + secW + 1.2, flTop, `${lvl.height.toFixed(2)}m`, 'section_aa');

    yPtr = flTop;
  }

  // Parapet walls (left & right) with coping
  addRect(entities, 'building_section', 'BN_Section', secX, terraceY, EXT_WALL, site.parapetHeight, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'brick' },
  });
  addRect(entities, 'building_section', 'BN_Section', round2(secX + secW - EXT_WALL), terraceY, EXT_WALL, site.parapetHeight, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'brick' },
  });

  // Staircase Cabin / Mumty (Exempt)
  addRect(entities, 'building_section', 'BN_StaircaseCabin', stairX, terraceY, stairW, cabinH, 'Staircase Cabin (2.4m)', {
    subView: 'section_aa',
    drawGroup: 'shared',
  });
  addRect(entities, 'building_section', 'BN_StaircaseCabin', stairX - 0.25, round2(terraceY + cabinH - 0.14), stairW + 0.5, 0.14, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'concrete' },
  });

  // Lift Machine Room (LMR, 3.0m)
  addRect(entities, 'building_section', 'BN_LiftMachineRoom', liftX, terraceY, liftW, lmrH, 'LMR (3.0m)', {
    subView: 'section_aa',
    drawGroup: 'shared',
  });
  addRect(entities, 'building_section', 'BN_LiftMachineRoom', liftX - 0.2, round2(terraceY + lmrH - 0.14), liftW + 0.4, 0.14, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'concrete' },
  });

  // Overhead Water Tank (OHT) on Terrace left
  addRect(entities, 'building_section', 'BN_Accessory', secX + 1.0, terraceY + 0.4, 2.2, 1.5, 'OHT 10KL', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { fixtureType: 'oht_elev' },
  });
  addRect(entities, 'building_section', 'BN_Section', secX + 1.0, terraceY, 0.22, 0.4, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'concrete' },
  });
  addRect(entities, 'building_section', 'BN_Section', secX + 2.98, terraceY, 0.22, 0.4, '', {
    subView: 'section_aa',
    drawGroup: 'arch',
    meta: { hatchType: 'concrete' },
  });

  // Datum Level Triangles (Left of Section A-A)
  addDatum(entities, secX - 2.6, 0, 'GL ±0.00m', 'section_aa');
  if (basementDepth > 0) {
    addDatum(entities, secX - 2.6, -basementDepth, `B1 -${basementDepth.toFixed(2)}m`, 'section_aa');
  }
  for (const ft of floorTops) {
    if (ft.y > 0) {
      addDatum(entities, secX - 2.6, ft.y, ft.label, 'section_aa');
    }
  }
  addDatum(entities, secX - 2.6, parapetTopY, `PARAPET +${parapetTopY.toFixed(2)}m`, 'section_aa');
  addDatum(entities, secX - 2.6, round2(terraceY + lmrH), `LMR +${(terraceY + lmrH).toFixed(2)}m`, 'section_aa');

  // Overall Height Dimension String (Right of Section A-A)
  addDim(
    entities,
    'building_section',
    undefined,
    secX + secW + 2.8,
    site.hasStilt ? site.stiltHeight : 0,
    secX + secW + 2.8,
    terraceY,
    `H=${round2(terraceY - (site.hasStilt ? site.stiltHeight : 0)).toFixed(2)}m`,
    'section_aa'
  );
  addDim(
    entities,
    'building_section',
    undefined,
    secX + secW + 4.2,
    0,
    secX + secW + 4.2,
    round2(terraceY + lmrH),
    `TOT=${(terraceY + lmrH).toFixed(2)}m`,
    'section_aa'
  );

  // Sheet title banner
  entities.push({
    id: generateId('tsec'),
    sheet: 'building_section',
    layer: 'BN_PrintDetails',
    kind: 'annotation',
    label: 'SECTION A - A (SCALE 1:100)',
    x: round2(secX + secW / 2),
    y: round2(secBottomY - 1.5),
    drawGroup: 'shared',
    subView: 'section_aa',
  });

  // ==================================================================
  // B. FRONT ELEVATION (Modern Architectural Facade)
  // ==================================================================
  addRect(entities, 'building_section', 'BN_BuildingElevation', elevX, 0, secW, parapetTopY, '', {
    subView: 'front_elevation',
    drawGroup: 'shared',
    meta: { hatchType: 'facade' },
  });

  // Compound Wall + MS Gate along front line
  addRect(entities, 'building_section', 'BN_BuildingElevation', elevX - 1.6, 0, 2.2, 1.5, '', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { hatchType: 'plaster' },
  });
  addRect(entities, 'building_section', 'BN_BuildingElevation', elevX + secW - 0.6, 0, 2.2, 1.5, '', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { hatchType: 'plaster' },
  });
  // Sliding MS gate
  addRect(entities, 'building_section', 'BN_BuildingElevation', elevX + 1.0, 0, 3.6, 1.5, 'MS GATE', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { hatchType: 'metal' },
  });

  // Stilt bays / Plinth facade
  let ey = site.hasStilt ? site.stiltHeight : site.plinthHeight;
  if (site.hasStilt) {
    // Open stilt parking columns & dark interior shadow
    addRect(entities, 'building_section', 'BN_BuildingElevation', elevX + 0.35, 0, secW - 0.7, site.stiltHeight - 0.25, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { fillOverride: '#0e1520' },
    });
    const numCols = Math.max(3, Math.floor(secW / 3.5) + 1);
    for (let i = 0; i < numCols; i++) {
      const cx = elevX + (secW - 0.35) * (i / (numCols - 1));
      addRect(entities, 'building_section', 'BN_BuildingElevation', cx, 0, 0.35, site.stiltHeight, '', {
        subView: 'front_elevation',
        drawGroup: 'arch',
        meta: { fillOverride: '#cbd5e1' },
      });
    }
    // Two parked car profiles inside stilt
    entities.push({
      id: generateId('ecar1'),
      sheet: 'building_section',
      layer: 'BN_ParkingUnit',
      kind: 'fixture',
      label: '',
      x: round2(elevX + 1.2),
      y: 0.05,
      width: 3.4,
      height: 1.4,
      drawGroup: 'arch',
      subView: 'front_elevation',
      meta: { fixtureType: 'car_side' },
    });
  } else {
    // Entrance plinth steps
    addRect(entities, 'building_section', 'BN_BuildingElevation', elevX, 0, secW, site.plinthHeight, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { fillOverride: '#334155' },
    });
  }

  // Facade Floors: Glass Balcony Railings, Recessed Windows, Chajja Shades, Architectural Fins
  for (const lvl of floorLevels) {
    const flB = round2(ey);
    const flT = round2(ey + lvl.height);

    // Slab Fascia Band (crisp horizontal cantilever accent)
    addRect(entities, 'building_section', 'BN_BuildingElevation', elevX - 0.25, round2(flB - 0.12), secW + 0.5, 0.26, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { fillOverride: '#e2e8f0' },
    });

    // Left wide cantilevered Balcony with Glass Railing + Sliding French Door
    const balW = round2(secW * 0.44);
    addRect(entities, 'building_section', 'BN_Window', elevX + 0.65, flB + 0.14, balW - 0.6, round2(lvl.height - 0.7), '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });
    // Balcony Glass Balustrade
    addRect(entities, 'building_section', 'BN_Balcony', elevX + 0.35, flB + 0.12, balW, 1.0, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'metal' },
    });

    // Right Window Bay with vertical architectural sun-breaker fins & chajja
    const winW = round2(Math.min(2.6, secW * 0.26));
    const winX = round2(elevX + secW - winW - 0.85);
    addRect(entities, 'building_section', 'BN_Window', winX, flB + 0.85, winW, 1.35, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });
    // Chajja hood projection
    addRect(entities, 'building_section', 'BN_BuildingElevation', winX - 0.2, flB + 2.2, winW + 0.4, 0.12, '', {
      subView: 'front_elevation',
      drawGroup: 'arch',
      meta: { fillOverride: '#cbd5e1' },
    });

    // Vertical decorative architectural cladding fin stack
    if (blueprint?.elevationStyle !== 'classic_telangana') {
      const finX = round2(elevX + balW + 0.8);
      for (let f = 0; f < 3; f++) {
        addRect(entities, 'building_section', 'BN_BuildingElevation', finX + f * 0.28, flB + 0.14, 0.12, lvl.height - 0.2, '', {
          subView: 'front_elevation',
          drawGroup: 'arch',
          meta: { fillOverride: '#d97706' },
        });
      }
    }

    ey = flT;
  }

  // Parapet Coping Band + Glass Accent
  addRect(entities, 'building_section', 'BN_BuildingElevation', elevX - 0.15, round2(parapetTopY - 0.14), secW + 0.3, 0.18, '', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { fillOverride: '#e2e8f0' },
  });

  // Visible Rooftop Mumty / LMR / OHT silhouette
  addRect(entities, 'building_section', 'BN_StaircaseCabin', round2(elevX + secW * 0.4), terraceY, 3.0, cabinH, 'MUMTY', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { fillOverride: '#475569' },
  });
  addRect(entities, 'building_section', 'BN_LiftMachineRoom', round2(elevX + secW * 0.4 + 3.0), terraceY, 1.8, lmrH, 'LMR', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { fillOverride: '#334155' },
  });
  addRect(entities, 'building_section', 'BN_Accessory', elevX + 1.0, terraceY + 0.35, 2.0, 1.35, 'OHT', {
    subView: 'front_elevation',
    drawGroup: 'arch',
    meta: { fixtureType: 'oht_elev' },
  });

  entities.push({
    id: generateId('telev'),
    sheet: 'building_section',
    layer: 'BN_PrintDetails',
    kind: 'annotation',
    label: 'FRONT ELEVATION (SCALE 1:100)',
    x: round2(elevX + secW / 2),
    y: round2(secBottomY - 1.5),
    drawGroup: 'shared',
    subView: 'front_elevation',
  });

  // ==================================================================
  // C. SIDE ELEVATION (EAST)
  // ==================================================================
  addRect(entities, 'building_section', 'BN_BuildingElevation', sideElevX, 0, sideElevW, parapetTopY, '', {
    subView: 'side_elevation',
    drawGroup: 'arch',
    meta: { hatchType: 'facade' },
  });

  let sy = site.hasStilt ? site.stiltHeight : site.plinthHeight;
  for (const lvl of floorLevels) {
    // Horizontal slab groove line
    addRect(entities, 'building_section', 'BN_BuildingElevation', sideElevX - 0.12, round2(sy - 0.08), sideElevW + 0.24, 0.18, '', {
      subView: 'side_elevation',
      drawGroup: 'arch',
      meta: { fillOverride: '#cbd5e1' },
    });
    // Side bedroom windows + toilet ventilators + staircase tall window
    addRect(entities, 'building_section', 'BN_Window', sideElevX + 1.2, sy + 0.9, 1.5, 1.2, '', {
      subView: 'side_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });
    // Tall staircase curtain window
    addRect(entities, 'building_section', 'BN_Window', round2(sideElevX + sideElevW * 0.45), sy + 0.35, 1.2, round2(lvl.height - 0.65), '', {
      subView: 'side_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });
    // Toilet ventilator
    addRect(entities, 'building_section', 'BN_Window', round2(sideElevX + sideElevW - 1.8), sy + 1.8, 0.7, 0.6, '', {
      subView: 'side_elevation',
      drawGroup: 'arch',
      meta: { hatchType: 'glass' },
    });
    sy += lvl.height;
  }

  addRect(entities, 'building_section', 'BN_StaircaseCabin', round2(sideElevX + sideElevW * 0.42), terraceY, 2.8, cabinH, 'MUMTY', {
    subView: 'side_elevation',
    drawGroup: 'arch',
    meta: { fillOverride: '#475569' },
  });

  entities.push({
    id: generateId('tslev'),
    sheet: 'building_section',
    layer: 'BN_PrintDetails',
    kind: 'annotation',
    label: 'EAST SIDE ELEVATION (SCALE 1:100)',
    x: round2(sideElevX + sideElevW / 2),
    y: round2(secBottomY - 1.5),
    drawGroup: 'shared',
    subView: 'side_elevation',
  });
}

export function generateProjectEntities(
  projectType: ProjectType,
  site: SiteConfig,
  floorLevels: FloorLevelInfo[],
  meta: CadProject['meta'],
  blueprint?: AiPlanBlueprint
): CadEntity[] {
  const entities: CadEntity[] = [];
  const W = site.plotWidth;
  const D = site.plotDepth;
  const rawPlotPoly =
    site.plotPolygon.length >= 3 ? site.plotPolygon : getRectCorners(0, 0, W, D);
  const keepExplicitVertices =
    Array.isArray(site.edgeConfigs) && site.edgeConfigs.length === rawPlotPoly.length;
  const plotPoly = sanitizePolygon(rawPlotPoly, 0.05, !keepExplicitVertices);
  const edgeInfos = getPolygonEdges(plotPoly);
  const edgeCfgs = resolveEdgeConfigs(plotPoly, site);
  const isInclinedPlot = edgeInfos.some((e) => e.isInclined) || plotPoly.length !== 4;
  const plotAreaSqm = round2(polygonArea(plotPoly));

  // ------------------------------------------------------------------
  // 1.1 SITE PLAN — Fully General Polygon & Inclined-Edge Drafting
  // ------------------------------------------------------------------
  entities.push({
    id: generateId('plot'),
    sheet: 'site_plan',
    layer: 'BN_Plot',
    kind: 'polygon',
    label: `Plot Boundary (${plotAreaSqm} m²)`,
    x: 0,
    y: 0,
    points: plotPoly,
    drawGroup: 'shared',
  });

  const rw = site.roadWideningDepth;
  let netX = 0;
  let netY = 0;
  let netW = W;
  let netD = D;
  let netPlotPoly = plotPoly;

  // Apply road widening strip parallel to the primary (widest) road edge
  if (rw > 0) {
    const primaryIdx = edgeCfgs.reduce(
      (best, cfg, idx) =>
        cfg.roadWidth > (edgeCfgs[best]?.roadWidth ?? -1) ? idx : best,
      0
    );
    const pEdge = edgeInfos[primaryIdx];
    if (pEdge && edgeCfgs[primaryIdx].roadWidth > 0) {
      const stripPts = computeOutwardStripPolygon(
        {
          ...pEdge,
          outwardNormal: pEdge.inwardNormal,
        },
        rw,
        0,
        0
      );
      entities.push({
        id: generateId('rw'),
        sheet: 'site_plan',
        layer: 'BN_RoadWidening',
        kind: 'polygon',
        label: `Road Widening (${rw.toFixed(1)}m)`,
        x: 0,
        y: 0,
        points: stripPts,
        rotation: pEdge.readableAngleDeg,
        drawGroup: 'shared',
      });
      const widenOffsets = edgeInfos.map((_, idx) => (idx === primaryIdx ? rw : 0));
      netPlotPoly = computePerpendicularOffsetPolygon(plotPoly, widenOffsets);
    }

    if (site.roadSide === 'south') {
      netY = rw;
      netD = D - rw;
    } else if (site.roadSide === 'north') {
      netD = D - rw;
    } else if (site.roadSide === 'west') {
      netX = rw;
      netW = W - rw;
    } else {
      netW = W - rw;
    }
  }

  const netAreaSqm = round2(polygonArea(netPlotPoly));
  entities.push({
    id: generateId('netpoly'),
    sheet: 'site_plan',
    layer: 'BN_NetPlot',
    kind: 'polygon',
    label: `Net Plot (${netAreaSqm} m²)`,
    x: 0,
    y: 0,
    points: netPlotPoly,
    drawGroup: 'bn',
  });

  // Render parallel roads or abutting plots on EVERY edge (works for 3, 4, 5, N edges & ANY slant angle!)
  const netEdges = getPolygonEdges(netPlotPoly);
  const netEdgeCfgs =
    netEdges.length === edgeCfgs.length
      ? edgeCfgs
      : resolveEdgeConfigs(netPlotPoly, site);

  edgeInfos.forEach((edge, i) => {
    const cfg = edgeCfgs[i] ?? { roadWidth: 0, setback: 1.5, label: '' };
    if (cfg.roadWidth > 0) {
      const visualRd = Math.max(4.5, Math.min(cfg.roadWidth, 12.5));
      const extStart = edgeInfos[(i - 1 + edgeInfos.length) % edgeInfos.length]
        ? edgeCfgs[(i - 1 + edgeCfgs.length) % edgeCfgs.length]?.roadWidth > 0
          ? 3.5
          : 2.0
        : 2.0;
      const extEnd = edgeCfgs[(i + 1) % edgeCfgs.length]?.roadWidth > 0 ? 3.5 : 2.0;
      const rdPts = computeOutwardStripPolygon(edge, visualRd, extStart, extEnd);
      entities.push({
        id: generateId(`rd${i}`),
        sheet: 'site_plan',
        layer: 'BN_MainRoad',
        kind: 'polygon',
        label: cfg.label && /road/i.test(cfg.label) ? cfg.label : `${cfg.roadWidth}m Wide Road`,
        x: 0,
        y: 0,
        points: rdPts,
        rotation: edge.readableAngleDeg,
        drawGroup: 'shared',
      });
    } else {
      const abutPts = computeOutwardStripPolygon(edge, 3.8, 0, 0);
      entities.push({
        id: generateId(`ab${i}`),
        sheet: 'site_plan',
        layer: 'BN_AbuttingPlot',
        kind: 'polygon',
        label:
          cfg.label ||
          site.abuttingPlots[edge.cardinal] ||
          `Abutting Plot (${edge.cardinal.charAt(0).toUpperCase() + edge.cardinal.slice(1)})`,
        x: 0,
        y: 0,
        points: abutPts,
        rotation: edge.readableAngleDeg,
        drawGroup: 'shared',
      });
    }
  });

  // Render TRUE geometric corner splays at EVERY corner where two adjacent road edges meet
  if (site.splaySize > 0 && netEdges.length >= 3) {
    const s = Math.max(1.5, Math.min(4.5, site.splaySize));
    for (let i = 0; i < netEdges.length; i++) {
      const prevIdx = (i - 1 + netEdges.length) % netEdges.length;
      const prevRoad = (netEdgeCfgs[prevIdx]?.roadWidth ?? 0) > 0;
      const currRoad = (netEdgeCfgs[i]?.roadWidth ?? 0) > 0;
      if (prevRoad && currRoad) {
        const splayPts = computeCornerSplayPolygon(netEdges[prevIdx], netEdges[i], s);
        entities.push({
          id: generateId(`spl${i}`),
          sheet: 'site_plan',
          layer: 'BN_Splay',
          kind: 'polygon',
          label: `Splay ${s.toFixed(1)}m`,
          x: 0,
          y: 0,
          points: splayPts,
          drawGroup: 'shared',
        });
      }
    }
  }

  const tempProj: CadProject = {
    id: 'tmp',
    projectType,
    meta,
    site: { ...site, plotPolygon: plotPoly, edgeConfigs: edgeCfgs },
    floorLevels,
    entities: [],
    visibleLayers: {},
    markedLayers: {},
    updatedAt: '',
  };

  // Compute TRUE perpendicular setback polygon for ANY polygon shape & ANY inclined edges
  const sbOffsets = netEdgeCfgs.map((c) => Math.max(0, c.setback));
  const sbPoly = computePerpendicularOffsetPolygon(netPlotPoly, sbOffsets);
  const env = isInclinedPlot
    ? largestInscribedRect(sbPoly)
    : getSetbackEnvelopeBounds(tempProj);
  const envW = Math.max(2, round2(env.maxX - env.minX));
  const envD = Math.max(2, round2(env.maxY - env.minY));

  if (projectType !== 'layout_permission') {
    const sanitizedBua =
      site.builtUpPolygon && site.builtUpPolygon.length >= 3
        ? sanitizePolygon(site.builtUpPolygon)
        : undefined;
    const buaFitsPlot =
      sanitizedBua !== undefined &&
      sanitizedBua.length >= 3 &&
      sanitizedBua.every((pt) => isPointInPolygon(pt, plotPoly, 0.25));

    const buaPts = buaFitsPlot ? sanitizedBua! : sbPoly;
    const buaAreaSqm = round2(polygonArea(buaPts));

    const sbSummary = netEdgeCfgs
      .map((c, idx) => `E${idx + 1}:${c.setback}m`)
      .join(' ');

    entities.push({
      id: generateId('sbpoly'),
      sheet: 'site_plan',
      layer: 'BN_Setback',
      kind: 'polygon',
      label: isInclinedPlot
        ? `Setback Envelope (${sbSummary})`
        : `Setback Envelope (F:${site.setbacks.front}m R:${site.setbacks.rear}m L:${site.setbacks.left}m Rt:${site.setbacks.right}m)`,
      x: 0,
      y: 0,
      points: sbPoly,
      drawGroup: 'shared',
    });

    entities.push({
      id: generateId('pwpoly'),
      sheet: 'site_plan',
      layer: 'BN_ProposedWork',
      kind: 'polygon',
      label: `Built Up Area (${buaAreaSqm} m²)`,
      x: 0,
      y: 0,
      points: buaPts,
      drawGroup: 'shared',
    });

    // Site services (placed cleanly inside the bottom-left & bottom-right corners of net plot)
    const rwhPt = { x: round2(netX + 0.4), y: round2(netY + 0.4) };
    if (isPointInPolygon({ x: rwhPt.x + 0.75, y: rwhPt.y + 0.75 }, netPlotPoly, 0.2)) {
      addRect(entities, 'site_plan', 'BN_Utilities', rwhPt.x, rwhPt.y, 1.5, 1.5, 'RWH Pit', { drawGroup: 'arch' });
    }
    const sumpPt = { x: round2(netX + netW - 2.3), y: round2(netY + 0.4) };
    if (isPointInPolygon({ x: sumpPt.x + 0.95, y: sumpPt.y + 0.7 }, netPlotPoly, 0.2)) {
      addRect(entities, 'site_plan', 'BN_Utilities', sumpPt.x, sumpPt.y, 1.9, 1.4, 'UG Sump', { drawGroup: 'arch' });
    }

    // TRUE PERPENDICULAR setback dimensions along EVERY edge's inward normal!
    netEdges.forEach((edge, i) => {
      const sbVal = sbOffsets[i] ?? 0;
      if (sbVal <= 0.05) return;
      const pStart = edge.mid;
      const pEnd = {
        x: round2(edge.mid.x + edge.inwardNormal.x * sbVal),
        y: round2(edge.mid.y + edge.inwardNormal.y * sbVal),
      };
      const tag = edge.isInclined
        ? `E${i + 1}: ${sbVal.toFixed(2)}m`
        : `${edge.cardinal.charAt(0).toUpperCase()}: ${sbVal.toFixed(2)}m`;
      addDim(entities, 'site_plan', undefined, pStart.x, pStart.y, pEnd.x, pEnd.y, tag);
    });
  }

  entities.push({
    id: generateId('nr'),
    sheet: 'site_plan',
    layer: 'BN_DirectionRef',
    kind: 'north_arrow',
    label: 'N',
    x: W + 3.2,
    y: D + 2.6,
    rotation: site.northAngle,
    drawGroup: 'shared',
  });

  // ------------------------------------------------------------------
  // 1.3 FLOOR PLANS + 1.4 TERRACE + 1.5 BASEMENT/STILT + 1.2 SECTION/ELEV
  // ------------------------------------------------------------------
  if (projectType !== 'layout_permission') {
    const bX = env.minX;
    const bY = env.minY;
    const bW = envW;
    const bD = envD;

    const aiOk = blueprint?.typology !== 'twin_2bhk' && checkLayouts(blueprint?.floorLayouts, bW, bD).length === 0;
    floorLevels.forEach((lvl) => {
      const ai = aiOk ? blueprint!.floorLayouts!.find((l) => l.floor === (lvl.index === 0 ? 'ground' : 'typical')) : undefined;
      if (ai) {
        buildAiFloor(entities, lvl, bX, bY, bW, bD, ai);
      } else if (lvl.use === 'commercial') {
        buildCommercialFloor(entities, lvl, bX, bY, bW, bD, blueprint, site.roadSide);
      } else {
        buildResidentialFloor(entities, lvl, bX, bY, bW, bD, blueprint);
      }

      // Mandatory 10% Mortgage Area (buildnow layer group so it never visually spoils architectural drawing!)
      if (lvl.index === 0 && W * D > 200) {
        const totalApproxBua = bW * bD * floorLevels.length;
        const mArea = totalApproxBua * 0.1;
        const mW = round2(Math.min(bW - 0.6, Math.max(2.6, bW * 0.42)));
        const mH = round2(Math.min(bD - 0.6, mArea / mW));
        addRect(
          entities,
          'floor_plan',
          'BN_Mortgage',
          round2(bX + EXT_WALL),
          round2(bY + EXT_WALL),
          mW,
          mH,
          `Mortgage 10% (${round2(mW * mH)} m²)`,
          { levelIndex: lvl.index, drawGroup: 'bn' }
        );
      }

      // Structural Columns along corners & midpoints
      const colGridX = [bX, round2(bX + bW / 2), round2(bX + bW - 0.3)];
      const colGridY = [bY, round2(bY + bD * 0.36), round2(bY + bD * 0.66), round2(bY + bD - 0.3)];
      for (const cx of colGridX) {
        for (const cy of colGridY) {
          entities.push({
            id: generateId('col'),
            sheet: 'floor_plan',
            levelIndex: lvl.index,
            layer: 'BN_Column',
            kind: 'column',
            label: 'C',
            x: cx,
            y: cy,
            width: 0.3,
            height: 0.3,
            drawGroup: 'shared',
          });
        }
      }

      // Continuous exterior overall dimensions on Floor Plans
      addDim(entities, 'floor_plan', lvl.index, bX, bY - 1.1, bX + bW, bY - 1.1, `${bW.toFixed(2)} m`);
      addDim(entities, 'floor_plan', lvl.index, bX - 1.1, bY, bX - 1.1, bY + bD, `${bD.toFixed(2)} m`);
    });

    // ------------------------------------------------------------------
    // 1.4 TERRACE FLOOR PLAN
    // ------------------------------------------------------------------
    addRect(entities, 'terrace_plan', 'BN_FloorPlan', bX, bY, bW, bD, 'Terrace Outer Wall', { drawGroup: 'bn' });
    addPerimeterWalls(entities, 'terrace_plan', undefined, bX, bY, bW, bD);
    addRect(
      entities,
      'terrace_plan',
      'BN_TerraceOutline',
      round2(bX + EXT_WALL),
      round2(bY + EXT_WALL),
      round2(bW - 2 * EXT_WALL),
      round2(bD - 2 * EXT_WALL),
      `Open Terrace (${round2((bW - 0.46) * (bD - 0.46))} m²)`
    );

    const cc = floorLevels.some((l) => l.use === 'commercial') ? commercialCore(bX, bY, bW, bD, site.roadSide) : null;
    const aiStair = aiOk ? blueprint!.floorLayouts![0].rooms.find((r) => r.type === 'stair') : undefined;
    const coreW = aiStair ? round2(aiStair.w * (bW - 2 * EXT_WALL) / 0.6) : (cc?.coreW ?? round2(Math.min(3.5, Math.max(2.6, bW * 0.28))));
    const stairH = aiStair ? round2(aiStair.d * (bD - 2 * EXT_WALL)) : (cc?.coreD ?? round2(Math.min(4.6, Math.max(3.6, bD * 0.32))));
    const liftW = cc?.liftW ?? round2(Math.min(1.6, coreW * 0.45));
    const coreX = aiStair ? round2(bX + EXT_WALL + aiStair.x * (bW - 2 * EXT_WALL)) : (cc?.coreX ?? round2(bX + (bW - coreW) / 2));
    const coreY = aiStair ? round2(bY + EXT_WALL + aiStair.y * (bD - 2 * EXT_WALL)) : (cc?.coreY ?? round2(bY + bD - stairH - 0.4));

    addRect(entities, 'terrace_plan', 'BN_StaircaseCabin', coreX, coreY, round2(coreW - liftW), stairH, 'Staircase Cabin / Mumty');
    addRect(entities, 'terrace_plan', 'BN_LiftMachineRoom', round2(coreX + coreW - liftW), round2(coreY + stairH - 1.8), liftW, 1.8, 'LMR (3.0m)');

    const accLabels = blueprint?.terraceAccessories ?? ['OHT 10,000L', 'Solar PV Array', 'Pergola Sit-Out'];
    addRect(entities, 'terrace_plan', 'BN_Accessory', round2(bX + 0.8), round2(bY + bD - 2.6), 2.2, 1.8, accLabels[0] || 'OHT 10,000L');
    addRect(entities, 'terrace_plan', 'BN_Accessory', round2(bX + 0.8), round2(bY + 0.9), round2(Math.min(4.8, bW * 0.44)), 2.2, accLabels[1] || 'Solar PV Array', {
      meta: { fixtureType: 'solar_panel' },
    });
    if (accLabels[2]) {
      addRect(entities, 'terrace_plan', 'BN_Accessory', round2(bX + bW - 3.6), round2(bY + 0.9), 2.8, 2.2, accLabels[2]);
    }
    addDim(entities, 'terrace_plan', undefined, bX, bY - 1.0, bX + bW, bY - 1.0, `${bW.toFixed(2)} m`);
    addDim(entities, 'terrace_plan', undefined, bX - 1.0, bY, bX - 1.0, bY + bD, `${bD.toFixed(2)} m`);

    // ------------------------------------------------------------------
    // 1.5 BASEMENT & STILT FLOOR PLAN
    // ------------------------------------------------------------------
    const parkingLevels: number[] = [];
    if (site.basementCount > 0) parkingLevels.push(-1);
    if (site.hasStilt || parkingLevels.length === 0) parkingLevels.push(0);

    parkingLevels.forEach((pLvl) => {
      const isBasement = pLvl < 0;
      if (isBasement) {
        addPerimeterWalls(entities, 'basement_stilt', pLvl, bX, bY, bW, bD);
      }
      addRect(entities, 'basement_stilt', 'BN_ParkingOutline', round2(bX + 0.25), round2(bY + 0.25), round2(bW - 0.5), round2(bD - 0.5), isBasement ? 'Cellar Parking Zone' : 'Stilt Parking Zone', {
        levelIndex: pLvl,
        drawGroup: 'bn',
      });

      const rampW = Math.min(3.2, Math.max(2.7, bW * 0.24));
      const rampH = Math.min(5.2, Math.max(3.8, bD * 0.36));
      const rampX = round2(bX + bW - rampW - 0.25);
      const rampY = round2(bY + 0.25);

      addRect(entities, 'basement_stilt', 'BN_Ramp', rampX, rampY, rampW, rampH, isBasement ? 'Ramp Down (1:8)' : 'Entry Ramp (1:10)', {
        levelIndex: pLvl,
        meta: { slope: isBasement ? '1:8' : '1:10' },
      });

      if (isBasement || site.basementCount > 0) {
        addRect(entities, 'basement_stilt', 'BN_SlabCutVoid', rampX, rampY, rampW, rampH, 'Slab Cut Void', {
          levelIndex: pLvl,
        });
      }

      const dwH = Math.min(4.6, Math.max(3.6, bD * 0.32));
      const dwY = round2(bY + bD * 0.42);
      addRect(entities, 'basement_stilt', 'BN_Driveway', round2(bX + 0.3), dwY, round2(bW - 0.6), dwH, `Driveway (${round2(dwH)}m Clear)`, {
        levelIndex: pLvl,
      });

      // Front ECS parking bays with top-view car silhouettes
      const bayW = 2.4;
      const frontBayD = Math.min(4.8, Math.max(3.4, dwY - bY - 0.45));
      const usableW = bW - rampW - 0.9;
      const numFront = Math.max(1, Math.floor(usableW / (bayW + 0.22)));
      let bayNo = 1;
      for (let i = 0; i < numFront; i++) {
        const px = round2(bX + 0.35 + i * (bayW + 0.22));
        const py = round2(bY + 0.3);
        addRect(entities, 'basement_stilt', 'BN_ParkingUnit', px, py, bayW, frontBayD, `P${bayNo++}`, {
          levelIndex: pLvl,
        });
        entities.push({
          id: generateId('car'),
          sheet: 'basement_stilt',
          levelIndex: pLvl,
          layer: 'BN_ParkingUnit',
          kind: 'fixture',
          label: '',
          x: round2(px + 0.32),
          y: round2(py + 0.25),
          width: round2(bayW - 0.64),
          height: round2(frontBayD - 0.5),
          drawGroup: 'arch',
          meta: { fixtureType: 'car' },
        });
      }

      // Rear row bays + Visitor Parking
      const rearY = round2(dwY + dwH + 0.2);
      const rearH = round2(bY + bD - rearY - 0.3);
      if (rearH >= 2.6) {
        const rearSlots = Math.max(1, Math.floor((coreX - bX - 0.4) / (bayW + 0.22)));
        for (let i = 0; i < rearSlots; i++) {
          const px = round2(bX + 0.35 + i * (bayW + 0.22));
          addRect(entities, 'basement_stilt', 'BN_ParkingUnit', px, rearY, bayW, Math.min(4.6, rearH), `P${bayNo++}`, {
            levelIndex: pLvl,
          });
          entities.push({
            id: generateId('car'),
            sheet: 'basement_stilt',
            levelIndex: pLvl,
            layer: 'BN_ParkingUnit',
            kind: 'fixture',
            label: '',
            x: round2(px + 0.32),
            y: round2(rearY + 0.25),
            width: round2(bayW - 0.64),
            height: round2(Math.min(4.1, rearH - 0.5)),
            drawGroup: 'arch',
            meta: { fixtureType: 'car' },
          });
        }
        const vpX = round2(coreX + coreW + 0.3);
        if (bX + bW - vpX >= bayW + 0.2) {
          addRect(entities, 'basement_stilt', 'BN_VisitorParking', vpX, rearY, bayW, Math.min(4.6, rearH), 'Visitor ECS', {
            levelIndex: pLvl,
          });
        }
      }

      addRect(entities, 'basement_stilt', 'BN_Staircase', coreX, coreY, round2(coreW - liftW), stairH, 'Staircase', {
        levelIndex: pLvl,
      });
      addRect(entities, 'basement_stilt', 'BN_Lift', round2(coreX + coreW - liftW), round2(coreY + stairH - 1.8), liftW, 1.8, 'Lift', {
        levelIndex: pLvl,
      });
      addRect(entities, 'basement_stilt', 'BN_VentilationDuct', round2(bX + 0.35), round2(bY + bD - 1.35), 1.6, 1.0, 'Vent. Duct', {
        levelIndex: pLvl,
      });

      addDim(entities, 'basement_stilt', pLvl, bX, bY - 1.0, bX + bW, bY - 1.0, `${bW.toFixed(2)} m`);
    });

    if (cc) {
      for (let i = entities.length - 1; i >= 0; i--) {
        const e = entities[i];
        if (e.sheet === 'basement_stilt' && e.layer === 'BN_ParkingUnit' &&
            e.x < coreX + coreW && e.x + (e.width ?? 0) > coreX && e.y < coreY + stairH && e.y + (e.height ?? 0) > coreY) entities.splice(i, 1);
      }
    }

    // ------------------------------------------------------------------
    // 1.2 BUILDING SECTION A-A + FRONT ELEVATION + SIDE ELEVATION
    // ------------------------------------------------------------------
    buildSectionAndElevations(entities, site, floorLevels, bW, bD, blueprint);
  }

  // ------------------------------------------------------------------
  // 1.6 LOCATION, CONTOUR, KEY PLAN & PRINT DETAILS
  // ------------------------------------------------------------------
  addRect(entities, 'location_contour', 'BN_LocationPlan', 0, 12, 18, 14, `Location Plan — ${meta.village}, ${meta.mandal}`);
  entities.push({
    id: generateId('locrd'),
    sheet: 'location_contour',
    layer: 'BN_LocationPlan',
    kind: 'line',
    label: `${site.roadWidth}m Approach Road`,
    x: 0,
    y: 17,
    points: [
      { x: 1, y: 17 },
      { x: 17, y: 17 },
    ],
    drawGroup: 'shared',
  });
  addRect(entities, 'location_contour', 'BN_ProposedWork', 7.5, 17.5, 3, 2.5, 'SITE');

  addRect(entities, 'location_contour', 'BN_ContourPlan', 20, 12, 18, 14, 'Contour Plan (0.5m Interval)');
  [100.0, 100.5, 101.0, 101.5].forEach((rl, i) => {
    const cy = 14.5 + i * 2.8;
    entities.push({
      id: generateId('cnt'),
      sheet: 'location_contour',
      layer: 'BN_ContourPlan',
      kind: 'line',
      label: `RL ${rl.toFixed(1)}m`,
      x: 21,
      y: cy,
      points: [
        { x: 21, y: cy },
        { x: 26, y: round2(cy + 0.6) },
        { x: 32, y: round2(cy - 0.3) },
        { x: 37, y: round2(cy + 0.4) },
      ],
      drawGroup: 'shared',
      meta: { rlValue: rl },
    });
  });
  addRect(entities, 'location_contour', 'BN_KeyPlan', 0, 0, 18, 10, `Key Plan (1:5000) — Sy.No. ${meta.surveyNo}`);
  addRect(entities, 'location_contour', 'BN_PrintDetails', 20, 0, 18, 10, `Title Block · ${meta.authority} · LTP: ${meta.ltpName}`);

  // ------------------------------------------------------------------
  // MASTER LAYOUT PLAN (Layout Permission & Gated Community)
  // ------------------------------------------------------------------
  if (projectType === 'layout_permission' || projectType === 'gated_community') {
    const LW = W;
    const LD = D;
    const isGated = projectType === 'gated_community';
    const roadW = Math.max(9, Math.min(12, LW * 0.14));

    if (isGated) {
      addRect(entities, 'master_layout', 'BN_CompoundWall', 0, 0, LW, LD, 'Perimeter Compound Wall & Gate');
    } else {
      addRect(entities, 'master_layout', 'BN_Plot', 0, 0, LW, LD, 'Layout Gross Boundary');
    }

    const spineX = round2((LW - roadW) / 2);
    addRect(entities, 'master_layout', 'BN_InternalRoad', spineX, 0, round2(roadW), LD, `${round2(roadW)}m Internal Spine Road`);
    const crossH = Math.max(9, Math.min(12, LD * 0.16));
    const crossY = round2((LD - crossH) / 2);
    addRect(entities, 'master_layout', 'BN_InternalRoad', 1, crossY, LW - 2, round2(crossH), `${round2(crossH)}m Cross Road`);

    const qLeftW = round2(spineX - 1);
    const qRightX = round2(spineX + roadW + 0.2);
    const qRightW = round2(LW - qRightX - 1);
    const qBotH = round2(crossY - 1);
    const qTopY = round2(crossY + crossH + 0.2);
    const qTopH = round2(LD - qTopY - 1);

    const rows = Math.max(2, Math.min(4, blueprint?.layoutPlotRows ?? 2));
    const cols = Math.max(2, Math.min(4, blueprint?.layoutPlotCols ?? 2));
    let plotNum = 1;
    const placePlots = (qx: number, qy: number, qw: number, qh: number, mortgageFirstCount = 0) => {
      const pw = round2(qw / cols);
      const ph = round2(qh / rows);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const pLabel = isGated ? `Villa ${plotNum}` : `Plot ${plotNum}`;
          const isMortgaged = mortgageFirstCount > 0 && plotNum <= mortgageFirstCount;
          addRect(
            entities,
            'master_layout',
            isMortgaged ? 'BN_Mortgage' : 'BN_SubPlot',
            round2(qx + c * pw + 0.15),
            round2(qy + r * ph + 0.15),
            round2(pw - 0.3),
            round2(ph - 0.3),
            isMortgaged ? `${pLabel} (Mortgage)` : pLabel,
            { meta: { plotNumber: String(plotNum) } }
          );
          plotNum++;
        }
      }
    };

    placePlots(1, 1, qLeftW, qBotH, isGated ? 0 : 2);
    placePlots(qRightX, 1, qRightW, qBotH, 0);
    placePlots(1, qTopY, qLeftW, qTopH, 0);

    const osH = round2(qTopH * 0.62);
    addRect(entities, 'master_layout', 'BN_OpenSpace', qRightX, qTopY, qRightW, osH, 'Open Space / Park & Tot-Lot');
    const remY = round2(qTopY + osH + 0.25);
    const remH = round2(qTopH - osH - 0.25);
    const halfRW = round2((qRightW - 0.3) / 2);

    addRect(entities, 'master_layout', 'BN_Utilities', qRightX, remY, halfRW, Math.max(2, remH), 'Utilities (STP/OHT)');
    addRect(
      entities,
      'master_layout',
      isGated ? 'BN_Amenity' : 'BN_SocialInfra',
      round2(qRightX + halfRW + 0.3),
      remY,
      halfRW,
      Math.max(2, remH),
      isGated ? 'Clubhouse & Amenities' : 'Social Infrastructure'
    );

    entities.push({
      id: generateId('lnr'),
      sheet: 'master_layout',
      layer: 'BN_DirectionRef',
      kind: 'north_arrow',
      label: 'N',
      x: LW + 3,
      y: LD - 2,
      rotation: site.northAngle,
      drawGroup: 'shared',
    });
  }

  return entities;
}

export function createPresetProject(
  preset: 'residential_stilt' | 'mixed_commercial' | 'open_plot_layout' | 'gated_villa'
): CadProject {
  const today = new Date().toISOString().slice(0, 10);
  if (preset === 'open_plot_layout') {
    const site: SiteConfig = {
      plotWidth: 80,
      plotDepth: 60,
      plotPolygon: getRectCorners(0, 0, 80, 60),
      roadSide: 'south',
      roadWidth: 18,
      secondaryRoadSide: 'none',
      secondaryRoadWidth: 0,
      roadWideningDepth: 0,
      splaySize: 3,
      northAngle: 0,
      abuttingPlots: {
        north: 'Sy.No. 142 (Agri Land)',
        south: '18m Master Plan Road',
        east: 'Sy.No. 144 (Open Plot)',
        west: 'Existing Layout',
      },
      setbacks: { front: 4, rear: 3, left: 3, right: 3 },
      hasStilt: false,
      stiltHeight: 2.7,
      basementCount: 0,
      basementHeight: 3.0,
      floorsAbove: 1,
      floorHeight: 3.0,
      plinthHeight: 0.6,
      parapetHeight: 1.0,
      buildingUse: 'residential',
    };
    const floorLevels = buildFloorLevels(site);
    const meta: CadProject['meta'] = {
      projectName: 'Shadnagar Green Meadows Layout',
      ownerName: 'Sri Lakshmi Narayana Infra',
      surveyNo: '143/A & 143/B',
      plotNo: 'LP-01',
      village: 'Chatanpally',
      mandal: 'Shadnagar',
      district: 'Rangareddy',
      authority: 'DTCP',
      ltpName: 'Ar. K. Raghavender Rao',
      ltpLicenseNo: 'DTCP/LTP/2024/0841',
      zone: 'Residential Use Zone',
      date: today,
    };
    return {
      id: generateId('proj'),
      projectType: 'layout_permission',
      meta,
      site,
      floorLevels,
      entities: generateProjectEntities('layout_permission', site, floorLevels, meta),
      visibleLayers: getDefaultVisibleLayers(),
      markedLayers: {},
      updatedAt: new Date().toISOString(),
    };
  }

  if (preset === 'gated_villa') {
    const site: SiteConfig = {
      plotWidth: 85,
      plotDepth: 65,
      plotPolygon: getRectCorners(0, 0, 85, 65),
      roadSide: 'south',
      roadWidth: 24,
      secondaryRoadSide: 'east',
      secondaryRoadWidth: 12,
      roadWideningDepth: 1.5,
      splaySize: 4.5,
      northAngle: 0,
      abuttingPlots: {
        north: 'Sy.No. 88 (Hillock)',
        south: '24m HMDA Approach Road',
        east: '12m Link Road',
        west: 'Sy.No. 86 (Residential)',
      },
      setbacks: { front: 5.0, rear: 4.0, left: 4.0, right: 4.0 },
      hasStilt: false,
      stiltHeight: 2.7,
      basementCount: 0,
      basementHeight: 3.0,
      floorsAbove: 2,
      floorHeight: 3.2,
      plinthHeight: 0.75,
      parapetHeight: 1.0,
      buildingUse: 'residential',
    };
    const floorLevels = buildFloorLevels(site);
    const meta: CadProject['meta'] = {
      projectName: 'Kollur Oakridge Villas (Gated)',
      ownerName: 'Deccan Heights Developers',
      surveyNo: '87/Part',
      plotNo: 'GC-04',
      village: 'Kollur',
      mandal: 'Ramachandrapuram',
      district: 'Sangareddy',
      authority: 'HMDA',
      ltpName: 'Ar. S. Madhavi Latha',
      ltpLicenseNo: 'HMDA/COA/2023/1192',
      zone: 'R1 Residential Zone',
      date: today,
    };
    return {
      id: generateId('proj'),
      projectType: 'gated_community',
      meta,
      site,
      floorLevels,
      entities: generateProjectEntities('gated_community', site, floorLevels, meta),
      visibleLayers: getDefaultVisibleLayers(),
      markedLayers: {},
      updatedAt: new Date().toISOString(),
    };
  }

  if (preset === 'mixed_commercial') {
    const req = calculateRequiredSetbacks(480, 13.6, 18);
    const site: SiteConfig = {
      plotWidth: 18,
      plotDepth: 28,
      plotPolygon: getRectCorners(0, 0, 18, 28),
      roadSide: 'south',
      roadWidth: 18,
      secondaryRoadSide: 'east',
      secondaryRoadWidth: 12,
      roadWideningDepth: 1.5,
      splaySize: 3.0,
      northAngle: 0,
      abuttingPlots: {
        north: 'Plot No. 24 (Residential G+2)',
        south: '18m Main Road (Road Widening 1.5m)',
        east: '12m Cross Road',
        west: 'Plot No. 21 (Open Plot)',
      },
      setbacks: req,
      hasStilt: false,
      stiltHeight: 2.7,
      basementCount: 1,
      basementHeight: 3.0,
      floorsAbove: 4,
      floorHeight: 3.2,
      plinthHeight: 0.75,
      parapetHeight: 1.0,
      buildingUse: 'mixed',
    };
    const floorLevels = buildFloorLevels(site);
    const meta: CadProject['meta'] = {
      projectName: 'Madhapur Corner Commercial + Res',
      ownerName: 'B. Venkata Krishna Reddy',
      surveyNo: '64/2',
      plotNo: 'Plot 22',
      village: 'Madhapur',
      mandal: 'Serilingampally',
      district: 'Rangareddy',
      authority: 'GHMC',
      ltpName: 'Er. P. Srinivasulu',
      ltpLicenseNo: 'GHMC/LTP/2025/0419',
      zone: 'Commercial Corridor',
      date: today,
    };
    return {
      id: generateId('proj'),
      projectType: 'building_permission',
      meta,
      site,
      floorLevels,
      entities: generateProjectEntities('building_permission', site, floorLevels, meta),
      visibleLayers: getDefaultVisibleLayers(),
      markedLayers: {},
      updatedAt: new Date().toISOString(),
    };
  }

  // Default: Residential Stilt + 3 Floors (15m x 22m = 330 sqm)
  const req = calculateRequiredSetbacks(330, 9.6, 12);
  const site: SiteConfig = {
    plotWidth: 15,
    plotDepth: 22,
    plotPolygon: getRectCorners(0, 0, 15, 22),
    roadSide: 'south',
    roadWidth: 12,
    secondaryRoadSide: 'none',
    secondaryRoadWidth: 0,
    roadWideningDepth: 0,
    splaySize: 2.5,
    northAngle: 0,
    abuttingPlots: {
      north: 'Plot No. 18 (Smt. Padma Devi)',
      south: '12m Wide Colony Road',
      east: 'Plot No. 15 (Residential G+1)',
      west: 'Plot No. 17 (Open Plot)',
    },
    setbacks: {
      front: Math.max(req.front, 3.0),
      rear: Math.max(req.rear, 2.0),
      left: Math.max(req.left, 2.0),
      right: Math.max(req.right, 2.0),
    },
    hasStilt: true,
    stiltHeight: 2.7,
    basementCount: 1,
    basementHeight: 3.0,
    floorsAbove: 3,
    floorHeight: 3.0,
    plinthHeight: 0.6,
    parapetHeight: 1.0,
    buildingUse: 'residential',
  };
  const floorLevels = buildFloorLevels(site);
  const meta: CadProject['meta'] = {
    projectName: 'Uppal Residency — Stilt + 3 Floors',
    ownerName: 'G. Ramesh Chandra',
    surveyNo: '112/1',
    plotNo: 'Plot 16',
    village: 'Uppal',
    mandal: 'Uppal',
    district: 'Medchal-Malkajgiri',
    authority: 'GHMC',
    ltpName: 'Er. M. Naveen Kumar',
    ltpLicenseNo: 'GHMC/LTP/2024/1756',
    zone: 'Residential Zone (R1)',
    date: today,
  };
  return {
    id: generateId('proj'),
    projectType: 'building_permission',
    meta,
    site,
    floorLevels,
    entities: generateProjectEntities('building_permission', site, floorLevels, meta),
    visibleLayers: getDefaultVisibleLayers(),
    markedLayers: {},
    updatedAt: new Date().toISOString(),
  };
}
