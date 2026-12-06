'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { DiscrepancyStatusText, SeverityText } from '@/components/severity-text';
import { DiscrepancyTimeline } from '@/components/discrepancy-timeline';
import {
  DISCREPANCY_TYPE_LABELS,
  Discrepancy,
  MultiAppFinding,
  SERVICE_LABELS,
} from '@/lib/types';

export default function DiscrepanciesPage() {
  const { apiFetch, user } = useAuth();
  const [activeTab, setActiveTab] = useState<'single' | 'cross_app'>('single');

  const [items, setItems] = useState<Discrepancy[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');

  const [multiFindings, setMultiFindings] = useState<MultiAppFinding[]>([]);
  const [selectedMultiId, setSelectedMultiId] = useState<string | null>(null);
  const [loadingMulti, setLoadingMulti] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  const loadDiscrepancies = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (severityFilter !== 'all') params.set('severity', severityFilter);
    try {
      const res = await apiFetch(`/api/discrepancies?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { discrepancies: Discrepancy[] };
        setItems(data.discrepancies);
        setSelectedId((prev) =>
          data.discrepancies.some((d) => d.id === prev)
            ? prev
            : data.discrepancies[0]?.id ?? null
        );
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, q, severityFilter]);

  const loadMultiFindings = useCallback(async () => {
    if (!user) return;
    setLoadingMulti(true);
    try {
      const res = await apiFetch(
        '/api/multi-application?purpose=cross_scheme_eligibility_reconciliation&logView=false'
      );
      if (res.ok) {
        const data = (await res.json()) as { findings: MultiAppFinding[] };
        setMultiFindings(data.findings);
        setSelectedMultiId((prev) =>
          data.findings.some((f) => f.id === prev) ? prev : data.findings[0]?.id ?? null
        );
      }
    } finally {
      setLoadingMulti(false);
    }
  }, [apiFetch, user]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDiscrepancies();
    }, 150);
    return () => clearTimeout(t);
  }, [loadDiscrepancies]);

  useEffect(() => {
    if (activeTab !== 'cross_app') return;
    const t = setTimeout(() => {
      void loadMultiFindings();
    }, 0);
    return () => clearTimeout(t);
  }, [activeTab, loadMultiFindings]);

  const selected = items.find((d) => d.id === selectedId) ?? null;
  const selectedMulti = multiFindings.find((f) => f.id === selectedMultiId) ?? null;

  const handleMultiAction = async (
    action: 'clarification_requested' | 'accepted_explanation' | 'resolved'
  ) => {
    if (!selectedMulti) return;
    if (reviewNote.trim().length < 4) {
      toast.error('Enter a brief rationale (at least 4 characters)');
      return;
    }
    setSavingReview(true);
    try {
      const res = await apiFetch(
        `/api/multi-application/${encodeURIComponent(selectedMulti.id)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            notes: reviewNote.trim(),
            purpose: 'cross_scheme_eligibility_reconciliation',
          }),
        }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        toast.error(err.error ?? 'Failed to save review');
        return;
      }
      toast.success('Review recorded');
      setReviewNote('');
      await loadMultiFindings();
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <AppShell title="Discrepancies">
      <div className="space-y-4">
        {/* Simple 2-Tab Bar */}
        <div className="border-b border-[#D6D1C5] flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('single')}
            className={`pb-2.5 text-xs font-mono uppercase tracking-wider border-b-2 cursor-pointer ${
              activeTab === 'single'
                ? 'border-[#153B2F] text-[#153B2F] font-semibold'
                : 'border-transparent text-[#7A766E] hover:text-[#161615]'
            }`}
          >
            Case Findings ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cross_app')}
            className={`pb-2.5 text-xs font-mono uppercase tracking-wider border-b-2 cursor-pointer ${
              activeTab === 'cross_app'
                ? 'border-[#153B2F] text-[#153B2F] font-semibold'
                : 'border-transparent text-[#7A766E] hover:text-[#161615]'
            }`}
          >
            Cross-Application ({multiFindings.length})
          </button>
        </div>

        {activeTab === 'single' ? (
          <>
            <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  className="h-4 w-4 text-[#7A766E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search case, applicant, or rule..."
                  className="w-full h-9 pl-9 pr-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                />
              </div>
              <select
                aria-label="Filter by severity"
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
              >
                <option value="all">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 bg-[#FCFBF8] border border-[#D6D1C5] max-h-[600px] overflow-y-auto">
                {loading ? (
                  <div className="p-6 text-center text-xs text-[#7A766E]">Loading...</div>
                ) : items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#7A766E]">No findings match.</div>
                ) : (
                  <ul className="divide-y divide-[#E5E0D5]">
                    {items.map((d) => {
                      const active = d.id === selectedId;
                      return (
                        <li key={d.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(d.id)}
                            className={`w-full text-left p-4 text-xs cursor-pointer transition-colors ${
                              active ? 'bg-[#EDEAE2]' : 'hover:bg-[#F5F3EE]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[#161615]">
                                {d.caseNumber}
                              </span>
                              <SeverityText severity={d.severity} />
                            </div>
                            <div className="font-medium text-[#161615] mt-1">
                              {d.applicantName} · {DISCREPANCY_TYPE_LABELS[d.type]}
                            </div>
                            <div className="text-[11px] text-[#7A766E] mt-0.5">
                              <DiscrepancyStatusText status={d.status} />
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="lg:col-span-7 bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-5">
                {selected ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E0D5]">
                      <div>
                        <div className="font-mono text-[11px] text-[#7A766E]">
                          {selected.caseNumber} · {SERVICE_LABELS[selected.serviceType]} ·{' '}
                          {selected.ruleCode}
                        </div>
                        <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-[#161615]">
                          {selected.applicantName} — {DISCREPANCY_TYPE_LABELS[selected.type]}
                        </h2>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/graph?case=${selected.applicationId}`}>Graph</Link>
                        </Button>
                        <Button size="sm" asChild>
                          <Link href={`/review?case=${selected.applicationId}`}>Review Case</Link>
                        </Button>
                      </div>
                    </div>

                    <p className="text-xs text-[#3D3B37] leading-relaxed">
                      {selected.explanation}
                    </p>

                    {selected.conflictingValues.length > 0 && (
                      <DiscrepancyTimeline records={selected.conflictingValues} />
                    )}

                    <div className="pt-3 border-t border-[#E5E0D5] text-xs">
                      <span className="font-semibold text-[#161615]">Recommended Action: </span>
                      <span className="text-[#52504B]">{selected.recommendedAction}</span>
                    </div>
                  </>
                ) : (
                  <div className="py-12 text-center text-xs text-[#7A766E]">
                    Select a finding to view its evidence and timeline.
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[#FCFBF8] border border-[#D6D1C5] max-h-[600px] overflow-y-auto">
              {loadingMulti ? (
                <div className="p-6 text-center text-xs text-[#7A766E]">Loading...</div>
              ) : multiFindings.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#7A766E]">
                  No cross-application comparisons found.
                </div>
              ) : (
                <ul className="divide-y divide-[#E5E0D5]">
                  {multiFindings.map((f) => {
                    const active = f.id === selectedMultiId;
                    return (
                      <li key={f.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedMultiId(f.id)}
                          className={`w-full text-left p-4 text-xs cursor-pointer transition-colors ${
                            active ? 'bg-[#EDEAE2]' : 'hover:bg-[#F5F3EE]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#161615]">
                              {f.caseNumbers.join(' vs ')}
                            </span>
                            <SeverityText severity={f.severity} />
                          </div>
                          <div className="font-medium text-[#161615] mt-1">{f.ruleName}</div>
                          <div className="text-[11px] text-[#7A766E] mt-0.5">
                            {f.associationBasis.replace(/_/g, ' ')}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="lg:col-span-7 bg-[#FCFBF8] border border-[#D6D1C5] p-5 space-y-4">
              {selectedMulti ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E0D5]">
                    <div>
                      <div className="font-mono text-[11px] text-[#7A766E]">
                        {selectedMulti.caseNumbers.join(' vs ')} · {selectedMulti.ruleCode}
                      </div>
                      <h2 className="mt-1 font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-[#161615]">
                        {selectedMulti.ruleName}
                      </h2>
                    </div>
                    {selectedMulti.applicationIds.length >= 2 && (
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          href={`/graph?case=${selectedMulti.applicationIds[0]}&compare=${selectedMulti.applicationIds[1]}`}
                        >
                          Compare in Graph
                        </Link>
                      </Button>
                    )}
                  </div>

                  <p className="text-xs text-[#3D3B37] leading-relaxed">
                    {selectedMulti.explanation}
                  </p>

                  {selectedMulti.citations.length > 0 && (
                    <DiscrepancyTimeline
                      multiAppCitations={selectedMulti.citations}
                      temporalComparison={selectedMulti.temporalComparison}
                    />
                  )}

                  {user?.role !== 'auditor' && (
                    <div className="pt-3 border-t border-[#E5E0D5] space-y-2.5">
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Officer rationale (required)..."
                        className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={savingReview}
                          onClick={() => handleMultiAction('clarification_requested')}
                        >
                          Request Clarification
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={savingReview}
                          onClick={() => handleMultiAction('accepted_explanation')}
                        >
                          Accept Explanation
                        </Button>
                        <Button
                          size="sm"
                          disabled={savingReview}
                          onClick={() => handleMultiAction('resolved')}
                        >
                          Mark Resolved
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-12 text-center text-xs text-[#7A766E]">
                  Select a cross-application finding to inspect.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
