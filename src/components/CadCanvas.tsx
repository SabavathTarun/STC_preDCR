import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { LAYER_MAP } from '../data/layers';
import {
  BNLayerId,
  CadEntity,
  CadTool,
  CadViewMode,
  Point2D,
  SectionSubView,
  SheetId,
  WindowDoorPreset,
} from '../types/cad';
import {
  distance,
  entityArea,
  entityBounds,
  generateId,
  getPolygonEdges,
  polygonCentroid,
  round2,
  snap,
} from '../utils/geometry';

interface CadCanvasProps {
  entities: CadEntity[];
  sheet: SheetId;
  levelIndex?: number;
  visibleLayers: Record<string, boolean>;
  activeTool: CadTool;
  activeLayer: BNLayerId;
  activePreset: WindowDoorPreset;
  selectedId: string | null;
  highlightLayer: BNLayerId | null;
  snapStep: number;
  viewMode: CadViewMode;
  sectionSubView: SectionSubView;
  showDims: boolean;
  showFixtures: boolean;
  referenceImageUrl?: string;
  showReferenceImage?: boolean;
  plotWidth?: number;
  plotDepth?: number;
  onSelect: (id: string | null) => void;
  onAddEntity: (entity: CadEntity) => void;
  onUpdateEntity: (id: string, patch: Partial<CadEntity>, commitHistory?: boolean) => void;
  onDeleteEntity: (id: string) => void;
  onPlotPolygonCommit: (points: Point2D[]) => void;
}

const DEFAULT_PX_PER_M = 20;

export const CadCanvas: React.FC<CadCanvasProps> = ({
  entities,
  sheet,
  levelIndex,
  visibleLayers,
  activeTool,
  activeLayer,
  activePreset,
  selectedId,
  highlightLayer,
  snapStep,
  viewMode,
  sectionSubView,
  showDims,
  showFixtures,
  referenceImageUrl,
  showReferenceImage,
  plotWidth,
  plotDepth,
  onSelect,
  onAddEntity,
  onUpdateEntity,
  onDeleteEntity,
  onPlotPolygonCommit,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 240, y: 460 });
  const [cursorWorld, setCursorWorld] = useState<Point2D>({ x: 0, y: 0 });

  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);
  const [dragEntity, setDragEntity] = useState<{
    id: string;
    mode: 'move' | 'resize';
    startWorld: Point2D;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const [draftStart, setDraftStart] = useState<Point2D | null>(null);
  const [draftCurr, setDraftCurr] = useState<Point2D | null>(null);
  const [plotDraftPts, setPlotDraftPts] = useState<Point2D[]>([]);
  const [measurePts, setMeasurePts] = useState<{ a: Point2D; b: Point2D } | null>(null);

  const pxPerM = DEFAULT_PX_PER_M * zoom;

  const visibleEntities = useMemo(() => {
    return entities.filter((e) => {
      if (e.sheet !== sheet) return false;
      if (
        (sheet === 'floor_plan' || sheet === 'basement_stilt') &&
        levelIndex !== undefined &&
        (e.levelIndex ?? 0) !== levelIndex
      ) {
        return false;
      }
      if (sheet === 'building_section' && sectionSubView !== 'combined') {
        if (e.subView && e.subView !== 'all' && e.subView !== sectionSubView) {
          return false;
        }
      }
      // View Mode filtering
      const group = e.drawGroup ?? 'shared';
      if (viewMode === 'architectural' && group === 'bn') return false;
      if (viewMode === 'buildnow' && group === 'arch') return false;

      if (e.kind === 'dimension' && !showDims) return false;
      if (e.kind === 'fixture' && !showFixtures) return false;
      if (e.kind !== 'dimension' && e.kind !== 'fixture' && e.kind !== 'datum' && e.kind !== 'annotation') {
        if (visibleLayers[e.layer] === false) return false;
      }
      return true;
    });
  }, [entities, sheet, levelIndex, visibleLayers, viewMode, sectionSubView, showDims, showFixtures]);

  const worldToScreen = useCallback(
    (wx: number, wy: number) => ({
      x: pan.x + wx * pxPerM,
      y: pan.y - wy * pxPerM,
    }),
    [pan, pxPerM]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number, useSnap = true): Point2D => {
      const wx = (sx - pan.x) / pxPerM;
      const wy = (pan.y - sy) / pxPerM;
      if (!useSnap) return { x: round2(wx), y: round2(wy) };
      return {
        x: round2(snap(wx, snapStep)),
        y: round2(snap(wy, snapStep)),
      };
    },
    [pan, pxPerM, snapStep]
  );

  const fitToView = useCallback(() => {
    const target =
      visibleEntities.length > 0
        ? visibleEntities.filter((e) => !(sheet === 'building_section' && e.subView === 'all' && sectionSubView !== 'combined'))
        : entities.filter((e) => e.sheet === sheet);
    if (target.length === 0) {
      setZoom(1);
      setPan({ x: size.width * 0.25, y: size.height * 0.72 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const e of target) {
      const b = entityBounds(e);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    const worldW = Math.max(8, maxX - minX);
    const worldH = Math.max(8, maxY - minY);
    const pad = 64;
    const scaleX = (size.width - pad * 2) / worldW;
    const scaleY = (size.height - pad * 2) / worldH;
    const nextPxPerM = Math.max(4, Math.min(54, Math.min(scaleX, scaleY)));
    const nextZoom = nextPxPerM / DEFAULT_PX_PER_M;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: size.width / 2 - cx * nextPxPerM,
      y: size.height / 2 + cy * nextPxPerM,
    });
  }, [visibleEntities, entities, sheet, sectionSubView, size]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setSize({
        width: Math.max(300, el.clientWidth),
        height: Math.max(260, el.clientHeight),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fitToView();
    }, 35);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, levelIndex, sectionSubView, size.width > 300]);

  const handleWheel = (ev: React.WheelEvent<SVGSVGElement>) => {
    ev.preventDefault();
    const rect = ev.currentTarget.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const before = screenToWorld(sx, sy, false);
    const factor = ev.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.18, Math.min(6, zoom * factor));
    const nextPx = DEFAULT_PX_PER_M * nextZoom;
    setZoom(nextZoom);
    setPan({
      x: sx - before.x * nextPx,
      y: sy + before.y * nextPx,
    });
  };

  const getLocalCoords = (ev: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0 };
    return { sx: ev.clientX - rect.left, sy: ev.clientY - rect.top };
  };

  const handleMouseDown = (ev: React.MouseEvent<SVGSVGElement>) => {
    const { sx, sy } = getLocalCoords(ev);
    const wp = screenToWorld(sx, sy);

    if (activeTool === 'pan' || ev.button === 1) {
      setIsPanning(true);
      panStartRef.current = { mx: ev.clientX, my: ev.clientY, px: pan.x, py: pan.y };
      return;
    }

    if (activeTool === 'draw_plot') {
      if (plotDraftPts.length >= 3 && distance(wp, plotDraftPts[0]) < Math.max(0.8, 14 / pxPerM)) {
        onPlotPolygonCommit(plotDraftPts);
        setPlotDraftPts([]);
        return;
      }
      setPlotDraftPts((prev) => [...prev, wp]);
      return;
    }

    if (activeTool === 'measure') {
      if (!draftStart) {
        setDraftStart(wp);
        setDraftCurr(wp);
        setMeasurePts(null);
      } else {
        setMeasurePts({ a: draftStart, b: wp });
        setDraftStart(null);
        setDraftCurr(null);
      }
      return;
    }

    if (activeTool === 'draw_opening') {
      const entity: CadEntity = {
        id: generateId(activePreset.kind === 'door' ? 'dr' : 'wn'),
        sheet,
        levelIndex,
        layer: activePreset.layer,
        kind: activePreset.kind,
        label: activePreset.code,
        x: wp.x,
        y: wp.y,
        width: activePreset.width,
        height: activePreset.height,
        rotation: 0,
        drawGroup: 'shared',
        meta: { presetCode: activePreset.code, subType: activePreset.subType },
      };
      onAddEntity(entity);
      onSelect(entity.id);
      return;
    }

    if (activeTool === 'draw_rect' || activeTool === 'draw_line') {
      setDraftStart(wp);
      setDraftCurr(wp);
      return;
    }

    if (activeTool === 'select') {
      onSelect(null);
    }
  };

  const handleMouseMove = (ev: React.MouseEvent<SVGSVGElement>) => {
    const { sx, sy } = getLocalCoords(ev);
    const wp = screenToWorld(sx, sy);
    setCursorWorld(wp);

    if (isPanning && panStartRef.current) {
      setPan({
        x: panStartRef.current.px + (ev.clientX - panStartRef.current.mx),
        y: panStartRef.current.py + (ev.clientY - panStartRef.current.my),
      });
      return;
    }

    if (dragEntity) {
      const dx = wp.x - dragEntity.startWorld.x;
      const dy = wp.y - dragEntity.startWorld.y;
      if (dragEntity.mode === 'move') {
        onUpdateEntity(
          dragEntity.id,
          { x: round2(dragEntity.origX + dx), y: round2(dragEntity.origY + dy) },
          false
        );
      } else {
        onUpdateEntity(
          dragEntity.id,
          {
            width: Math.max(0.4, round2(dragEntity.origW + dx)),
            height: Math.max(0.4, round2(dragEntity.origH + dy)),
          },
          false
        );
      }
      return;
    }

    if (draftStart) setDraftCurr(wp);
  };

  const handleMouseUp = () => {
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }
    if (dragEntity) {
      setDragEntity(null);
      return;
    }
    if (draftStart && draftCurr && activeTool === 'draw_rect') {
      const x = Math.min(draftStart.x, draftCurr.x);
      const y = Math.min(draftStart.y, draftCurr.y);
      const w = Math.abs(draftCurr.x - draftStart.x);
      const h = Math.abs(draftCurr.y - draftStart.y);
      if (w >= 0.3 && h >= 0.3) {
        const layerMeta = LAYER_MAP[activeLayer];
        const entity: CadEntity = {
          id: generateId('rect'),
          sheet,
          levelIndex,
          layer: activeLayer,
          kind: 'rect',
          label: `${layerMeta?.name.replace('BN_', '') ?? 'Zone'}`,
          x: round2(x),
          y: round2(y),
          width: round2(w),
          height: round2(h),
          drawGroup: 'shared',
        };
        onAddEntity(entity);
        onSelect(entity.id);
      }
      setDraftStart(null);
      setDraftCurr(null);
    }
    if (draftStart && draftCurr && activeTool === 'draw_line') {
      if (distance(draftStart, draftCurr) >= 0.3) {
        const entity: CadEntity = {
          id: generateId('ln'),
          sheet,
          levelIndex,
          layer: activeLayer,
          kind: 'line',
          label: LAYER_MAP[activeLayer]?.name.replace('BN_', '') ?? 'Line',
          x: draftStart.x,
          y: draftStart.y,
          points: [draftStart, draftCurr],
          drawGroup: 'shared',
        };
        onAddEntity(entity);
        onSelect(entity.id);
      }
      setDraftStart(null);
      setDraftCurr(null);
    }
  };

  const handleEntityMouseDown = (ev: React.MouseEvent, e: CadEntity) => {
    if (e.kind === 'wall' || e.kind === 'fixture' || e.kind === 'dimension' || e.kind === 'datum') return;
    ev.stopPropagation();
    if (activeTool === 'delete') {
      onDeleteEntity(e.id);
      return;
    }
    if (activeTool !== 'select') return;
    onSelect(e.id);
    const { sx, sy } = getLocalCoords(ev);
    const wp = screenToWorld(sx, sy);
    if (e.kind === 'rect' || e.kind === 'door' || e.kind === 'window' || e.kind === 'column' || e.kind === 'north_arrow') {
      setDragEntity({
        id: e.id,
        mode: 'move',
        startWorld: wp,
        origX: e.x,
        origY: e.y,
        origW: e.width ?? 1,
        origH: e.height ?? 1,
      });
    }
  };

  const handleResizeMouseDown = (ev: React.MouseEvent, e: CadEntity) => {
    ev.stopPropagation();
    const { sx, sy } = getLocalCoords(ev);
    const wp = screenToWorld(sx, sy);
    setDragEntity({
      id: e.id,
      mode: 'resize',
      startWorld: wp,
      origX: e.x,
      origY: e.y,
      origW: e.width ?? 1,
      origH: e.height ?? 1,
    });
  };

  const gridSpacingM = pxPerM < 8 ? 5 : pxPerM < 18 ? 2 : 1;
  const gridStepPx = gridSpacingM * pxPerM;
  const origin = worldToScreen(0, 0);

  // Layer ordering so architectural walls, fixtures, openings & annotations render cleanly
  const sortedEntities = useMemo(() => {
    const rank = (e: CadEntity) => {
      if (e.meta?.hatchType === 'earth' || e.meta?.hatchType === 'facade') return 0;
      if (e.layer === 'BN_MainRoad' || e.layer === 'BN_AbuttingPlot') return 0;
      if (e.layer === 'BN_Plot' || e.layer === 'BN_NetPlot' || e.layer === 'BN_CompoundWall') return 1;
      if (e.layer === 'BN_FloorPlan' && e.kind !== 'wall') return 1;
      if (e.layer === 'BN_TerraceOutline' || e.layer === 'BN_ParkingOutline' || e.layer === 'BN_Setback') return 2;
      if (e.layer === 'BN_Room' && e.kind === 'rect') return 3;
      if (e.layer === 'BN_Balcony' || e.layer === 'BN_Passage' || e.layer === 'BN_OpenSpace' || e.layer === 'BN_SubPlot' || e.layer === 'BN_InternalRoad' || e.layer === 'BN_Driveway') return 3;
      if (e.layer === 'BN_ResidentialBUA' || e.layer === 'BN_CommercialBUA' || e.layer === 'BN_UnitBUA') return 4;
      if (e.kind === 'fixture') return 5;
      if (e.layer === 'BN_Staircase' || e.layer === 'BN_Lift' || e.layer === 'BN_ParkingUnit' || e.layer === 'BN_VisitorParking' || e.layer === 'BN_Ramp' || e.layer === 'BN_Accessory' || e.layer === 'BN_StaircaseCabin' || e.layer === 'BN_LiftMachineRoom') return 6;
      if (e.kind === 'wall' || e.meta?.hatchType === 'concrete' || e.meta?.hatchType === 'brick') return 7;
      if (e.layer === 'BN_Mortgage' || e.layer === 'BN_RoadWidening' || e.layer === 'BN_SlabCutVoid') return 8;
      if (e.kind === 'column' || e.kind === 'stair_section') return 8;
      if (e.kind === 'door' || e.kind === 'window' || e.kind === 'north_arrow') return 9;
      if (e.kind === 'dimension' || e.kind === 'datum' || e.kind === 'annotation') return 10;
      return 6;
    };
    return [...visibleEntities].sort((a, b) => rank(a) - rank(b));
  }, [visibleEntities]);

  // Helper to render crisp architectural furniture & fixture symbols
  const renderFixture = (e: CadEntity, tlx: number, tly: number, wPx: number, hPx: number) => {
    const fType = e.meta?.fixtureType;
    const stroke = 'rgba(203,213,225,0.68)';
    const fill = 'rgba(148,163,184,0.08)';
    if (fType === 'bed' || fType === 'bed_single') {
      const pillows = fType === 'bed' ? 2 : 1;
      const pw = (wPx - 8) / pillows;
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.9" fill={fill}>
          <rect x={tlx} y={tly} width={wPx} height={hPx} rx="2" />
          {Array.from({ length: pillows }).map((_, i) => (
            <rect key={i} x={tlx + 3 + i * (pw + 2)} y={tly + 3} width={pw - 1} height={Math.min(11, hPx * 0.25)} rx="2" fill="rgba(226,232,240,0.16)" />
          ))}
          <line x1={tlx} y1={tly + hPx * 0.38} x2={tlx + wPx} y2={tly + hPx * 0.38} />
        </g>
      );
    }
    if (fType === 'sofa') {
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.9" fill={fill}>
          <rect x={tlx} y={tly} width={wPx} height={hPx} rx="2" />
          <rect x={tlx} y={tly + hPx * 0.7} width={wPx} height={hPx * 0.3} fill="rgba(226,232,240,0.14)" />
          <rect x={tlx} y={tly} width={Math.min(7, wPx * 0.14)} height={hPx} />
          <rect x={tlx + wPx - Math.min(7, wPx * 0.14)} y={tly} width={Math.min(7, wPx * 0.14)} height={hPx} />
        </g>
      );
    }
    if (fType === 'dining') {
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.85" fill={fill}>
          <rect x={tlx + 3} y={tly + 4} width={wPx - 6} height={hPx - 8} rx="2" />
          {[0.2, 0.5, 0.8].map((f) => (
            <React.Fragment key={f}>
              <rect x={tlx + wPx * f - 4} y={tly} width={8} height={3} />
              <rect x={tlx + wPx * f - 4} y={tly + hPx - 3} width={8} height={3} />
            </React.Fragment>
          ))}
        </g>
      );
    }
    if (fType === 'kitchen') {
      const slab = Math.min(13, Math.min(wPx, hPx) * 0.28);
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.85" fill="rgba(148,163,184,0.12)">
          <rect x={tlx} y={tly + hPx - slab} width={wPx} height={slab} />
          <rect x={tlx + wPx - slab} y={tly} width={slab} height={hPx} />
          {/* Gas hob burners */}
          <circle cx={tlx + wPx * 0.32} cy={tly + hPx - slab / 2} r={Math.min(2.6, slab * 0.22)} />
          <circle cx={tlx + wPx * 0.48} cy={tly + hPx - slab / 2} r={Math.min(2.6, slab * 0.22)} />
          {/* Double sink */}
          <rect x={tlx + wPx - slab + 2} y={tly + hPx * 0.24} width={slab - 4} height={Math.max(8, hPx * 0.2)} fill="#0a0e14" />
        </g>
      );
    }
    if (fType === 'wc') {
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.85" fill={fill}>
          <rect x={tlx} y={tly} width={wPx} height={hPx * 0.28} />
          <ellipse cx={tlx + wPx / 2} cy={tly + hPx * 0.65} rx={wPx * 0.4} ry={hPx * 0.32} />
        </g>
      );
    }
    if (fType === 'sink') {
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.85" fill={fill}>
          <rect x={tlx} y={tly} width={wPx} height={hPx} rx="2" />
          <ellipse cx={tlx + wPx / 2} cy={tly + hPx / 2} rx={wPx * 0.32} ry={hPx * 0.3} />
        </g>
      );
    }
    if (fType === 'shower' || fType === 'wardrobe') {
      return (
        <g pointerEvents="none" stroke={stroke} strokeWidth="0.8" fill={fill}>
          <rect x={tlx} y={tly} width={wPx} height={hPx} />
          <line x1={tlx} y1={tly} x2={tlx + wPx} y2={tly + hPx} />
          <line x1={tlx + wPx} y1={tly} x2={tlx} y2={tly + hPx} />
        </g>
      );
    }
    if (fType === 'car') {
      return (
        <g pointerEvents="none" stroke="rgba(148,163,184,0.75)" strokeWidth="1" fill="rgba(51,65,85,0.28)">
          <rect x={tlx} y={tly} width={wPx} height={hPx} rx={wPx * 0.24} />
          <rect x={tlx + wPx * 0.14} y={tly + hPx * 0.22} width={wPx * 0.72} height={hPx * 0.5} rx={4} fill="rgba(15,23,42,0.55)" />
          <line x1={tlx + wPx * 0.18} y1={tly + hPx * 0.33} x2={tlx + wPx * 0.82} y2={tly + hPx * 0.33} />
        </g>
      );
    }
    if (fType === 'car_side') {
      return (
        <g pointerEvents="none" stroke="#94a3b8" strokeWidth="1.2" fill="rgba(71,85,105,0.45)">
          <path d={`M ${tlx} ${tly + hPx * 0.72} L ${tlx + wPx * 0.08} ${tly + hPx * 0.42} L ${tlx + wPx * 0.32} ${tly + hPx * 0.1} L ${tlx + wPx * 0.72} ${tly + hPx * 0.1} L ${tlx + wPx * 0.92} ${tly + hPx * 0.44} L ${tlx + wPx} ${tly + hPx * 0.72} Z`} />
          <circle cx={tlx + wPx * 0.22} cy={tly + hPx * 0.78} r={Math.max(4, hPx * 0.22)} fill="#0f172a" stroke="#cbd5e1" strokeWidth="1.3" />
          <circle cx={tlx + wPx * 0.78} cy={tly + hPx * 0.78} r={Math.max(4, hPx * 0.22)} fill="#0f172a" stroke="#cbd5e1" strokeWidth="1.3" />
        </g>
      );
    }
    return (
      <g pointerEvents="none" stroke={stroke} strokeWidth="0.85" fill={fill}>
        <rect x={tlx} y={tly} width={wPx} height={hPx} rx="1" />
      </g>
    );
  };

  const cursorClass =
    activeTool === 'pan' || isPanning
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool === 'delete'
      ? 'cursor-not-allowed'
      : activeTool === 'select'
      ? 'cursor-default'
      : 'cursor-crosshair';

  return (
    <div
      ref={containerRef}
      className={`relative flex-1 w-full h-full overflow-hidden bg-[#0b1016] select-none ${cursorClass}`}
    >
      <svg
        width={size.width}
        height={size.height}
        className="block w-full h-full"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onDoubleClick={() => {
          if (activeTool === 'draw_plot' && plotDraftPts.length >= 3) {
            onPlotPolygonCommit(plotDraftPts);
            setPlotDraftPts([]);
          }
        }}
      >
        <defs>
          {/* Adaptive Precision Grid */}
          <pattern
            id="cadGridMinor"
            width={gridStepPx}
            height={gridStepPx}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${origin.x % gridStepPx} ${origin.y % gridStepPx})`}
          >
            <path d={`M ${gridStepPx} 0 L 0 0 0 ${gridStepPx}`} fill="none" stroke="rgba(148,163,184,0.05)" strokeWidth="1" />
          </pattern>
          <pattern
            id="cadGridMajor"
            width={gridStepPx * 5}
            height={gridStepPx * 5}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${origin.x % (gridStepPx * 5)} ${origin.y % (gridStepPx * 5)})`}
          >
            <rect width={gridStepPx * 5} height={gridStepPx * 5} fill="url(#cadGridMinor)" />
            <path d={`M ${gridStepPx * 5} 0 L 0 0 0 ${gridStepPx * 5}`} fill="none" stroke="rgba(148,163,184,0.11)" strokeWidth="1" />
          </pattern>

          {/* Architectural Hatch Patterns */}
          <pattern id="hatchEarth" width="14" height="14" patternUnits="userSpaceOnUse">
            <rect width="14" height="14" fill="rgba(120,82,45,0.16)" />
            <path d="M 0 3 L 5 8 M 3 0 L 8 5 M 7 9 L 12 4 M 9 11 L 14 6" stroke="rgba(217,172,118,0.42)" strokeWidth="0.9" />
          </pattern>
          <pattern id="hatchConcrete" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill="rgba(148,163,184,0.34)" />
            <path d="M 0 10 L 10 0" stroke="rgba(226,232,240,0.4)" strokeWidth="0.8" />
            <circle cx="3" cy="3" r="0.8" fill="rgba(226,232,240,0.5)" />
            <circle cx="7" cy="8" r="0.7" fill="rgba(226,232,240,0.4)" />
          </pattern>
          <pattern id="hatchBrick" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="rgba(203,213,225,0.2)" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(226,232,240,0.45)" strokeWidth="1" />
          </pattern>
          <pattern id="hatchPCC" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="rgba(100,116,139,0.32)" />
            <circle cx="2" cy="2" r="0.8" fill="#cbd5e1" opacity="0.5" />
            <circle cx="6" cy="6" r="0.8" fill="#cbd5e1" opacity="0.5" />
          </pattern>
          <pattern id="hatchGlass" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <rect width="10" height="10" fill="rgba(56,189,248,0.24)" />
            <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(186,230,253,0.45)" strokeWidth="1" />
          </pattern>
          <pattern id="hatchMetal" width="6" height="12" patternUnits="userSpaceOnUse">
            <rect width="6" height="12" fill="rgba(56,189,248,0.08)" />
            <line x1="3" y1="0" x2="3" y2="12" stroke="rgba(203,213,225,0.58)" strokeWidth="0.9" />
          </pattern>
          <pattern id="hatchFacade" width="12" height="12" patternUnits="userSpaceOnUse">
            <rect width="12" height="12" fill="rgba(226,232,240,0.06)" />
            <line x1="0" y1="12" x2="12" y2="12" stroke="rgba(148,163,184,0.09)" strokeWidth="0.8" />
          </pattern>
          <pattern id="hatchMortgage" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(245,158,11,0.4)" strokeWidth="1.4" />
          </pattern>
          <pattern id="hatchWidening" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(248,113,113,0.45)" strokeWidth="1.5" />
          </pattern>
          <pattern id="hatchRamp" width="6" height="6" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="6" y2="0" stroke="rgba(251,146,60,0.35)" strokeWidth="1" />
          </pattern>
          <pattern id="hatchBUA" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="10" height="10" fill="rgba(56,189,248,0.06)" />
            <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(248,113,113,0.42)" strokeWidth="1.2" />
          </pattern>
        </defs>

        <rect width={size.width} height={size.height} fill="url(#cadGridMajor)" />

        {/* Origin axes */}
        <line x1={0} y1={origin.y} x2={size.width} y2={origin.y} stroke="rgba(239,68,68,0.22)" strokeWidth="1" />
        <line x1={origin.x} y1={0} x2={origin.x} y2={size.height} stroke="rgba(34,197,94,0.22)" strokeWidth="1" />

        {/* Optional Uploaded Reference Site Drawing Underlay */}
        {sheet === 'site_plan' && referenceImageUrl && showReferenceImage && (() => {
          const pw = (plotWidth ?? 20) * 1.45;
          const pd = (plotDepth ?? 16) * 1.45;
          const tl = worldToScreen(-pw * 0.16, pd * 0.92);
          return (
            <image
              href={referenceImageUrl}
              x={tl.x}
              y={tl.y}
              width={pw * pxPerM}
              height={pd * pxPerM}
              opacity={0.28}
              preserveAspectRatio="xMidYMid meet"
              pointerEvents="none"
            />
          );
        })()}

        {/* Entities */}
        {sortedEntities.map((e) => {
          const layerDef = LAYER_MAP[e.layer];
          const color = layerDef?.color ?? '#94A3B8';
          const isSelected = e.id === selectedId;
          const isHighlighted = highlightLayer === e.layer;
          const dimmed = highlightLayer !== null && highlightLayer !== e.layer;
          const dash =
            e.meta?.dashed || layerDef?.lineType === 'DASHED'
              ? '6 4'
              : layerDef?.lineType === 'DASHDOT'
              ? '10 4 2 4'
              : undefined;

          // 1. Cut Structural Staircase in Section A-A
          if (e.kind === 'stair_section') {
            const w = e.width ?? 3;
            const h = e.height ?? 3;
            const tl = worldToScreen(e.x, e.y + h);
            const wPx = w * pxPerM;
            const hPx = h * pxPerM;
            const midY = tl.y + hPx / 2;
            const steps = 8;
            return (
              <g key={e.id} opacity={dimmed ? 0.25 : 1} pointerEvents="none">
                {/* Flight 1 (left to right, bottom to mid-landing) */}
                {Array.from({ length: steps }).map((_, i) => {
                  const sx = tl.x + (wPx * 0.72 * i) / steps;
                  const sy = tl.y + hPx - (hPx * 0.5 * i) / steps;
                  const stepW = (wPx * 0.72) / steps;
                  const stepH = (hPx * 0.5) / steps;
                  return (
                    <polyline
                      key={`f1-${i}`}
                      points={`${sx},${sy} ${sx},${sy - stepH} ${sx + stepW},${sy - stepH}`}
                      fill="none"
                      stroke="#e879f9"
                      strokeWidth="1.2"
                    />
                  );
                })}
                {/* Waist slab 1 */}
                <line x1={tl.x} y1={tl.y + hPx} x2={tl.x + wPx * 0.72} y2={midY} stroke="#cbd5e1" strokeWidth="3.5" />
                {/* Mid-landing slab */}
                <rect x={tl.x + wPx * 0.72} y={midY - 3} width={wPx * 0.28} height={6} fill="#cbd5e1" />
                {/* Flight 2 return (right to left, mid-landing to top slab) */}
                {Array.from({ length: steps }).map((_, i) => {
                  const sx = tl.x + wPx * 0.72 - (wPx * 0.72 * i) / steps;
                  const sy = midY - (hPx * 0.5 * i) / steps;
                  const stepW = (wPx * 0.72) / steps;
                  const stepH = (hPx * 0.5) / steps;
                  return (
                    <polyline
                      key={`f2-${i}`}
                      points={`${sx},${sy} ${sx},${sy - stepH} ${sx - stepW},${sy - stepH}`}
                      fill="none"
                      stroke="#c084fc"
                      strokeWidth="1.1"
                      strokeDasharray="3 1.5"
                    />
                  );
                })}
                {/* Handrail diagonal */}
                <line x1={tl.x} y1={tl.y + hPx - 14} x2={tl.x + wPx * 0.72} y2={midY - 14} stroke="#f59e0b" strokeWidth="0.9" opacity="0.8" />
              </g>
            );
          }

          // 2. Datum Level Triangle Flag (▽ GL ±0.00m)
          if (e.kind === 'datum') {
            const p = worldToScreen(e.x, e.y);
            return (
              <g key={e.id} pointerEvents="none" opacity={dimmed ? 0.25 : 1}>
                <polygon
                  points={`${p.x},${p.y} ${p.x - 5},${p.y - 8} ${p.x + 5},${p.y - 8}`}
                  fill="#0b1016"
                  stroke="#fbbf24"
                  strokeWidth="1.3"
                />
                <line x1={p.x - 62} y1={p.y} x2={p.x + 12} y2={p.y} stroke="#fbbf24" strokeWidth="0.9" strokeDasharray="3 2" />
                <text
                  x={p.x - 8}
                  y={p.y - 4}
                  textAnchor="end"
                  fill="#fde68a"
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {e.label}
                </text>
              </g>
            );
          }

          // 3. Exterior & Inclined Perpendicular Dimension String with Architectural Ticks
          if (e.kind === 'dimension' && e.points && e.points.length >= 2) {
            const a = worldToScreen(e.points[0].x, e.points[0].y);
            const b = worldToScreen(e.points[1].x, e.points[1].y);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy);
            const ux = len > 0.5 ? dx / len : 1;
            const uy = len > 0.5 ? dy / len : 0;
            // Perpendicular tick vector
            const nx = -uy;
            const ny = ux;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
            if (deg > 90) deg -= 180;
            if (deg < -90) deg += 180;
            const isVerticalish = Math.abs(Math.abs(deg) - 90) < 12;
            const labelOffset = isVerticalish ? 0 : -6;
            const tx = mx + nx * labelOffset;
            const ty = my + ny * labelOffset;
            return (
              <g key={e.id} pointerEvents="none" stroke="#64748b" strokeWidth="1">
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                {/* Architectural end ticks perpendicular to dimension line */}
                <line x1={a.x - nx * 4} y1={a.y - ny * 4} x2={a.x + nx * 4} y2={a.y + ny * 4} stroke="#94a3b8" strokeWidth="1.3" />
                <line x1={b.x - nx * 4} y1={b.y - ny * 4} x2={b.x + nx * 4} y2={b.y + ny * 4} stroke="#94a3b8" strokeWidth="1.3" />
                <g transform={`translate(${tx}, ${ty}) rotate(${isVerticalish ? 0 : deg})`}>
                  <rect
                    x={isVerticalish ? 4 : -26}
                    y={isVerticalish ? -6 : -9}
                    width={52}
                    height={11}
                    rx={2}
                    fill="rgba(11,16,22,0.82)"
                    stroke="none"
                  />
                  <text
                    x={isVerticalish ? 6 : 0}
                    y={isVerticalish ? 3 : 0}
                    textAnchor={isVerticalish ? 'start' : 'middle'}
                    fill="#cbd5e1"
                    fontSize="9"
                    stroke="none"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {e.meta?.dimText || e.label}
                  </text>
                </g>
              </g>
            );
          }

          // 4. Text Annotations / Sheet Titles
          if (e.kind === 'annotation') {
            const p = worldToScreen(e.x, e.y);
            const isTitle = e.label.includes('SCALE');
            return (
              <g key={e.id} pointerEvents="none">
                <text
                  x={p.x}
                  y={p.y}
                  textAnchor={isTitle ? 'middle' : 'start'}
                  fill={isTitle ? '#f1f5f9' : '#94a3b8'}
                  fontSize={isTitle ? '12' : '9'}
                  fontWeight={isTitle ? '700' : '500'}
                  fontFamily="IBM Plex Mono, monospace"
                  letterSpacing={isTitle ? '0.06em' : undefined}
                >
                  {e.label}
                </text>
                {isTitle && (
                  <line x1={p.x - 85} y1={p.y + 4} x2={p.x + 85} y2={p.y + 4} stroke="#2f81f7" strokeWidth="1.5" />
                )}
              </g>
            );
          }

          // 5. Double-line Architectural Masonry Wall Poche
          if (e.kind === 'wall') {
            const w = e.width ?? 0.23;
            const h = e.height ?? 1;
            const tl = worldToScreen(e.x, e.y + h);
            return (
              <rect
                key={e.id}
                x={tl.x}
                y={tl.y}
                width={Math.max(1.5, w * pxPerM)}
                height={Math.max(1.5, h * pxPerM)}
                fill="#293548"
                stroke="#cbd5e1"
                strokeWidth="0.7"
                pointerEvents="none"
                opacity={dimmed ? 0.2 : 1}
              />
            );
          }

          // 6. Architectural Fixtures (Furniture, Sanitary, Cars)
          if (e.kind === 'fixture') {
            const w = e.width ?? 1;
            const h = e.height ?? 1;
            const tl = worldToScreen(e.x, e.y + h);
            return (
              <g key={e.id} opacity={dimmed ? 0.2 : 1}>
                {renderFixture(e, tl.x, tl.y, w * pxPerM, h * pxPerM)}
              </g>
            );
          }

          // 7. Polygon (supports inclined roads, perpendicular setbacks, hatched BUA, corner splays & per-edge dims)
          if (e.kind === 'polygon' && e.points && e.points.length >= 3) {
            const ptsStr = e.points
              .map((p) => {
                const s = worldToScreen(p.x, p.y);
                return `${s.x},${s.y}`;
              })
              .join(' ');
            const b = entityBounds(e);
            const p0 = worldToScreen(b.minX, b.minY);
            const p1 = worldToScreen(b.maxX, b.maxY);
            const cWorld = polygonCentroid(e.points);
            const cScreen = worldToScreen(cWorld.x, cWorld.y);

            const polyFill =
              e.layer === 'BN_ProposedWork'
                ? 'url(#hatchBUA)'
                : e.layer === 'BN_RoadWidening'
                ? 'url(#hatchWidening)'
                : color;
            const polyFillOpacity =
              e.layer === 'BN_ProposedWork' || e.layer === 'BN_RoadWidening'
                ? 1
                : e.layer === 'BN_Plot' || e.layer === 'BN_NetPlot' || e.layer === 'BN_Setback'
                ? 0.03
                : e.layer === 'BN_MainRoad'
                ? 0.14
                : 0.1;

            const screenRot = e.rotation ? -e.rotation : 0;

            return (
              <g
                key={e.id}
                opacity={dimmed ? 0.22 : 1}
                onMouseDown={(ev) => handleEntityMouseDown(ev, e)}
                className="cursor-pointer"
              >
                <polygon
                  points={ptsStr}
                  fill={polyFill}
                  fillOpacity={polyFillOpacity}
                  stroke={isSelected ? '#FFFFFF' : color}
                  strokeWidth={
                    isSelected || isHighlighted
                      ? 2.5
                      : e.layer === 'BN_Plot'
                      ? 2.2
                      : e.layer === 'BN_ProposedWork'
                      ? 1.7
                      : 1.4
                  }
                  strokeDasharray={dash}
                />

                {/* Per-edge lengths & edge IDs on BN_Plot */}
                {e.layer === 'BN_Plot' && showDims && getPolygonEdges(e.points).map((edge) => {
                  const em = worldToScreen(edge.mid.x, edge.mid.y);
                  const outPx = 13;
                  const ox = edge.outwardNormal.x * outPx;
                  const oy = -edge.outwardNormal.y * outPx; // screen Y inverted
                  let edDeg = -edge.readableAngleDeg;
                  if (Math.abs(edDeg) > 85) edDeg = -90;
                  return (
                    <text
                      key={`elbl_${edge.index}`}
                      x={em.x + ox}
                      y={em.y + oy}
                      textAnchor="middle"
                      fill="#FACC15"
                      fontSize="9.2"
                      fontWeight="600"
                      fontFamily="IBM Plex Mono, monospace"
                      pointerEvents="none"
                      transform={`rotate(${edDeg} ${em.x + ox} ${em.y + oy})`}
                    >
                      {`E${edge.index + 1}: ${edge.length.toFixed(1)}m`}
                    </text>
                  );
                })}

                {/* Label positioning for non-plot polygons */}
                {e.layer !== 'BN_Plot' && e.label && (
                  <g
                    pointerEvents="none"
                    transform={
                      e.layer === 'BN_Setback'
                        ? `translate(${(p0.x + p1.x) / 2}, ${p1.y + 12})`
                        : `translate(${cScreen.x}, ${cScreen.y}) rotate(${screenRot})`
                    }
                  >
                    <text
                      x={0}
                      y={4}
                      textAnchor="middle"
                      fill={isSelected ? '#FFFFFF' : e.layer === 'BN_ProposedWork' ? '#f8fafc' : color}
                      fontSize={e.layer === 'BN_Splay' ? '8.5' : '9.8'}
                      fontWeight="600"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {e.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          // 8. Line / Contour / Ground Level
          if (e.kind === 'line' && e.points && e.points.length >= 2) {
            const pathD = e.points
              .map((p, i) => {
                const s = worldToScreen(p.x, p.y);
                return `${i === 0 ? 'M' : 'L'} ${s.x} ${s.y}`;
              })
              .join(' ');
            const startS = worldToScreen(e.points[0].x, e.points[0].y);
            return (
              <g key={e.id} opacity={dimmed ? 0.22 : 1} onMouseDown={(ev) => handleEntityMouseDown(ev, e)}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={isSelected ? '#FFFFFF' : e.layer === 'BN_GroundLevel' ? '#a16207' : color}
                  strokeWidth={e.meta?.strokeWidth ?? (isSelected || isHighlighted ? 2.8 : 1.7)}
                  strokeDasharray={dash}
                />
                {e.label && e.layer !== 'BN_GroundLevel' && (
                  <text x={startS.x + 6} y={startS.y - 5} fill={color} fontSize="10" fontFamily="IBM Plex Mono, monospace">
                    {e.label}
                  </text>
                )}
              </g>
            );
          }

          // 9. North Arrow
          if (e.kind === 'north_arrow') {
            const s = worldToScreen(e.x, e.y);
            return (
              <g key={e.id} transform={`translate(${s.x}, ${s.y}) rotate(${e.rotation ?? 0})`} onMouseDown={(ev) => handleEntityMouseDown(ev, e)} className="cursor-pointer">
                <circle cx={0} cy={0} r={20} fill="#12171f" stroke={color} strokeWidth={1.6} />
                <polygon points="0,-16 -6,6 0,2 6,6" fill={color} />
                <text x={0} y={-24} textAnchor="middle" fill={color} fontSize="12" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
                  N
                </text>
              </g>
            );
          }

          // 10. Door CAD symbol with swing arc
          if (e.kind === 'door') {
            const s = worldToScreen(e.x, e.y);
            const wPx = (e.width ?? 1.0) * pxPerM;
            return (
              <g key={e.id} transform={`translate(${s.x}, ${s.y}) rotate(${e.rotation ?? 0})`} onMouseDown={(ev) => handleEntityMouseDown(ev, e)} className="cursor-pointer" opacity={dimmed ? 0.25 : 1}>
                <line x1={0} y1={0} x2={0} y2={-wPx} stroke={isSelected ? '#FFF' : '#fb7185'} strokeWidth={2.2} />
                <path d={`M 0 ${-wPx} A ${wPx} ${wPx} 0 0 1 ${wPx} 0`} fill="none" stroke={isSelected ? '#FFF' : '#fb7185'} strokeWidth={1.0} strokeDasharray="3 2" />
                <text x={wPx * 0.32} y={-wPx * 0.32} fill="#fda4af" fontSize="8.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
                  {e.label}
                </text>
              </g>
            );
          }

          // 11. Window / Ventilator glazing symbol
          if (e.kind === 'window') {
            const s = worldToScreen(e.x, e.y);
            const wPx = (e.width ?? 1.2) * pxPerM;
            return (
              <g key={e.id} transform={`translate(${s.x}, ${s.y}) rotate(${e.rotation ?? 0})`} onMouseDown={(ev) => handleEntityMouseDown(ev, e)} className="cursor-pointer" opacity={dimmed ? 0.25 : 1}>
                <rect x={0} y={-4} width={wPx} height={8} fill="#0b1016" stroke={isSelected ? '#FFF' : '#38bdf8'} strokeWidth={1.4} />
                <line x1={0} y1={0} x2={wPx} y2={0} stroke="#7dd3fc" strokeWidth={1} />
                <text x={wPx / 2} y={-7} textAnchor="middle" fill="#7dd3fc" fontSize="8.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
                  {e.label}
                </text>
              </g>
            );
          }

          // 12. Standard Rect / Column / Hatched Section Element
          const w = e.width ?? 1;
          const h = e.height ?? 1;
          const tl = worldToScreen(e.x, e.y + h);
          const wPx = Math.max(1, w * pxPerM);
          const hPx = Math.max(1, h * pxPerM);
          const area = entityArea(e);

          let fillVal = e.meta?.fillOverride ?? color;
          let fillOpacity = e.meta?.fillOverride ? 0.92 : 0.08;
          let strokeColor = isSelected ? '#FFFFFF' : color;
          let strokeWidth = isSelected || isHighlighted ? 2.4 : 1.3;

          if (e.meta?.hatchType === 'earth') {
            fillVal = 'url(#hatchEarth)';
            fillOpacity = 1;
            strokeColor = 'rgba(217,172,118,0.45)';
          } else if (e.meta?.hatchType === 'concrete') {
            fillVal = 'url(#hatchConcrete)';
            fillOpacity = 1;
            strokeColor = '#cbd5e1';
          } else if (e.meta?.hatchType === 'brick') {
            fillVal = 'url(#hatchBrick)';
            fillOpacity = 1;
            strokeColor = '#e2e8f0';
          } else if (e.meta?.hatchType === 'pcc') {
            fillVal = 'url(#hatchPCC)';
            fillOpacity = 1;
            strokeColor = '#94a3b8';
          } else if (e.meta?.hatchType === 'glass') {
            fillVal = 'url(#hatchGlass)';
            fillOpacity = 1;
            strokeColor = '#7dd3fc';
          } else if (e.meta?.hatchType === 'metal') {
            fillVal = 'url(#hatchMetal)';
            fillOpacity = 1;
            strokeColor = '#cbd5e1';
          } else if (e.meta?.hatchType === 'facade') {
            fillVal = 'url(#hatchFacade)';
            fillOpacity = 1;
            strokeColor = '#cbd5e1';
            strokeWidth = 1.8;
          } else if (e.meta?.hatchType === 'plaster') {
            fillVal = 'rgba(203,213,225,0.28)';
            fillOpacity = 1;
            strokeColor = '#cbd5e1';
          } else if (e.layer === 'BN_Mortgage') {
            fillVal = 'url(#hatchMortgage)';
            fillOpacity = 1;
          } else if (e.layer === 'BN_RoadWidening') {
            fillVal = 'url(#hatchWidening)';
            fillOpacity = 1;
          } else if (e.layer === 'BN_Ramp') {
            fillVal = 'url(#hatchRamp)';
            fillOpacity = 1;
          } else if (e.layer === 'BN_Column') {
            fillVal = '#f1f5f9';
            fillOpacity = 0.95;
            strokeWidth = 0.8;
          } else if (e.layer === 'BN_Room' && viewMode === 'architectural') {
            fillOpacity = 0.03;
            strokeColor = 'rgba(148,163,184,0.2)';
            strokeWidth = 0.6;
          } else if (e.layer === 'BN_MainRoad' || e.layer === 'BN_InternalRoad') {
            fillOpacity = 0.14;
          } else if (e.layer === 'BN_Setback' || e.layer === 'BN_NetPlot' || e.layer === 'BN_FloorPlan' || e.layer === 'BN_ResidentialBUA' || e.layer === 'BN_CommercialBUA' || e.layer === 'BN_UnitBUA' || e.layer === 'BN_CompoundWall') {
            fillOpacity = 0.02;
          }

          const hideArchText =
            viewMode === 'architectural' &&
            (e.layer === 'BN_FloorPlan' ||
              e.layer === 'BN_FloorInSection' && !e.label.includes('STILT') && !e.label.includes('Plinth') && !e.label.includes('Basement') ||
              e.layer === 'BN_Balcony' && e.meta?.hatchType === 'metal');

          const showLabel =
            !hideArchText &&
            e.kind !== 'column' &&
            Boolean(e.label) &&
            wPx > 34 &&
            hPx > 16;

          return (
            <g
              key={e.id}
              opacity={dimmed ? 0.22 : 1}
              onMouseDown={(ev) => handleEntityMouseDown(ev, e)}
              className="cursor-pointer"
            >
              <rect
                x={tl.x}
                y={tl.y}
                width={wPx}
                height={hPx}
                fill={fillVal}
                fillOpacity={fillOpacity}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeDasharray={dash}
              />

              {/* Staircase Plan Tread Lines + UP arrow */}
              {e.layer === 'BN_Staircase' && (
                <g stroke={color} strokeWidth="0.9" opacity="0.8">
                  {Array.from({ length: Math.max(5, Math.min(10, Math.floor(h / 0.35))) }).map((_, i, arr) => {
                    const yl = tl.y + (hPx / (arr.length + 1)) * (i + 1);
                    return <line key={i} x1={tl.x} y1={yl} x2={tl.x + wPx} y2={yl} />;
                  })}
                  <line x1={tl.x + wPx / 2} y1={tl.y} x2={tl.x + wPx / 2} y2={tl.y + hPx - 14} strokeWidth="1.2" />
                  <polygon
                    points={`${tl.x + wPx * 0.28},${tl.y + 8} ${tl.x + wPx * 0.28 - 4},${tl.y + 16} ${tl.x + wPx * 0.28 + 4},${tl.y + 16}`}
                    fill={color}
                  />
                </g>
              )}

              {/* Lift X-Cross */}
              {e.layer === 'BN_Lift' && (
                <g stroke={color} strokeWidth="0.95" opacity="0.65">
                  <line x1={tl.x} y1={tl.y} x2={tl.x + wPx} y2={tl.y + hPx} />
                  <line x1={tl.x + wPx} y1={tl.y} x2={tl.x} y2={tl.y + hPx} />
                </g>
              )}

              {/* Solar Panel Cell Grid */}
              {e.meta?.fixtureType === 'solar_panel' && (
                <g stroke="#38bdf8" strokeWidth="0.7" fill="rgba(14,165,233,0.16)">
                  {[0.25, 0.5, 0.75].map((f) => (
                    <line key={`v-${f}`} x1={tl.x + wPx * f} y1={tl.y} x2={tl.x + wPx * f} y2={tl.y + hPx} />
                  ))}
                  <line x1={tl.x} y1={tl.y + hPx / 2} x2={tl.x + wPx} y2={tl.y + hPx / 2} />
                </g>
              )}

              {/* Slab Cut Void X */}
              {e.layer === 'BN_SlabCutVoid' && (
                <g stroke={color} strokeWidth="1.1" strokeDasharray="4 3" opacity="0.85">
                  <line x1={tl.x} y1={tl.y} x2={tl.x + wPx} y2={tl.y + hPx} />
                  <line x1={tl.x + wPx} y1={tl.y} x2={tl.x} y2={tl.y + hPx} />
                </g>
              )}

              {/* Clean Architectural Label */}
              {showLabel && (
                <g pointerEvents="none">
                  <text
                    x={
                      e.layer === 'BN_PrintDetails' || e.layer === 'BN_KeyPlan' || e.layer === 'BN_LocationPlan' || e.layer === 'BN_ContourPlan'
                        ? tl.x + 8
                        : tl.x + wPx / 2
                    }
                    y={
                      e.layer === 'BN_PrintDetails' || e.layer === 'BN_KeyPlan' || e.layer === 'BN_LocationPlan' || e.layer === 'BN_ContourPlan'
                        ? tl.y + 16
                        : e.layer === 'BN_Setback' || e.layer === 'BN_ResidentialBUA' || e.layer === 'BN_CommercialBUA'
                        ? tl.y + 13
                        : e.layer === 'BN_Room'
                        ? tl.y + hPx / 2 - 4
                        : tl.y + hPx / 2 + 3
                    }
                    textAnchor={
                      e.layer === 'BN_PrintDetails' || e.layer === 'BN_KeyPlan' || e.layer === 'BN_LocationPlan' || e.layer === 'BN_ContourPlan'
                        ? 'start'
                        : 'middle'
                    }
                    fill={
                      isSelected
                        ? '#FFFFFF'
                        : e.layer === 'BN_Room' && viewMode === 'architectural'
                        ? '#f1f5f9'
                        : color
                    }
                    fontSize={Math.max(8.5, Math.min(11, wPx * 0.13))}
                    fontWeight="600"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {e.label}
                  </text>
                  {e.layer === 'BN_Room' && hPx > 32 && wPx > 46 && (
                    <text
                      x={tl.x + wPx / 2}
                      y={tl.y + hPx / 2 + 9}
                      textAnchor="middle"
                      fill="rgba(203,213,225,0.75)"
                      fontSize="8.5"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {`${round2(w).toFixed(1)}×${round2(h).toFixed(1)}m (${round2(area).toFixed(1)}m²)`}
                    </text>
                  )}
                  {e.layer === 'BN_Room' && e.meta?.vastuZone && hPx > 52 && wPx > 64 && viewMode !== 'buildnow' && (
                    <text
                      x={tl.x + wPx / 2}
                      y={tl.y + hPx / 2 + 20}
                      textAnchor="middle"
                      fill="rgba(56,189,248,0.68)"
                      fontSize="7.5"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {e.meta.vastuZone}
                    </text>
                  )}
                </g>
              )}

              {/* Selection Resize Handle */}
              {isSelected && e.kind === 'rect' && (
                <rect
                  x={tl.x + wPx - 5}
                  y={tl.y + hPx - 5}
                  width={10}
                  height={10}
                  fill="#2f81f7"
                  stroke="#FFFFFF"
                  strokeWidth={1.5}
                  className="cursor-nwse-resize"
                  onMouseDown={(ev) => handleResizeMouseDown(ev, e)}
                />
              )}
            </g>
          );
        })}

        {/* Draft Rect Preview */}
        {draftStart && draftCurr && activeTool === 'draw_rect' && (() => {
          const x = Math.min(draftStart.x, draftCurr.x);
          const y = Math.min(draftStart.y, draftCurr.y);
          const w = Math.abs(draftCurr.x - draftStart.x);
          const h = Math.abs(draftCurr.y - draftStart.y);
          const tl = worldToScreen(x, y + h);
          const col = LAYER_MAP[activeLayer]?.color ?? '#38BDF8';
          return (
            <g pointerEvents="none">
              <rect x={tl.x} y={tl.y} width={w * pxPerM} height={h * pxPerM} fill={col} fillOpacity={0.18} stroke={col} strokeWidth={2} strokeDasharray="5 3" />
              <text x={tl.x + (w * pxPerM) / 2} y={tl.y - 6} textAnchor="middle" fill="#ffffff" fontSize="11" fontFamily="IBM Plex Mono, monospace">
                {`${round2(w)}m × ${round2(h)}m (${round2(w * h)} m²)`}
              </text>
            </g>
          );
        })()}

        {/* Measure Preview */}
        {(draftStart && draftCurr && (activeTool === 'draw_line' || activeTool === 'measure')) && (() => {
          const a = worldToScreen(draftStart.x, draftStart.y);
          const b = worldToScreen(draftCurr.x, draftCurr.y);
          const d = distance(draftStart, draftCurr);
          return (
            <g pointerEvents="none">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#FACC15" strokeWidth={2} strokeDasharray="4 3" />
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 8} textAnchor="middle" fill="#FACC15" fontSize="11" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
                {`${round2(d)} m (${round2(d * 3.28084)} ft)`}
              </text>
            </g>
          );
        })()}

        {measurePts && (() => {
          const a = worldToScreen(measurePts.a.x, measurePts.a.y);
          const b = worldToScreen(measurePts.b.x, measurePts.b.y);
          const d = distance(measurePts.a, measurePts.b);
          return (
            <g pointerEvents="none">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#FACC15" strokeWidth={2} />
              <circle cx={a.x} cy={a.y} r={4} fill="#FACC15" />
              <circle cx={b.x} cy={b.y} r={4} fill="#FACC15" />
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 8} textAnchor="middle" fill="#FACC15" fontSize="11" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
                {`${round2(d)} m (${round2(d * 3.28084)} ft)`}
              </text>
            </g>
          );
        })()}

        {/* Plot Polygon Draft */}
        {activeTool === 'draw_plot' && plotDraftPts.length > 0 && (() => {
          const pts = [...plotDraftPts, cursorWorld];
          const pathD = pts.map((p, i) => {
            const s = worldToScreen(p.x, p.y);
            return `${i === 0 ? 'M' : 'L'} ${s.x} ${s.y}`;
          }).join(' ');
          return (
            <g pointerEvents="none">
              <path d={pathD} fill="rgba(250,204,21,0.12)" stroke="#FACC15" strokeWidth={2} strokeDasharray="5 3" />
              {plotDraftPts.map((p, i) => {
                const s = worldToScreen(p.x, p.y);
                return <circle key={i} cx={s.x} cy={s.y} r={i === 0 ? 6 : 4} fill={i === 0 ? '#22C55E' : '#FACC15'} stroke="#0b1016" strokeWidth={1.5} />;
              })}
            </g>
          );
        })()}
      </svg>

      {activeTool === 'draw_plot' && (
        <div className="absolute top-3 left-3 px-3 py-1.5 bg-[#12171f]/95 border border-[#2b3646] rounded-md text-xs text-[#e6edf3] flex items-center gap-3">
          <span>Click points to draw plot boundary. Double-click or click green origin point to close.</span>
          {plotDraftPts.length > 0 && (
            <button onClick={() => setPlotDraftPts([])} className="text-red-400 hover:text-red-300 font-medium whitespace-nowrap">
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Coordinates HUD */}
      <div className="absolute bottom-3 left-3 px-3 py-1.5 bg-[#12171f]/90 border border-[#242e3d] rounded-md text-[11px] font-mono tabular-nums text-[#9aa7b8] flex items-center gap-3 pointer-events-none">
        <span>X: {cursorWorld.x.toFixed(2)}m</span>
        <span>Y: {cursorWorld.y.toFixed(2)}m</span>
        <span>Snap: {snapStep}m</span>
        <span className="text-[#e6edf3]">{viewMode === 'architectural' ? 'Arch View' : viewMode === 'buildnow' ? 'BN Marking' : 'Combined'}</span>
      </div>

      {/* Zoom Controls */}
      <div className="absolute bottom-3 right-3 flex items-center gap-1 p-1 bg-[#12171f]/95 border border-[#242e3d] rounded-md">
        <button onClick={() => setZoom((z) => Math.max(0.18, z / 1.2))} className="p-1.5 text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633] rounded" title="Zoom Out" aria-label="Zoom Out">
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="px-2 text-[11px] font-mono tabular-nums text-[#e6edf3]">
          {Math.round(zoom * 100)}%
        </span>
        <button onClick={() => setZoom((z) => Math.min(6, z * 1.2))} className="p-1.5 text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633] rounded" title="Zoom In" aria-label="Zoom In">
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button onClick={fitToView} className="p-1.5 text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633] rounded border-l border-[#242e3d] ml-0.5 pl-2" title="Fit to View" aria-label="Fit to View">
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
