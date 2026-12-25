import React, { useState } from 'react';
import { Check, Loader2, Plus, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react';
import {
  AreaSummary,
  CadProject,
  PlotEdgeConfig,
  ProjectType,
  RoadSide,
  SiteConfig,
} from '../types/cad';
import {
  getPolygonEdges,
  getRectCorners,
  resolveEdgeConfigs,
  round2,
  sanitizePolygon,
  SQM_TO_SQYD,
} from '../utils/geometry';
import { AiPlanBlueprint } from '../utils/planGenerator';

interface SiteSetupSidebarProps {
  project: CadProject;
  summary: AreaSummary;
  onUpdateSite: (patch: Partial<SiteConfig>, regenerate?: boolean) => void;
  onUpdateMeta: (patch: Partial<CadProject['meta']>) => void;
  onChangeProjectType: (type: ProjectType) => void;
  onApplyAutoSetbacks: () => void;
  onRegeneratePlan: () => void;
  onLoadPreset: (preset: 'residential_stilt' | 'mixed_commercial' | 'open_plot_layout' | 'gated_villa') => void;
  onAiPlanReady: (blueprint: AiPlanBlueprint) => void;
  onOpenUploadModal: () => void;
}

export const SiteSetupSidebar: React.FC<SiteSetupSidebarProps> = ({
  project,
  summary,
  onUpdateSite,
  onUpdateMeta,
  onChangeProjectType,
  onApplyAutoSetbacks,
  onRegeneratePlan,
  onLoadPreset,
  onAiPlanReady,
  onOpenUploadModal,
}) => {
  const [tab, setTab] = useState<'site' | 'ai' | 'project'>('site');
  const [brief, setBrief] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastAiPlan, setLastAiPlan] = useState<AiPlanBlueprint | null>(null);
  const [showVertices, setShowVertices] = useState(false);

  const { site, meta } = project;
  const keepExplicit =
    Array.isArray(site.edgeConfigs) &&
    site.edgeConfigs.length === site.plotPolygon.length;
  const cleanPoly =
    site.plotPolygon.length >= 3
      ? sanitizePolygon(site.plotPolygon, 0.05, !keepExplicit)
      : getRectCorners(0, 0, site.plotWidth, site.plotDepth);
  const plotEdges = getPolygonEdges(cleanPoly);
  const resolvedEdges = resolveEdgeConfigs(cleanPoly, site);

  const updateEdgeConfig = (idx: number, patch: Partial<PlotEdgeConfig>) => {
    const nextEdges = resolvedEdges.map((e, i) => (i === idx ? { ...e, ...patch } : e));
    const nextRoads = {
      ...(site.roadsBySide ?? { north: 0, south: 0, east: 0, west: 0 }),
    };
    const nextSb = { ...site.setbacks };
    const card = plotEdges[idx]?.cardinal;
    if (card) {
      if (patch.roadWidth !== undefined) nextRoads[card] = patch.roadWidth;
      if (patch.setback !== undefined) {
        if (card === site.roadSide) nextSb.front = patch.setback;
        else if (
          (site.roadSide === 'north' && card === 'south') ||
          (site.roadSide === 'south' && card === 'north') ||
          (site.roadSide === 'east' && card === 'west') ||
          (site.roadSide === 'west' && card === 'east')
        ) {
          nextSb.rear = patch.setback;
        } else if (card === 'west') {
          nextSb.left = patch.setback;
        } else {
          nextSb.right = patch.setback;
        }
      }
    }
    onUpdateSite(
      {
        plotPolygon: cleanPoly,
        edgeConfigs: nextEdges,
        roadsBySide: nextRoads,
        setbacks: nextSb,
        builtUpPolygon: undefined,
      },
      true
    );
  };

  const updateVertex = (idx: number, axis: 'x' | 'y', val: number) => {
    const next = cleanPoly.map((p, i) =>
      i === idx ? { ...p, [axis]: round2(val) } : p
    );
    const minX = Math.min(...next.map((p) => p.x));
    const maxX = Math.max(...next.map((p) => p.x));
    const minY = Math.min(...next.map((p) => p.y));
    const maxY = Math.max(...next.map((p) => p.y));
    const normalized = next.map((p) => ({
      x: round2(p.x - minX),
      y: round2(p.y - minY),
    }));
    onUpdateSite(
      {
        plotPolygon: normalized,
        plotWidth: Math.max(5, round2(maxX - minX)),
        plotDepth: Math.max(5, round2(maxY - minY)),
        edgeConfigs: resolvedEdges,
        builtUpPolygon: undefined,
      },
      true
    );
  };

  const handleAddVertex = () => {
    // Split longest edge at its midpoint to add an inclined edge or chamfer corner
    let longestIdx = 0;
    plotEdges.forEach((e, i) => {
      if (e.length > (plotEdges[longestIdx]?.length ?? 0)) longestIdx = i;
    });
    const edge = plotEdges[longestIdx];
    const nextPoly = [
      ...cleanPoly.slice(0, longestIdx + 1),
      { x: round2(edge.mid.x), y: round2(edge.mid.y) },
      ...cleanPoly.slice(longestIdx + 1),
    ];
    const srcCfg = resolvedEdges[longestIdx] ?? { roadWidth: 0, setback: 1.5 };
    const nextCfgs = [
      ...resolvedEdges.slice(0, longestIdx + 1),
      { ...srcCfg },
      ...resolvedEdges.slice(longestIdx + 1),
    ];
    onUpdateSite(
      { plotPolygon: nextPoly, edgeConfigs: nextCfgs, builtUpPolygon: undefined },
      true
    );
    setShowVertices(true);
  };

  const handleDeleteVertex = (idx: number) => {
    if (cleanPoly.length <= 3) return;
    const nextPoly = cleanPoly.filter((_, i) => i !== idx);
    const nextCfgs = resolvedEdges.filter((_, i) => i !== idx);
    onUpdateSite(
      { plotPolygon: nextPoly, edgeConfigs: nextCfgs, builtUpPolygon: undefined },
      true
    );
  };

  const handleGenerateAi = async () => {
    setIsGenerating(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/generate-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectType: project.projectType,
          site: project.site,
          meta: project.meta,
          brief,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || 'Failed to generate building plan.');
      }
      if (!data?.plan) {
        throw new Error('Server returned an empty plan.');
      }
      setLastAiPlan(data.plan);
      onAiPlanReady(data.plan);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach AI plan service.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <aside className="w-[290px] shrink-0 h-full bg-[#12171f] border-r border-[#242e3d] flex flex-col">
      {/* Sub-navigation */}
      <div className="p-2 border-b border-[#242e3d]">
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0c1016] rounded-md">
          {[
            { id: 'site', label: 'Site' },
            { id: 'ai', label: 'AI Plan' },
            { id: 'project', label: 'Details' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as 'site' | 'ai' | 'project')}
              className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#1e2633] text-[#e6edf3]'
                  : 'text-[#8b949e] hover:text-[#e6edf3]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {tab === 'site' && (
          <>
            {/* Upload Existing Site Drawing */}
            <div className="space-y-2">
              <button
                onClick={onOpenUploadModal}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium bg-[#182230] hover:bg-[#223044] border border-[#2f4059] text-[#e6edf3] rounded transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#58a6ff]" />
                Upload Site Drawing (Img / PDF / DXF)
              </button>

              {site.referenceImageUrl && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0f141c] border border-[#242e3d] rounded text-[11px]">
                  <label className="flex items-center gap-1.5 text-[#c9d1d9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(site.showReferenceImage)}
                      onChange={(e) => onUpdateSite({ showReferenceImage: e.target.checked })}
                      className="accent-[#2f81f7]"
                    />
                    Show Uploaded Trace
                  </label>
                  <button
                    onClick={() =>
                      onUpdateSite({ referenceImageUrl: undefined, showReferenceImage: false })
                    }
                    className="text-[10px] text-[#8b949e] hover:text-red-300"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            {/* Project Type */}
            <div className="pt-3 border-t border-[#242e3d]">
              <label className="block text-[11px] font-medium text-[#9aa7b8] mb-1.5">
                Permission Type
              </label>
              <select
                value={project.projectType}
                onChange={(e) => onChangeProjectType(e.target.value as ProjectType)}
                className="w-full px-2.5 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
              >
                <option value="building_permission">Building Permission</option>
                <option value="layout_permission">Layout Permission (Open Plots)</option>
                <option value="gated_community">Gated Community / Villa</option>
              </select>
            </div>

            {/* Plot Geometry */}
            <div className="pt-3 border-t border-[#242e3d] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#e6edf3]">Plot & Roads</span>
                <span className="text-[11px] font-mono tabular-nums text-[#8b949e]">
                  {round2(summary.rawPlotAreaSqm * SQM_TO_SQYD)} sq.yd
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Width (m)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="5"
                    value={site.plotWidth}
                    onChange={(e) =>
                      onUpdateSite({ plotWidth: Math.max(5, Number(e.target.value)) })
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Depth (m)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="5"
                    value={site.plotDepth}
                    onChange={(e) =>
                      onUpdateSite({ plotDepth: Math.max(5, Number(e.target.value)) })
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Road Side</label>
                  <select
                    value={site.roadSide}
                    onChange={(e) => onUpdateSite({ roadSide: e.target.value as RoadSide })}
                    className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  >
                    <option value="south">South</option>
                    <option value="north">North</option>
                    <option value="east">East</option>
                    <option value="west">West</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Road Width (m)</label>
                  <input
                    type="number"
                    step="1"
                    min="6"
                    value={site.roadWidth}
                    onChange={(e) =>
                      onUpdateSite({ roadWidth: Math.max(6, Number(e.target.value)) })
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Widening (m)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={site.roadWideningDepth}
                    onChange={(e) =>
                      onUpdateSite({ roadWideningDepth: Math.max(0, Number(e.target.value)) })
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#8b949e] mb-1">Corner Road</label>
                  <select
                    value={site.secondaryRoadSide}
                    onChange={(e) =>
                      onUpdateSite({
                        secondaryRoadSide: e.target.value as RoadSide | 'none',
                        secondaryRoadWidth:
                          e.target.value === 'none' ? 0 : Math.max(9, site.secondaryRoadWidth || 9),
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  >
                    <option value="none">None</option>
                    <option value="east">East</option>
                    <option value="west">West</option>
                    <option value="north">North</option>
                    <option value="south">South</option>
                  </select>
                </div>
              </div>

              {site.roadsBySide && (
                <div className="pt-1.5 space-y-1.5">
                  <span className="block text-[10px] font-medium text-[#9aa7b8]">
                    Multi-Road Widths (m, 0 = Plot)
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['north', 'south', 'east', 'west'] as const).map((dir) => (
                      <div key={dir}>
                        <label className="block text-[10px] text-[#6c7a8d] capitalize mb-0.5">
                          {dir.charAt(0).toUpperCase()}
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={site.roadsBySide?.[dir] ?? 0}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            const nextRoads = {
                              ...(site.roadsBySide ?? { north: 0, south: 0, east: 0, west: 0 }),
                              [dir]: val,
                            };
                            onUpdateSite({
                              roadsBySide: nextRoads,
                              abuttingPlots: {
                                ...site.abuttingPlots,
                                [dir]:
                                  val > 0
                                    ? `${val}m Wide Road`
                                    : `Abutting Plot (${dir.charAt(0).toUpperCase() + dir.slice(1)})`,
                              },
                            });
                          }}
                          className="w-full px-1.5 py-1 text-[11px] font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Per-Edge Inclined Roads & Perpendicular Setbacks */}
            <div className="pt-3 border-t border-[#242e3d] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#e6edf3]">
                  Plot Edges ({plotEdges.length})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowVertices((v) => !v)}
                    className="text-[10px] text-[#58a6ff] hover:text-[#79c0ff] font-medium whitespace-nowrap"
                  >
                    {showVertices ? 'Hide Vertices' : 'Edit Vertices'}
                  </button>
                  <button
                    onClick={handleAddVertex}
                    title="Split longest edge to create chamfer / slanted side"
                    className="flex items-center gap-0.5 text-[10px] text-[#9aa7b8] hover:text-[#e6edf3] whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    Edge
                  </button>
                </div>
              </div>

              <div className="border border-[#242e3d] rounded overflow-hidden">
                <div className="grid grid-cols-12 gap-1 px-2 py-1 bg-[#151b24] text-[9px] text-[#8b949e] border-b border-[#242e3d]">
                  <span className="col-span-4">Edge</span>
                  <span className="col-span-4">Road (m)</span>
                  <span className="col-span-4">SB (m)</span>
                </div>
                {plotEdges.map((edge, idx) => {
                  const cfg = resolvedEdges[idx] ?? { roadWidth: 0, setback: 1.5 };
                  return (
                    <div
                      key={`ed_${idx}`}
                      className="grid grid-cols-12 gap-1 items-center px-2 py-1 border-b border-[#1c2430] last:border-b-0 bg-[#0f141c]"
                    >
                      <div className="col-span-4 text-[10px] font-mono leading-tight">
                        <span className="text-[#e6edf3]">E{idx + 1}</span>
                        <span className="ml-1 text-[#6c7a8d]">{edge.length.toFixed(0)}m</span>
                        {edge.isInclined && (
                          <div className="text-[9px] text-[#fbbf24]">
                            {edge.readableAngleDeg.toFixed(0)}°
                          </div>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={cfg.roadWidth}
                        onChange={(e) =>
                          updateEdgeConfig(idx, {
                            roadWidth: Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="col-span-4 w-full px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                      <input
                        type="number"
                        step="0.25"
                        min="0"
                        value={cfg.setback}
                        onChange={(e) =>
                          updateEdgeConfig(idx, {
                            setback: Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="col-span-4 w-full px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                    </div>
                  );
                })}
              </div>

              {showVertices && (
                <div className="border border-[#242e3d] rounded overflow-hidden bg-[#0c1016]">
                  <div className="grid grid-cols-12 gap-1 px-2 py-1 bg-[#151b24] text-[9px] text-[#8b949e] border-b border-[#242e3d]">
                    <span className="col-span-3">Pt</span>
                    <span className="col-span-4">X (m)</span>
                    <span className="col-span-4">Y (m)</span>
                    <span className="col-span-1" />
                  </div>
                  {cleanPoly.map((pt, idx) => (
                    <div
                      key={`vx_${idx}`}
                      className="grid grid-cols-12 gap-1 items-center px-2 py-1 border-b border-[#1c2430] last:border-b-0"
                    >
                      <span className="col-span-3 text-[10px] font-mono text-[#9aa7b8]">V{idx + 1}</span>
                      <input
                        type="number"
                        step="0.5"
                        value={pt.x}
                        onChange={(e) => updateVertex(idx, 'x', Number(e.target.value))}
                        className="col-span-4 w-full px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#0f141c] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={pt.y}
                        onChange={(e) => updateVertex(idx, 'y', Number(e.target.value))}
                        className="col-span-4 w-full px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#0f141c] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                      <button
                        onClick={() => handleDeleteVertex(idx)}
                        disabled={cleanPoly.length <= 3}
                        className="col-span-1 text-[#6c7a8d] hover:text-red-400 disabled:opacity-20"
                        title="Delete vertex"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Setbacks */}
            <div className="pt-3 border-t border-[#242e3d] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#e6edf3]">Setbacks (m)</span>
                <button
                  onClick={onApplyAutoSetbacks}
                  className="text-[11px] text-[#2f81f7] hover:text-[#58a6ff] font-medium whitespace-nowrap"
                >
                  Apply G.O.168
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['front', 'rear', 'left', 'right'] as const).map((side) => (
                  <div key={side}>
                    <label className="flex justify-between text-[11px] text-[#8b949e] mb-1 capitalize">
                      <span>{side}</span>
                      <span className="font-mono text-[10px]">
                        req {summary.requiredSetbacks[side].toFixed(1)}
                      </span>
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={site.setbacks[side]}
                      onChange={(e) =>
                        onUpdateSite({
                          setbacks: {
                            ...site.setbacks,
                            [side]: Math.max(0, Number(e.target.value)),
                          },
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Building Floors & Parking */}
            {project.projectType !== 'layout_permission' && (
              <div className="pt-3 border-t border-[#242e3d] space-y-2.5">
                <span className="block text-xs font-semibold text-[#e6edf3]">Floors & Parking</span>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#8b949e] mb-1">Building Use</label>
                    <select
                      value={site.buildingUse}
                      onChange={(e) =>
                        onUpdateSite({
                          buildingUse: e.target.value as SiteConfig['buildingUse'],
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                    >
                      <option value="residential">Residential</option>
                      <option value="commercial">Commercial</option>
                      <option value="mixed">Mixed (C+R)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8b949e] mb-1">Floors Above</label>
                    <input
                      type="number"
                      min="1"
                      max="8"
                      value={site.floorsAbove}
                      onChange={(e) =>
                        onUpdateSite({
                          floorsAbove: Math.max(1, Math.min(8, Number(e.target.value))),
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-xs text-[#c9d1d9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={site.hasStilt}
                      onChange={(e) => onUpdateSite({ hasStilt: e.target.checked })}
                      className="accent-[#2f81f7]"
                    />
                    Stilt Floor
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#c9d1d9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={site.basementCount > 0}
                      onChange={(e) =>
                        onUpdateSite({ basementCount: e.target.checked ? 1 : 0 })
                      }
                      className="accent-[#2f81f7]"
                    />
                    Basement
                  </label>
                </div>
              </div>
            )}

            <button
              onClick={onRegeneratePlan}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Rebuild All Sheets from Site
            </button>

            {/* Quick Summary */}
            <div className="pt-3 border-t border-[#242e3d] space-y-1.5 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[#8b949e]">Net Plot Area</span>
                <span className="font-mono tabular-nums text-[#e6edf3]">
                  {summary.netPlotAreaSqm.toFixed(1)} m²
                </span>
              </div>
              {project.projectType !== 'layout_permission' ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Total BUA</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {summary.totalBuaSqm.toFixed(1)} m²
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Height (excl. stilt)</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {summary.buildingHeightExclStilt.toFixed(1)} m
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Coverage / FAR</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {summary.groundCoveragePct.toFixed(0)}% · {summary.achievedFar.toFixed(2)}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Sub-Plots</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {summary.subPlotCount} plots
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Open Space</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {summary.openSpacePct.toFixed(1)}%
                    </span>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {tab === 'ai' && (
          <div className="space-y-3.5">
            <div>
              <h3 className="text-xs font-semibold text-[#e6edf3]">AI Building Plan Preparation</h3>
              <p className="text-[11px] text-[#8b949e] mt-1 leading-relaxed">
                Uses your drawn or uploaded plot, road widths, and project type ({project.projectType.replace('_', ' ')}) to generate compliant BuildNow floor plans, setbacks, parking, and layout zoning across all sheets.
              </p>
              <button
                onClick={onOpenUploadModal}
                className="mt-2.5 w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-medium bg-[#171e28] hover:bg-[#223044] border border-[#2b3646] text-[#c9d1d9] rounded transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#58a6ff]" />
                Import Site Sketch / DXF First
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-[#9aa7b8] mb-1">Architectural Brief</label>
              <textarea
                rows={3}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder="e.g., Twin 2BHK apartment per floor, central lift + dog-legged staircase, East-facing Vastu, modern cantilever balconies, stilt + cellar parking..."
                className="w-full px-2.5 py-2 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] placeholder-[#526071] focus:outline-none focus:border-[#2f81f7] resize-none"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {[
                  { label: '3BHK Vastu', text: 'Single spacious 3BHK per floor, SE kitchen, SW master bed with attached bath, NE living + pooja, stilt parking, modern cantilever facade.' },
                  { label: 'Twin 2BHK Apt', text: 'Symmetrical twin 2BHK apartments per floor with central lift and dog-legged staircase, front balconies, stilt + basement parking.' },
                  { label: 'Mixed Clinic+Res', text: 'Ground floor commercial clinic/consultation/retail bays with reception, upper floors residential 2BHK, cellar parking.' },
                ].map((chip) => (
                  <button
                    key={chip.label}
                    onClick={() => setBrief(chip.text)}
                    className="px-2 py-1 text-[10px] bg-[#171e28] hover:bg-[#232d3d] text-[#9aa7b8] hover:text-[#e6edf3] rounded transition-colors"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={handleGenerateAi}
              disabled={isGenerating}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] disabled:opacity-60 text-white rounded transition-colors"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Preparing Working Drawing…
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Plan with AI
                </>
              )}
            </button>

            {aiError && (
              <div className="p-2.5 bg-[#2a181b] border border-red-500/40 rounded text-[11px] text-red-300 leading-relaxed">
                {aiError}
              </div>
            )}

            {lastAiPlan && (
              <div className="pt-3 border-t border-[#242e3d] space-y-2.5 text-[11px]">
                <div className="flex items-start gap-2 text-emerald-400">
                  <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-medium text-[#e6edf3]">{lastAiPlan.planTitle}</p>
                    {lastAiPlan.typology && (
                      <p className="text-[10px] font-mono text-[#6c7a8d]">
                        {lastAiPlan.typology.replace(/_/g, ' ')} · {lastAiPlan.elevationStyle?.replace(/_/g, ' ')}
                      </p>
                    )}
                  </div>
                </div>
                <p className="text-[#9aa7b8] leading-relaxed">{lastAiPlan.architecturalSummary}</p>
                {lastAiPlan.roomProgram && lastAiPlan.roomProgram.length > 0 && (
                  <div className="border border-[#242e3d] rounded overflow-hidden">
                    {lastAiPlan.roomProgram.slice(0, 8).map((rm, idx) => (
                      <div
                        key={idx}
                        className="px-2 py-1 flex items-center justify-between text-[10px] border-b border-[#1c2430] last:border-b-0 bg-[#0f141c]"
                      >
                        <span className="text-[#e6edf3]">{rm.name}</span>
                        <span className="font-mono text-[#6c7a8d]">{rm.vastuZone} · {rm.minAreaSqm}m²</span>
                      </div>
                    ))}
                  </div>
                )}
                {lastAiPlan.vastuNotes && (
                  <p className="text-[#8b949e] leading-relaxed">
                    <span className="text-[#c9d1d9] font-medium">Vastu: </span>
                    {lastAiPlan.vastuNotes}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-[#242e3d] space-y-1.5">
              <span className="block text-[11px] font-medium text-[#9aa7b8] mb-1.5">
                Quick Templates
              </span>
              {[
                { id: 'residential_stilt', label: 'Residential Stilt + G+3 (330 m²)' },
                { id: 'mixed_commercial', label: 'Mixed Commercial + Res Corner' },
                { id: 'open_plot_layout', label: 'Open Plot Layout (4,800 m²)' },
                { id: 'gated_villa', label: 'Gated Villa Community (5,525 m²)' },
              ].map((tpl) => (
                <button
                  key={tpl.id}
                  onClick={() =>
                    onLoadPreset(
                      tpl.id as
                        | 'residential_stilt'
                        | 'mixed_commercial'
                        | 'open_plot_layout'
                        | 'gated_villa'
                    )
                  }
                  className="w-full text-left px-2.5 py-2 text-xs text-[#c9d1d9] bg-[#171e28] hover:bg-[#1e2633] rounded transition-colors"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'project' && (
          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">Project Title</label>
              <input
                type="text"
                value={meta.projectName}
                onChange={(e) => onUpdateMeta({ projectName: e.target.value })}
                className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">Applicant / Owner</label>
              <input
                type="text"
                value={meta.ownerName}
                onChange={(e) => onUpdateMeta({ ownerName: e.target.value })}
                className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#8b949e] mb-1">Authority</label>
                <select
                  value={meta.authority}
                  onChange={(e) =>
                    onUpdateMeta({
                      authority: e.target.value as CadProject['meta']['authority'],
                    })
                  }
                  className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                >
                  <option value="GHMC">GHMC</option>
                  <option value="HMDA">HMDA</option>
                  <option value="DTCP">DTCP</option>
                  <option value="ULB">ULB / Mun.</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#8b949e] mb-1">Survey No.</label>
                <input
                  type="text"
                  value={meta.surveyNo}
                  onChange={(e) => onUpdateMeta({ surveyNo: e.target.value })}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#8b949e] mb-1">Village</label>
                <input
                  type="text"
                  value={meta.village}
                  onChange={(e) => onUpdateMeta({ village: e.target.value })}
                  className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8b949e] mb-1">Mandal</label>
                <input
                  type="text"
                  value={meta.mandal}
                  onChange={(e) => onUpdateMeta({ mandal: e.target.value })}
                  className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">LTP / Architect Name</label>
              <input
                type="text"
                value={meta.ltpName}
                onChange={(e) => onUpdateMeta({ ltpName: e.target.value })}
                className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8b949e] mb-1">LTP License No.</label>
              <input
                type="text"
                value={meta.ltpLicenseNo}
                onChange={(e) => onUpdateMeta({ ltpLicenseNo: e.target.value })}
                className="w-full px-2 py-1.5 text-xs font-mono bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
              />
            </div>

            <div className="pt-3 border-t border-[#242e3d] space-y-2">
              <span className="block text-xs font-semibold text-[#e6edf3]">Abutting Plots</span>
              {(['north', 'south', 'east', 'west'] as const).map((dir) => (
                <div key={dir}>
                  <label className="block text-[10px] text-[#8b949e] mb-0.5 capitalize">{dir}</label>
                  <input
                    type="text"
                    value={site.abuttingPlots[dir]}
                    onChange={(e) =>
                      onUpdateSite({
                        abuttingPlots: { ...site.abuttingPlots, [dir]: e.target.value },
                      })
                    }
                    className="w-full px-2 py-1 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
