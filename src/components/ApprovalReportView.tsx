import React from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { BUILDNOW_LAYERS } from '../data/layers';
import {
  AreaSummary,
  CadProject,
  ValidationRuleResult,
} from '../types/cad';
import { round2, SQM_TO_SQFT, SQM_TO_SQYD } from '../utils/geometry';

interface ApprovalReportViewProps {
  project: CadProject;
  summary: AreaSummary;
  results: ValidationRuleResult[];
  onExportDwg: () => void;
  onExportDxf: () => void;
  onExportCsv: () => void;
}

export const ApprovalReportView: React.FC<ApprovalReportViewProps> = ({
  project,
  summary,
  results,
  onExportDwg,
  onExportDxf,
  onExportCsv,
}) => {
  const { meta, site, projectType } = project;
  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const applicableLayers = BUILDNOW_LAYERS.filter((l) =>
    l.projectTypes.includes(projectType)
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#0c1016]">
      <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        {/* Action Bar (hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#242e3d]">
          <div>
            <p className="text-xs text-[#8b949e]">
              BuildNow Step 4 · Submission Package & Scrutiny Dossier
            </p>
            <h1 className="text-xl font-semibold text-[#e6edf3] mt-0.5">
              Municipal Approval Report
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={onExportCsv}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded-md transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Layer CSV
            </button>
            <button
              onClick={onExportDwg}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export DWG
            </button>
            <button
              onClick={onExportDxf}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1e2633] hover:bg-[#2a3547] text-[#e6edf3] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export DXF
            </button>
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#2f81f7] hover:bg-[#4493f8] text-white rounded-md transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Printable Architectural Report Paper */}
        <article className="report-paper bg-white text-slate-900 rounded-md p-8 md:p-10 space-y-7 border border-[#242e3d]">
          {/* Formal Header */}
          <header className="pb-5 border-b-2 border-slate-900 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-slate-600">
                Telangana Municipal Building & Layout Scrutiny Report
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-1">
                {meta.projectName}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {projectType.replace(/_/g, ' ').toUpperCase()} · {meta.authority} · {meta.zone}
              </p>
            </div>
            <div className="text-xs font-mono text-slate-700 sm:text-right tabular-nums">
              <p>Date: {meta.date}</p>
              <p>Sy. No.: {meta.surveyNo}</p>
              <p>Plot No.: {meta.plotNo}</p>
            </div>
          </header>

          {/* 1. Project & Site Schedule */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">1. Applicant & Site Particulars</h3>
            <table className="w-full text-xs border border-slate-300 border-collapse">
              <tbody>
                <tr className="border-b border-slate-300">
                  <td className="py-2 px-3 bg-slate-50 font-semibold w-1/4">Owner / Applicant</td>
                  <td className="py-2 px-3 w-1/4">{meta.ownerName}</td>
                  <td className="py-2 px-3 bg-slate-50 font-semibold w-1/4">Village / Mandal</td>
                  <td className="py-2 px-3 w-1/4">{meta.village}, {meta.mandal}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="py-2 px-3 bg-slate-50 font-semibold">District / Authority</td>
                  <td className="py-2 px-3">{meta.district} ({meta.authority})</td>
                  <td className="py-2 px-3 bg-slate-50 font-semibold">Abutting Road</td>
                  <td className="py-2 px-3 font-mono tabular-nums">
                    {site.roadWidth} m ({site.roadSide.toUpperCase()} side)
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 bg-slate-50 font-semibold">LTP / Architect</td>
                  <td className="py-2 px-3">{meta.ltpName}</td>
                  <td className="py-2 px-3 bg-slate-50 font-semibold">License No.</td>
                  <td className="py-2 px-3 font-mono">{meta.ltpLicenseNo}</td>
                </tr>
              </tbody>
            </table>
          </section>

          {/* 2. Area Statement */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">2. Site & Built-Up Area Statement</h3>
            <table className="w-full text-xs border border-slate-300 border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-left">
                  <th className="py-2 px-3 font-semibold">Description</th>
                  <th className="py-2 px-3 font-semibold text-right">Sq. Meters</th>
                  <th className="py-2 px-3 font-semibold text-right">Sq. Yards</th>
                  <th className="py-2 px-3 font-semibold text-right">Sq. Feet</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                <tr className="border-b border-slate-200">
                  <td className="py-2 px-3 font-sans">Gross / Raw Plot Area</td>
                  <td className="py-2 px-3 text-right">{summary.rawPlotAreaSqm.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.rawPlotAreaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.rawPlotAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2 px-3 font-sans">Less: Road Widening Affected Area</td>
                  <td className="py-2 px-3 text-right">{summary.roadWideningAreaSqm.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.roadWideningAreaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.roadWideningAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                </tr>
                <tr className="border-b border-slate-300 bg-slate-50 font-semibold">
                  <td className="py-2 px-3 font-sans">Net Plot Area</td>
                  <td className="py-2 px-3 text-right">{summary.netPlotAreaSqm.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{summary.netPlotAreaSqyd.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.netPlotAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                </tr>
                {projectType !== 'layout_permission' ? (
                  <>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Ground Coverage ({summary.groundCoveragePct.toFixed(1)}%)</td>
                      <td className="py-2 px-3 text-right">{summary.groundCoverageSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.groundCoverageSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.groundCoverageSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Total Residential BUA</td>
                      <td className="py-2 px-3 text-right">{summary.residentialBuaSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.residentialBuaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.residentialBuaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Total Commercial BUA</td>
                      <td className="py-2 px-3 text-right">{summary.commercialBuaSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.commercialBuaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.commercialBuaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                    <tr className="border-b border-slate-300 bg-slate-50 font-semibold">
                      <td className="py-2 px-3 font-sans">Grand Total BUA (FAR: {summary.achievedFar.toFixed(2)})</td>
                      <td className="py-2 px-3 text-right">{summary.totalBuaSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.totalBuaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.totalBuaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                  </>
                ) : (
                  <>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Saleable Plotted Area ({summary.subPlotCount} plots)</td>
                      <td className="py-2 px-3 text-right">{summary.subPlotAreaSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.subPlotAreaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.subPlotAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Open Space / Park ({summary.openSpacePct.toFixed(1)}%)</td>
                      <td className="py-2 px-3 text-right">{summary.openSpaceSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.openSpaceSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.openSpaceSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                    <tr className="border-b border-slate-200">
                      <td className="py-2 px-3 font-sans">Internal Roads Network</td>
                      <td className="py-2 px-3 text-right">{summary.internalRoadAreaSqm.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.internalRoadAreaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{round2(summary.internalRoadAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                    </tr>
                  </>
                )}
                <tr>
                  <td className="py-2 px-3 font-sans">Mortgaged Area (Req: {summary.mortgageRequiredSqm.toFixed(2)} m²)</td>
                  <td className="py-2 px-3 text-right">{summary.mortgageAreaSqm.toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.mortgageAreaSqm * SQM_TO_SQYD).toFixed(2)}</td>
                  <td className="py-2 px-3 text-right">{round2(summary.mortgageAreaSqm * SQM_TO_SQFT).toFixed(0)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          {/* 3. Setback Compliance Matrix (Buildings) */}
          {projectType !== 'layout_permission' && (
            <section className="space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                3. Setback & Height Matrix (G.O.Ms.No.168)
              </h3>
              <table className="w-full text-xs border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-left">
                    <th className="py-2 px-3 font-semibold">Side</th>
                    <th className="py-2 px-3 font-semibold text-right">Required (m)</th>
                    <th className="py-2 px-3 font-semibold text-right">Provided (m)</th>
                    <th className="py-2 px-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {(['front', 'rear', 'left', 'right'] as const).map((s) => {
                    const req = summary.requiredSetbacks[s];
                    const prov = site.setbacks[s];
                    const ok = prov >= req;
                    return (
                      <tr key={s} className="border-b border-slate-200">
                        <td className="py-2 px-3 font-sans capitalize">{s} Setback</td>
                        <td className="py-2 px-3 text-right">{req.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">{prov.toFixed(2)}</td>
                        <td className={`py-2 px-3 font-sans font-semibold ${ok ? 'text-emerald-700' : 'text-red-700'}`}>
                          {ok ? 'COMPLIANT' : 'SHORTFALL'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-xs text-slate-600">
                Building Height (excl. exempted stilt): <span className="font-mono font-semibold">{summary.buildingHeightExclStilt.toFixed(2)} m</span> · Total Height (incl. stilt): <span className="font-mono font-semibold">{summary.totalHeightInclStilt.toFixed(2)} m</span> · Parking: <span className="font-mono font-semibold">{summary.parkingProvidedEcs} / {summary.parkingRequiredEcs} ECS</span> (+{summary.visitorParkingEcs} visitor bays)
              </p>
            </section>
          )}

          {/* 4. Pre-Scrutiny Summary */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              4. Pre-Scrutiny Validation Summary ({passCount} Pass · {failCount} Violations)
            </h3>
            <table className="w-full text-xs border border-slate-300 border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-left">
                  <th className="py-2 px-3 font-semibold">Rule Check</th>
                  <th className="py-2 px-3 font-semibold">Required</th>
                  <th className="py-2 px-3 font-semibold">Actual</th>
                  <th className="py-2 px-3 font-semibold">Result</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id} className="border-b border-slate-200">
                    <td className="py-1.5 px-3">{r.title}</td>
                    <td className="py-1.5 px-3 font-mono tabular-nums text-[11px]">{r.required}</td>
                    <td className="py-1.5 px-3 font-mono tabular-nums text-[11px]">{r.actual}</td>
                    <td
                      className={`py-1.5 px-3 font-semibold uppercase text-[11px] ${
                        r.status === 'pass'
                          ? 'text-emerald-700'
                          : r.status === 'warn'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {r.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* 5. BuildNow CAD Layer Inventory */}
          <section className="page-break space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              5. Exported BuildNow CAD Layer Inventory ({applicableLayers.length} layers)
            </h3>
            <table className="w-full text-[11px] border border-slate-300 border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-left">
                  <th className="py-1.5 px-2.5 font-semibold">Layer Name</th>
                  <th className="py-1.5 px-2.5 font-semibold">Group</th>
                  <th className="py-1.5 px-2.5 font-semibold text-right">ACI</th>
                  <th className="py-1.5 px-2.5 font-semibold">Linetype</th>
                  <th className="py-1.5 px-2.5 font-semibold text-right">Entities</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {applicableLayers.map((l) => {
                  const cnt = project.entities.filter((e) => e.layer === l.id).length;
                  return (
                    <tr key={l.id} className="border-b border-slate-200">
                      <td className="py-1.5 px-2.5">{l.name}</td>
                      <td className="py-1.5 px-2.5 font-sans">{l.group}</td>
                      <td className="py-1.5 px-2.5 text-right">{l.aci}</td>
                      <td className="py-1.5 px-2.5">{l.lineType}</td>
                      <td className="py-1.5 px-2.5 text-right">{cnt}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {/* 6. Signatures */}
          <footer className="pt-8 grid grid-cols-2 gap-10 text-xs border-t border-slate-300">
            <div>
              <div className="h-12 border-b border-slate-400" />
              <p className="font-semibold text-slate-900 mt-1.5">{meta.ownerName}</p>
              <p className="text-slate-600">Applicant / Owner Signature</p>
            </div>
            <div>
              <div className="h-12 border-b border-slate-400" />
              <p className="font-semibold text-slate-900 mt-1.5">{meta.ltpName}</p>
              <p className="text-slate-600">Licensed Technical Person ({meta.ltpLicenseNo})</p>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
};
