'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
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
import { ApplicationStatusText, SeverityText } from '@/components/severity-text';
import {
  APPLICATION_STATUS_LABELS,
  ApplicationRecord,
  ApplicationStatus,
  SERVICE_LABELS,
  ServiceType,
  Severity,
} from '@/lib/types';

interface EnrichedApplication extends ApplicationRecord {
  documentCount: number;
  totalDiscrepancyCount: number;
  openDiscrepancyCount: number;
  highestSeverity: Severity | 'none';
}

function ApplicationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { apiFetch, user } = useAuth();
  const [applications, setApplications] = useState<EnrichedApplication[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [serviceFilter, setServiceFilter] = useState(searchParams.get('service') ?? 'all');
  const [riskFilter, setRiskFilter] = useState(searchParams.get('risk') ?? 'all');

  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    applicantName: '',
    nationalId: '',
    dateOfBirth: '1986-04-12',
    primaryAddress: '',
    declaredAnnualIncome: '280000',
    declaredHouseholdSize: '3',
    serviceType: 'ration_card' as ServiceType,
    district: 'Northbridge Ward',
  });

  const loadApplications = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (serviceFilter !== 'all') params.set('serviceType', serviceFilter);
    if (riskFilter !== 'all') params.set('risk', riskFilter);

    try {
      const res = await apiFetch(`/api/applications?${params.toString()}`);
      if (!res.ok) throw new Error('Unable to load applications');
      const data = (await res.json()) as {
        applications: EnrichedApplication[];
        totalCount: number;
      };
      setApplications(data.applications);
      setTotalCount(data.totalCount);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load cases');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user, q, statusFilter, serviceFilter, riskFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadApplications();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadApplications]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setCreating(true);
    try {
      const res = await apiFetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicantName: form.applicantName,
          nationalId: form.nationalId,
          dateOfBirth: form.dateOfBirth,
          primaryAddress: form.primaryAddress,
          declaredAnnualIncome: Number(form.declaredAnnualIncome),
          declaredHouseholdSize: Number(form.declaredHouseholdSize),
          serviceType: form.serviceType,
          district: form.district,
        }),
      });
      const data = (await res.json()) as { application?: ApplicationRecord; error?: string };
      if (!res.ok) {
        setFormError(data.error ?? 'Validation failed. Please check all fields.');
        return;
      }
      toast.success(`Case ${data.application?.caseNumber} created — upload supporting documents`);
      setCreateOpen(false);
      setForm({
        applicantName: '',
        nationalId: '',
        dateOfBirth: '1986-04-12',
        primaryAddress: '',
        declaredAnnualIncome: '280000',
        declaredHouseholdSize: '3',
        serviceType: 'ration_card',
        district: 'Northbridge Ward',
      });
      if (data.application?.id) {
        router.push(`/documents?case=${data.application.id}`);
      } else {
        await loadApplications();
      }
    } catch {
      setFormError('Network error while creating case');
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell
      title="Applications"
      actions={
        <Button
          size="sm"
          onClick={() => setCreateOpen(true)}
          disabled={user?.role === 'auditor'}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Application
        </Button>
      }
    >
      <div className="space-y-4">
        {/* Filter Bar */}
        <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3.5 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="h-4 w-4 text-[#7A766E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search applications"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search case number, applicant, district, or address..."
              className="w-full h-9 pl-9 pr-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] focus:outline-none focus:ring-1 focus:ring-[#153B2F]"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
          >
            <option value="all">All Statuses</option>
            {(Object.entries(APPLICATION_STATUS_LABELS) as Array<[ApplicationStatus, string]>).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              )
            )}
          </select>

          <select
            aria-label="Filter by government service"
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
          >
            <option value="all">All Services</option>
            {(Object.entries(SERVICE_LABELS) as Array<[ServiceType, string]>).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              )
            )}
          </select>

          <select
            aria-label="Filter by discrepancy risk"
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            className="h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
          >
            <option value="all">All Cases</option>
            <option value="flagged">Flagged Discrepancies</option>
            <option value="critical">Critical Findings</option>
            <option value="clean">No Open Discrepancies</option>
          </select>

          <div className="text-xs text-[#7A766E] font-mono tabular-nums ml-auto">
            {applications.length} / {totalCount}
          </div>
        </div>

        {/* Applications Table */}
        <div className="bg-[#FCFBF8] border border-[#D6D1C5] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#7A766E]">
              Loading applications...
            </div>
          ) : applications.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <div className="text-sm font-medium text-[#161615]">
                No matching applications
              </div>
              <p className="text-xs text-[#7A766E]">
                Adjust your search or filters, or create a new application.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D6D1C5] bg-[#EDEAE2]/60 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
                    <th className="py-2.5 px-4 font-semibold">Case ID</th>
                    <th className="py-2.5 px-3 font-semibold">Applicant</th>
                    <th className="py-2.5 px-3 font-semibold">Service</th>
                    <th className="py-2.5 px-3 font-semibold">District</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Docs</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Open</th>
                    <th className="py-2.5 px-3 font-semibold">Severity</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {applications.map((app) => (
                    <tr key={app.id} className="hover:bg-[#EDEAE2]/40 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-[#161615] whitespace-nowrap">
                        {app.caseNumber}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-[#161615]">{app.applicantName}</div>
                        <div className="text-[11px] font-mono text-[#7A766E] tabular-nums">
                          {app.nationalIdMasked} · DOB {app.dateOfBirth}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[#3D3B37]">
                        {SERVICE_LABELS[app.serviceType]}
                      </td>
                      <td className="py-2.5 px-3 text-[#52504B]">{app.district}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#161615]">
                        {app.documentCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            app.openDiscrepancyCount > 0
                              ? 'text-[#9E2A2B] font-semibold'
                              : 'text-[#7A766E]'
                          }
                        >
                          {app.openDiscrepancyCount}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <SeverityText severity={app.highestSeverity} />
                      </td>
                      <td className="py-2.5 px-3">
                        <ApplicationStatusText status={app.status} />
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3 font-mono text-[11px]">
                        <Link
                          href={`/documents?case=${app.id}`}
                          className="text-[#52504B] hover:text-[#161615] hover:underline"
                        >
                          Docs
                        </Link>
                        <Link
                          href={`/graph?case=${app.id}`}
                          className="text-[#1D5C4B] hover:underline font-medium"
                        >
                          Graph
                        </Link>
                        <Link
                          href={`/review?case=${app.id}`}
                          className="text-[#153B2F] hover:underline font-semibold"
                        >
                          Review
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Create New Application Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>New Application</DialogTitle>
            <DialogDescription>
              Enter declared citizen details. Consistency checks run automatically upon creation.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="new-name" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  Applicant Full Name
                </label>
                <input
                  id="new-name"
                  required
                  value={form.applicantName}
                  onChange={(e) => setForm({ ...form, applicantName: e.target.value })}
                  placeholder="Full legal name"
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
                />
              </div>
              <div>
                <label htmlFor="new-nid" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  National ID Number
                </label>
                <input
                  id="new-nid"
                  required
                  value={form.nationalId}
                  onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
                  placeholder="National ID"
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="new-dob" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  Date of Birth
                </label>
                <input
                  id="new-dob"
                  type="date"
                  required
                  value={form.dateOfBirth}
                  onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-service" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  Government Service
                </label>
                <select
                  id="new-service"
                  value={form.serviceType}
                  onChange={(e) =>
                    setForm({ ...form, serviceType: e.target.value as ServiceType })
                  }
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
                >
                  {(Object.entries(SERVICE_LABELS) as Array<[ServiceType, string]>).map(
                    ([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="new-address" className="block text-xs font-medium text-[#3D3B37] mb-1">
                Primary Residential Address
              </label>
              <input
                id="new-address"
                required
                value={form.primaryAddress}
                onChange={(e) => setForm({ ...form, primaryAddress: e.target.value })}
                placeholder="Street, ward, postal code"
                className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="new-income" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  Declared Income (₹)
                </label>
                <input
                  id="new-income"
                  type="number"
                  min={0}
                  required
                  value={form.declaredAnnualIncome}
                  onChange={(e) => setForm({ ...form, declaredAnnualIncome: e.target.value })}
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-size" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  Household Size
                </label>
                <input
                  id="new-size"
                  type="number"
                  min={1}
                  max={25}
                  required
                  value={form.declaredHouseholdSize}
                  onChange={(e) => setForm({ ...form, declaredHouseholdSize: e.target.value })}
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-district" className="block text-xs font-medium text-[#3D3B37] mb-1">
                  District / Ward
                </label>
                <input
                  id="new-district"
                  required
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                  className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615]"
                />
              </div>
            </div>

            {formError && <p className="text-xs text-[#9E2A2B]">{formError}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? 'Creating...' : 'Create Application'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F3EE]" />}>
      <ApplicationsContent />
    </Suspense>
  );
}
