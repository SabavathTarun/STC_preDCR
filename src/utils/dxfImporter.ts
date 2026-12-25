import { PlotEdgeConfig, Point2D, RoadsBySide, RoadSide } from '../types/cad';
import { getPolygonEdges, polygonArea, round2, sanitizePolygon } from './geometry';

export interface AnalyzedSiteResult {
  source: 'image' | 'pdf' | 'dxf';
  summary: string;
  plotWidth: number;
  plotDepth: number;
  plotPolygon: Point2D[];
  edgeConfigs?: PlotEdgeConfig[];
  builtUpPolygon?: Point2D[];
  primaryRoadSide: RoadSide;
  roadsBySide: RoadsBySide;
  setbacksBySide: {
    north: number;
    south: number;
    east: number;
    west: number;
  };
  abuttingPlots: {
    north: string;
    south: string;
    east: string;
    west: string;
  };
  estimatedAreaSqm: number;
  detectedLabels: string[];
  notes: string;
}

/**
 * Parses an ASCII DXF file to extract closed polylines (plot + BUA) and road/setback TEXT notes.
 */
export function parseSiteDxf(dxfText: string): AnalyzedSiteResult {
  const lines = dxfText.split(/\r?\n/);
  const pairs: { code: number; val: string }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isNaN(code)) {
      pairs.push({ code, val: lines[i + 1].trim() });
    }
  }

  const polylines: { layer: string; closed: boolean; pts: Point2D[] }[] = [];
  const texts: { x: number; y: number; text: string }[] = [];

  let i = 0;
  let inEntities = false;
  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 2 && p.val === 'ENTITIES') {
      inEntities = true;
      i++;
      continue;
    }
    if (inEntities && p.code === 0 && p.val === 'ENDSEC') {
      break;
    }
    if (!inEntities) {
      i++;
      continue;
    }

    if (p.code === 0 && p.val === 'LWPOLYLINE') {
      let layer = '0';
      let closed = false;
      const pts: Point2D[] = [];
      let curX: number | null = null;
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].val;
        if (c === 8) layer = v;
        if (c === 70) closed = (Number(v) & 1) === 1;
        if (c === 10) curX = Number(v);
        if (c === 20 && curX !== null) {
          pts.push({ x: curX, y: Number(v) });
          curX = null;
        }
        i++;
      }
      if (pts.length >= 3) {
        polylines.push({ layer, closed, pts });
      }
      continue;
    }

    if (p.code === 0 && (p.val === 'TEXT' || p.val === 'MTEXT')) {
      let x = 0;
      let y = 0;
      let text = '';
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const c = pairs[i].code;
        const v = pairs[i].val;
        if (c === 10) x = Number(v);
        if (c === 20) y = Number(v);
        if (c === 1 || c === 3) text += v;
        i++;
      }
      if (text.trim()) {
        texts.push({ x, y, text: text.trim() });
      }
      continue;
    }

    i++;
  }

  // Pick largest closed polygon as Plot Boundary, and second-largest inside it as BUA if present
  const closedSorted = polylines
    .filter((pl) => pl.pts.length >= 3)
    .map((pl) => ({ ...pl, area: polygonArea(pl.pts) }))
    .filter((pl) => pl.area > 1)
    .sort((a, b) => b.area - a.area);

  const plotPolyRaw =
    closedSorted.find((p) => /plot/i.test(p.layer))?.pts ??
    closedSorted[0]?.pts ?? [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 15 },
      { x: 0, y: 15 },
    ];

  const minX = Math.min(...plotPolyRaw.map((p) => p.x));
  const minY = Math.min(...plotPolyRaw.map((p) => p.y));
  const maxX = Math.max(...plotPolyRaw.map((p) => p.x));
  const maxY = Math.max(...plotPolyRaw.map((p) => p.y));

  // Normalize so SW origin is at (0,0), strip duplicate closing vertices, enforce CCW winding
  const plotPolygon = sanitizePolygon(
    plotPolyRaw.map((p) => ({
      x: round2(p.x - minX),
      y: round2(p.y - minY),
    }))
  );
  const plotWidth = round2(Math.max(5, maxX - minX));
  const plotDepth = round2(Math.max(5, maxY - minY));

  const buaRaw =
    closedSorted.find((p) => /bua|built|proposed|work/i.test(p.layer))?.pts ??
    (closedSorted.length > 1 && closedSorted[1].area < closedSorted[0].area * 0.92
      ? closedSorted[1].pts
      : undefined);

  const builtUpPolygon = buaRaw
    ? sanitizePolygon(buaRaw.map((p) => ({ x: round2(p.x - minX), y: round2(p.y - minY) })))
    : undefined;

  // Detect Road Widths & Setbacks from TEXT positions relative to plot centroid
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const roadsBySide: RoadsBySide = { north: 0, south: 0, east: 0, west: 0 };
  const setbacksBySide = { north: 1.5, south: 1.5, east: 1.5, west: 1.5 };
  const detectedLabels: string[] = [];

  for (const t of texts) {
    const clean = t.text.replace(/\\P/g, ' ').trim();
    detectedLabels.push(clean);
    const numMatch = clean.match(/(\d+(?:\.\d+)?)\s*m/i);
    if (!numMatch) continue;
    const val = Number(numMatch[1]);

    const dx = t.x - cx;
    const dy = t.y - cy;
    const side: RoadSide =
      Math.abs(dy) >= Math.abs(dx)
        ? dy >= 0
          ? 'north'
          : 'south'
        : dx >= 0
        ? 'east'
        : 'west';

    if (/road/i.test(clean)) {
      roadsBySide[side] = Math.max(roadsBySide[side], val);
    } else if (/set\s*back|sb|margin/i.test(clean)) {
      setbacksBySide[side] = val;
    }
  }

  // Pick widest road as primaryRoadSide
  const orderedSides: RoadSide[] = ['north', 'south', 'east', 'west'];
  let primaryRoadSide: RoadSide = 'south';
  let maxRoad = 0;
  for (const s of orderedSides) {
    if (roadsBySide[s] > maxRoad) {
      maxRoad = roadsBySide[s];
      primaryRoadSide = s;
    }
  }
  if (maxRoad === 0) {
    roadsBySide.south = 12;
  }

  const edges = getPolygonEdges(plotPolygon);
  const edgeConfigs: PlotEdgeConfig[] = edges.map((e) => {
    const rw = roadsBySide[e.cardinal] ?? 0;
    const sb = setbacksBySide[e.cardinal] ?? 1.5;
    return {
      roadWidth: rw,
      setback: sb,
      label:
        rw > 0
          ? `${rw}m Wide Road`
          : `Abutting Plot (${e.cardinal.charAt(0).toUpperCase() + e.cardinal.slice(1)})`,
    };
  });

  return {
    source: 'dxf',
    summary: `Parsed DXF with ${polylines.length} polylines and ${texts.length} text annotations.`,
    plotWidth,
    plotDepth,
    plotPolygon,
    edgeConfigs,
    builtUpPolygon,
    primaryRoadSide,
    roadsBySide,
    setbacksBySide,
    abuttingPlots: {
      north: roadsBySide.north > 0 ? `${roadsBySide.north}m Wide Road` : 'Abutting Plot (North)',
      south: roadsBySide.south > 0 ? `${roadsBySide.south}m Wide Road` : 'Abutting Plot (South)',
      east: roadsBySide.east > 0 ? `${roadsBySide.east}m Wide Road` : 'Abutting Plot (East)',
      west: roadsBySide.west > 0 ? `${roadsBySide.west}m Wide Road` : 'Abutting Plot (West)',
    },
    estimatedAreaSqm: round2(polygonArea(plotPolygon)),
    detectedLabels: detectedLabels.slice(0, 12),
    notes:
      polylines.length > 0
        ? 'Extracted exact geometry directly from DXF. Review per-edge roads, inclinations, and perpendicular setbacks below.'
        : 'No closed LWPOLYLINE found in DXF — initialized a rectangular plot boundary for adjustment.',
  };
}
