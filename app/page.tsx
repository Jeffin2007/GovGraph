'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { ApplicationStatusText } from '@/components/severity-text';
import { ApplicationRecord, SERVICE_LABELS, Severity } from '@/lib/types';

interface QueueCase extends ApplicationRecord {
  documentCount: number;
  openDiscrepancyCount: number;
  hasCritical?: boolean;
}

interface DashboardData {
  kpis: {
    totalApplications: number;
    totalDocuments: number;
    totalFactsExtracted: number;
    totalDiscrepancies: number;
    openDiscrepancies: number;
    pendingReviews: number;
    verifiedApplications: number;
    activeRulesCount: number;
  };
  bySeverity: Record<Severity, number>;
  priorityCases: QueueCase[];
}

export default function DashboardPage() {
  const { apiFetch, user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [searchResults, setSearchResults] = useState<QueueCase[] | null>(null);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    let active = true;
    const timer = setTimeout(() => {
      if (!active) return;
      setLoading(true);
      apiFetch('/api/dashboard')
        .then(async (res) => {
          if (!res.ok) throw new Error('Failed to load operational metrics');
          return (await res.json()) as DashboardData;
        })
        .then((payload) => {
          if (active) {
            setData(payload);
            setError('');
          }
        })
        .catch((err: unknown) => {
          if (active) {
            setError(err instanceof Error ? err.message : 'Unable to load dashboard');
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, user]);

  useEffect(() => {
    if (!user) return;
    const trimmed = q.trim();
    if (!trimmed) return;
    const timer = setTimeout(async () => {
      const res = await apiFetch(`/api/applications?q=${encodeURIComponent(trimmed)}`);
      if (res.ok) {
        const json = (await res.json()) as {
          applications: Array<QueueCase & { highestSeverity?: string }>;
        };
        setSearchResults(
          json.applications.slice(0, 12).map((a) => ({
            ...a,
            hasCritical: a.highestSeverity === 'critical',
          }))
        );
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [apiFetch, user, q]);

  const rows = (q.trim() && searchResults ? searchResults : data?.priorityCases) ?? [];

  return (
    <AppShell
      title="Dashboard"
      actions={
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/documents">Upload Document</Link>
          </Button>
          <Button size="sm" asChild>
            <Link href="/applications?new=1">New Application</Link>
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#D6D1C5] bg-[#FCFBF8] divide-y sm:divide-y-0 sm:divide-x divide-[#D6D1C5]">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 p-5 animate-pulse" />
            ))}
          </div>
          <div className="h-72 bg-[#FCFBF8] border border-[#D6D1C5] animate-pulse" />
        </div>
      ) : error ? (
        <div className="bg-[#FCFBF8] border border-[#9E2A2B] p-5 text-xs font-mono text-[#9E2A2B]">
          {error}
        </div>
      ) : data ? (
        <div className="space-y-6">
          {/* Operational KPIs */}
          <section aria-label="Operational metrics">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#D6D1C5] bg-[#FCFBF8] divide-y sm:divide-y-0 sm:divide-x divide-[#D6D1C5]">
              <Link
                href="/applications"
                className="p-5 hover:bg-[#EDEAE2]/40 transition-colors block"
              >
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#7A766E]">
                  Applications
                </div>
                <div className="mt-2 font-[family-name:var(--font-plus-jakarta)] text-3xl font-semibold text-[#161615] tabular-nums">
                  {data.kpis.totalApplications}
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-[#52504B] tabular-nums">
                  {data.kpis.verifiedApplications} verified
                </div>
              </Link>

              <Link
                href="/documents"
                className="p-5 hover:bg-[#EDEAE2]/40 transition-colors block"
              >
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#7A766E]">
                  Documents
                </div>
                <div className="mt-2 font-[family-name:var(--font-plus-jakarta)] text-3xl font-semibold text-[#161615] tabular-nums">
                  {data.kpis.totalDocuments}
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-[#52504B] tabular-nums">
                  {data.kpis.totalFactsExtracted.toLocaleString()} facts extracted
                </div>
              </Link>

              <Link
                href="/discrepancies"
                className="p-5 hover:bg-[#EDEAE2]/40 transition-colors block"
              >
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#7A766E]">
                  Open Discrepancies
                </div>
                <div className="mt-2 font-[family-name:var(--font-plus-jakarta)] text-3xl font-semibold text-[#9E2A2B] tabular-nums">
                  {data.kpis.openDiscrepancies}
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-[#52504B] tabular-nums">
                  {data.bySeverity.critical} critical · {data.bySeverity.high} high
                </div>
              </Link>

              <Link
                href="/review"
                className="p-5 hover:bg-[#EDEAE2]/40 transition-colors block"
              >
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#7A766E]">
                  Pending Review
                </div>
                <div className="mt-2 font-[family-name:var(--font-plus-jakarta)] text-3xl font-semibold text-[#153B2F] tabular-nums">
                  {data.kpis.pendingReviews}
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-[#52504B] tabular-nums">
                  {data.kpis.activeRulesCount} active rules
                </div>
              </Link>
            </div>
          </section>

          {/* Searchable Case Queue */}
          <section className="bg-[#FCFBF8] border border-[#D6D1C5]">
            <div className="px-5 py-3.5 border-b border-[#D6D1C5] flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#161615]">
                {searchResults ? `Matching Cases (${rows.length})` : 'Priority Review Queue'}
              </h2>
              <div className="flex items-center gap-3">
                <div className="relative w-64">
                  <Search
                    className="h-3.5 w-3.5 text-[#7A766E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Find case by ID or applicant name"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Find case ID or applicant..."
                    className="w-full h-8 pl-8 pr-2.5 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  />
                </div>
                <Link
                  href="/applications"
                  className="font-mono text-[11px] font-medium text-[#153B2F] hover:underline whitespace-nowrap"
                >
                  All Applications →
                </Link>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D6D1C5] bg-[#EDEAE2]/60 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
                    <th className="py-2.5 px-4 font-semibold">Case ID</th>
                    <th className="py-2.5 px-3 font-semibold">Applicant</th>
                    <th className="py-2.5 px-3 font-semibold">Service</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Documents</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Open Findings</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#7A766E]">
                        No cases match your search.
                      </td>
                    </tr>
                  ) : (
                    rows.map((c) => (
                      <tr key={c.id} className="hover:bg-[#EDEAE2]/40 transition-colors">
                        <td className="py-2.5 px-4 font-mono text-[#161615] font-medium whitespace-nowrap">
                          {c.caseNumber}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[#161615]">
                          {c.applicantName}
                        </td>
                        <td className="py-2.5 px-3 text-[#52504B]">
                          {SERVICE_LABELS[c.serviceType]}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#52504B]">
                          {c.documentCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <span
                            className={
                              c.hasCritical
                                ? 'text-[#9E2A2B] font-semibold'
                                : 'text-[#161615]'
                            }
                          >
                            {c.openDiscrepancyCount}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <ApplicationStatusText status={c.status} />
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3 font-mono text-[11px]">
                          <Link
                            href={`/documents?case=${c.id}`}
                            className="text-[#52504B] hover:text-[#161615] hover:underline"
                          >
                            Upload Docs
                          </Link>
                          <Link
                            href={`/graph?case=${c.id}`}
                            className="text-[#1D5C4B] hover:underline font-medium"
                          >
                            Graph
                          </Link>
                          <Link
                            href={`/review?case=${c.id}`}
                            className="text-[#153B2F] hover:underline font-semibold"
                          >
                            Review
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </AppShell>
  );
}
