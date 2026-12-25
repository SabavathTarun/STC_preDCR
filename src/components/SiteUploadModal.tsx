import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileCode2,
  FileText,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { PlotEdgeConfig, Point2D, RoadSide } from '../types/cad';
import { AnalyzedSiteResult, parseSiteDxf } from '../utils/dxfImporter';
import {
  computeCornerSplayPolygon,
  computeOutwardStripPolygon,
  computePerpendicularOffsetPolygon,
  getPolygonEdges,
  polygonArea,
  round2,
  sanitizePolygon,
  SQM_TO_SQYD,
} from '../utils/geometry';

interface SiteUploadModalProps {
  onClose: () => void;
  onImport: (
    result: AnalyzedSiteResult,
    opts: {
      referenceImageUrl?: string;
      keepUnderlay: boolean;
      generateAi: boolean;
      brief: string;
    }
  ) => void;
}

const ACCEPTED_EXT = '.png,.jpg,.jpeg,.webp,.pdf,.dxf';

function normalizePolygonSet(
  rawPlot: Point2D[] | undefined,
  rawBua: Point2D[] | undefined,
  fallbackW: number,
  fallbackD: number
): {
  plotPolygon: Point2D[];
  builtUpPolygon?: Point2D[];
  plotWidth: number;
  plotDepth: number;
} {
  const validPlot =
    Array.isArray(rawPlot) && rawPlot.length >= 3
      ? rawPlot.filter(
          (p) =>
            typeof p?.x === 'number' &&
            typeof p?.y === 'number' &&
            Number.isFinite(p.x) &&
            Number.isFinite(p.y)
        )
      : [];

  if (validPlot.length < 3) {
    const w = Math.max(5, round2(fallbackW || 20));
    const d = Math.max(5, round2(fallbackD || 15));
    return {
      plotPolygon: [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: d },
        { x: 0, y: d },
      ],
      builtUpPolygon: undefined,
      plotWidth: w,
      plotDepth: d,
    };
  }

  const minX = Math.min(...validPlot.map((p) => p.x));
  const minY = Math.min(...validPlot.map((p) => p.y));
  const maxX = Math.max(...validPlot.map((p) => p.x));
  const maxY = Math.max(...validPlot.map((p) => p.y));

  // Sanitize: drop closing duplicates, collinear noise, and enforce CCW winding
  const plotPolygon = sanitizePolygon(
    validPlot.map((p) => ({
      x: round2(p.x - minX),
      y: round2(p.y - minY),
    }))
  );
  const plotWidth = Math.max(5, round2(maxX - minX));
  const plotDepth = Math.max(5, round2(maxY - minY));

  let builtUpPolygon: Point2D[] | undefined;
  if (Array.isArray(rawBua) && rawBua.length >= 3) {
    const validBua = rawBua.filter(
      (p) =>
        typeof p?.x === 'number' &&
        typeof p?.y === 'number' &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y)
    );
    if (validBua.length >= 3) {
      builtUpPolygon = sanitizePolygon(
        validBua.map((p) => ({
          x: round2(p.x - minX),
          y: round2(p.y - minY),
        }))
      );
    }
  }

  return { plotPolygon, builtUpPolygon, plotWidth, plotDepth };
}

function getWidestRoadSide(
  roads: { north: number; south: number; east: number; west: number },
  fallback: RoadSide
): RoadSide {
  let best: RoadSide = fallback;
  let maxW = -1;
  (['north', 'south', 'east', 'west'] as const).forEach((s) => {
    if (roads[s] > maxW) {
      maxW = roads[s];
      best = s;
    }
  });
  return maxW > 0 ? best : fallback;
}

export const SiteUploadModal: React.FC<SiteUploadModalProps> = ({ onClose, onImport }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileKind, setFileKind] = useState<'image' | 'pdf' | 'dxf' | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [dxfText, setDxfText] = useState<string | null>(null);
  const [totalAreaHint, setTotalAreaHint] = useState<string>('');

  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AnalyzedSiteResult | null>(null);

  const [keepUnderlay, setKeepUnderlay] = useState(true);
  const [brief, setBrief] = useState('');

  const handleFile = (file: File) => {
    setError(null);
    setDraft(null);
    const lower = file.name.toLowerCase();
    const isDxf = lower.endsWith('.dxf');
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(lower);

    if (!isDxf && !isPdf && !isImage) {
      setError('Unsupported file format. Upload a PNG, JPG, WEBP, PDF, or DXF site drawing.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('File is too large. Please keep uploaded site drawings under 10 MB.');
      return;
    }

    setSelectedFile(file);

    if (isDxf) {
      setFileKind('dxf');
      setPreviewDataUrl(null);
      const reader = new FileReader();
      reader.onload = () => setDxfText(String(reader.result ?? ''));
      reader.onerror = () => setError('Could not read DXF file.');
      reader.readAsText(file);
    } else if (isPdf) {
      setFileKind('pdf');
      setDxfText(null);
      const reader = new FileReader();
      reader.onload = () => setPreviewDataUrl(String(reader.result ?? ''));
      reader.onerror = () => setError('Could not read PDF file.');
      reader.readAsDataURL(file);
    } else {
      setFileKind('image');
      setDxfText(null);
      const reader = new FileReader();
      reader.onload = () => setPreviewDataUrl(String(reader.result ?? ''));
      reader.onerror = () => setError('Could not read image file.');
      reader.readAsDataURL(file);
    }
  };

  const handleAnalyze = async () => {
    if (!selectedFile || !fileKind) return;
    setAnalyzing(true);
    setError(null);

    try {
      if (fileKind === 'dxf') {
        const rawText = dxfText ?? (await selectedFile.text());
        const parsed = parseSiteDxf(rawText);
        setDraft(parsed);
        return;
      }

      if (!previewDataUrl) {
        throw new Error('File data is still loading. Please try again.');
      }
      const commaIdx = previewDataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? previewDataUrl.slice(commaIdx + 1) : previewDataUrl;
      const mimeType = fileKind === 'pdf' ? 'application/pdf' : selectedFile.type || 'image/png';

      const hintNum = Number(totalAreaHint);
      const resp = await fetch('/api/analyze-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType,
          dataBase64: base64,
          fileName: selectedFile.name,
          totalAreaHintSqm: Number.isFinite(hintNum) && hintNum > 0 ? hintNum : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || 'Failed to analyze site drawing.');
      }
      const a = data?.analysis;
      if (!a) {
        throw new Error('Site analysis returned an empty payload.');
      }

      const norm = normalizePolygonSet(a.plotPolygon, a.builtUpPolygon, a.plotWidth, a.plotDepth);
      const roadsBySide = {
        north: Math.max(0, round2(Number(a.roadsBySide?.north ?? 0))),
        south: Math.max(0, round2(Number(a.roadsBySide?.south ?? 0))),
        east: Math.max(0, round2(Number(a.roadsBySide?.east ?? 0))),
        west: Math.max(0, round2(Number(a.roadsBySide?.west ?? 0))),
      };
      const setbacksBySide = {
        north: Math.max(0, round2(Number(a.setbacksBySide?.north ?? 1.5))),
        south: Math.max(0, round2(Number(a.setbacksBySide?.south ?? 1.5))),
        east: Math.max(0, round2(Number(a.setbacksBySide?.east ?? 1.5))),
        west: Math.max(0, round2(Number(a.setbacksBySide?.west ?? 1.5))),
      };
      const edges = getPolygonEdges(norm.plotPolygon);
      const edgeConfigs: PlotEdgeConfig[] = edges.map((e) => {
        const rw = roadsBySide[e.cardinal] ?? 0;
        const sb = setbacksBySide[e.cardinal] ?? 1.5;
        return {
          roadWidth: rw,
          setback: sb,
          label:
            rw > 0
              ? `${rw}m Wide Road`
              : a.abuttingPlots?.[e.cardinal] ||
                `Abutting Plot (${e.cardinal.charAt(0).toUpperCase() + e.cardinal.slice(1)})`,
        };
      });
      const primaryRoadSide = getWidestRoadSide(
        roadsBySide,
        (a.primaryRoadSide as RoadSide) || 'south'
      );

      // Recompute clean perpendicular BUA polygon from extracted setbacks if AI didn't supply one
      const perpBua = computePerpendicularOffsetPolygon(
        norm.plotPolygon,
        edgeConfigs.map((c) => c.setback)
      );

      setDraft({
        source: fileKind,
        summary: String(a.summary || 'Extracted site plot boundary, roads, and DCR setbacks.'),
        plotWidth: norm.plotWidth,
        plotDepth: norm.plotDepth,
        plotPolygon: norm.plotPolygon,
        edgeConfigs,
        builtUpPolygon: perpBua.length >= 3 ? perpBua : norm.builtUpPolygon,
        primaryRoadSide,
        roadsBySide,
        setbacksBySide,
        abuttingPlots: {
          north:
            a.abuttingPlots?.north ||
            (roadsBySide.north > 0 ? `${roadsBySide.north}m Wide Road` : 'Abutting Plot (North)'),
          south:
            a.abuttingPlots?.south ||
            (roadsBySide.south > 0 ? `${roadsBySide.south}m Wide Road` : 'Abutting Plot (South)'),
          east:
            a.abuttingPlots?.east ||
            (roadsBySide.east > 0 ? `${roadsBySide.east}m Wide Road` : 'Abutting Plot (East)'),
          west:
            a.abuttingPlots?.west ||
            (roadsBySide.west > 0 ? `${roadsBySide.west}m Wide Road` : 'Abutting Plot (West)'),
        },
        estimatedAreaSqm: round2(polygonArea(norm.plotPolygon)),
        detectedLabels: Array.isArray(a.detectedLabels) ? a.detectedLabels : [],
        notes: String(a.notes || ''),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze uploaded site drawing.');
    } finally {
      setAnalyzing(false);
    }
  };

  const scaleDraftDimension = (field: 'plotWidth' | 'plotDepth', nextVal: number) => {
    if (!draft) return;
    const clamped = Math.max(5, round2(nextVal));
    const sx = field === 'plotWidth' ? clamped / Math.max(0.1, draft.plotWidth) : 1;
    const sy = field === 'plotDepth' ? clamped / Math.max(0.1, draft.plotDepth) : 1;

    const scaledPlot = sanitizePolygon(
      draft.plotPolygon.map((p) => ({
        x: round2(p.x * sx),
        y: round2(p.y * sy),
      }))
    );
    const edgeConfigs = draft.edgeConfigs ?? [];
    const perpBua = computePerpendicularOffsetPolygon(
      scaledPlot,
      edgeConfigs.map((c) => c.setback)
    );

    setDraft({
      ...draft,
      plotWidth: field === 'plotWidth' ? clamped : draft.plotWidth,
      plotDepth: field === 'plotDepth' ? clamped : draft.plotDepth,
      plotPolygon: scaledPlot,
      builtUpPolygon: perpBua.length >= 3 ? perpBua : undefined,
      estimatedAreaSqm: round2(polygonArea(scaledPlot)),
    });
  };

  const draftEdges = useMemo(
    () => (draft ? getPolygonEdges(draft.plotPolygon) : []),
    [draft]
  );

  const resolvedDraftEdgeConfigs = useMemo<PlotEdgeConfig[]>(() => {
    if (!draft) return [];
    if (draft.edgeConfigs && draft.edgeConfigs.length === draftEdges.length) {
      return draft.edgeConfigs;
    }
    return draftEdges.map((e) => ({
      roadWidth: draft.roadsBySide[e.cardinal] ?? 0,
      setback: draft.setbacksBySide[e.cardinal] ?? 1.5,
      label: draft.abuttingPlots[e.cardinal],
    }));
  }, [draft, draftEdges]);

  const updateEdgeField = (index: number, field: 'roadWidth' | 'setback', value: number) => {
    if (!draft) return;
    const v = Math.max(0, round2(value));
    const nextEdgeConfigs = resolvedDraftEdgeConfigs.map((c, idx) =>
      idx === index
        ? {
            ...c,
            [field]: v,
            label:
              field === 'roadWidth'
                ? v > 0
                  ? `${v}m Wide Road`
                  : `Abutting Plot (${draftEdges[idx]?.cardinal ?? 'side'})`
                : c.label,
          }
        : c
    );

    // Keep cardinal summaries synced for G.O.168 checks
    const nextRoads = { ...draft.roadsBySide };
    const nextSb = { ...draft.setbacksBySide };
    const nextAbut = { ...draft.abuttingPlots };
    draftEdges.forEach((edge, idx) => {
      const cfg = nextEdgeConfigs[idx];
      if (field === 'roadWidth' && idx === index) {
        nextRoads[edge.cardinal] = cfg.roadWidth;
        nextAbut[edge.cardinal] =
          cfg.roadWidth > 0
            ? `${cfg.roadWidth}m Wide Road`
            : `Abutting Plot (${edge.cardinal.charAt(0).toUpperCase() + edge.cardinal.slice(1)})`;
      }
      if (field === 'setback' && idx === index) {
        nextSb[edge.cardinal] = cfg.setback;
      }
    });

    const perpBua = computePerpendicularOffsetPolygon(
      draft.plotPolygon,
      nextEdgeConfigs.map((c) => c.setback)
    );

    setDraft({
      ...draft,
      edgeConfigs: nextEdgeConfigs,
      roadsBySide: nextRoads,
      setbacksBySide: nextSb,
      abuttingPlots: nextAbut,
      primaryRoadSide: getWidestRoadSide(nextRoads, draft.primaryRoadSide),
      builtUpPolygon: perpBua.length >= 3 ? perpBua : undefined,
    });
  };

  const previewGeometry = useMemo(() => {
    if (!draft || draft.plotPolygon.length < 3) return null;
    const edges = draftEdges;
    const cfgs = resolvedDraftEdgeConfigs;
    const sbPoly = computePerpendicularOffsetPolygon(
      draft.plotPolygon,
      cfgs.map((c) => c.setback)
    );
    const roads = edges
      .map((e, i) => ({
        edge: e,
        cfg: cfgs[i],
        pts:
          (cfgs[i]?.roadWidth ?? 0) > 0
            ? computeOutwardStripPolygon(e, Math.max(3.5, Math.min(cfgs[i].roadWidth, 9)), 2, 2)
            : null,
      }))
      .filter((r) => r.pts !== null);
    const splays: Point2D[][] = [];
    for (let i = 0; i < edges.length; i++) {
      const prev = (i - 1 + edges.length) % edges.length;
      if ((cfgs[prev]?.roadWidth ?? 0) > 0 && (cfgs[i]?.roadWidth ?? 0) > 0) {
        splays.push(computeCornerSplayPolygon(edges[prev], edges[i], 2.5));
      }
    }
    const allPts = [
      ...draft.plotPolygon,
      ...roads.flatMap((r) => r.pts!),
    ];
    const minX = Math.min(...allPts.map((p) => p.x)) - 2;
    const maxX = Math.max(...allPts.map((p) => p.x)) + 2;
    const minY = Math.min(...allPts.map((p) => p.y)) - 2;
    const maxY = Math.max(...allPts.map((p) => p.y)) + 2;
    return { sbPoly, roads, splays, minX, maxX, minY, maxY };
  }, [draft, draftEdges, resolvedDraftEdgeConfigs]);

  const buaAreaSqm = useMemo(() => {
    if (!previewGeometry?.sbPoly || previewGeometry.sbPoly.length < 3) return null;
    return round2(polygonArea(previewGeometry.sbPoly));
  }, [previewGeometry]);

  const inclinedCount = useMemo(
    () => draftEdges.filter((e) => e.isInclined).length,
    [draftEdges]
  );

  const shapeLabel = useMemo(() => {
    if (!draft) return '';
    return inclinedCount > 0
      ? `${draft.plotPolygon.length}-edge polygon (${inclinedCount} inclined)`
      : `${draft.plotPolygon.length}-edge orthogonal`;
  }, [draft, inclinedCount]);

  const handleConfirm = (generateAi: boolean) => {
    if (!draft) return;
    onImport(
      {
        ...draft,
        edgeConfigs: resolvedDraftEdgeConfigs,
        builtUpPolygon: previewGeometry?.sbPoly ?? draft.builtUpPolygon,
      },
      {
        referenceImageUrl: fileKind === 'image' && previewDataUrl ? previewDataUrl : undefined,
        keepUnderlay: fileKind === 'image' ? keepUnderlay : false,
        generateAi,
        brief: brief.trim(),
      }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-[#12171f] border border-[#242e3d] rounded-md shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242e3d] flex items-center justify-between gap-4 bg-[#151b24]">
          <div>
            <h2 className="text-sm font-semibold text-[#e6edf3]">Upload Existing Site Drawing</h2>
            <p className="text-[11px] text-[#8b949e] mt-0.5">
              Import a plotted sketch (PNG, JPG, WEBP, PDF) or DXF with any inclined/slanted edges, roads, and perpendicular DCR setbacks.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-[#8b949e] hover:text-[#e6edf3] rounded hover:bg-[#1e2633] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!draft && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFile(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border border-dashed rounded-md p-6 text-center cursor-pointer transition-colors ${
                  dragActive
                    ? 'border-[#2f81f7] bg-[#162235]'
                    : 'border-[#323f52] bg-[#0c1016] hover:border-[#4b5c73]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_EXT}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                  }}
                />
                {!selectedFile ? (
                  <div className="space-y-2">
                    <Upload className="w-7 h-7 mx-auto text-[#6c7a8d]" />
                    <p className="text-xs font-medium text-[#e6edf3]">
                      Drop your site drawing here or click to browse
                    </p>
                    <p className="text-[11px] text-[#6c7a8d] font-mono">
                      PNG · JPG · WEBP · PDF · DXF (max 10 MB)
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-4 text-left">
                    {fileKind === 'image' && previewDataUrl ? (
                      <img
                        src={previewDataUrl}
                        alt="Uploaded site preview"
                        className="w-40 h-28 object-contain bg-white rounded border border-[#2b3646] shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 flex items-center justify-center rounded bg-[#171e28] border border-[#2b3646] shrink-0">
                        {fileKind === 'dxf' ? (
                          <FileCode2 className="w-7 h-7 text-[#58a6ff]" />
                        ) : (
                          <FileText className="w-7 h-7 text-[#58a6ff]" />
                        )}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-[#e6edf3] truncate">{selectedFile.name}</p>
                      <p className="text-[11px] text-[#8b949e] font-mono mt-0.5 tabular-nums">
                        {fileKind?.toUpperCase()} · {(selectedFile.size / 1024).toFixed(1)} KB
                      </p>
                      <p className="text-[11px] text-[#58a6ff] mt-1.5">Click to choose a different file</p>
                    </div>
                  </div>
                )}
              </div>

              {fileKind !== 'dxf' && (
                <div className="grid sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] text-[#9aa7b8] mb-1">
                      Total Plot Area Hint (sq.m, optional)
                    </label>
                    <input
                      type="number"
                      min="20"
                      step="1"
                      value={totalAreaHint}
                      onChange={(e) => setTotalAreaHint(e.target.value)}
                      placeholder="e.g., 450"
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] placeholder-[#526071] focus:outline-none focus:border-[#2f81f7]"
                    />
                  </div>
                  <p className="text-[11px] text-[#6c7a8d] leading-relaxed">
                    Helps calibrate exact meter dimensions when your sketch shows setbacks and roads without printed plot width or depth.
                  </p>
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2 p-3 bg-[#2a181b] border border-red-500/40 rounded text-[11px] text-red-300 leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {draft && previewGeometry && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 p-3 bg-[#0f1620] border border-[#242e3d] rounded">
                <div className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-medium text-[#e6edf3]">{draft.summary}</p>
                    <p className="text-[11px] font-mono text-[#8b949e] mt-0.5 tabular-nums">
                      {shapeLabel} · Plot {draft.estimatedAreaSqm.toFixed(1)} m² (
                      {round2(draft.estimatedAreaSqm * SQM_TO_SQYD)} sq.yd)
                      {buaAreaSqm !== null ? ` · Setback BUA ${buaAreaSqm.toFixed(1)} m²` : ''}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setDraft(null);
                    setError(null);
                  }}
                  className="text-[11px] text-[#58a6ff] hover:text-[#79c0ff] whitespace-nowrap shrink-0"
                >
                  Change File
                </button>
              </div>

              {/* Live SVG Geometry Verification Preview + Dimensions */}
              <div className="grid md:grid-cols-12 gap-4">
                <div className="md:col-span-5 space-y-2">
                  <div className="w-full h-52 bg-[#0b0f16] border border-[#242e3d] rounded overflow-hidden flex items-center justify-center">
                    <svg
                      viewBox={`0 0 320 220`}
                      className="w-full h-full"
                    >
                      <defs>
                        <pattern id="prevHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(248,113,113,0.45)" strokeWidth="1.1" />
                        </pattern>
                      </defs>
                      {(() => {
                        const gw = Math.max(1, previewGeometry.maxX - previewGeometry.minX);
                        const gh = Math.max(1, previewGeometry.maxY - previewGeometry.minY);
                        const scale = Math.min(290 / gw, 190 / gh);
                        const ox = (320 - gw * scale) / 2;
                        const oy = (220 - gh * scale) / 2;
                        const toSvg = (p: Point2D) => ({
                          x: ox + (p.x - previewGeometry.minX) * scale,
                          y: 220 - (oy + (p.y - previewGeometry.minY) * scale),
                        });
                        const polyStr = (pts: Point2D[]) =>
                          pts
                            .map((pt) => {
                              const s = toSvg(pt);
                              return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                            })
                            .join(' ');
                        return (
                          <g>
                            {previewGeometry.roads.map((r, i) => (
                              <polygon
                                key={`rd_${i}`}
                                points={polyStr(r.pts!)}
                                fill="rgba(148,163,184,0.16)"
                                stroke="#64748b"
                                strokeWidth="1"
                              />
                            ))}
                            <polygon
                              points={polyStr(draft.plotPolygon)}
                              fill="rgba(250,204,21,0.06)"
                              stroke="#facc15"
                              strokeWidth="2"
                            />
                            {previewGeometry.splays.map((sp, i) => (
                              <polygon
                                key={`sp_${i}`}
                                points={polyStr(sp)}
                                fill="rgba(251,146,60,0.25)"
                                stroke="#fb923c"
                                strokeWidth="1"
                              />
                            ))}
                            {previewGeometry.sbPoly.length >= 3 && (
                              <polygon
                                points={polyStr(previewGeometry.sbPoly)}
                                fill="url(#prevHatch)"
                                stroke="#38bdf8"
                                strokeWidth="1.4"
                                strokeDasharray="4 2"
                              />
                            )}
                            {draftEdges.map((edge) => {
                              const m = toSvg(edge.mid);
                              return (
                                <text
                                  key={`lbl_${edge.index}`}
                                  x={m.x + edge.outwardNormal.x * 11}
                                  y={m.y - edge.outwardNormal.y * 11}
                                  textAnchor="middle"
                                  fill="#fde047"
                                  fontSize="9"
                                  fontWeight="600"
                                  fontFamily="IBM Plex Mono, monospace"
                                >
                                  {`E${edge.index + 1}`}
                                </text>
                              );
                            })}
                          </g>
                        );
                      })()}
                    </svg>
                  </div>
                  {fileKind === 'image' && previewDataUrl && (
                    <label className="flex items-center gap-2 text-[11px] text-[#c9d1d9] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={keepUnderlay}
                        onChange={(e) => setKeepUnderlay(e.target.checked)}
                        className="accent-[#2f81f7]"
                      />
                      Keep image dimly under Site Plan
                    </label>
                  )}
                  <p className="text-[10px] text-[#6c7a8d] leading-snug">
                    Live preview shows true perpendicular setbacks & parallel roads for every slanted edge.
                  </p>
                </div>

                <div className="md:col-span-7 space-y-3">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#8b949e] mb-1">Plot Width (m)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="5"
                        value={draft.plotWidth}
                        onChange={(e) => scaleDraftDimension('plotWidth', Number(e.target.value))}
                        className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#8b949e] mb-1">Plot Depth (m)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="5"
                        value={draft.plotDepth}
                        onChange={(e) => scaleDraftDimension('plotDepth', Number(e.target.value))}
                        className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#8b949e] mb-1">Primary Road</label>
                      <select
                        value={draft.primaryRoadSide}
                        onChange={(e) =>
                          setDraft({ ...draft, primaryRoadSide: e.target.value as RoadSide })
                        }
                        className="w-full px-2 py-1.5 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] capitalize"
                      >
                        <option value="north">North</option>
                        <option value="south">South</option>
                        <option value="east">East</option>
                        <option value="west">West</option>
                      </select>
                    </div>
                  </div>

                  {/* Per-Edge Roads, Inclinations & Perpendicular Setbacks */}
                  <div className="border border-[#242e3d] rounded overflow-hidden">
                    <div className="grid grid-cols-12 gap-2 px-3 py-1.5 bg-[#151b24] text-[10px] font-medium text-[#8b949e] border-b border-[#242e3d]">
                      <span className="col-span-5">Edge / Length / Angle</span>
                      <span className="col-span-4">Road Width (m)</span>
                      <span className="col-span-3">Perp. Setback</span>
                    </div>
                    <div className="max-h-44 overflow-y-auto">
                      {draftEdges.map((edge, idx) => {
                        const cfg = resolvedDraftEdgeConfigs[idx];
                        return (
                          <div
                            key={idx}
                            className="grid grid-cols-12 gap-2 items-center px-3 py-1.5 border-b border-[#1c2430] last:border-b-0 bg-[#0f141c]"
                          >
                            <div className="col-span-5 min-w-0">
                              <span className="text-xs font-mono text-[#e6edf3]">
                                E{idx + 1} · {edge.cardinal.charAt(0).toUpperCase()}
                              </span>
                              <span className="ml-1.5 text-[10px] font-mono text-[#8b949e]">
                                {edge.length.toFixed(1)}m
                              </span>
                              {edge.isInclined && (
                                <span className="ml-1.5 text-[10px] font-mono text-[#fbbf24]">
                                  {edge.readableAngleDeg.toFixed(0)}° slant
                                </span>
                              )}
                            </div>
                            <div className="col-span-4">
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                value={cfg?.roadWidth ?? 0}
                                onChange={(e) =>
                                  updateEdgeField(idx, 'roadWidth', Number(e.target.value))
                                }
                                className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                              />
                            </div>
                            <div className="col-span-3">
                              <input
                                type="number"
                                step="0.25"
                                min="0"
                                value={cfg?.setback ?? 1.5}
                                onChange={(e) =>
                                  updateEdgeField(idx, 'setback', Number(e.target.value))
                                }
                                className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#9aa7b8] mb-1">
                  Architectural Brief (used when generating AI Plan)
                </label>
                <input
                  type="text"
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  placeholder="e.g., Ground commercial + upper twin 2BHK residential, stilt parking, Vastu compliant..."
                  className="w-full px-2.5 py-2 text-xs bg-[#0c1016] border border-[#2b3646] rounded text-[#e6edf3] placeholder-[#526071] focus:outline-none focus:border-[#2f81f7]"
                />
              </div>

              {draft.notes && (
                <p className="text-[11px] text-[#8b949e] leading-relaxed">{draft.notes}</p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#242e3d] bg-[#151b24] flex items-center justify-end gap-2.5">
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-[#9aa7b8] hover:text-[#e6edf3] rounded hover:bg-[#1e2633] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>

          {!draft ? (
            <button
              onClick={handleAnalyze}
              disabled={!selectedFile || analyzing}
              className="flex items-center gap-2 px-4 py-1.5 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] disabled:opacity-50 text-white rounded transition-colors whitespace-nowrap"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Analyzing Drawing…
                </>
              ) : (
                <>{fileKind === 'dxf' ? 'Parse DXF Geometry' : 'Analyze Site Drawing'}</>
              )}
            </button>
          ) : (
            <>
              <button
                onClick={() => handleConfirm(false)}
                className="px-3.5 py-1.5 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded transition-colors whitespace-nowrap"
              >
                Import Site Only
              </button>
              <button
                onClick={() => handleConfirm(true)}
                className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Import & Generate AI Plan
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
