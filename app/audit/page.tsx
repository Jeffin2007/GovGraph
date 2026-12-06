'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, Search } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { AuditLog } from '@/lib/types';

const ACTION_LABELS: Record<string, string> = {
  APPLICATION_CREATED: 'Application Created',
  APPLICATION_STATUS_UPDATED: 'Case Status Updated',
  DOCUMENT_UPLOADED: 'Document Uploaded',
  DOCUMENT_EXTRACTED: 'Document Extracted',
  VERIFICATION_EXECUTED: 'Verification Run',
  VERIFICATION_REPORT_GENERATED: 'Report Generated',
  DISCREPANCY_DETECTED: 'Discrepancy Flagged',
  DISCREPANCY_REVIEWED: 'Discrepancy Reviewed',
  MULTI_APP_FINDING_REVIEWED: 'Cross-App Finding Reviewed',
  RULE_CREATED: 'Rule Created',
  RULE_UPDATED: 'Rule Updated',
  SOURCE_AUTHORITY_UPDATED: 'Source Authority Updated',
  SETTINGS_UPDATED: 'Settings Updated',
  USER_ROLE_UPDATED: 'Officer Role Updated',
  OFFICER_SIGNED_IN: 'Officer Signed In',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrator',
  senior_officer: 'Senior Officer',
  officer: 'Verification Officer',
  auditor: 'Auditor',
};

function formatActionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return action
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const ACTION_OPTIONS = [
  'all',
  'APPLICATION_CREATED',
  'APPLICATION_STATUS_UPDATED',
  'DOCUMENT_UPLOADED',
  'VERIFICATION_EXECUTED',
  'VERIFICATION_REPORT_GENERATED',
  'DISCREPANCY_REVIEWED',
  'MULTI_APP_FINDING_REVIEWED',
  'RULE_CREATED',
  'RULE_UPDATED',
  'SOURCE_AUTHORITY_UPDATED',
  'SETTINGS_UPDATED',
  'USER_ROLE_UPDATED',
  'OFFICER_SIGNED_IN',
];

export default function AuditTrailPage() {
  const { apiFetch, user } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [entityFilter, setEntityFilter] = useState('all');

  const loadLogs = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (actionFilter !== 'all') params.set('action', actionFilter);
    if (entityFilter !== 'all') params.set('entityType', entityFilter);

    try {
      const res = await apiFetch(`/api/audit?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { logs: AuditLog[]; totalCount: number };
        setLogs(data.logs);
        setTotalCount(data.totalCount);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, q, actionFilter, entityFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLogs();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  const handleExportCsv = () => {
    const header = ['Timestamp', 'Officer', 'Role', 'Activity', 'Case', 'Details'];
    const rows = logs.map((l) => [
      l.timestamp,
      l.actorName,
      ROLE_LABELS[l.actorRole] ?? l.actorRole,
      formatActionLabel(l.action),
      l.caseNumber ?? '',
      `"${l.details.replace(/"/g, '""')}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `govgraph_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppShell
      title="Audit Trail"
      actions={
        <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={logs.length === 0}>
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Export CSV
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3.5 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="h-4 w-4 text-[#7A766E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search audit events"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search officer, case number, or activity..."
              className="w-full h-9 pl-9 pr-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
            />
          </div>

          <select
            aria-label="Filter by activity type"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
          >
            {ACTION_OPTIONS.map((act) => (
              <option key={act} value={act}>
                {act === 'all' ? 'All Activities' : formatActionLabel(act)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by record type"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
          >
            <option value="all">All Records</option>
            <option value="application">Application</option>
            <option value="document">Document</option>
            <option value="discrepancy">Discrepancy</option>
            <option value="rule">Policy Rule</option>
            <option value="user">Officer Account</option>
            <option value="system">Configuration</option>
          </select>

          <span className="text-xs font-mono text-[#7A766E] tabular-nums ml-auto">
            {logs.length} / {totalCount}
          </span>
        </div>

        <div className="bg-[#FCFBF8] border border-[#D6D1C5] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#7A766E]">Loading audit trail...</div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#7A766E]">
              No activity matches the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D6D1C5] bg-[#EDEAE2]/60 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
                    <th className="py-2.5 px-4 font-semibold">Date &amp; Time (UTC)</th>
                    <th className="py-2.5 px-3 font-semibold">Officer</th>
                    <th className="py-2.5 px-3 font-semibold">Activity</th>
                    <th className="py-2.5 px-3 font-semibold">Case</th>
                    <th className="py-2.5 px-4 font-semibold">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#EDEAE2]/40">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#52504B] tabular-nums whitespace-nowrap">
                        {log.timestamp.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-[#161615]">{log.actorName}</div>
                        <div className="text-[11px] text-[#7A766E]">
                          {ROLE_LABELS[log.actorRole] ?? log.actorRole}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#153B2F] whitespace-nowrap">
                        {formatActionLabel(log.action)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                        {log.applicationId && log.caseNumber ? (
                          <Link
                            href={`/review?case=${log.applicationId}`}
                            className="text-[#153B2F] hover:underline"
                          >
                            {log.caseNumber}
                          </Link>
                        ) : (
                          <span className="text-[#7A766E]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[#3D3B37] leading-relaxed">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
