'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Upload, RefreshCw, Search, AlertTriangle, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { DiscrepancyStatusText, SeverityText } from '@/components/severity-text';
import {
  ApplicationRecord,
  DISCREPANCY_TYPE_LABELS,
  Discrepancy,
  DOCUMENT_TYPE_LABELS,
  DocumentRecord,
  DocumentType,
} from '@/lib/types';

function DocumentsContent() {
  const { apiFetch, user } = useAuth();
  const searchParams = useSearchParams();
  const initialCase = searchParams.get('case') ?? '';

  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [caseQuery, setCaseQuery] = useState('');
  const [selectedAppId, setSelectedAppId] = useState(initialCase);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [discrepancies, setDiscrepancies] = useState<Discrepancy[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [showRawText, setShowRawText] = useState(false);
  const [showPasteMode, setShowPasteMode] = useState(false);

  const [docType, setDocType] = useState<DocumentType>('income_certificate');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');

  const loadApplications = useCallback(async () => {
    if (!user) return;
    const res = await apiFetch('/api/applications');
    if (res.ok) {
      const data = (await res.json()) as { applications: ApplicationRecord[] };
      setApplications(data.applications);
      setSelectedAppId((prev) => prev || initialCase || data.applications[0]?.id || '');
    }
  }, [apiFetch, user, initialCase]);

  const loadCaseData = useCallback(async () => {
    if (!user || !selectedAppId) return;
    setLoading(true);
    try {
      const [docsRes, discRes] = await Promise.all([
        apiFetch(`/api/documents?applicationId=${encodeURIComponent(selectedAppId)}`),
        apiFetch(`/api/discrepancies?applicationId=${encodeURIComponent(selectedAppId)}`),
      ]);
      if (docsRes.ok) {
        const docsData = (await docsRes.json()) as { documents: DocumentRecord[] };
        setDocuments(docsData.documents);
        setSelectedDocId((prev) =>
          docsData.documents.some((d) => d.id === prev) ? prev : docsData.documents[0]?.id ?? null
        );
      }
      if (discRes.ok) {
        const discData = (await discRes.json()) as { discrepancies: Discrepancy[] };
        setDiscrepancies(discData.discrepancies);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, selectedAppId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadApplications();
    }, 0);
    return () => clearTimeout(t);
  }, [loadApplications]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadCaseData();
    }, 0);
    return () => clearTimeout(t);
  }, [loadCaseData]);

  const filteredApplications = useMemo(() => {
    const q = caseQuery.trim().toLowerCase();
    if (!q) return applications;
    return applications.filter(
      (app) =>
        app.caseNumber.toLowerCase().includes(q) ||
        app.applicantName.toLowerCase().includes(q) ||
        app.district.toLowerCase().includes(q)
    );
  }, [applications, caseQuery]);

  const handleCaseSearchChange = (value: string) => {
    setCaseQuery(value);
    const q = value.trim().toLowerCase();
    if (!q) return;
    const firstMatch = applications.find(
      (app) =>
        app.caseNumber.toLowerCase().includes(q) ||
        app.applicantName.toLowerCase().includes(q)
    );
    if (firstMatch) {
      setSelectedAppId(firstMatch.id);
    }
  };

  const selectedApp = applications.find((a) => a.id === selectedAppId) ?? null;
  const selectedDoc = documents.find((d) => d.id === selectedDocId) ?? null;
  const openDiscrepancies = discrepancies.filter(
    (d) => d.status !== 'resolved' && d.status !== 'accepted_explanation'
  );

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAppId) return;
    if (!selectedFile && pastedText.trim().length < 20) {
      toast.error('Select a PDF, image, or text document to upload');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('applicationId', selectedAppId);
      formData.append('documentType', docType);
      if (selectedFile) formData.append('file', selectedFile);
      if (pastedText.trim()) formData.append('pastedText', pastedText.trim());

      const res = await apiFetch('/api/documents', { method: 'POST', body: formData });
      const data = (await res.json()) as {
        document?: DocumentRecord;
        discrepancies?: Discrepancy[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? 'Document processing failed');
        return;
      }

      const flagged = data.discrepancies ?? [];
      if (flagged.length > 0) {
        toast.error(
          `${flagged.length} discrepancy detected on ${selectedApp?.caseNumber ?? 'this case'}`
        );
      } else {
        toast.success(`Extracted ${data.document?.facts.length ?? 0} fields · No conflicts found`);
      }

      setSelectedFile(null);
      setPastedText('');
      setShowPasteMode(false);
      await loadCaseData();
      if (data.document) setSelectedDocId(data.document.id);
    } finally {
      setUploading(false);
    }
  };

  const handleReverify = async () => {
    if (!selectedAppId) return;
    setVerifying(true);
    try {
      const res = await apiFetch(`/api/applications/${selectedAppId}`, { method: 'POST' });
      const data = (await res.json()) as { count?: number; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? 'Verification failed');
        return;
      }
      await loadCaseData();
      toast.success(`Check complete · ${data.count ?? 0} discrepancy(ies)`);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <AppShell
      title="Documents"
      actions={
        selectedAppId ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={handleReverify}
              disabled={verifying || user?.role === 'auditor'}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {verifying ? 'Checking...' : 'Run Check'}
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/graph?case=${selectedAppId}`}>Graph</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href={`/review?case=${selectedAppId}`}>Case Review</Link>
            </Button>
          </>
        ) : null
      }
    >
      <div className="space-y-5">
        {/* Step 1: Select Case & Upload Document */}
        <form
          onSubmit={handleUpload}
          className="bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-2">
              <label
                htmlFor="doc-case-search"
                className="block font-mono text-[10px] uppercase tracking-wider text-[#52504B] mb-1"
              >
                Find Case
              </label>
              <div className="relative">
                <Search
                  className="h-3.5 w-3.5 text-[#7A766E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="doc-case-search"
                  type="search"
                  value={caseQuery}
                  onChange={(e) => handleCaseSearchChange(e.target.value)}
                  placeholder="Case ID or name..."
                  className="w-full h-9 pl-8 pr-2.5 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
                />
              </div>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="doc-case-select"
                className="block font-mono text-[10px] uppercase tracking-wider text-[#52504B] mb-1"
              >
                Selected Case ({filteredApplications.length})
              </label>
              <select
                id="doc-case-select"
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
              >
                {filteredApplications.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.caseNumber} — {app.applicantName}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="doc-type-select"
                className="block font-mono text-[10px] uppercase tracking-wider text-[#52504B] mb-1"
              >
                Document Type
              </label>
              <select
                id="doc-type-select"
                value={docType}
                onChange={(e) => setDocType(e.target.value as DocumentType)}
                className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
              >
                {(Object.entries(DOCUMENT_TYPE_LABELS) as Array<[DocumentType, string]>).map(
                  ([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="doc-file-input"
                className="block font-mono text-[10px] uppercase tracking-wider text-[#52504B] mb-1"
              >
                PDF / Image / Text File
              </label>
              <input
                id="doc-file-input"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.txt"
                disabled={user?.role === 'auditor'}
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="w-full h-9 text-xs text-[#3D3B37] file:mr-2.5 file:h-9 file:px-3 file:border-0 file:bg-[#EDEAE2] file:text-[#161615] file:text-xs file:font-medium border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
              />
            </div>

            <div className="md:col-span-2">
              <Button
                type="submit"
                size="sm"
                className="w-full h-9"
                disabled={uploading || !selectedAppId || user?.role === 'auditor'}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {uploading ? 'Checking...' : 'Upload & Check'}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#52504B]">
            <div>
              {selectedApp && (
                <span>
                  Declared Income:{' '}
                  <strong className="font-mono text-[#161615]">
                    ₹{selectedApp.declaredAnnualIncome.toLocaleString('en-IN')}
                  </strong>
                  {' · '}
                  Household:{' '}
                  <strong className="font-mono text-[#161615]">
                    {selectedApp.declaredHouseholdSize}
                  </strong>
                  {' · '}
                  Address: <strong className="text-[#161615]">{selectedApp.primaryAddress}</strong>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowPasteMode((v) => !v)}
              className="text-xs text-[#153B2F] hover:underline cursor-pointer"
            >
              {showPasteMode ? 'Hide text input' : 'Or paste document text'}
            </button>
          </div>

          {showPasteMode && (
            <textarea
              aria-label="Paste document text"
              rows={4}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder={'Full Name:\nDate of Birth:\nResidential Address:\nVerified Annual Income:\nHousehold Size:\nIssued Date:'}
              className="w-full p-3 text-xs font-mono border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
            />
          )}
        </form>

        {/* Step 2: Live Verification Results — Immediately Visible Right After Upload */}
        <section
          aria-label="Verification results"
          className={`border p-5 ${
            openDiscrepancies.length > 0
              ? 'bg-[#F9EAE8] border-[#9E2A2B]'
              : 'bg-[#FCFBF8] border-[#D6D1C5]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {openDiscrepancies.length > 0 && (
                <AlertTriangle className="h-4 w-4 text-[#9E2A2B]" aria-hidden="true" />
              )}
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#161615]">
                {openDiscrepancies.length > 0
                  ? `${openDiscrepancies.length} Discrepancy Flagged on ${selectedApp?.caseNumber ?? ''}`
                  : `Verification Status — ${selectedApp?.caseNumber ?? 'No Case Selected'}`}
              </h2>
            </div>

            {selectedAppId && openDiscrepancies.length > 0 && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/graph?case=${selectedAppId}`}>
                    Inspect in Graph
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
                <Button size="sm" asChild>
                  <Link href={`/review?case=${selectedAppId}`}>
                    Resolve Discrepancy
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            )}
          </div>

          {discrepancies.length === 0 ? (
            <p className="mt-2 text-xs text-[#1B5E42]">
              No contradictions found across the uploaded documents for this application.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {discrepancies.map((d) => (
                <div
                  key={d.id}
                  className="bg-[#FCFBF8] border border-[#D6D1C5] p-4 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-[#161615]">
                      {DISCREPANCY_TYPE_LABELS[d.type]}
                      <span className="ml-2 font-mono text-[11px] font-normal text-[#7A766E]">
                        {d.ruleCode}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <SeverityText severity={d.severity} />
                      <DiscrepancyStatusText status={d.status} />
                    </div>
                  </div>

                  <p className="text-[#3D3B37] leading-relaxed">{d.explanation}</p>

                  {d.conflictingValues.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {d.conflictingValues.map((cv, idx) => (
                        <div
                          key={`${cv.documentId}-${idx}`}
                          className="p-2.5 bg-[#F5F3EE] border border-[#E5E0D5]"
                        >
                          <div className="font-mono text-[10px] text-[#7A766E] truncate">
                            {cv.documentName} (p.{cv.pageNumber} · {cv.issuedDate})
                          </div>
                          <div className="font-semibold text-[#161615] mt-0.5">{cv.rawValue}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Step 3: Documents & Extracted Fields */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-[#FCFBF8] border border-[#D6D1C5]">
            <div className="px-4 py-3 border-b border-[#D6D1C5] bg-[#EDEAE2]/50 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
              Case Documents ({documents.length})
            </div>
            {loading ? (
              <div className="p-6 text-center text-xs text-[#7A766E]">Loading...</div>
            ) : documents.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#7A766E]">
                No documents uploaded for this case yet.
              </div>
            ) : (
              <ul className="divide-y divide-[#E5E0D5]">
                {documents.map((doc) => {
                  const active = doc.id === selectedDocId;
                  return (
                    <li key={doc.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDocId(doc.id);
                          setShowRawText(false);
                        }}
                        className={`w-full text-left px-4 py-3 text-xs transition-colors cursor-pointer ${
                          active ? 'bg-[#153B2F] text-[#FCFBF8]' : 'hover:bg-[#EDEAE2]/40'
                        }`}
                      >
                        <div className="font-medium truncate">{doc.fileName}</div>
                        <div
                          className={`mt-0.5 text-[11px] font-mono ${
                            active ? 'text-[#D6E6DF]' : 'text-[#7A766E]'
                          }`}
                        >
                          {DOCUMENT_TYPE_LABELS[doc.documentType]} · {doc.issuedDate}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="lg:col-span-8 bg-[#FCFBF8] border border-[#D6D1C5]">
            {selectedDoc ? (
              <>
                <div className="px-5 py-3.5 border-b border-[#D6D1C5] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#161615]">
                      {selectedDoc.fileName}
                    </div>
                    <div className="text-xs text-[#7A766E] mt-0.5">
                      {DOCUMENT_TYPE_LABELS[selectedDoc.documentType]} · Issued{' '}
                      {selectedDoc.issuedDate} · {selectedDoc.issuingAuthority}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRawText((v) => !v)}
                    className="text-xs font-mono text-[#153B2F] hover:underline cursor-pointer"
                  >
                    {showRawText ? 'Show Extracted Fields' : 'View Raw Text'}
                  </button>
                </div>

                {showRawText ? (
                  <pre className="p-5 text-xs font-mono text-[#3D3B37] whitespace-pre-wrap leading-relaxed max-h-[420px] overflow-y-auto">
                    {selectedDoc.rawText}
                  </pre>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#D6D1C5] bg-[#EDEAE2]/50 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
                          <th className="py-2.5 px-5 font-semibold">Field</th>
                          <th className="py-2.5 px-3 font-semibold">Extracted Value</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Page</th>
                          <th className="py-2.5 px-5 font-semibold text-right">Confidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E0D5]">
                        {selectedDoc.facts.map((fact) => (
                          <tr key={fact.id}>
                            <td className="py-2.5 px-5 font-medium text-[#52504B] capitalize">
                              {fact.fieldName.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-[#161615]">
                              {fact.rawValue}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-[#7A766E] tabular-nums">
                              p.{fact.pageNumber}
                            </td>
                            <td className="py-2.5 px-5 text-right font-mono text-[#1B5E42] tabular-nums">
                              {Math.round(fact.confidence * 100)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : (
              <div className="p-10 text-center text-xs text-[#7A766E]">
                Select a document to view extracted fields.
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default function DocumentsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F3EE]" />}>
      <DocumentsContent />
    </Suspense>
  );
}
