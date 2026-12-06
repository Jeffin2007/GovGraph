'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Download, FileCheck2 } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ApplicationStatusText,
  DiscrepancyStatusText,
  SeverityText,
} from '@/components/severity-text';
import { DiscrepancyTimeline } from '@/components/discrepancy-timeline';
import {
  ApplicationRecord,
  ApplicationStatus,
  DISCREPANCY_TYPE_LABELS,
  Discrepancy,
  DiscrepancyStatus,
  DOCUMENT_TYPE_LABELS,
  DocumentRecord,
  SERVICE_LABELS,
  SOURCE_AUTHORITY_TIER_LABELS,
  StructuredVerificationReport,
} from '@/lib/types';

interface QueueApplication extends ApplicationRecord {
  documentCount: number;
  openDiscrepancyCount: number;
}

interface CaseDossier {
  application: ApplicationRecord;
  documents: DocumentRecord[];
  discrepancies: Discrepancy[];
}

function buildMarkdownReport(report: StructuredVerificationReport): string {
  return [
    `# GovGraph Verification Report`,
    `- **Case:** ${report.application.caseNumber} (${report.application.serviceLabel})`,
    `- **Applicant:** ${report.application.applicantName}`,
    `- **Prepared By:** ${report.generatedBy.name} (${report.generatedBy.badgeId})`,
    ``,
    `> ${report.humanOversightNotice}`,
    ``,
    `## Documents`,
    ...report.documentInventory.map(
      (d) =>
        `- ${d.fileName} (${DOCUMENT_TYPE_LABELS[d.documentType]}, ${SOURCE_AUTHORITY_TIER_LABELS[d.authorityTier]}, issued ${d.issuedDate})`
    ),
    ``,
    `## Findings (${report.discrepancies.length})`,
    ...report.discrepancies.map(
      (d) => `- **${d.ruleCode}** (${d.severity}): ${d.explanation} — Action: ${d.recommendedAction}`
    ),
  ].join('\n');
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function CaseReviewContent() {
  const { apiFetch, user } = useAuth();
  const searchParams = useSearchParams();
  const initialCase = searchParams.get('case') ?? '';

  const [queue, setQueue] = useState<QueueApplication[]>([]);
  const [queueQuery, setQueueQuery] = useState('');
  const [selectedId, setSelectedId] = useState(initialCase);
  const [dossier, setDossier] = useState<CaseDossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [caseNote, setCaseNote] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [report, setReport] = useState<StructuredVerificationReport | null>(null);

  const loadQueue = useCallback(async () => {
    if (!user) return;
    const res = await apiFetch('/api/applications');
    if (res.ok) {
      const data = (await res.json()) as { applications: QueueApplication[] };
      const sorted = [...data.applications].sort(
        (a, b) => b.openDiscrepancyCount - a.openDiscrepancyCount
      );
      setQueue(sorted);
      setSelectedId((prev) => prev || initialCase || sorted[0]?.id || '');
    }
  }, [apiFetch, user, initialCase]);

  const loadDossier = useCallback(async () => {
    if (!user || !selectedId) return;
    setLoading(true);
    try {
      const res = await apiFetch(`/api/applications/${encodeURIComponent(selectedId)}`);
      if (res.ok) {
        const data = (await res.json()) as CaseDossier;
        setDossier(data);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, selectedId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => clearTimeout(t);
  }, [loadQueue]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDossier();
    }, 0);
    return () => clearTimeout(t);
  }, [loadDossier]);

  const handleDiscrepancyDecision = async (id: string, action: DiscrepancyStatus) => {
    const notes = (noteById[id] ?? '').trim();
    if (notes.length < 4) {
      toast.error('Enter officer rationale (at least 4 characters)');
      return;
    }
    setSavingId(id);
    try {
      const res = await apiFetch(`/api/discrepancies/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, notes }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        toast.error(err.error ?? 'Could not save decision');
        return;
      }
      toast.success('Discrepancy decision recorded');
      setNoteById((prev) => ({ ...prev, [id]: '' }));
      await Promise.all([loadDossier(), loadQueue()]);
    } finally {
      setSavingId(null);
    }
  };

  const handleCaseStatus = async (status: ApplicationStatus) => {
    if (!dossier) return;
    if (caseNote.trim().length < 4) {
      toast.error('Enter case determination rationale (at least 4 characters)');
      return;
    }
    setSavingId('case');
    try {
      const res = await apiFetch(
        `/api/applications/${encodeURIComponent(dossier.application.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, notes: caseNote.trim() }),
        }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        toast.error(err.error ?? 'Failed to update case status');
        return;
      }
      toast.success('Case status updated');
      setCaseNote('');
      await Promise.all([loadDossier(), loadQueue()]);
    } finally {
      setSavingId(null);
    }
  };

  const handleOpenReport = async () => {
    if (!dossier) return;
    setReportOpen(true);
    setReportLoading(true);
    try {
      const res = await apiFetch(
        `/api/applications/${encodeURIComponent(dossier.application.id)}/report`
      );
      if (res.ok) {
        const data = (await res.json()) as { report: StructuredVerificationReport };
        setReport(data.report);
      }
    } finally {
      setReportLoading(false);
    }
  };

  const isReadOnly = user?.role === 'auditor';

  return (
    <AppShell
      title="Case Review"
      actions={
        dossier ? (
          <>
            <Button size="sm" variant="outline" onClick={handleOpenReport}>
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              Verification Report
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/graph?case=${dossier.application.id}`}>Graph</Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/documents?case=${dossier.application.id}`}>Documents</Link>
            </Button>
          </>
        ) : null
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Queue */}
        <div className="lg:col-span-4 bg-[#FCFBF8] border border-[#D6D1C5] max-h-[680px] overflow-y-auto">
          <div className="px-4 py-3 border-b border-[#D6D1C5] bg-[#EDEAE2]/50 space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
              Review Queue ({queue.length})
            </div>
            <input
              type="search"
              aria-label="Search cases in review queue"
              value={queueQuery}
              onChange={(e) => setQueueQuery(e.target.value)}
              placeholder="Find case ID or applicant..."
              className="w-full h-8 px-2.5 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
            />
          </div>
          <ul className="divide-y divide-[#E5E0D5]">
            {queue
              .filter((item) => {
                const q = queueQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  item.caseNumber.toLowerCase().includes(q) ||
                  item.applicantName.toLowerCase().includes(q)
                );
              })
              .map((item) => {
                const active = item.id === selectedId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`w-full text-left px-4 py-3 text-xs cursor-pointer transition-colors ${
                        active ? 'bg-[#153B2F] text-[#FCFBF8]' : 'hover:bg-[#EDEAE2]/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold">{item.caseNumber}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            active
                              ? 'text-[#D6E6DF]'
                              : item.openDiscrepancyCount > 0
                              ? 'text-[#9E2A2B] font-semibold'
                              : 'text-[#7A766E]'
                          }`}
                        >
                          {item.openDiscrepancyCount} open
                        </span>
                      </div>
                      <div className="font-medium mt-0.5 truncate">{item.applicantName}</div>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>

        {/* Right Case Workspace */}
        <div className="lg:col-span-8 space-y-5">
          {loading || !dossier ? (
            <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-10 text-center text-xs text-[#7A766E]">
              Loading case dossier...
            </div>
          ) : (
            <>
              {/* Case Summary Card */}
              <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-[11px] text-[#7A766E]">
                      {dossier.application.caseNumber} ·{' '}
                      {SERVICE_LABELS[dossier.application.serviceType]} ·{' '}
                      {dossier.application.district}
                    </div>
                    <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-xl font-semibold text-[#161615]">
                      {dossier.application.applicantName}
                    </h2>
                  </div>
                  <ApplicationStatusText status={dossier.application.status} />
                </div>

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-[#E5E0D5] text-xs">
                  <div>
                    <dt className="text-[#7A766E]">Declared Income</dt>
                    <dd className="font-mono font-semibold text-[#161615] mt-0.5 tabular-nums">
                      ₹{dossier.application.declaredAnnualIncome.toLocaleString('en-IN')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7A766E]">Household Size</dt>
                    <dd className="font-mono font-semibold text-[#161615] mt-0.5 tabular-nums">
                      {dossier.application.declaredHouseholdSize}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7A766E]">Documents</dt>
                    <dd className="font-mono font-semibold text-[#161615] mt-0.5 tabular-nums">
                      {dossier.documents.length}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7A766E]">Findings</dt>
                    <dd className="font-mono font-semibold text-[#161615] mt-0.5 tabular-nums">
                      {dossier.discrepancies.length}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Discrepancy Resolution */}
              <div className="space-y-3">
                {dossier.discrepancies.length === 0 ? (
                  <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-6 text-xs text-[#1B5E42]">
                    No discrepancies detected across uploaded documents.
                  </div>
                ) : (
                  dossier.discrepancies.map((disc) => (
                    <div
                      key={disc.id}
                      className="bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-semibold text-[#161615]">
                          {DISCREPANCY_TYPE_LABELS[disc.type]}
                          <span className="ml-2 font-mono text-[11px] font-normal text-[#7A766E]">
                            {disc.ruleCode}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs">
                          <SeverityText severity={disc.severity} />
                          <DiscrepancyStatusText status={disc.status} />
                        </div>
                      </div>

                      <p className="text-xs text-[#3D3B37] leading-relaxed">{disc.explanation}</p>

                      {disc.conflictingValues.length > 0 && (
                        <DiscrepancyTimeline records={disc.conflictingValues} />
                      )}

                      {!isReadOnly && (
                        <div className="pt-3 border-t border-[#E5E0D5] space-y-2.5">
                          <input
                            type="text"
                            value={noteById[disc.id] ?? ''}
                            onChange={(e) =>
                              setNoteById((prev) => ({ ...prev, [disc.id]: e.target.value }))
                            }
                            placeholder="Officer rationale (required before recording decision)..."
                            className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={savingId === disc.id}
                              onClick={() =>
                                handleDiscrepancyDecision(disc.id, 'clarification_requested')
                              }
                            >
                              Request Clarification
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={savingId === disc.id}
                              onClick={() =>
                                handleDiscrepancyDecision(disc.id, 'accepted_explanation')
                              }
                            >
                              Accept Explanation
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={savingId === disc.id}
                              onClick={() =>
                                handleDiscrepancyDecision(disc.id, 'field_verification')
                              }
                            >
                              Field Check
                            </Button>
                            <Button
                              size="sm"
                              disabled={savingId === disc.id}
                              onClick={() => handleDiscrepancyDecision(disc.id, 'resolved')}
                            >
                              Mark Resolved
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Officer Case Determination */}
              {!isReadOnly && (
                <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-3">
                  <div className="text-xs font-semibold text-[#161615]">
                    Officer Case Determination
                  </div>
                  <input
                    type="text"
                    value={caseNote}
                    onChange={(e) => setCaseNote(e.target.value)}
                    placeholder="Enter mandatory officer determination rationale..."
                    className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={savingId === 'case'}
                      onClick={() => handleCaseStatus('verified')}
                    >
                      Mark Verified
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={savingId === 'case'}
                      onClick={() => handleCaseStatus('clarification_requested')}
                    >
                      Request Clarification
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={savingId === 'case'}
                      onClick={() => handleCaseStatus('field_verification')}
                    >
                      Field Verification
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Verification Report Modal */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Explainable Verification Report</DialogTitle>
            <DialogDescription>
              Structured officer report with source citations and temporal reasoning.
            </DialogDescription>
          </DialogHeader>

          {reportLoading || !report ? (
            <div className="py-8 text-center text-xs text-[#7A766E]">Generating report...</div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="p-3 bg-[#F5F3EE] border border-[#D6D1C5] text-[#3D3B37]">
                {report.humanOversightNotice}
              </div>

              <div className="space-y-1.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#7A766E]">
                  Document Sources ({report.documentInventory.length})
                </div>
                {report.documentInventory.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between py-1.5 border-b border-[#E5E0D5]"
                  >
                    <span className="font-medium text-[#161615]">{doc.fileName}</span>
                    <span className="font-mono text-[11px] text-[#52504B]">
                      {SOURCE_AUTHORITY_TIER_LABELS[doc.authorityTier]} · {doc.issuedDate}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#7A766E]">
                  Findings ({report.discrepancies.length})
                </div>
                {report.discrepancies.length === 0 ? (
                  <p className="text-[#1B5E42]">No discrepancies detected.</p>
                ) : (
                  report.discrepancies.map((d) => (
                    <div key={d.id} className="p-3 bg-[#F5F3EE] border border-[#E5E0D5] space-y-1">
                      <div className="font-semibold text-[#161615]">
                        {d.ruleCode} · {DISCREPANCY_TYPE_LABELS[d.type]}
                      </div>
                      <p className="text-[#3D3B37]">{d.explanation}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#D6D1C5]">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    triggerDownload(
                      `${report.application.caseNumber}_report.md`,
                      buildMarkdownReport(report),
                      'text/markdown'
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Markdown
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    triggerDownload(
                      `${report.application.caseNumber}_report.json`,
                      JSON.stringify(report, null, 2),
                      'application/json'
                    )
                  }
                >
                  Export JSON
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export default function CaseReviewPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F3EE]" />}>
      <CaseReviewContent />
    </Suspense>
  );
}
