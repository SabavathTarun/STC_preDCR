import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  DoorOpen,
  Download,
  Hand,
  Minus,
  MousePointer2,
  Pentagon,
  Redo2,
  Ruler,
  Square,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { ApprovalReportView } from './components/ApprovalReportView';
import { CadCanvas } from './components/CadCanvas';
import { GuidedMarkingView } from './components/GuidedMarkingView';
import { LayerAndInspectorPanel } from './components/LayerAndInspectorPanel';
import { PreScrutinyView } from './components/PreScrutinyView';
import { SiteSetupSidebar } from './components/SiteSetupSidebar';
import { SiteUploadModal } from './components/SiteUploadModal';
import { Studio3DView } from './components/Studio3DView';
import {
  BUILDNOW_LAYERS,
  getLayersForSheet,
  getSheetsForProjectType,
  SHEET_META,
  WINDOW_DOOR_PRESETS,
} from './data/layers';
import {
  AppView,
  BNLayerId,
  CadEntity,
  CadProject,
  CadTool,
  CadViewMode,
  Point2D,
  ProjectType,
  RoadSide,
  SectionSubView,
  SheetId,
  SiteConfig,
} from './types/cad';
import { AnalyzedSiteResult } from './utils/dxfImporter';
import {
  calculateRequiredSetbacks,
  computeAreaSummary,
  runPreScrutinyValidation,
} from './utils/compliance';
import {
  CadExportVersion,
  downloadBinaryFile,
  downloadTextFile,
  exportLayerScheduleCsv,
  exportProjectToDwg,
  exportProjectToDxf,
} from './utils/dxfExporter';
import {
  entityBounds,
  generateId,
  getRectCorners,
  round2,
  sanitizePolygon,
} from './utils/geometry';
import {
  AiPlanBlueprint,
  buildFloorLevels,
  createPresetProject,
  generateProjectEntities,
} from './utils/planGenerator';

const STORAGE_KEY = 'nagardraft_buildnow_project_v2';

function loadInitialProject(): CadProject {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as CadProject;
      if (parsed && parsed.site && Array.isArray(parsed.entities) && parsed.meta) {
        const hasOldSiteSetback = parsed.entities.some(
          (e) => e.sheet === 'site_plan' && e.layer === 'BN_Setback' && e.kind === 'rect'
        );
        if (hasOldSiteSetback && parsed.site.plotPolygon.length >= 3) {
          const cleanPoly = sanitizePolygon(
            parsed.site.plotPolygon,
            0.05,
            !(
              Array.isArray(parsed.site.edgeConfigs) &&
              parsed.site.edgeConfigs.length === parsed.site.plotPolygon.length
            )
          );
          const nextSite: SiteConfig = { ...parsed.site, plotPolygon: cleanPoly };
          const levels = buildFloorLevels(nextSite);
          return {
            ...parsed,
            site: nextSite,
            floorLevels: levels,
            entities: generateProjectEntities(parsed.projectType, nextSite, levels, parsed.meta),
          };
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return createPresetProject('residential_stilt');
}

export default function App() {
  const [project, setProject] = useState<CadProject>(() => loadInitialProject());
  const [history, setHistory] = useState<CadEntity[][]>([]);
  const [future, setFuture] = useState<CadEntity[][]>([]);

  const [view, setView] = useState<AppView>('studio');
  const [activeSheet, setActiveSheet] = useState<SheetId>('site_plan');
  const [activeLevel, setActiveLevel] = useState<number>(0);
  const [activeTool, setActiveTool] = useState<CadTool>('select');
  const [activeLayer, setActiveLayer] = useState<BNLayerId>('BN_Room');
  const [presetCode, setPresetCode] = useState<string>('W1');
  const [snapStep, setSnapStep] = useState<number>(0.25);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightLayer, setHighlightLayer] = useState<BNLayerId | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<CadViewMode>('architectural');
  const [sectionSubView, setSectionSubView] = useState<SectionSubView>('combined');
  const [showDims, setShowDims] = useState<boolean>(true);
  const [showFixtures, setShowFixtures] = useState<boolean>(true);
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [exportMenuOpen]);

  const sheets = useMemo(
    () => getSheetsForProjectType(project.projectType),
    [project.projectType]
  );

  // Persist to localStorage (skip oversized base64 underlay images so storage quota isn't exceeded)
  useEffect(() => {
    try {
      const refUrl = project.site.referenceImageUrl;
      const projectToSave: CadProject =
        refUrl && refUrl.length > 500_000
          ? {
              ...project,
              site: {
                ...project.site,
                referenceImageUrl: undefined,
                showReferenceImage: false,
              },
            }
          : project;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projectToSave));
    } catch {
      // ignore quota errors
    }
  }, [project]);

  // Ensure activeSheet stays valid when switching projectType
  useEffect(() => {
    if (!sheets.includes(activeSheet)) {
      setActiveSheet(sheets[0]);
    }
  }, [sheets, activeSheet]);

  // Clear highlight when changing sheet
  useEffect(() => {
    const allowed = getLayersForSheet(activeSheet, project.projectType);
    if (allowed.length > 0 && !allowed.some((l) => l.id === activeLayer)) {
      setActiveLayer(allowed[0].id);
    }
  }, [activeSheet, project.projectType, activeLayer]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  };

  const summary = useMemo(() => computeAreaSummary(project), [project]);
  const validationResults = useMemo(
    () => runPreScrutinyValidation(project),
    [project]
  );
  const selectedEntity = useMemo(
    () => project.entities.find((e) => e.id === selectedId) ?? null,
    [project.entities, selectedId]
  );

  const activePreset =
    WINDOW_DOOR_PRESETS.find((p) => p.code === presetCode) ?? WINDOW_DOOR_PRESETS[3];

  const pushHistory = (prevEntities: CadEntity[]) => {
    setHistory((h) => [...h.slice(-24), prevEntities]);
    setFuture([]);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [project.entities, ...f]);
    setProject((p) => ({ ...p, entities: prev, updatedAt: new Date().toISOString() }));
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, project.entities]);
    setProject((p) => ({ ...p, entities: next, updatedAt: new Date().toISOString() }));
  };

  const handleAddEntity = (entity: CadEntity) => {
    pushHistory(project.entities);
    setProject((p) => ({
      ...p,
      entities: [...p.entities, entity],
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleUpdateEntity = (
    id: string,
    patch: Partial<CadEntity>,
    commitHistory = true
  ) => {
    if (commitHistory) {
      pushHistory(project.entities);
    }
    setProject((p) => ({
      ...p,
      entities: p.entities.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleDeleteEntity = (id: string) => {
    pushHistory(project.entities);
    setProject((p) => ({
      ...p,
      entities: p.entities.filter((e) => e.id !== id),
      updatedAt: new Date().toISOString(),
    }));
    if (selectedId === id) setSelectedId(null);
  };

  const handleDuplicateEntity = (entity: CadEntity) => {
    const copy: CadEntity = {
      ...entity,
      id: generateId('dup'),
      x: round2(entity.x + 1.0),
      y: round2(entity.y + 1.0),
      label: `${entity.label} (Copy)`,
    };
    handleAddEntity(copy);
    setSelectedId(copy.id);
  };

  const handlePlotPolygonCommit = (points: Point2D[]) => {
    const minX = Math.min(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const normalized = sanitizePolygon(
      points.map((p) => ({
        x: round2(p.x - minX),
        y: round2(p.y - minY),
      }))
    );
    const temp = { x: 0, y: 0, points: normalized } as CadEntity;
    const b = entityBounds(temp);
    const nextSite: SiteConfig = {
      ...project.site,
      plotWidth: Math.max(5, round2(b.maxX - b.minX)),
      plotDepth: Math.max(5, round2(b.maxY - b.minY)),
      plotPolygon: normalized,
      edgeConfigs: undefined,
      builtUpPolygon: undefined,
    };
    const levels = buildFloorLevels(nextSite);
    pushHistory(project.entities);
    setProject((p) => ({
      ...p,
      site: nextSite,
      floorLevels: levels,
      entities: generateProjectEntities(p.projectType, nextSite, levels, p.meta),
      updatedAt: new Date().toISOString(),
    }));
    setActiveTool('select');
    showToast(`Custom plot boundary saved (${nextSite.plotWidth}m × ${nextSite.plotDepth}m)`);
  };

  const handleUpdateSite = (patch: Partial<SiteConfig>, regenerate = false) => {
    setProject((p) => {
      const nextSite: SiteConfig = {
        ...p.site,
        ...patch,
        plotPolygon:
          patch.plotPolygon !== undefined
            ? patch.plotPolygon
            : patch.plotWidth !== undefined || patch.plotDepth !== undefined
            ? getRectCorners(
                0,
                0,
                patch.plotWidth ?? p.site.plotWidth,
                patch.plotDepth ?? p.site.plotDepth
              )
            : p.site.plotPolygon,
        edgeConfigs:
          patch.edgeConfigs !== undefined
            ? patch.edgeConfigs
            : patch.plotWidth !== undefined ||
              patch.plotDepth !== undefined ||
              patch.setbacks !== undefined ||
              patch.roadsBySide !== undefined
            ? undefined
            : p.site.edgeConfigs,
        builtUpPolygon:
          patch.builtUpPolygon !== undefined
            ? patch.builtUpPolygon
            : patch.plotWidth !== undefined || patch.plotDepth !== undefined
            ? undefined
            : p.site.builtUpPolygon,
      };
      const nextLevels = buildFloorLevels(nextSite);
      if (regenerate) {
        return {
          ...p,
          site: nextSite,
          floorLevels: nextLevels,
          entities: generateProjectEntities(p.projectType, nextSite, nextLevels, p.meta),
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        ...p,
        site: nextSite,
        floorLevels: nextLevels,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleApplyAutoSetbacks = () => {
    const req = calculateRequiredSetbacks(
      summary.netPlotAreaSqm,
      summary.buildingHeightExclStilt,
      project.site.roadWidth
    );
    pushHistory(project.entities);
    handleUpdateSite({ setbacks: req }, true);
    showToast('G.O.Ms.No.168 setbacks applied & sheets rebuilt');
  };

  const handleRegeneratePlan = () => {
    pushHistory(project.entities);
    setProject((p) => {
      const levels = buildFloorLevels(p.site);
      return {
        ...p,
        floorLevels: levels,
        entities: generateProjectEntities(p.projectType, p.site, levels, p.meta),
        updatedAt: new Date().toISOString(),
      };
    });
    showToast('All BuildNow sheets rebuilt from site parameters');
  };

  const handleChangeProjectType = (type: ProjectType) => {
    pushHistory(project.entities);
    setProject((p) => {
      const levels = buildFloorLevels(p.site);
      return {
        ...p,
        projectType: type,
        floorLevels: levels,
        entities: generateProjectEntities(type, p.site, levels, p.meta),
        updatedAt: new Date().toISOString(),
      };
    });
    if (type === 'layout_permission' || type === 'gated_community') {
      setActiveSheet('master_layout');
    } else {
      setActiveSheet('site_plan');
    }
    showToast(`Switched project to ${type.replace('_', ' ')}`);
  };

  const handleLoadPreset = (
    preset: 'residential_stilt' | 'mixed_commercial' | 'open_plot_layout' | 'gated_villa'
  ) => {
    const next = createPresetProject(preset);
    setHistory([]);
    setFuture([]);
    setProject(next);
    setSelectedId(null);
    setActiveLevel(0);
    setActiveSheet(
      next.projectType === 'building_permission' ? 'site_plan' : 'master_layout'
    );
    showToast(`Loaded template: ${next.meta.projectName}`);
  };

  const handleAiPlanReady = (blueprint: AiPlanBlueprint, preserveSetbacks = false) => {
    pushHistory(project.entities);
    setProject((p) => {
      const nextSite: SiteConfig = {
        ...p.site,
        setbacks:
          !preserveSetbacks && blueprint.recommendedSetbacks
            ? {
                front: Math.max(1.5, blueprint.recommendedSetbacks.front),
                rear: Math.max(0.5, blueprint.recommendedSetbacks.rear),
                left: Math.max(0.5, blueprint.recommendedSetbacks.left),
                right: Math.max(0.5, blueprint.recommendedSetbacks.right),
              }
            : p.site.setbacks,
        hasStilt: blueprint.includeStilt ?? p.site.hasStilt,
        basementCount:
          blueprint.includeBasement !== undefined
            ? blueprint.includeBasement
              ? 1
              : 0
            : p.site.basementCount,
        floorsAbove: blueprint.floorsAbove
          ? Math.max(1, Math.min(8, blueprint.floorsAbove))
          : p.site.floorsAbove,
      };
      const levels = buildFloorLevels(nextSite, blueprint);
      const entities = generateProjectEntities(
        p.projectType,
        nextSite,
        levels,
        p.meta,
        blueprint
      );
      return {
        ...p,
        site: nextSite,
        floorLevels: levels,
        entities,
        updatedAt: new Date().toISOString(),
      };
    });
    setActiveLevel(0);
    setActiveSheet(
      project.projectType === 'layout_permission' ? 'master_layout' : 'floor_plan'
    );
    showToast('AI plan generated across all BuildNow layers');
  };

  const handleApplyImportedSite = async (
    result: AnalyzedSiteResult,
    opts: {
      referenceImageUrl?: string;
      keepUnderlay: boolean;
      generateAi: boolean;
      brief: string;
    }
  ) => {
    const primary = result.primaryRoadSide;
    const sb = result.setbacksBySide;
    const mappedSetbacks =
      primary === 'north'
        ? { front: sb.north, rear: sb.south, left: sb.west, right: sb.east }
        : primary === 'south'
        ? { front: sb.south, rear: sb.north, left: sb.west, right: sb.east }
        : { front: primary === 'east' ? sb.east : sb.west, rear: primary === 'east' ? sb.west : sb.east, left: sb.north, right: sb.south };

    const otherRoads = (['north', 'south', 'east', 'west'] as RoadSide[])
      .filter((s) => s !== primary && result.roadsBySide[s] > 0)
      .sort((a, b) => result.roadsBySide[b] - result.roadsBySide[a]);

    const secondaryRoadSide: RoadSide | 'none' = otherRoads[0] ?? 'none';
    const secondaryRoadWidth = otherRoads[0] ? result.roadsBySide[otherRoads[0]] : 0;

    const nextSite: SiteConfig = {
      ...project.site,
      plotWidth: result.plotWidth,
      plotDepth: result.plotDepth,
      plotPolygon: sanitizePolygon(result.plotPolygon),
      edgeConfigs: result.edgeConfigs,
      builtUpPolygon: result.builtUpPolygon ? sanitizePolygon(result.builtUpPolygon) : undefined,
      roadSide: primary,
      roadWidth: result.roadsBySide[primary] > 0 ? result.roadsBySide[primary] : project.site.roadWidth,
      secondaryRoadSide,
      secondaryRoadWidth,
      roadsBySide: result.roadsBySide,
      setbacks: mappedSetbacks,
      abuttingPlots: result.abuttingPlots,
      referenceImageUrl: opts.keepUnderlay ? opts.referenceImageUrl : undefined,
      showReferenceImage: Boolean(opts.keepUnderlay && opts.referenceImageUrl),
    };

    const nextLevels = buildFloorLevels(nextSite);
    pushHistory(project.entities);
    setProject((p) => ({
      ...p,
      site: nextSite,
      floorLevels: nextLevels,
      entities: generateProjectEntities(p.projectType, nextSite, nextLevels, p.meta),
      updatedAt: new Date().toISOString(),
    }));
    setSelectedId(null);
    setActiveSheet('site_plan');
    setShowUploadModal(false);

    if (!opts.generateAi) {
      showToast(`Imported site drawing (${result.plotWidth}m × ${result.plotDepth}m)`);
      return;
    }

    showToast('Site imported — generating AI building plan…');
    try {
      const resp = await fetch('/api/generate-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectType: project.projectType,
          site: nextSite,
          meta: project.meta,
          brief: opts.brief,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.plan) {
        throw new Error(data?.error || 'Failed to generate AI plan.');
      }
      handleAiPlanReady(data.plan, true);
    } catch (err) {
      showToast(
        err instanceof Error
          ? `Site imported; AI plan failed: ${err.message}`
          : 'Site imported, but AI plan request failed.'
      );
    }
  };

  const getExportSlug = () =>
    project.meta.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32) || 'buildnow_plan';

  const handleExportDwg = (version: CadExportVersion = 'AC1027') => {
    try {
      const dwg = exportProjectToDwg(project, version);
      const label =
        version === 'AC1032' ? '2018' : version === 'AC1015' ? '2000' : '2013';
      downloadBinaryFile(`${getExportSlug()}_${label}.dwg`, dwg, 'application/acad');
      showToast(`Exported BuildNow PreDCR ${label} DWG (${version}) — 115 official __BN_* layers`);
    } catch (err) {
      showToast(
        err instanceof Error ? `DWG export failed: ${err.message}` : 'DWG export failed.'
      );
    } finally {
      setExportMenuOpen(false);
    }
  };

  const handleExportDxf = (version: CadExportVersion = 'AC1027') => {
    try {
      const dxf = exportProjectToDxf(project, version);
      const label =
        version === 'AC1032' ? '2018' : version === 'AC1015' ? '2000' : '2013';
      downloadTextFile(`${getExportSlug()}_${label}.dxf`, dxf, 'application/dxf');
      showToast(`Exported BuildNow PreDCR ${label} DXF (${version}) — 115 official __BN_* layers`);
    } catch (err) {
      showToast(
        err instanceof Error ? `DXF export failed: ${err.message}` : 'DXF export failed.'
      );
    } finally {
      setExportMenuOpen(false);
    }
  };

  const handleExportCsv = () => {
    const csv = exportLayerScheduleCsv(project);
    downloadTextFile('buildnow_layer_schedule.csv', csv, 'text/csv;charset=utf-8');
    showToast('Exported BuildNow layer schedule CSV');
    setExportMenuOpen(false);
  };

  const handleJumpToLayer = (sheet: SheetId, layer?: BNLayerId) => {
    setActiveSheet(sheet);
    setView('studio');
    if (layer) {
      setActiveLayer(layer);
      setHighlightLayer(layer);
      setTimeout(() => setHighlightLayer(null), 2600);
    }
  };

  const handleToggleLayer = (id: BNLayerId) => {
    setProject((p) => ({
      ...p,
      visibleLayers: {
        ...p.visibleLayers,
        [id]: p.visibleLayers[id] === false ? true : false,
      },
    }));
  };

  const handleSetAllLayers = (visible: boolean) => {
    const map: Record<string, boolean> = {};
    for (const l of BUILDNOW_LAYERS) map[l.id] = visible;
    setProject((p) => ({ ...p, visibleLayers: map }));
  };

  const handleToggleMarked = (id: BNLayerId) => {
    setProject((p) => ({
      ...p,
      markedLayers: { ...p.markedLayers, [id]: !p.markedLayers[id] },
    }));
  };

  const handleAutoMarkPresent = () => {
    const next: Record<string, boolean> = { ...project.markedLayers };
    for (const l of BUILDNOW_LAYERS) {
      if (project.entities.some((e) => e.layer === l.id)) {
        next[l.id] = true;
      }
    }
    setProject((p) => ({ ...p, markedLayers: next }));
    showToast('Confirmed all drafted BuildNow layers');
  };

  const parkingLevelOptions = useMemo(() => {
    const opts: { index: number; label: string }[] = [];
    if (project.site.basementCount > 0) opts.push({ index: -1, label: 'Basement 1' });
    if (project.site.hasStilt || opts.length === 0) opts.push({ index: 0, label: 'Stilt Floor' });
    return opts;
  }, [project.site.basementCount, project.site.hasStilt]);

  const effectiveLevel =
    activeSheet === 'basement_stilt'
      ? parkingLevelOptions.some((o) => o.index === activeLevel)
        ? activeLevel
        : parkingLevelOptions[0].index
      : activeSheet === 'floor_plan'
      ? project.floorLevels.some((f) => f.index === activeLevel)
        ? activeLevel
        : 0
      : undefined;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0c1016] text-[#e6edf3] overflow-hidden">
      {/* Top Bar — 3-zone contract */}
      <header className="no-print h-14 shrink-0 px-5 flex items-center justify-between gap-8 bg-[#12171f] border-b border-[#242e3d]">
        {/* Zone 1: Brand wordmark */}
        <span className="text-base font-bold tracking-tight text-[#e6edf3] whitespace-nowrap shrink-0">
          NagarDraft
        </span>

        {/* Zone 2: Primary navigation */}
        <nav className="flex items-center gap-6 text-xs font-medium overflow-x-auto">
          {[
            { id: 'studio', label: 'Drafting Studio' },
            { id: 'studio_3d', label: '3D View' },
            { id: 'guided_marking', label: 'Guided Marking' },
            { id: 'pre_scrutiny', label: 'Pre-Scrutiny' },
            { id: 'report', label: 'Approval Report' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setView(item.id as AppView)}
              className={`h-14 flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                view === item.id
                  ? 'border-[#2f81f7] text-[#e6edf3]'
                  : 'border-transparent text-[#8b949e] hover:text-[#e6edf3]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Primary action (Export DWG + DXF dropdown) */}
        <div ref={exportMenuRef} className="relative flex items-center shrink-0">
          <button
            onClick={() => handleExportDwg('AC1027')}
            className="flex items-center gap-2 pl-3.5 pr-2.5 py-2 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded-l-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export DWG
          </button>
          <button
            onClick={() => setExportMenuOpen((v) => !v)}
            aria-label="More CAD export formats"
            className="flex items-center justify-center px-2 py-2 bg-[#256ad0] hover:bg-[#3b82f6] text-white rounded-r-md border-l border-white/20 transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {exportMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-60 rounded-md bg-[#161c26] border border-[#2c384a] shadow-2xl py-1 z-50 text-xs">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8b949e]">
                AutoCAD DWG (Binary)
              </div>
              <button
                onClick={() => handleExportDwg('AC1027')}
                className="w-full text-left px-3 py-1.5 text-[#e6edf3] hover:bg-[#232e3f] flex items-center justify-between"
              >
                <span>DWG — AutoCAD 2013–2024</span>
                <span className="text-[10px] font-mono text-[#7ee787]">AC1027</span>
              </button>
              <button
                onClick={() => handleExportDwg('AC1032')}
                className="w-full text-left px-3 py-1.5 text-[#e6edf3] hover:bg-[#232e3f] flex items-center justify-between"
              >
                <span>DWG — AutoCAD 2018–2024</span>
                <span className="text-[10px] font-mono text-[#8b949e]">AC1032</span>
              </button>
              <button
                onClick={() => handleExportDwg('AC1015')}
                className="w-full text-left px-3 py-1.5 text-[#e6edf3] hover:bg-[#232e3f] flex items-center justify-between"
              >
                <span>DWG — AutoCAD 2000</span>
                <span className="text-[10px] font-mono text-[#8b949e]">AC1015</span>
              </button>

              <div className="my-1 border-t border-[#242e3d]" />
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8b949e]">
                AutoCAD DXF (ASCII)
              </div>
              <button
                onClick={() => handleExportDxf('AC1027')}
                className="w-full text-left px-3 py-1.5 text-[#e6edf3] hover:bg-[#232e3f] flex items-center justify-between"
              >
                <span>DXF — AutoCAD 2013–2024</span>
                <span className="text-[10px] font-mono text-[#8b949e]">AC1027</span>
              </button>
              <button
                onClick={() => handleExportDxf('AC1015')}
                className="w-full text-left px-3 py-1.5 text-[#e6edf3] hover:bg-[#232e3f] flex items-center justify-between"
              >
                <span>DXF — AutoCAD 2000</span>
                <span className="text-[10px] font-mono text-[#8b949e]">AC1015</span>
              </button>

              <div className="my-1 border-t border-[#242e3d]" />
              <button
                onClick={handleExportCsv}
                className="w-full text-left px-3 py-1.5 text-[#c9d1d9] hover:bg-[#232e3f]"
              >
                Layer Schedule CSV
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main View Content */}
      {view === 'studio' && (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Sheet Tabs & CAD Tool Strip */}
          <div className="shrink-0 px-3 py-1.5 bg-[#151b24] border-b border-[#242e3d] flex flex-wrap items-center justify-between gap-2">
            {/* BuildNow Sheet Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto">
              {sheets.map((sId) => {
                const sm = SHEET_META[sId];
                const active = activeSheet === sId;
                return (
                  <button
                    key={sId}
                    onClick={() => {
                      setActiveSheet(sId);
                      setSelectedId(null);
                      setHighlightLayer(null);
                    }}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#233044] text-[#e6edf3]'
                        : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-[#1a222f]'
                    }`}
                  >
                    <span className="font-mono text-[#6c7a8d] mr-1">{sm.code}</span>
                    {sm.shortLabel}
                  </button>
                );
              })}

              {/* Sub-level switcher for Floor Plans & Parking */}
              {activeSheet === 'floor_plan' && (
                <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-[#2b3646]">
                  {project.floorLevels.map((lvl) => (
                    <button
                      key={lvl.index}
                      onClick={() => setActiveLevel(lvl.index)}
                      className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap ${
                        effectiveLevel === lvl.index
                          ? 'bg-[#2f81f7] text-white'
                          : 'text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633]'
                      }`}
                    >
                      {lvl.shortName}
                    </button>
                  ))}
                </div>
              )}

              {activeSheet === 'basement_stilt' && (
                <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-[#2b3646]">
                  {parkingLevelOptions.map((opt) => (
                    <button
                      key={opt.index}
                      onClick={() => setActiveLevel(opt.index)}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        effectiveLevel === opt.index
                          ? 'bg-[#2f81f7] text-white'
                          : 'text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {activeSheet === 'building_section' && (
                <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-[#2b3646]">
                  {[
                    { id: 'combined', label: 'All 3' },
                    { id: 'section_aa', label: 'Section A-A' },
                    { id: 'front_elevation', label: 'Front Elev' },
                    { id: 'side_elevation', label: 'Side Elev' },
                  ].map((sv) => (
                    <button
                      key={sv.id}
                      onClick={() => setSectionSubView(sv.id as SectionSubView)}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        sectionSubView === sv.id
                          ? 'bg-[#2f81f7] text-white'
                          : 'text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633]'
                      }`}
                    >
                      {sv.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* CAD Drafting Tools */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setShowUploadModal(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-[#182230] hover:bg-[#223044] border border-[#2f4059] text-[#e6edf3] rounded transition-colors whitespace-nowrap shrink-0 mr-1"
                title="Upload existing site drawing (PNG, JPG, PDF, DXF)"
              >
                <Upload className="w-3.5 h-3.5 text-[#58a6ff]" />
                Upload Site
              </button>

              {/* View Mode Switcher: Arch / BuildNow / Both */}
              <div className="flex items-center gap-0.5 p-0.5 bg-[#0c1016] border border-[#242e3d] rounded mr-1.5">
                {[
                  { id: 'architectural', label: 'Arch' },
                  { id: 'buildnow', label: 'BN' },
                  { id: 'both', label: 'Both' },
                ].map((vm) => (
                  <button
                    key={vm.id}
                    onClick={() => setViewMode(vm.id as CadViewMode)}
                    title={`View Mode: ${vm.label}`}
                    className={`px-2 py-1 text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                      viewMode === vm.id
                        ? 'bg-[#233044] text-[#e6edf3]'
                        : 'text-[#6c7a8d] hover:text-[#e6edf3]'
                    }`}
                  >
                    {vm.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setShowDims((d) => !d)}
                className={`px-1.5 py-1 text-[10px] font-mono rounded transition-colors ${
                  showDims ? 'bg-[#1e2633] text-[#e6edf3]' : 'text-[#6c7a8d] hover:text-[#e6edf3]'
                }`}
                title="Toggle Dimensions"
              >
                Dims
              </button>
              <button
                onClick={() => setShowFixtures((f) => !f)}
                className={`px-1.5 py-1 text-[10px] font-mono rounded transition-colors mr-1 ${
                  showFixtures ? 'bg-[#1e2633] text-[#e6edf3]' : 'text-[#6c7a8d] hover:text-[#e6edf3]'
                }`}
                title="Toggle Furniture & Cars"
              >
                Furn
              </button>
              {[
                { id: 'select', icon: MousePointer2, label: 'Select' },
                { id: 'pan', icon: Hand, label: 'Pan' },
                { id: 'draw_plot', icon: Pentagon, label: 'Plot' },
                { id: 'draw_rect', icon: Square, label: 'Box' },
                { id: 'draw_opening', icon: DoorOpen, label: 'Opening' },
                { id: 'draw_line', icon: Minus, label: 'Line' },
                { id: 'measure', icon: Ruler, label: 'Measure' },
                { id: 'delete', icon: Trash2, label: 'Erase' },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTool === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setActiveTool(t.id as CadTool)}
                    title={t.label}
                    className={`flex items-center gap-1 px-2 py-1.5 text-[11px] rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#2f81f7] text-white'
                        : 'text-[#9aa7b8] hover:text-[#e6edf3] hover:bg-[#1e2633]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">{t.label}</span>
                  </button>
                );
              })}

              {activeTool === 'draw_opening' && (
                <select
                  value={presetCode}
                  onChange={(e) => setPresetCode(e.target.value)}
                  className="ml-1 px-2 py-1 text-[11px] font-mono bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                >
                  {WINDOW_DOOR_PRESETS.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} ({p.width}m)
                    </option>
                  ))}
                </select>
              )}

              <select
                value={snapStep}
                onChange={(e) => setSnapStep(Number(e.target.value))}
                title="Grid Snap Step"
                className="ml-1 px-1.5 py-1 text-[11px] font-mono bg-[#0c1016] border border-[#2b3646] rounded text-[#c9d1d9]"
              >
                <option value={0.25}>0.25m</option>
                <option value={0.5}>0.5m</option>
                <option value={1}>1.0m</option>
              </select>

              <button
                onClick={handleUndo}
                disabled={history.length === 0}
                className="p-1.5 text-[#9aa7b8] hover:text-[#e6edf3] disabled:opacity-30 rounded hover:bg-[#1e2633] ml-1"
                title="Undo"
                aria-label="Undo"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleRedo}
                disabled={future.length === 0}
                className="p-1.5 text-[#9aa7b8] hover:text-[#e6edf3] disabled:opacity-30 rounded hover:bg-[#1e2633]"
                title="Redo"
                aria-label="Redo"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 3-Column CAD Studio Body */}
          <div className="flex-1 flex min-h-0">
            <SiteSetupSidebar
              project={project}
              summary={summary}
              onUpdateSite={handleUpdateSite}
              onUpdateMeta={(patch) =>
                setProject((p) => ({
                  ...p,
                  meta: { ...p.meta, ...patch },
                  updatedAt: new Date().toISOString(),
                }))
              }
              onChangeProjectType={handleChangeProjectType}
              onApplyAutoSetbacks={handleApplyAutoSetbacks}
              onRegeneratePlan={handleRegeneratePlan}
              onLoadPreset={handleLoadPreset}
              onAiPlanReady={handleAiPlanReady}
              onOpenUploadModal={() => setShowUploadModal(true)}
            />

            <CadCanvas
              entities={project.entities}
              sheet={activeSheet}
              levelIndex={effectiveLevel}
              visibleLayers={project.visibleLayers}
              activeTool={activeTool}
              activeLayer={activeLayer}
              activePreset={activePreset}
              selectedId={selectedId}
              highlightLayer={highlightLayer}
              snapStep={snapStep}
              viewMode={viewMode}
              sectionSubView={sectionSubView}
              showDims={showDims}
              showFixtures={showFixtures}
              referenceImageUrl={project.site.referenceImageUrl}
              showReferenceImage={project.site.showReferenceImage}
              plotWidth={project.site.plotWidth}
              plotDepth={project.site.plotDepth}
              onSelect={setSelectedId}
              onAddEntity={handleAddEntity}
              onUpdateEntity={handleUpdateEntity}
              onDeleteEntity={handleDeleteEntity}
              onPlotPolygonCommit={handlePlotPolygonCommit}
            />

            <LayerAndInspectorPanel
              projectType={project.projectType}
              sheet={activeSheet}
              entities={project.entities}
              selectedEntity={selectedEntity}
              visibleLayers={project.visibleLayers}
              activeLayer={activeLayer}
              onToggleLayer={handleToggleLayer}
              onSetAllLayers={handleSetAllLayers}
              onSetActiveLayer={setActiveLayer}
              onUpdateEntity={handleUpdateEntity}
              onDeleteEntity={handleDeleteEntity}
              onDuplicateEntity={handleDuplicateEntity}
            />
          </div>
        </div>
      )}

      {view === 'studio_3d' && (
        <Studio3DView project={project} summary={summary} />
      )}

      {view === 'guided_marking' && (
        <GuidedMarkingView
          project={project}
          onJumpToLayer={handleJumpToLayer}
          onToggleMarked={handleToggleMarked}
          onAutoMarkPresent={handleAutoMarkPresent}
          onGoToScrutiny={() => setView('pre_scrutiny')}
        />
      )}

      {view === 'pre_scrutiny' && (
        <PreScrutinyView
          project={project}
          summary={summary}
          results={validationResults}
          onInspectRule={handleJumpToLayer}
          onGoToReport={() => setView('report')}
        />
      )}

      {view === 'report' && (
        <ApprovalReportView
          project={project}
          summary={summary}
          results={validationResults}
          onExportDwg={() => handleExportDwg('AC1027')}
          onExportDxf={() => handleExportDxf('AC1027')}
          onExportCsv={handleExportCsv}
        />
      )}

      {/* Upload Site Drawing Modal */}
      {showUploadModal && (
        <SiteUploadModal
          onClose={() => setShowUploadModal(false)}
          onImport={handleApplyImportedSite}
        />
      )}

      {/* Subtle Toast Feedback */}
      {toast && (
        <div className="no-print fixed bottom-5 left-1/2 -translate-x-1/2 px-4 py-2 bg-[#1e2633] border border-[#323f52] text-xs font-medium text-[#e6edf3] rounded-md shadow-lg z-50">
          {toast}
        </div>
      )}
    </div>
  );
}
