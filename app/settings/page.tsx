'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-provider';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { AppSettings, PublicUser, Role } from '@/lib/types';

interface SettingsPayload {
  settings: AppSettings;
  users: PublicUser[];
  currentUser: PublicUser;
}

const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  senior_officer: 'Senior Officer',
  officer: 'Verification Officer',
  auditor: 'Auditor (Read-Only)',
};

export default function SettingsPage() {
  const { apiFetch, user } = useAuth();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [form, setForm] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const canEdit = user?.role === 'admin' || user?.role === 'senior_officer';
  const isAdmin = user?.role === 'admin';

  const loadSettings = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await apiFetch('/api/settings');
      if (res.ok) {
        const payload = (await res.json()) as SettingsPayload;
        setData(payload);
        setForm(payload.settings);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSettings();
    }, 0);
    return () => clearTimeout(t);
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: form }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        toast.error(err.error ?? 'Failed to save settings');
        return;
      }
      toast.success('Settings saved');
      await loadSettings();
    } finally {
      setSaving(false);
    }
  };

  const handleRoleUpdate = async (userId: string, role: Role) => {
    const res = await apiFetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userRoleUpdate: { userId, role } }),
    });
    if (!res.ok) {
      toast.error('Administrator role required');
      return;
    }
    toast.success('Role updated');
    await loadSettings();
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset_seed' }),
      });
      if (res.ok) {
        toast.success('Case workspace reset');
        await loadSettings();
      }
    } finally {
      setResetting(false);
    }
  };

  return (
    <AppShell
      title="Settings"
      actions={
        <Button
          size="sm"
          variant="outline"
          disabled={!canEdit || resetting}
          onClick={handleReset}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {resetting ? 'Resetting...' : 'Reset Workspace'}
        </Button>
      }
    >
      {loading || !data || !form ? (
        <div className="p-8 text-xs text-[#7A766E]">Loading settings...</div>
      ) : (
        <div className="space-y-5 max-w-4xl">
          {/* Account */}
          <section className="bg-[#FCFBF8] border border-[#D6D1C5] p-5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-semibold text-[#161615] mb-3">
              Account
            </h2>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <dt className="text-[#7A766E]">Officer</dt>
                <dd className="font-semibold text-[#161615] mt-0.5">{data.currentUser.name}</dd>
              </div>
              <div>
                <dt className="text-[#7A766E]">Badge ID</dt>
                <dd className="font-mono text-[#161615] mt-0.5">{data.currentUser.badgeId}</dd>
              </div>
              <div>
                <dt className="text-[#7A766E]">Department</dt>
                <dd className="text-[#161615] mt-0.5">{data.currentUser.department}</dd>
              </div>
              <div>
                <dt className="text-[#7A766E]">Role</dt>
                <dd className="font-semibold text-[#153B2F] mt-0.5">
                  {ROLE_LABELS[data.currentUser.role]}
                </dd>
              </div>
            </dl>
          </section>

          {/* Engine Controls */}
          <section className="bg-[#FCFBF8] border border-[#D6D1C5] p-5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-sm font-semibold text-[#161615] mb-4">
              Verification Engine
            </h2>
            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="cfg-ocr" className="block font-medium text-[#3D3B37] mb-1">
                    Extraction Pipeline
                  </label>
                  <select
                    id="cfg-ocr"
                    disabled={!canEdit}
                    value={form.ocrEngine}
                    onChange={(e) =>
                      setForm({ ...form, ocrEngine: e.target.value as AppSettings['ocrEngine'] })
                    }
                    className="w-full h-9 px-2 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  >
                    <option value="Structured Text + PDF Parser">
                      Structured Text + PDF Parser
                    </option>
                    <option value="Deterministic Field Extractor">
                      Deterministic Field Extractor
                    </option>
                    <option value="Hybrid Vision + Deterministic">
                      Hybrid Vision + Deterministic
                    </option>
                  </select>
                </div>

                <div>
                  <label htmlFor="cfg-name" className="block font-medium text-[#3D3B37] mb-1">
                    Name Threshold
                  </label>
                  <input
                    id="cfg-name"
                    type="number"
                    step="0.01"
                    min="0.5"
                    max="1"
                    disabled={!canEdit}
                    value={form.nameSimilarityThreshold}
                    onChange={(e) =>
                      setForm({ ...form, nameSimilarityThreshold: Number(e.target.value) })
                    }
                    className="w-full h-9 px-3 font-mono border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  />
                </div>

                <div>
                  <label htmlFor="cfg-inc" className="block font-medium text-[#3D3B37] mb-1">
                    Income Tolerance (%)
                  </label>
                  <input
                    id="cfg-inc"
                    type="number"
                    min="1"
                    max="50"
                    disabled={!canEdit}
                    value={form.incomeVarianceTolerancePct}
                    onChange={(e) =>
                      setForm({ ...form, incomeVarianceTolerancePct: Number(e.target.value) })
                    }
                    className="w-full h-9 px-3 font-mono border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  />
                </div>

                <div>
                  <label htmlFor="cfg-stale" className="block font-medium text-[#3D3B37] mb-1">
                    Max Record Age (Days)
                  </label>
                  <input
                    id="cfg-stale"
                    type="number"
                    min="30"
                    max="1825"
                    disabled={!canEdit}
                    value={form.recordStalenessDays}
                    onChange={(e) =>
                      setForm({ ...form, recordStalenessDays: Number(e.target.value) })
                    }
                    className="w-full h-9 px-3 font-mono border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#E5E0D5]">
                <label className="flex items-center gap-2.5 text-[#3D3B37]">
                  <Switch
                    checked={form.requireDualSignoffCritical}
                    disabled={!canEdit}
                    onCheckedChange={(checked) =>
                      setForm({ ...form, requireDualSignoffCritical: checked })
                    }
                  />
                  <span>Require Senior Officer sign-off on critical findings</span>
                </label>
                <Button type="submit" size="sm" disabled={!canEdit || saving}>
                  {saving ? 'Saving...' : 'Save'}
                </Button>
              </div>
            </form>
          </section>

          {/* Officer Roles */}
          <section className="bg-[#FCFBF8] border border-[#D6D1C5] overflow-hidden">
            <div className="px-5 py-3 border-b border-[#D6D1C5] bg-[#EDEAE2]/50 font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
              Officer Roles
            </div>
            <table className="w-full text-left text-xs">
              <tbody className="divide-y divide-[#E5E0D5]">
                {data.users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-5 font-medium text-[#161615]">{u.name}</td>
                    <td className="py-2.5 px-3 text-[#7A766E]">{u.department}</td>
                    <td className="py-2.5 px-5 text-right">
                      <select
                        aria-label={`Role for ${u.name}`}
                        disabled={!isAdmin || u.id === data.currentUser.id}
                        value={u.role}
                        onChange={(e) => handleRoleUpdate(u.id, e.target.value as Role)}
                        className="h-8 px-2 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8]"
                      >
                        <option value="admin">Administrator</option>
                        <option value="senior_officer">Senior Officer</option>
                        <option value="officer">Verification Officer</option>
                        <option value="auditor">Auditor (Read-Only)</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </AppShell>
  );
}
