'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SeverityText } from '@/components/severity-text';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DISCREPANCY_TYPE_LABELS,
  DiscrepancyType,
  DOCUMENT_TYPE_LABELS,
  SERVICE_LABELS,
  ServiceSourceAuthorityPolicy,
  ServiceType,
  Severity,
  SOURCE_AUTHORITY_TIER_LABELS,
  SourceAuthorityEntry,
  SourceAuthorityTier,
  VerificationRule,
} from '@/lib/types';

export default function RulesManagementPage() {
  const { apiFetch, user } = useAuth();
  const [activeTab, setActiveTab] = useState<'rules' | 'authority'>('rules');
  const [rules, setRules] = useState<VerificationRule[]>([]);
  const [policies, setPolicies] = useState<ServiceSourceAuthorityPolicy[]>([]);
  const [selectedPolicyService, setSelectedPolicyService] = useState<ServiceType>('ration_card');
  const [editingEntries, setEditingEntries] = useState<SourceAuthorityEntry[]>([]);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [editingThresholds, setEditingThresholds] = useState<Record<string, string>>({});
  const [editingSeverities, setEditingSeverities] = useState<Record<string, Severity>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newRule, setNewRule] = useState({
    code: 'GG-CUS-011',
    name: '',
    discrepancyType: 'income_mismatch' as DiscrepancyType,
    severity: 'high' as Severity,
    threshold: '12',
    serviceType: 'housing_assistance' as ServiceType,
    legalReference: 'Municipal Housing Act §14.2',
    description: '',
  });

  const canEditRules = user?.role === 'admin' || user?.role === 'senior_officer';

  const loadRulesAndPolicies = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [rulesRes, policiesRes] = await Promise.all([
        apiFetch('/api/rules'),
        apiFetch('/api/source-authority'),
      ]);
      if (rulesRes.ok) {
        const data = (await rulesRes.json()) as { rules: VerificationRule[] };
        setRules(data.rules);
        const threshMap: Record<string, string> = {};
        const sevMap: Record<string, Severity> = {};
        for (const r of data.rules) {
          threshMap[r.id] = String(r.threshold);
          sevMap[r.id] = r.severity;
        }
        setEditingThresholds(threshMap);
        setEditingSeverities(sevMap);
      }
      if (policiesRes.ok) {
        const pData = (await policiesRes.json()) as { policies: ServiceSourceAuthorityPolicy[] };
        setPolicies(pData.policies);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadRulesAndPolicies();
    }, 0);
    return () => clearTimeout(t);
  }, [loadRulesAndPolicies]);

  useEffect(() => {
    const match = policies.find((p) => p.serviceType === selectedPolicyService);
    if (match) {
      const t = setTimeout(() => {
        setEditingEntries(match.entries.map((e) => ({ ...e })));
      }, 0);
      return () => clearTimeout(t);
    }
  }, [policies, selectedPolicyService]);

  const handleToggleRule = async (rule: VerificationRule, enabled: boolean) => {
    setSavingId(rule.id);
    try {
      const res = await apiFetch(`/api/rules/${rule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = (await res.json()) as { rule?: VerificationRule; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? 'Could not update rule');
        return;
      }
      if (data.rule) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? data.rule! : r)));
        toast.success(`Rule ${rule.code} ${enabled ? 'enabled' : 'disabled'} and cases re-verified`);
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveRuleParams = async (rule: VerificationRule) => {
    const threshold = Number(editingThresholds[rule.id]);
    const severity = editingSeverities[rule.id] ?? rule.severity;
    if (Number.isNaN(threshold) || threshold < 0) {
      toast.error('Threshold must be a valid non-negative number');
      return;
    }

    setSavingId(rule.id);
    try {
      const res = await apiFetch(`/api/rules/${rule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threshold,
          severity,
          ...(rule.discrepancyType === 'outdated_record'
            ? { maxAgeDays: Math.round(threshold) }
            : {}),
        }),
      });
      const data = (await res.json()) as { rule?: VerificationRule; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to update rule');
        return;
      }
      if (data.rule) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? data.rule! : r)));
        toast.success(`Saved policy rule ${rule.code} and re-evaluated dossiers`);
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveSourceAuthority = async () => {
    if (!canEditRules) return;
    setSavingPolicy(true);
    try {
      const res = await apiFetch('/api/source-authority', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceType: selectedPolicyService,
          entries: editingEntries,
        }),
      });
      const data = (await res.json()) as {
        policies?: ServiceSourceAuthorityPolicy[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to save source-authority hierarchy');
        return;
      }
      if (data.policies) {
        setPolicies(data.policies);
        toast.success(
          `Saved ${SERVICE_LABELS[selectedPolicyService]} source-authority hierarchy and re-evaluated dossiers`
        );
      }
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: newRule.code,
          name: newRule.name,
          serviceTypes: [newRule.serviceType],
          discrepancyType: newRule.discrepancyType,
          severity: newRule.severity,
          threshold: Number(newRule.threshold),
          description: newRule.description,
          legalReference: newRule.legalReference,
        }),
      });
      const data = (await res.json()) as { rule?: VerificationRule; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? 'Failed to create rule');
        return;
      }
      toast.success(`Created verification rule ${data.rule?.code}`);
      setCreateOpen(false);
      await loadRulesAndPolicies();
    } finally {
      setCreating(false);
    }
  };

  const visibleRules =
    serviceFilter === 'all'
      ? rules
      : rules.filter((r) => r.serviceTypes.includes(serviceFilter as ServiceType));

  const currentPolicy = policies.find((p) => p.serviceType === selectedPolicyService);

  return (
    <AppShell
      title="Rules & Authority"
      actions={
        activeTab === 'rules' ? (
          <Button size="sm" onClick={() => setCreateOpen(true)} disabled={!canEditRules}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Verification Rule
          </Button>
        ) : (
          <Button
            size="sm"
            variant="teal"
            onClick={handleSaveSourceAuthority}
            disabled={!canEditRules || savingPolicy}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {savingPolicy ? 'Saving Hierarchy...' : 'Save Source Hierarchy'}
          </Button>
        )
      }
    >
      <div className="space-y-4">
        {/* Primary Editorial Mode Switcher */}
        <div className="border-b border-[#D6D1C5] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('rules')}
              className={`pb-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                activeTab === 'rules'
                  ? 'border-[#153B2F] text-[#153B2F] font-semibold'
                  : 'border-transparent text-[#7A766E] hover:text-[#161615]'
              }`}
            >
              Verification Rules ({rules.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('authority')}
              className={`pb-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                activeTab === 'authority'
                  ? 'border-[#153B2F] text-[#153B2F] font-semibold'
                  : 'border-transparent text-[#7A766E] hover:text-[#161615]'
              }`}
            >
              Source Authority ({policies.length} Services)
            </button>
          </div>
          {!canEditRules && (
            <span className="text-xs text-[#7A766E] pb-2">
              Read-only · Senior Officer or Administrator required to edit
            </span>
          )}
        </div>

        {activeTab === 'rules' ? (
          <>
            {/* Service Filter Bar */}
            <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setServiceFilter('all')}
                  className={`px-3 py-1.5 text-xs font-medium cursor-pointer border ${
                    serviceFilter === 'all'
                      ? 'bg-[#153B2F] text-[#FCFBF8] border-[#153B2F]'
                      : 'bg-[#F5F3EE] text-[#52504B] border-[#D6D1C5] hover:bg-[#EDEAE2]'
                  }`}
                >
                  All Services
                </button>
                {(Object.entries(SERVICE_LABELS) as Array<[ServiceType, string]>).map(
                  ([svc, label]) => (
                    <button
                      key={svc}
                      type="button"
                      onClick={() => setServiceFilter(svc)}
                      className={`px-3 py-1.5 text-xs font-medium cursor-pointer border ${
                        serviceFilter === svc
                          ? 'bg-[#153B2F] text-[#FCFBF8] border-[#153B2F]'
                          : 'bg-[#F5F3EE] text-[#52504B] border-[#D6D1C5] hover:bg-[#EDEAE2]'
                      }`}
                    >
                      {label}
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Rules Table */}
            <div className="bg-[#FCFBF8] border border-[#D6D1C5] overflow-hidden">
              {loading ? (
                <div className="p-8 text-center text-sm text-[#7A766E]">
                  Loading verification rules...
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#D6D1C5] bg-[#F5F3EE] text-[#52504B] font-mono text-[10px] uppercase tracking-wider">
                        <th className="py-2.5 px-4 font-semibold">Active</th>
                        <th className="py-2.5 px-3 font-semibold">Rule Code & Policy</th>
                        <th className="py-2.5 px-3 font-semibold">Discrepancy Type</th>
                        <th className="py-2.5 px-3 font-semibold">Severity</th>
                        <th className="py-2.5 px-3 font-semibold">Threshold</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {visibleRules.map((rule) => (
                        <tr key={rule.id} className="hover:bg-[#F5F3EE]/60 align-top">
                          <td className="py-3 px-4">
                            <Switch
                              aria-label={`Toggle ${rule.code}`}
                              checked={rule.enabled}
                              disabled={!canEditRules || savingId === rule.id}
                              onCheckedChange={(checked) => handleToggleRule(rule, checked)}
                            />
                          </td>
                          <td className="py-3 px-3 max-w-md">
                            <div className="font-medium text-[#161615]">
                              <span className="font-mono text-[#153B2F]">{rule.code}</span> · {rule.name}
                            </div>
                            <p className="text-[#52504B] mt-0.5 leading-snug line-clamp-2">
                              {rule.description}
                            </p>
                            <div className="text-[11px] text-[#7A766E] mt-1">
                              {rule.legalReference}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[#161615] whitespace-nowrap">
                            {DISCREPANCY_TYPE_LABELS[rule.discrepancyType]}
                          </td>
                          <td className="py-3 px-3">
                            {canEditRules ? (
                              <select
                                aria-label={`Severity for ${rule.code}`}
                                value={editingSeverities[rule.id] ?? rule.severity}
                                onChange={(e) =>
                                  setEditingSeverities((prev) => ({
                                    ...prev,
                                    [rule.id]: e.target.value as Severity,
                                  }))
                                }
                                className="h-8 px-2 text-xs border border-[#D6D1C5] bg-[#FCFBF8]"
                              >
                                <option value="critical">Critical</option>
                                <option value="high">High</option>
                                <option value="medium">Medium</option>
                                <option value="low">Low</option>
                              </select>
                            ) : (
                              <SeverityText severity={rule.severity} />
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <input
                              type="number"
                              step="0.01"
                              aria-label={`Threshold for ${rule.code}`}
                              disabled={!canEditRules}
                              value={editingThresholds[rule.id] ?? String(rule.threshold)}
                              onChange={(e) =>
                                setEditingThresholds((prev) => ({
                                  ...prev,
                                  [rule.id]: e.target.value,
                                }))
                              }
                              className="w-24 h-8 px-2 font-mono text-xs border border-[#D6D1C5] bg-[#FCFBF8] tabular-nums"
                            />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canEditRules || savingId === rule.id}
                              onClick={() => handleSaveRuleParams(rule)}
                            >
                              {savingId === rule.id ? 'Saving...' : 'Save'}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : (
          /* Source Authority Hierarchies Panel */
          <div className="space-y-4">
            <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.entries(SERVICE_LABELS) as Array<[ServiceType, string]>).map(
                  ([svc, label]) => (
                    <button
                      key={svc}
                      type="button"
                      onClick={() => setSelectedPolicyService(svc)}
                      className={`px-3 py-1.5 text-xs font-medium cursor-pointer border ${
                        selectedPolicyService === svc
                          ? 'bg-[#153B2F] text-[#FCFBF8] border-[#153B2F]'
                          : 'bg-[#F5F3EE] text-[#52504B] border-[#D6D1C5] hover:bg-[#EDEAE2]'
                      }`}
                    >
                      {label}
                    </button>
                  )
                )}
              </div>
              {currentPolicy && (
                <span className="text-xs text-[#7A766E] tabular-nums">
                  Updated {currentPolicy.updatedAt.slice(0, 10)} · {currentPolicy.updatedBy}
                </span>
              )}
            </div>

            <div className="bg-[#FCFBF8] border border-[#D6D1C5] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D6D1C5] bg-[#F5F3EE] text-[#52504B] font-mono text-[10px] uppercase tracking-wider">
                      <th className="py-2.5 px-4 font-semibold">Rank</th>
                      <th className="py-2.5 px-3 font-semibold">Document Type</th>
                      <th className="py-2.5 px-3 font-semibold">Authority Tier</th>
                      <th className="py-2.5 px-3 font-semibold">Default Validity (Days)</th>
                      <th className="py-2.5 px-4 font-semibold">Statutory Authority Basis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E0D5]">
                    {editingEntries.map((entry, index) => (
                      <tr key={entry.documentType} className="hover:bg-[#F5F3EE]/50 align-middle">
                        <td className="py-2.5 px-4 w-20">
                          <input
                            type="number"
                            min={1}
                            max={10}
                            aria-label={`Rank for ${entry.documentType}`}
                            disabled={!canEditRules}
                            value={entry.rank}
                            onChange={(e) => {
                              const nextRank = Math.max(1, Math.min(10, Number(e.target.value) || 1));
                              setEditingEntries((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, rank: nextRank } : item
                                )
                              );
                            }}
                            className="w-16 h-8 px-2 font-mono text-xs border border-[#D6D1C5] bg-[#FCFBF8] tabular-nums"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#161615] whitespace-nowrap">
                          {DOCUMENT_TYPE_LABELS[entry.documentType]}
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            aria-label={`Tier for ${entry.documentType}`}
                            disabled={!canEditRules}
                            value={entry.tier}
                            onChange={(e) => {
                              const nextTier = e.target.value as SourceAuthorityTier;
                              setEditingEntries((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, tier: nextTier } : item
                                )
                              );
                            }}
                            className="h-8 px-2 text-xs font-mono border border-[#D6D1C5] bg-[#FCFBF8]"
                          >
                            {(
                              Object.entries(SOURCE_AUTHORITY_TIER_LABELS) as Array<
                                [SourceAuthorityTier, string]
                              >
                            ).map(([tierVal, label]) => (
                              <option key={tierVal} value={tierVal}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 w-36">
                          <input
                            type="number"
                            min={0}
                            max={36500}
                            aria-label={`Validity days for ${entry.documentType}`}
                            disabled={!canEditRules}
                            value={entry.validityDays}
                            onChange={(e) => {
                              const nextDays = Math.max(0, Number(e.target.value) || 0);
                              setEditingEntries((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, validityDays: nextDays } : item
                                )
                              );
                            }}
                            className="w-24 h-8 px-2 font-mono text-xs border border-[#D6D1C5] bg-[#FCFBF8] tabular-nums"
                          />
                          <span className="ml-1.5 text-[10px] font-mono text-[#7A766E]">
                            {entry.validityDays >= 3650 ? 'Long-term' : 'days'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4">
                          <input
                            type="text"
                            aria-label={`Authority basis for ${entry.documentType}`}
                            disabled={!canEditRules}
                            value={entry.authorityBasis}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditingEntries((prev) =>
                                prev.map((item, idx) =>
                                  idx === index ? { ...item, authorityBasis: val } : item
                                )
                              );
                            }}
                            className="w-full h-8 px-2.5 text-xs border border-[#D6D1C5] bg-[#FCFBF8] text-[#3B3935]"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create Rule Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Deterministic Verification Rule</DialogTitle>
            <DialogDescription>
              Define a statutory policy rule scoped to a government service program.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateRule} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rule-code" className="block text-xs font-medium text-[#52504B] mb-1">
                  Rule Code
                </label>
                <input
                  id="rule-code"
                  required
                  value={newRule.code}
                  onChange={(e) => setNewRule({ ...newRule, code: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono border border-[#D6D1C5] bg-[#FCFBF8]"
                />
              </div>
              <div>
                <label
                  htmlFor="rule-threshold"
                  className="block text-xs font-medium text-[#52504B] mb-1"
                >
                  Threshold Value
                </label>
                <input
                  id="rule-threshold"
                  type="number"
                  step="0.01"
                  required
                  value={newRule.threshold}
                  onChange={(e) => setNewRule({ ...newRule, threshold: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono border border-[#D6D1C5] bg-[#FCFBF8]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="rule-name" className="block text-xs font-medium text-[#52504B] mb-1">
                Policy Rule Name
              </label>
              <input
                id="rule-name"
                required
                value={newRule.name}
                onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
                placeholder="Rule name"
                className="w-full h-9 px-3 text-sm border border-[#D6D1C5] bg-[#FCFBF8]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rule-type" className="block text-xs font-medium text-[#52504B] mb-1">
                  Discrepancy Category
                </label>
                <select
                  id="rule-type"
                  value={newRule.discrepancyType}
                  onChange={(e) =>
                    setNewRule({ ...newRule, discrepancyType: e.target.value as DiscrepancyType })
                  }
                  className="w-full h-9 px-3 text-xs border border-[#D6D1C5] bg-[#FCFBF8]"
                >
                  {(
                    Object.entries(DISCREPANCY_TYPE_LABELS) as Array<[DiscrepancyType, string]>
                  ).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="rule-service"
                  className="block text-xs font-medium text-[#52504B] mb-1"
                >
                  Target Service
                </label>
                <select
                  id="rule-service"
                  value={newRule.serviceType}
                  onChange={(e) =>
                    setNewRule({ ...newRule, serviceType: e.target.value as ServiceType })
                  }
                  className="w-full h-9 px-3 text-xs border border-[#D6D1C5] bg-[#FCFBF8]"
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
              <label htmlFor="rule-ref" className="block text-xs font-medium text-[#52504B] mb-1">
                Statutory / Legal Reference
              </label>
              <input
                id="rule-ref"
                required
                value={newRule.legalReference}
                onChange={(e) => setNewRule({ ...newRule, legalReference: e.target.value })}
                className="w-full h-9 px-3 text-sm border border-[#D6D1C5] bg-[#FCFBF8]"
              />
            </div>

            <div>
              <label htmlFor="rule-desc" className="block text-xs font-medium text-[#52504B] mb-1">
                Rule Description
              </label>
              <textarea
                id="rule-desc"
                rows={2}
                required
                value={newRule.description}
                onChange={(e) => setNewRule({ ...newRule, description: e.target.value })}
                className="w-full p-2.5 text-sm border border-[#D6D1C5] bg-[#FCFBF8]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? 'Creating...' : 'Create Rule'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
