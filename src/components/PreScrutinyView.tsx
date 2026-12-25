import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { SHEET_META } from '../data/layers';
import { auditPreDcrExport } from '../utils/dxfExporter';
import {
  AreaSummary,
  BNLayerId,
  CadProject,
  RuleStatus,
  SheetId,
  ValidationRuleResult,
} from '../types/cad';

interface PreScrutinyViewProps {
  project: CadProject;
  summary: AreaSummary;
  results: ValidationRuleResult[];
  onInspectRule: (sheet: SheetId, layer?: BNLayerId) => void;
  onGoToReport: () => void;
}

interface ComplianceAdvice {
  overallReadiness: string;
  fixes: {
    ruleTitle: string;
    actionStep: string;
    cadLayer: string;
    priority: 'High' | 'Medium' | 'Low';
  }[];
}

export const PreScrutinyView: React.FC<PreScrutinyViewProps> = ({
  project,
  summary,
  results,
  onInspectRule,
  onGoToReport,
}) => {
  const [filter, setFilter] = useState<'all' | RuleStatus>('all');
  const [isLoadingAdvice, setIsLoadingAdvice] = useState(false);
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<ComplianceAdvice | null>(null);

  const passCount = results.filter((r) => r.status === 'pass').length;
  const warnCount = results.filter((r) => r.status === 'warn').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const visible =
    filter === 'all' ? results : results.filter((r) => r.status === filter);
  const preDcr = useMemo(() => auditPreDcrExport(project), [project]);

  const handleRequestAdvice = async () => {
    const issues = results.filter((r) => r.status !== 'pass');
    setIsLoadingAdvice(true);
    setAdviceError(null);
    try {
      const resp = await fetch('/api/compliance-advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectType: project.projectType,
          summary,
          failingRules: issues.length > 0 ? issues : results.slice(0, 4),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || 'Failed to fetch AI compliance advice.');
      }
      setAdvice(data.advice);
    } catch (err) {
      setAdviceError(err instanceof Error ? err.message : 'Unable to reach AI compliance advisor.');
    } finally {
      setIsLoadingAdvice(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#0c1016]">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#242e3d]">
          <div>
            <p className="text-xs text-[#8b949e]">
              BuildNow Step 3 · Automated Pre-Scrutiny Engine
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#e6edf3] mt-1">
              G.O.Ms.No.168 Compliance Diagnostics
            </h1>
            <p className="text-sm text-[#9aa7b8] mt-1.5">
              Live checks against Telangana Building Rules, layout open-space norms, mortgage area, parking ECS, and BuildNow CAD prerequisites.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={handleRequestAdvice}
              disabled={isLoadingAdvice}
              className="px-4 py-2 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] disabled:opacity-60 text-[#e6edf3] rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5"
            >
              {isLoadingAdvice ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-[#2f81f7]" />
              )}
              AI Fix Suggestions
            </button>
            <button
              onClick={onGoToReport}
              className="px-4 py-2 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded-md transition-colors whitespace-nowrap flex items-center gap-1.5"
            >
              Approval Report
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Summary KPI Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 bg-[#12171f] border border-[#242e3d] rounded-md">
            <p className="text-xs text-[#8b949e]">Total Checks</p>
            <p className="text-2xl font-mono tabular-nums font-semibold text-[#e6edf3] mt-1">
              {results.length}
            </p>
          </div>
          <div className="p-4 bg-[#12171f] border border-[#242e3d] rounded-md">
            <p className="text-xs text-[#8b949e]">Compliant</p>
            <p className="text-2xl font-mono tabular-nums font-semibold text-[#22c55e] mt-1">
              {passCount}
            </p>
          </div>
          <div className="p-4 bg-[#12171f] border border-[#242e3d] rounded-md">
            <p className="text-xs text-[#8b949e]">Warnings</p>
            <p className="text-2xl font-mono tabular-nums font-semibold text-[#f59e0b] mt-1">
              {warnCount}
            </p>
          </div>
          <div className="p-4 bg-[#12171f] border border-[#242e3d] rounded-md">
            <p className="text-xs text-[#8b949e]">Violations</p>
            <p className="text-2xl font-mono tabular-nums font-semibold text-[#ef4444] mt-1">
              {failCount}
            </p>
          </div>
        </div>

        {/* BuildNow PreDCR Layer Compliance Strip */}
        <div
          className={`p-4 rounded-md border ${
            preDcr.ready
              ? 'bg-[#0f1d17] border-emerald-500/35'
              : 'bg-[#211a11] border-amber-500/35'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#e6edf3]">
              {preDcr.ready ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              BuildNow PreDCR Export Audit ({preDcr.totalLayers} Official Plugin Layers)
            </div>
            <span className="text-[11px] font-mono text-[#9aa7b8]">
              {preDcr.entityCount} CAD entities · {preDcr.nonOfficialLayers.length} non-official layers
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
            <span className={preDcr.nonOfficialLayers.length === 0 ? 'text-emerald-300' : 'text-red-300'}>
              {preDcr.nonOfficialLayers.length === 0 ? '✓' : '✗'} Only __BN_* / _Hidden / _Text
            </span>
            <span className={preDcr.textOnPolygonLayers.length === 0 ? 'text-emerald-300' : 'text-red-300'}>
              {preDcr.textOnPolygonLayers.length === 0 ? '✓' : '✗'} Text isolated on _Text
            </span>
            <span className={preDcr.openOnClosedLayers.length === 0 ? 'text-emerald-300' : 'text-red-300'}>
              {preDcr.openOnClosedLayers.length === 0 ? '✓' : '✗'} Closed LWPOLYLINEs only
            </span>
            <span className={preDcr.hasDirectionRef ? 'text-emerald-300' : 'text-amber-300'}>
              {preDcr.hasDirectionRef ? '✓' : '!'} Direction & Section lines
            </span>
          </div>
          <p className="mt-2 text-[11px] text-[#9aa7b8]">
            Sheet containers: <span className="font-mono text-[#c9d1d9]">{preDcr.presentContainers.join(', ') || 'None'}</span>
            {preDcr.hasStairDirection ? ' · __BN_StaircaseDirection' : ''}
            {preDcr.hasRampDirection ? ' · __BN_RampDirection' : ''}
            {preDcr.hasSectionLine ? ' · __BN_SectionLine' : ''}
          </p>
        </div>

        {/* AI Error or Advice */}
        {adviceError && (
          <div className="p-3.5 bg-[#2a181b] border border-red-500/40 rounded-md text-xs text-red-300">
            {adviceError}
          </div>
        )}
        {advice && (
          <div className="p-4 bg-[#12171f] border border-[#2b3646] rounded-md space-y-3">
            <div>
              <h2 className="text-xs font-semibold text-[#e6edf3]">Scrutiny Readiness Advice</h2>
              <p className="text-xs text-[#9aa7b8] mt-1 leading-relaxed">
                {advice.overallReadiness}
              </p>
            </div>
            <div className="divide-y divide-[#1c2430]">
              {advice.fixes.map((fix, i) => (
                <div key={i} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-medium text-[#e6edf3]">{fix.ruleTitle}</span>
                    <span className="text-[#6c7a8d] mx-2">·</span>
                    <span className="font-mono text-[#2f81f7]">{fix.cadLayer}</span>
                    <p className="text-[#9aa7b8] mt-0.5">{fix.actionStep}</p>
                  </div>
                  <span className="text-[11px] font-mono text-[#c9d1d9] shrink-0">
                    {fix.priority} priority
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex items-center gap-1 p-1 bg-[#12171f] border border-[#242e3d] rounded-md w-fit">
          {[
            { id: 'all', label: `All (${results.length})` },
            { id: 'fail', label: `Violations (${failCount})` },
            { id: 'warn', label: `Warnings (${warnCount})` },
            { id: 'pass', label: `Passed (${passCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id as 'all' | RuleStatus)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-[#1e2633] text-[#e6edf3]'
                  : 'text-[#8b949e] hover:text-[#e6edf3]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Validation Table */}
        <div className="border border-[#242e3d] rounded-md overflow-hidden bg-[#12171f]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#242e3d] text-[#8b949e] bg-[#161c26]">
                <th className="py-2.5 px-4 font-medium w-24">Status</th>
                <th className="py-2.5 px-4 font-medium">Check & Rule Reference</th>
                <th className="py-2.5 px-4 font-medium hidden md:table-cell">Required</th>
                <th className="py-2.5 px-4 font-medium hidden md:table-cell">Actual</th>
                <th className="py-2.5 px-4 font-medium text-right">Sheet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1c2430]">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#8b949e]">
                    No items match this filter.
                  </td>
                </tr>
              ) : (
                visible.map((r) => (
                  <tr key={r.id} className="hover:bg-[#171e28] transition-colors">
                    <td className="py-3 px-4 align-top">
                      {r.status === 'pass' && (
                        <span className="inline-flex items-center gap-1.5 text-[#22c55e] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pass
                        </span>
                      )}
                      {r.status === 'warn' && (
                        <span className="inline-flex items-center gap-1.5 text-[#f59e0b] font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Warn
                        </span>
                      )}
                      {r.status === 'fail' && (
                        <span className="inline-flex items-center gap-1.5 text-[#ef4444] font-medium">
                          <XCircle className="w-3.5 h-3.5" />
                          Fail
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top">
                      <p className="font-medium text-[#e6edf3]">{r.title}</p>
                      <p className="text-[11px] text-[#9aa7b8] mt-0.5">{r.message}</p>
                      <p className="text-[11px] text-[#6c7a8d] mt-1 font-mono">{r.reference}</p>
                    </td>
                    <td className="py-3 px-4 align-top font-mono tabular-nums text-[#c9d1d9] hidden md:table-cell">
                      {r.required}
                    </td>
                    <td className="py-3 px-4 align-top font-mono tabular-nums text-[#e6edf3] hidden md:table-cell">
                      {r.actual}
                    </td>
                    <td className="py-3 px-4 align-top text-right">
                      <button
                        onClick={() => onInspectRule(r.sheet, r.layers?.[0])}
                        className="text-[#2f81f7] hover:text-[#58a6ff] font-medium whitespace-nowrap"
                      >
                        {SHEET_META[r.sheet].shortLabel}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
