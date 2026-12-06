'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X, LogIn } from 'lucide-react';
import { useAuth } from './auth-provider';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { toast } from 'sonner';

const PRIMARY_NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/applications', label: 'Applications' },
  { href: '/documents', label: 'Documents' },
  { href: '/graph', label: 'Graph' },
  { href: '/review', label: 'Case Review' },
];

const SECONDARY_NAV = [
  { href: '/discrepancies', label: 'Discrepancies' },
  { href: '/rules', label: 'Rules & Authority' },
  { href: '/audit', label: 'Audit Trail' },
  { href: '/settings', label: 'Settings' },
];

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrator',
  senior_officer: 'Senior Officer',
  officer: 'Verification Officer',
  auditor: 'Auditor',
};

export function AppShell({
  title,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const {
    user,
    loading,
    availableOfficers,
    signInWithCredentials,
    switchOfficerSession,
    signOut,
  } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    const res = await signInWithCredentials(emailInput, passwordInput);
    setSubmitting(false);
    if (res.ok) {
      setAuthModalOpen(false);
      setPasswordInput('');
      toast.success('Signed in');
    } else {
      setAuthError(res.error ?? 'Invalid credentials');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F3EE] flex items-center justify-center">
        <div className="font-mono text-xs text-[#52504B]">Loading workspace...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F3EE] text-[#161615]">
      {/* Minimal 3-Zone Top Bar */}
      <header className="h-14 bg-[#FCFBF8] border-b border-[#D6D1C5] px-4 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-30">
        {/* Zone 1: Wordmark */}
        <Link
          href="/"
          className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold tracking-tight text-[#161615] whitespace-nowrap shrink-0"
        >
          GovGraph
        </Link>

        {/* Zone 2: 5 Core Workflow Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-[13px]"
        >
          {PRIMARY_NAV.map((item) => {
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors ${
                  active
                    ? 'text-[#153B2F] font-semibold border-b-2 border-[#153B2F]'
                    : 'text-[#52504B] hover:text-[#161615]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Secondary Menu Drawer Toggle */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[2px] border border-[#D6D1C5] text-xs font-medium text-[#3D3B37] hover:bg-[#EDEAE2] hover:text-[#161615] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Menu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Menu</span>
          </button>
        </div>
      </header>

      {/* Slide-Over Menu Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#161615]/30"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[82vw] bg-[#FCFBF8] border-l border-[#D6D1C5] flex flex-col">
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#D6D1C5] shrink-0">
              <span className="font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#161615]">
                Navigation
              </span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
                className="p-1.5 rounded-[2px] text-[#52504B] hover:bg-[#EDEAE2] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 py-4 px-3 overflow-y-auto space-y-4">
              <div className="space-y-0.5 md:hidden">
                {PRIMARY_NAV.map((item) => {
                  const active =
                    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={`block px-3 py-2 rounded-[2px] text-[13px] ${
                        active
                          ? 'bg-[#153B2F] text-[#FCFBF8] font-medium'
                          : 'text-[#3D3B37] hover:bg-[#EDEAE2]'
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </div>

              <div className="space-y-0.5">
                {SECONDARY_NAV.map((item) => {
                  const active = pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={`block px-3 py-2 rounded-[2px] text-[13px] ${
                        active
                          ? 'bg-[#153B2F] text-[#FCFBF8] font-medium'
                          : 'text-[#3D3B37] hover:bg-[#EDEAE2]'
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </nav>

            <div className="px-4 py-3.5 border-t border-[#D6D1C5] bg-[#EDEAE2]/40 text-xs text-[#52504B] space-y-1 shrink-0">
              {user ? (
                <>
                  <div className="font-semibold text-[#161615] truncate">{user.name}</div>
                  <div className="text-[11px] truncate">
                    {ROLE_LABELS[user.role] ?? user.role} · {user.badgeId}
                  </div>
                  <div className="pt-2 flex items-center gap-2.5 border-t border-[#D6D1C5]/70 mt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setAuthModalOpen(true);
                      }}
                      className="font-mono text-[11px] font-medium text-[#153B2F] hover:underline cursor-pointer"
                    >
                      Switch Role
                    </button>
                    <span aria-hidden="true" className="text-[#C2BCB0]">
                      /
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        signOut();
                      }}
                      className="font-mono text-[11px] text-[#7A766E] hover:text-[#161615] hover:underline cursor-pointer"
                    >
                      Sign Out
                    </button>
                  </div>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={() => {
                    setMenuOpen(false);
                    setAuthModalOpen(true);
                  }}
                  className="w-full"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Officer Sign In
                </Button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 px-4 lg:px-8 py-6 max-w-[1320px] w-full mx-auto">
        {!user ? (
          <div className="bg-[#FCFBF8] border border-[#D6D1C5] rounded-[2px] p-8 max-w-md mx-auto mt-10 text-center space-y-4">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-semibold text-[#161615]">
              Officer Sign In Required
            </h2>
            <p className="text-xs text-[#52504B]">
              Sign in with an authorized account to access dossiers and audit records.
            </p>
            <Button onClick={() => setAuthModalOpen(true)}>Sign In</Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-semibold text-[#161615] tracking-tight">
                {title}
              </h1>
              {actions && <div className="flex items-center gap-2">{actions}</div>}
            </div>
            {children}
          </div>
        )}
      </main>

      {/* Officer Authentication & Role Switcher Dialog */}
      <Dialog open={authModalOpen} onOpenChange={setAuthModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Officer Authentication</DialogTitle>
            <DialogDescription>Sign in or switch officer role.</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSignIn} className="space-y-3">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[#3D3B37] mb-1"
              >
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="Official email"
                className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] focus:outline-none focus:ring-1 focus:ring-[#153B2F]"
              />
            </div>
            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[#3D3B37] mb-1"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter password"
                className="w-full h-9 px-3 text-xs border border-[#C2BCB0] rounded-[2px] bg-[#FCFBF8] text-[#161615] focus:outline-none focus:ring-1 focus:ring-[#153B2F]"
              />
            </div>
            {authError && <p className="text-xs text-[#9E2A2B]">{authError}</p>}
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>

          {availableOfficers.length > 0 && (
            <div className="pt-3 border-t border-[#D6D1C5] space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#52504B]">
                Quick Role Switch
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {availableOfficers.map((officer) => (
                  <button
                    key={officer.id}
                    type="button"
                    onClick={async () => {
                      await switchOfficerSession(officer.email);
                      setAuthModalOpen(false);
                      toast.success(
                        `Switched to ${officer.name} (${ROLE_LABELS[officer.role]})`
                      );
                    }}
                    className="flex items-center justify-between px-3 py-2 text-left text-xs border border-[#D6D1C5] rounded-[2px] hover:bg-[#EDEAE2] cursor-pointer"
                  >
                    <div>
                      <span className="font-semibold text-[#161615]">
                        {officer.name}
                      </span>
                      <span className="text-[#7A766E]"> · {officer.email}</span>
                    </div>
                    <span className="font-mono text-[10px] text-[#153B2F] font-semibold">
                      {ROLE_LABELS[officer.role]}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
