'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { GraphCanvas } from '@/components/graph-canvas';
import { Button } from '@/components/ui/button';
import {
  ApplicationRecord,
  CaseGraph,
  DOCUMENT_TYPE_LABELS,
  GraphNodeData,
  SERVICE_LABELS,
  VerificationState,
} from '@/lib/types';

const ALL_KINDS = new Set<GraphNodeData['kind']>([
  'applicant',
  'document',
  'fact',
  'address',
  'family',
  'cross_application',
  'conflict',
  'duplicate_candidate',
]);

const STATE_LABELS: Record<VerificationState, { label: string; className: string }> = {
  confirmed: { label: 'Confirmed', className: 'text-[#1B5E42] font-semibold' },
  declared: { label: 'Declared', className: 'text-[#153B2F] font-semibold' },
  possible: { label: 'Possible', className: 'text-[#9C5708] font-semibold' },
  unresolved: { label: 'Unresolved', className: 'text-[#9E2A2B] font-semibold' },
};

const DISPLAY_KEYS: Record<string, string> = {
  service: 'Service',
  district: 'District',
  documentType: 'Document Type',
  issuedDate: 'Issued Date',
  issuingAuthority: 'Issuing Authority',
  pageNumber: 'Page',
  fieldName: 'Field',
  relationship: 'Relationship',
  caseNumber: 'Case Number',
  ruleCode: 'Rule',
  severity: 'Severity',
};

function GraphExplorerContent() {
  const { apiFetch, user } = useAuth();
  const searchParams = useSearchParams();
  const initialCase = searchParams.get('case') ?? '';
  const initialCompare = searchParams.get('compare') ?? '';

  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [selectedAppId, setSelectedAppId] = useState(initialCase);
  const [compareAppId, setCompareAppId] = useState(initialCompare);
  const [singleGraph, setSingleGraph] = useState<CaseGraph | null>(null);
  const [comparisonGraph, setComparisonGraph] = useState<CaseGraph | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeData | null>(null);
  const [householdView, setHouseholdView] = useState(false);
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadApps = useCallback(async () => {
    if (!user) return;
    const res = await apiFetch('/api/applications');
    if (res.ok) {
      const data = (await res.json()) as { applications: ApplicationRecord[] };
      setApplications(data.applications);
      setSelectedAppId((prev) => prev || initialCase || data.applications[0]?.id || '');
    }
  }, [apiFetch, user, initialCase]);

  const loadGraph = useCallback(async () => {
    if (!user || !selectedAppId) return;
    setLoading(true);
    try {
      const res = await apiFetch(`/api/graph/${encodeURIComponent(selectedAppId)}`);
      if (res.ok) {
        const data = (await res.json()) as { graph: CaseGraph };
        setSingleGraph(data.graph);

        if (compareAppId && compareAppId !== selectedAppId) {
          const cmpRes = await apiFetch(
            `/api/multi-application?compareAppA=${encodeURIComponent(selectedAppId)}&compareAppB=${encodeURIComponent(compareAppId)}`
          );
          if (cmpRes.ok) {
            const cmpData = (await cmpRes.json()) as { comparisonGraph: CaseGraph | null };
            if (cmpData.comparisonGraph) {
              setComparisonGraph(cmpData.comparisonGraph);
              setSelectedNode(
                cmpData.comparisonGraph.nodes.find((n) => n.kind === 'conflict') ??
                  cmpData.comparisonGraph.nodes[0] ??
                  null
              );
              return;
            }
          }
        }

        setComparisonGraph(null);
        setSelectedNode(
          data.graph.nodes.find((n) => n.kind === 'conflict') ?? data.graph.nodes[0] ?? null
        );
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, selectedAppId, compareAppId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadApps();
    }, 0);
    return () => clearTimeout(t);
  }, [loadApps]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadGraph();
    }, 0);
    return () => clearTimeout(t);
  }, [loadGraph]);

  const activeGraph = comparisonGraph ?? singleGraph;
  const conflictCount =
    activeGraph?.nodes.filter((n) => n.kind === 'conflict').length ?? 0;

  return (
    <AppShell
      title="Graph Explorer"
      actions={
        selectedAppId ? (
          <>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/documents?case=${selectedAppId}`}>Documents</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href={`/review?case=${selectedAppId}`}>Case Review</Link>
            </Button>
          </>
        ) : null
      }
    >
      <div className="space-y-4">
        {/* Clean Single-Row Toolbar */}
        <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3.5 flex flex-wrap items-center gap-3">
          <select
            aria-label="Select application case"
            value={selectedAppId}
            onChange={(e) => {
              setSelectedAppId(e.target.value);
              setCompareAppId('');
            }}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] min-w-[240px]"
          >
            {applications.map((app) => (
              <option key={app.id} value={app.id}>
                {app.caseNumber} — {app.applicantName} ({SERVICE_LABELS[app.serviceType]})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setConflictsOnly((v) => !v)}
            className={`h-9 px-3.5 text-xs font-medium rounded-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
              conflictsOnly
                ? 'bg-[#9E2A2B] text-[#FCFBF8] border-[#9E2A2B]'
                : 'bg-[#FCFBF8] text-[#3D3B37] border-[#C2BCB0] hover:bg-[#EDEAE2]'
            }`}
          >
            {conflictsOnly ? 'Conflicts Only: On' : 'Conflicts Only'}
          </button>

          <button
            type="button"
            onClick={() => setHouseholdView((v) => !v)}
            className={`h-9 px-3.5 text-xs font-medium rounded-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
              householdView
                ? 'bg-[#153B2F] text-[#FCFBF8] border-[#153B2F]'
                : 'bg-[#FCFBF8] text-[#3D3B37] border-[#C2BCB0] hover:bg-[#EDEAE2]'
            }`}
          >
            {householdView ? 'Household View: On' : 'Household View'}
          </button>

          <select
            aria-label="Compare with another case"
            value={compareAppId}
            onChange={(e) => setCompareAppId(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#52504B] min-w-[200px]"
          >
            <option value="">Compare with another case...</option>
            {applications
              .filter((a) => a.id !== selectedAppId)
              .map((app) => (
                <option key={app.id} value={app.id}>
                  {app.caseNumber} — {app.applicantName}
                </option>
              ))}
          </select>

          <div className="ml-auto font-mono text-[11px] text-[#52504B] tabular-nums whitespace-nowrap">
            {activeGraph ? `${activeGraph.nodes.length} nodes · ${conflictCount} findings` : ''}
          </div>
        </div>

        {/* Focused 2-Column Graph & Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 bg-[#FCFBF8] border border-[#D6D1C5] h-[580px] relative">
            {loading || !activeGraph ? (
              <div className="h-full flex items-center justify-center text-xs text-[#7A766E]">
                Loading verification graph...
              </div>
            ) : (
              <GraphCanvas
                graph={activeGraph}
                visibleKinds={
                  conflictsOnly
                    ? new Set<GraphNodeData['kind']>(['applicant', 'document', 'conflict', 'fact'])
                    : ALL_KINDS
                }
                selectedNodeId={selectedNode?.id ?? null}
                householdView={householdView}
                onSelectNode={setSelectedNode}
              />
            )}
          </div>

          <aside className="lg:col-span-4 bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-4 max-h-[580px] overflow-y-auto">
            {selectedNode ? (
              <>
                <div className="pb-3 border-b border-[#E5E0D5]">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#7A766E]">
                    {selectedNode.kind.replace(/_/g, ' ')}
                    {selectedNode.verificationState ? (
                      <>
                        {' · '}
                        <span className={STATE_LABELS[selectedNode.verificationState].className}>
                          {STATE_LABELS[selectedNode.verificationState].label}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#161615]">
                    {selectedNode.label}
                  </h2>
                  {selectedNode.sublabel && (
                    <p className="text-xs text-[#52504B] mt-1 leading-relaxed">
                      {selectedNode.sublabel}
                    </p>
                  )}
                </div>

                {/* Curated Key Details */}
                {selectedNode.metadata && (
                  <dl className="space-y-2 text-xs">
                    {Object.entries(selectedNode.metadata)
                      .filter(([k, v]) => DISPLAY_KEYS[k] && v !== undefined && v !== '')
                      .map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3">
                          <dt className="text-[#7A766E]">{DISPLAY_KEYS[k]}</dt>
                          <dd className="text-[#161615] font-medium text-right">
                            {String(v)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                )}

                {/* Supporting Documents */}
                {selectedNode.evidenceRefs && selectedNode.evidenceRefs.length > 0 && (
                  <div className="pt-3 border-t border-[#E5E0D5] space-y-2">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#7A766E]">
                      Supporting Documents
                    </div>
                    <ul className="space-y-2">
                      {selectedNode.evidenceRefs.map((ref, idx) => (
                        <li
                          key={`${ref.documentId}-${idx}`}
                          className="p-2.5 bg-[#F5F3EE] border border-[#E5E0D5] text-xs space-y-0.5"
                        >
                          <div className="font-medium text-[#161615] truncate">
                            {ref.documentName}
                          </div>
                          <div className="font-mono text-[11px] text-[#7A766E]">
                            {DOCUMENT_TYPE_LABELS[ref.documentType]} · p.{ref.pageNumber} ·{' '}
                            {ref.issuedDate}
                          </div>
                          {(ref.snippet || ref.value) && (
                            <div className="text-[#3D3B37] pt-0.5">{ref.snippet || ref.value}</div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Associated Applications */}
                {selectedNode.associatedApplications &&
                  selectedNode.associatedApplications.length > 0 && (
                    <div className="pt-3 border-t border-[#E5E0D5] space-y-2">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#7A766E]">
                        Associated Applications
                      </div>
                      <ul className="space-y-1.5">
                        {selectedNode.associatedApplications.map((app) => (
                          <li
                            key={app.applicationId}
                            className="flex items-center justify-between text-xs p-2 bg-[#F5F3EE] border border-[#E5E0D5]"
                          >
                            <span className="font-mono text-[#161615]">{app.caseNumber}</span>
                            <Link
                              href={`/graph?case=${app.applicationId}`}
                              className="font-mono text-[11px] text-[#153B2F] hover:underline"
                            >
                              Open →
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </>
            ) : (
              <div className="text-xs text-[#7A766E] py-8 text-center">
                Click any node in the graph to inspect its evidence and source documents.
              </div>
            )}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

export default function GraphPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F3EE]" />}>
      <GraphExplorerContent />
    </Suspense>
  );
}
