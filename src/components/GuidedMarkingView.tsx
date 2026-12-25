import React from 'react';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import { BUILDNOW_LAYERS, SHEET_META } from '../data/layers';
import { BNLayerId, CadProject, SheetId } from '../types/cad';

interface GuidedMarkingViewProps {
  project: CadProject;
  onJumpToLayer: (sheet: SheetId, layer: BNLayerId) => void;
  onToggleMarked: (layerId: BNLayerId) => void;
  onAutoMarkPresent: () => void;
  onGoToScrutiny: () => void;
}

export const GuidedMarkingView: React.FC<GuidedMarkingViewProps> = ({
  project,
  onJumpToLayer,
  onToggleMarked,
  onAutoMarkPresent,
  onGoToScrutiny,
}) => {
  const applicableLayers = BUILDNOW_LAYERS.filter((l) =>
    l.projectTypes.includes(project.projectType)
  );

  const groups = Array.from(new Set(applicableLayers.map((l) => l.group)));

  const totalCount = applicableLayers.length;
  const presentOrMarkedCount = applicableLayers.filter((l) => {
    const entityCount = project.entities.filter((e) => e.layer === l.id).length;
    return entityCount > 0 || project.markedLayers[l.id];
  }).length;
  const pct = totalCount > 0 ? Math.round((presentOrMarkedCount / totalCount) * 100) : 0;

  return (
    <div className="flex-1 overflow-y-auto bg-[#0c1016]">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#242e3d]">
          <div>
            <p className="text-xs text-[#8b949e]">
              BuildNow Step 2 · Guided Marking Workflow
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#e6edf3] mt-1">
              Entity & Layer Verification
            </h1>
            <p className="text-sm text-[#9aa7b8] mt-1.5 max-w-2xl">
              Review every required BuildNow CAD layer across your drawing sheets before running pre-scrutiny validation or exporting the DXF file.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={onAutoMarkPresent}
              className="px-4 py-2 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded-md transition-colors whitespace-nowrap"
            >
              Confirm All Present
            </button>
            <button
              onClick={onGoToScrutiny}
              className="px-4 py-2 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5"
            >
              Run Pre-Scrutiny
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Progress Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#c9d1d9] font-medium">
              Marking Readiness
            </span>
            <span className="font-mono tabular-nums text-[#e6edf3]">
              {presentOrMarkedCount} / {totalCount} layers ready ({pct}%)
            </span>
          </div>
          <div className="w-full h-2 bg-[#171e28] rounded overflow-hidden">
            <div
              className="h-full bg-[#2f81f7] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Grouped Checklist Tables */}
        <div className="space-y-8">
          {groups.map((group, gIdx) => {
            const groupLayers = applicableLayers.filter((l) => l.group === group);
            return (
              <section key={group} className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold text-[#e6edf3]">
                    {gIdx + 1}. {group}
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-[#6c7a8d]">
                    {groupLayers.filter((l) => project.entities.some((e) => e.layer === l.id)).length} / {groupLayers.length} drafted
                  </span>
                </div>

                <div className="border border-[#242e3d] rounded-md overflow-hidden bg-[#12171f]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#242e3d] text-[#8b949e] bg-[#161c26]">
                        <th className="py-2.5 px-4 font-medium w-10">Done</th>
                        <th className="py-2.5 px-4 font-medium">Layer Name</th>
                        <th className="py-2.5 px-4 font-medium hidden sm:table-cell">Purpose</th>
                        <th className="py-2.5 px-4 font-medium text-right">Entities</th>
                        <th className="py-2.5 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1c2430]">
                      {groupLayers.map((layer) => {
                        const count = project.entities.filter((e) => e.layer === layer.id).length;
                        const isReady = count > 0 || Boolean(project.markedLayers[layer.id]);
                        const primarySheet = layer.sheets[0];

                        return (
                          <tr
                            key={layer.id}
                            className="hover:bg-[#171e28] transition-colors"
                          >
                            <td className="py-2.5 px-4">
                              <button
                                onClick={() => onToggleMarked(layer.id)}
                                className="text-[#8b949e] hover:text-[#e6edf3]"
                                aria-label={`Toggle ${layer.name} marked`}
                              >
                                {isReady ? (
                                  <CheckCircle2 className="w-4 h-4 text-[#22c55e]" />
                                ) : (
                                  <Circle className="w-4 h-4 text-[#475569]" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2">
                                <span
                                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                                  style={{ backgroundColor: layer.color }}
                                />
                                <span className="font-mono text-[#e6edf3]">{layer.name}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-[#9aa7b8] hidden sm:table-cell">
                              {layer.description}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#c9d1d9]">
                              {count}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                onClick={() => onJumpToLayer(primarySheet, layer.id)}
                                className="text-[#2f81f7] hover:text-[#58a6ff] font-medium whitespace-nowrap"
                              >
                                Inspect ({SHEET_META[primarySheet].shortLabel})
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
