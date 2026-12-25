import React, { useState } from 'react';
import { Copy, Eye, EyeOff, Trash2 } from 'lucide-react';
import { BUILDNOW_LAYERS, getLayersForSheet } from '../data/layers';
import {
  BNLayerId,
  CadEntity,
  ProjectType,
  SheetId,
} from '../types/cad';
import { entityArea, round2, SQM_TO_SQFT, SQM_TO_SQYD } from '../utils/geometry';

interface LayerAndInspectorPanelProps {
  projectType: ProjectType;
  sheet: SheetId;
  entities: CadEntity[];
  selectedEntity: CadEntity | null;
  visibleLayers: Record<string, boolean>;
  activeLayer: BNLayerId;
  onToggleLayer: (id: BNLayerId) => void;
  onSetAllLayers: (visible: boolean) => void;
  onSetActiveLayer: (id: BNLayerId) => void;
  onUpdateEntity: (id: string, patch: Partial<CadEntity>) => void;
  onDeleteEntity: (id: string) => void;
  onDuplicateEntity: (entity: CadEntity) => void;
}

export const LayerAndInspectorPanel: React.FC<LayerAndInspectorPanelProps> = ({
  projectType,
  sheet,
  entities,
  selectedEntity,
  visibleLayers,
  activeLayer,
  onToggleLayer,
  onSetAllLayers,
  onSetActiveLayer,
  onUpdateEntity,
  onDeleteEntity,
  onDuplicateEntity,
}) => {
  const [tab, setTab] = useState<'layers' | 'inspector'>('layers');
  const [showAllGroups, setShowAllGroups] = useState(false);

  const displayedLayers = showAllGroups
    ? BUILDNOW_LAYERS.filter((l) => l.projectTypes.includes(projectType))
    : getLayersForSheet(sheet, projectType);

  const effectiveTab = selectedEntity && tab === 'inspector' ? 'inspector' : tab;

  return (
    <aside className="w-[280px] shrink-0 h-full bg-[#12171f] border-l border-[#242e3d] flex flex-col">
      {/* Segmented Tabs */}
      <div className="p-2 border-b border-[#242e3d]">
        <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0c1016] rounded-md">
          <button
            onClick={() => setTab('layers')}
            className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              effectiveTab === 'layers'
                ? 'bg-[#1e2633] text-[#e6edf3]'
                : 'text-[#8b949e] hover:text-[#e6edf3]'
            }`}
          >
            Layers ({displayedLayers.length})
          </button>
          <button
            onClick={() => setTab('inspector')}
            className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              effectiveTab === 'inspector'
                ? 'bg-[#1e2633] text-[#e6edf3]'
                : 'text-[#8b949e] hover:text-[#e6edf3]'
            }`}
          >
            Inspector
          </button>
        </div>
      </div>

      {effectiveTab === 'layers' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 flex items-center justify-between text-[11px] text-[#9aa7b8] border-b border-[#242e3d]">
            <button
              onClick={() => setShowAllGroups((v) => !v)}
              className="hover:text-[#e6edf3] underline underline-offset-2"
            >
              {showAllGroups ? 'Current Sheet' : 'All BN Layers'}
            </button>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onSetAllLayers(true)}
                className="hover:text-[#e6edf3]"
              >
                Show All
              </button>
              <span aria-hidden="true">·</span>
              <button
                onClick={() => onSetAllLayers(false)}
                className="hover:text-[#e6edf3]"
              >
                Hide
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#1a222e]">
            {displayedLayers.map((layer) => {
              const count = entities.filter((e) => e.layer === layer.id).length;
              const isVisible = visibleLayers[layer.id] !== false;
              const isActive = activeLayer === layer.id;

              return (
                <div
                  key={layer.id}
                  onClick={() => onSetActiveLayer(layer.id)}
                  className={`px-3 py-2.5 flex items-start gap-2.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[#1c2635]'
                      : 'hover:bg-[#171e28]'
                  }`}
                >
                  <span
                    className="mt-1 w-3 h-3 rounded-[2px] shrink-0 border border-white/20"
                    style={{ backgroundColor: layer.color }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-mono truncate ${
                          isActive ? 'text-[#e6edf3] font-semibold' : 'text-[#c9d1d9]'
                        }`}
                      >
                        {layer.name}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[#6c7a8d] shrink-0">
                        {count}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6c7a8d] truncate mt-0.5">
                      ACI {layer.aci} · {layer.lineType}
                    </p>
                  </div>
                  <button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onToggleLayer(layer.id);
                    }}
                    className="mt-0.5 p-1 text-[#8b949e] hover:text-[#e6edf3] shrink-0"
                    title={isVisible ? 'Hide Layer' : 'Show Layer'}
                    aria-label={isVisible ? `Hide ${layer.name}` : `Show ${layer.name}`}
                  >
                    {isVisible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 opacity-45" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3.5">
          {!selectedEntity ? (
            <div className="py-10 text-center">
              <p className="text-xs font-medium text-[#c9d1d9]">No Entity Selected</p>
              <p className="text-[11px] text-[#6c7a8d] mt-1 leading-relaxed">
                Click any room, setback, BUA outline, parking bay, door, or window on the canvas to edit its CAD properties.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div>
                <label className="block text-[11px] text-[#9aa7b8] mb-1">Entity Label</label>
                <input
                  type="text"
                  value={selectedEntity.label}
                  onChange={(e) => onUpdateEntity(selectedEntity.id, { label: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#9aa7b8] mb-1">BuildNow CAD Layer</label>
                <select
                  value={selectedEntity.layer}
                  onChange={(e) =>
                    onUpdateEntity(selectedEntity.id, { layer: e.target.value as BNLayerId })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                >
                  {BUILDNOW_LAYERS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#9aa7b8] mb-1">X (m)</label>
                  <input
                    type="number"
                    step="0.25"
                    value={selectedEntity.x}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { x: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9aa7b8] mb-1">Y (m)</label>
                  <input
                    type="number"
                    step="0.25"
                    value={selectedEntity.y}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, { y: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                  />
                </div>
              </div>

              {selectedEntity.width !== undefined && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#9aa7b8] mb-1">Width (m)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.2"
                      value={selectedEntity.width}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          width: Math.max(0.2, Number(e.target.value)),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9aa7b8] mb-1">Depth / Ht (m)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.2"
                      value={selectedEntity.height ?? 0}
                      onChange={(e) =>
                        onUpdateEntity(selectedEntity.id, {
                          height: Math.max(0.2, Number(e.target.value)),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                    />
                  </div>
                </div>
              )}

              {(selectedEntity.kind === 'door' ||
                selectedEntity.kind === 'window' ||
                selectedEntity.kind === 'north_arrow') && (
                <div>
                  <label className="block text-[11px] text-[#9aa7b8] mb-1">Rotation (deg)</label>
                  <input
                    type="number"
                    step="15"
                    value={selectedEntity.rotation ?? 0}
                    onChange={(e) =>
                      onUpdateEntity(selectedEntity.id, {
                        rotation: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] focus:outline-none focus:border-[#2f81f7]"
                  />
                </div>
              )}

              {entityArea(selectedEntity) > 0 && (
                <div className="pt-3 border-t border-[#242e3d] space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Area (Sq.m)</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {round2(entityArea(selectedEntity)).toFixed(2)} m²
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Area (Sq.yd)</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {round2(entityArea(selectedEntity) * SQM_TO_SQYD).toFixed(2)} sq.yd
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8b949e]">Area (Sq.ft)</span>
                    <span className="font-mono tabular-nums text-[#e6edf3]">
                      {round2(entityArea(selectedEntity) * SQM_TO_SQFT).toFixed(1)} sq.ft
                    </span>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-[#242e3d] grid grid-cols-2 gap-2">
                <button
                  onClick={() => onDuplicateEntity(selectedEntity)}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-[#1e2633] hover:bg-[#273244] text-[#e6edf3] rounded transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Duplicate
                </button>
                <button
                  onClick={() => onDeleteEntity(selectedEntity.id)}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-[#2a181b] hover:bg-[#3c2024] text-red-400 rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
