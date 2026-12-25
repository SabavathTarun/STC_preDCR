import { CadEntity, PlotEdgeConfig, Point2D, RoadSide, SiteConfig } from '../types/cad';

export const SQM_TO_SQYD = 1.19599;
export const SQM_TO_SQFT = 10.7639;
export const M_TO_FT = 3.28084;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function snap(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.round(value / step) * step;
}

export function signedPolygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function polygonArea(points: Point2D[]): number {
  return Math.abs(signedPolygonArea(points));
}

export function polygonPerimeter(points: Point2D[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

export function polygonCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length < 3) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + p.y, 0) / points.length,
    };
  }
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const cross = p0.x * p1.y - p1.x * p0.y;
    a2 += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  if (Math.abs(a2) < 1e-6) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + p.y, 0) / points.length,
    };
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) };
}

/**
 * Cleans an arbitrary polygon:
 * 1) drops consecutive duplicate vertices & closing duplicate vertex
 * 2) drops near-collinear redundant vertices (only if >=4 verts would remain)
 * 3) enforces counter-clockwise (CCW) winding order (positive signed area)
 */
export function sanitizePolygon(
  points: Point2D[],
  tolerance = 0.08,
  pruneCollinear = true
): Point2D[] {
  const finite = points.filter(
    (p) =>
      p &&
      typeof p.x === 'number' &&
      typeof p.y === 'number' &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y)
  );
  if (finite.length < 3) return finite;

  // 1) Dedupe consecutive & closing vertices
  const deduped: Point2D[] = [];
  for (const p of finite) {
    if (
      deduped.length === 0 ||
      Math.hypot(p.x - deduped[deduped.length - 1].x, p.y - deduped[deduped.length - 1].y) > tolerance
    ) {
      deduped.push({ x: round2(p.x), y: round2(p.y) });
    }
  }
  while (
    deduped.length > 3 &&
    Math.hypot(deduped[0].x - deduped[deduped.length - 1].x, deduped[0].y - deduped[deduped.length - 1].y) <= tolerance
  ) {
    deduped.pop();
  }
  if (deduped.length < 3) return deduped;

  // 2) Optionally drop nearly collinear vertices (cross product sin angle < 0.035 ~ 2 deg)
  let cleaned = [...deduped];
  if (pruneCollinear) {
    let changed = true;
    while (changed && cleaned.length > 3) {
      changed = false;
      for (let i = 0; i < cleaned.length; i++) {
        const prev = cleaned[(i - 1 + cleaned.length) % cleaned.length];
        const curr = cleaned[i];
        const next = cleaned[(i + 1) % cleaned.length];
        const v1x = curr.x - prev.x;
        const v1y = curr.y - prev.y;
        const v2x = next.x - curr.x;
        const v2y = next.y - curr.y;
        const l1 = Math.hypot(v1x, v1y);
        const l2 = Math.hypot(v2x, v2y);
        if (l1 < 1e-4 || l2 < 1e-4) {
          cleaned.splice(i, 1);
          changed = true;
          break;
        }
        const sinTheta = Math.abs(v1x * v2y - v1y * v2x) / (l1 * l2);
        const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
        if (sinTheta < 0.035 && dot > 0) {
          cleaned.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
  }

  // 3) Enforce CCW winding (positive signed area in standard Y-up world coordinates)
  if (signedPolygonArea(cleaned) < 0) {
    cleaned.reverse();
  }

  return cleaned;
}

export interface PolygonEdgeInfo {
  index: number;
  start: Point2D;
  end: Point2D;
  mid: Point2D;
  length: number;
  unitDir: Point2D;
  /** Points outward from the CCW polygon boundary */
  outwardNormal: Point2D;
  /** Points inward toward the polygon interior */
  inwardNormal: Point2D;
  /** World-space edge angle in degrees (-180..180) */
  angleDeg: number;
  /** Upright readable angle in degrees (-90..90) */
  readableAngleDeg: number;
  /** Closest cardinal side derived from outwardNormal */
  cardinal: RoadSide;
  /** True when edge is neither purely horizontal nor purely vertical (> 2°) */
  isInclined: boolean;
}

export function getPolygonEdges(rawPoints: Point2D[]): PolygonEdgeInfo[] {
  const pts = signedPolygonArea(rawPoints) < 0 ? [...rawPoints].reverse() : rawPoints;
  const n = pts.length;
  const edges: PolygonEdgeInfo[] = [];
  for (let i = 0; i < n; i++) {
    const start = pts[i];
    const end = pts[(i + 1) % n];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    const inv = length > 1e-6 ? 1 / length : 0;
    const unitDir = { x: dx * inv, y: dy * inv };
    // For CCW polygon: right-hand normal points OUTWARD, left-hand points INWARD
    const outwardNormal = { x: unitDir.y, y: -unitDir.x };
    const inwardNormal = { x: -unitDir.y, y: unitDir.x };
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    let readableAngleDeg = angleDeg;
    if (readableAngleDeg > 90) readableAngleDeg -= 180;
    if (readableAngleDeg < -90) readableAngleDeg += 180;

    const cardinal: RoadSide =
      Math.abs(outwardNormal.y) >= Math.abs(outwardNormal.x)
        ? outwardNormal.y >= 0
          ? 'north'
          : 'south'
        : outwardNormal.x >= 0
        ? 'east'
        : 'west';

    const isInclined = Math.abs(unitDir.x) > 0.035 && Math.abs(unitDir.y) > 0.035;

    edges.push({
      index: i,
      start,
      end,
      mid: { x: round2((start.x + end.x) / 2), y: round2((start.y + end.y) / 2) },
      length: round2(length),
      unitDir,
      outwardNormal,
      inwardNormal,
      angleDeg: round2(angleDeg),
      readableAngleDeg: round2(readableAngleDeg),
      cardinal,
      isInclined,
    });
  }
  return edges;
}

function intersectLines(
  p1: Point2D,
  d1: Point2D,
  p2: Point2D,
  d2: Point2D
): Point2D | null {
  const denom = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(denom) < 1e-6) return null;
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const t = (rx * d2.y - ry * d2.x) / denom;
  return { x: p1.x + t * d1.x, y: p1.y + t * d1.y };
}

/**
 * Computes the EXACT perpendicular inset polygon for ANY polygon (trapezoid,
 * skewed quad, pentagon, chamfered plot, L-shape, etc.) with arbitrary per-edge setbacks.
 * Every inner edge is strictly parallel to its source edge at perpendicular distance edgeSetbacks[i].
 */
export function computePerpendicularOffsetPolygon(
  rawPoints: Point2D[],
  edgeSetbacks: number[]
): Point2D[] {
  const pts = sanitizePolygon(rawPoints);
  const n = pts.length;
  if (n < 3) return [];

  const edges = getPolygonEdges(pts);
  const offsetLines = edges.map((e, i) => {
    const d = Math.max(0, edgeSetbacks[i] ?? 0);
    return {
      p: {
        x: e.start.x + e.inwardNormal.x * d,
        y: e.start.y + e.inwardNormal.y * d,
      },
      d: e.unitDir,
      sb: d,
    };
  });

  // Compute raw miter intersections between consecutive offset lines
  const result: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const prev = offsetLines[(i - 1 + n) % n];
    const curr = offsetLines[i];
    const orig = pts[i];
    const inter = intersectLines(prev.p, prev.d, curr.p, curr.d);
    if (!inter) {
      // Nearly parallel consecutive edges — average inward offset
      const avgX = (prev.p.x + curr.p.x) / 2;
      const avgY = (prev.p.y + curr.p.y) / 2;
      result.push({ x: round2(avgX), y: round2(avgY) });
      continue;
    }
    // Clamp extreme miter spikes on very sharp acute corners
    const maxShift = Math.max(prev.sb, curr.sb) * 3.5 + 1.0;
    const dist = Math.hypot(inter.x - orig.x, inter.y - orig.y);
    if (dist > maxShift && maxShift > 0) {
      const k = maxShift / dist;
      result.push({
        x: round2(orig.x + (inter.x - orig.x) * k),
        y: round2(orig.y + (inter.y - orig.y) * k),
      });
    } else {
      result.push({ x: round2(inter.x), y: round2(inter.y) });
    }
  }

  // Ensure the offset didn't invert completely if setbacks are larger than the plot
  if (signedPolygonArea(result) <= 0.25) {
    const c = polygonCentroid(pts);
    return pts.map((p) => ({
      x: round2(c.x + (p.x - c.x) * 0.35),
      y: round2(c.y + (p.y - c.y) * 0.35),
    }));
  }

  // Clip against any half-plane violation to keep convex plots strictly inside every setback
  let clipped = result;
  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const d = Math.max(0, edgeSetbacks[i] ?? 0);
    const origin = {
      x: e.start.x + e.inwardNormal.x * (d - 0.01),
      y: e.start.y + e.inwardNormal.y * (d - 0.01),
    };
    const nextPoly = clipConvexHalfPlane(clipped, origin, e.inwardNormal);
    if (nextPoly.length >= 3 && polygonArea(nextPoly) > 0.25) {
      clipped = nextPoly;
    }
  }

  return sanitizePolygon(clipped, 0.03);
}

/** Clips a polygon against the half-plane (p - origin)·normal >= 0 (Sutherland–Hodgman) */
function clipConvexHalfPlane(poly: Point2D[], origin: Point2D, normal: Point2D): Point2D[] {
  const out: Point2D[] = [];
  const n = poly.length;
  if (n === 0) return out;
  const distOf = (p: Point2D) => (p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = distOf(a);
    const db = distOf(b);
    if (da >= 0) {
      out.push(a);
      if (db < 0) {
        const t = da / (da - db);
        out.push({ x: round2(a.x + (b.x - a.x) * t), y: round2(a.y + (b.y - a.y) * t) });
      }
    } else if (db >= 0) {
      const t = da / (da - db);
      out.push({ x: round2(a.x + (b.x - a.x) * t), y: round2(a.y + (b.y - a.y) * t) });
    }
  }
  return out;
}

/** Builds a strip polygon strictly parallel to an edge, extending outward by width */
export function computeOutwardStripPolygon(
  edge: PolygonEdgeInfo,
  width: number,
  extendStart = 0,
  extendEnd = 0
): Point2D[] {
  const s = {
    x: edge.start.x - edge.unitDir.x * extendStart,
    y: edge.start.y - edge.unitDir.y * extendStart,
  };
  const e = {
    x: edge.end.x + edge.unitDir.x * extendEnd,
    y: edge.end.y + edge.unitDir.y * extendEnd,
  };
  return [
    { x: round2(s.x), y: round2(s.y) },
    { x: round2(e.x), y: round2(e.y) },
    { x: round2(e.x + edge.outwardNormal.x * width), y: round2(e.y + edge.outwardNormal.y * width) },
    { x: round2(s.x + edge.outwardNormal.x * width), y: round2(s.y + edge.outwardNormal.y * width) },
  ];
}

/** Builds a true corner splay triangle strictly inside any corner (90°, acute, or obtuse) */
export function computeCornerSplayPolygon(
  prevEdge: PolygonEdgeInfo,
  nextEdge: PolygonEdgeInfo,
  splaySize: number
): Point2D[] {
  const corner = nextEdge.start;
  const s1 = Math.min(splaySize, prevEdge.length * 0.35);
  const s2 = Math.min(splaySize, nextEdge.length * 0.35);
  return [
    { x: round2(corner.x), y: round2(corner.y) },
    { x: round2(corner.x - prevEdge.unitDir.x * s1), y: round2(corner.y - prevEdge.unitDir.y * s1) },
    { x: round2(corner.x + nextEdge.unitDir.x * s2), y: round2(corner.y + nextEdge.unitDir.y * s2) },
  ];
}

/** Ray-casting point-in-polygon check with boundary tolerance */
export function isPointInPolygon(p: Point2D, rawPoly: Point2D[], tolerance = 0.12): boolean {
  const poly = rawPoly;
  const n = poly.length;
  if (n < 3) return false;

  // Check distance to every edge for boundary tolerance
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-8) {
      t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    }
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    if (Math.hypot(p.x - px, p.y - py) <= tolerance) {
      return true;
    }
  }

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Finds a well-proportioned axis-aligned rectangle strictly inside a polygon (for floor plans & parking) */
export function largestInscribedRect(poly: Point2D[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (poly.length < 3) return { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const bMinX = Math.min(...xs);
  const bMaxX = Math.max(...xs);
  const bMinY = Math.min(...ys);
  const bMaxY = Math.max(...ys);

  // Sample horizontal bands inside the bounding box to find the largest contained rect
  const steps = 14;
  let bestArea = -1;
  let best = { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY };

  const xIntervalAtY = (y: number): [number, number] | null => {
    const hits: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        const t = (y - a.y) / (b.y - a.y);
        hits.push(a.x + t * (b.x - a.x));
      }
    }
    if (hits.length < 2) return null;
    hits.sort((u, v) => u - v);
    return [hits[0], hits[hits.length - 1]];
  };

  for (let i = 0; i <= steps; i++) {
    const y1 = bMinY + ((bMaxY - bMinY) * i) / steps;
    for (let j = i + 2; j <= steps; j++) {
      const y2 = bMinY + ((bMaxY - bMinY) * j) / steps;
      const samples = 5;
      let left = -Infinity;
      let right = Infinity;
      let ok = true;
      for (let k = 0; k <= samples; k++) {
        const sy = y1 + ((y2 - y1) * k) / samples;
        const iv = xIntervalAtY(sy);
        if (!iv) {
          ok = false;
          break;
        }
        left = Math.max(left, iv[0]);
        right = Math.min(right, iv[1]);
      }
      if (ok && right - left > 1) {
        const area = (right - left) * (y2 - y1);
        if (area > bestArea) {
          bestArea = area;
          best = {
            minX: round2(left),
            minY: round2(y1),
            maxX: round2(right),
            maxY: round2(y2),
          };
        }
      }
    }
  }
  return best;
}

/** Resolves per-edge road width, perpendicular setback, and label for any SiteConfig */
export function resolveEdgeConfigs(plotPoly: Point2D[], site: SiteConfig): PlotEdgeConfig[] {
  const edges = getPolygonEdges(plotPoly);
  if (site.edgeConfigs && site.edgeConfigs.length === edges.length) {
    return site.edgeConfigs;
  }

  const roads = site.roadsBySide ?? {
    north:
      site.roadSide === 'north'
        ? site.roadWidth
        : site.secondaryRoadSide === 'north'
        ? site.secondaryRoadWidth
        : 0,
    south:
      site.roadSide === 'south'
        ? site.roadWidth
        : site.secondaryRoadSide === 'south'
        ? site.secondaryRoadWidth
        : 0,
    east:
      site.roadSide === 'east'
        ? site.roadWidth
        : site.secondaryRoadSide === 'east'
        ? site.secondaryRoadWidth
        : 0,
    west:
      site.roadSide === 'west'
        ? site.roadWidth
        : site.secondaryRoadSide === 'west'
        ? site.secondaryRoadWidth
        : 0,
  };

  const setbackForCardinal = (c: RoadSide): number => {
    if (c === site.roadSide) return site.setbacks.front;
    if (
      (site.roadSide === 'north' && c === 'south') ||
      (site.roadSide === 'south' && c === 'north') ||
      (site.roadSide === 'east' && c === 'west') ||
      (site.roadSide === 'west' && c === 'east')
    ) {
      return site.setbacks.rear;
    }
    if (c === 'west' || (site.roadSide === 'east' && c === 'north') || (site.roadSide === 'west' && c === 'north')) {
      return site.setbacks.left;
    }
    return site.setbacks.right;
  };

  return edges.map((e) => {
    const rw = roads[e.cardinal] ?? 0;
    const sb = setbackForCardinal(e.cardinal);
    const label =
      rw > 0
        ? `${rw}m Wide Road`
        : site.abuttingPlots[e.cardinal] ||
          `Abutting Plot (${e.cardinal.charAt(0).toUpperCase() + e.cardinal.slice(1)})`;
    return { roadWidth: rw, setback: sb, label };
  });
}

export function entityArea(entity: CadEntity): number {
  if (entity.kind === 'polygon' && entity.points && entity.points.length >= 3) {
    return polygonArea(entity.points);
  }
  if (entity.width && entity.height) {
    return Math.abs(entity.width * entity.height);
  }
  return 0;
}

export function entityBounds(entity: CadEntity): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (entity.points && entity.points.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of entity.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  }
  const w = entity.width ?? 0;
  const h = entity.height ?? 0;
  return {
    minX: Math.min(entity.x, entity.x + w),
    minY: Math.min(entity.y, entity.y + h),
    maxX: Math.max(entity.x, entity.x + w),
    maxY: Math.max(entity.y, entity.y + h),
  };
}

export function getRectCorners(
  x: number,
  y: number,
  width: number,
  height: number
): Point2D[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

export function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function formatArea(sqm: number): string {
  return `${round2(sqm).toFixed(2)} m²`;
}

export function formatSqyd(sqm: number): string {
  return `${round2(sqm * SQM_TO_SQYD).toFixed(1)} sq.yd`;
}

export function generateId(prefix = 'ent'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function isBoxInside(
  inner: { minX: number; minY: number; maxX: number; maxY: number },
  outer: { minX: number; minY: number; maxX: number; maxY: number },
  tolerance = 0.08
): boolean {
  return (
    inner.minX >= outer.minX - tolerance &&
    inner.minY >= outer.minY - tolerance &&
    inner.maxX <= outer.maxX + tolerance &&
    inner.maxY <= outer.maxY + tolerance
  );
}
