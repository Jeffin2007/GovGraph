'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { PublicUser } from '@/lib/types';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  availableOfficers: PublicUser[];
  loading: boolean;
  signInWithCredentials: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  switchOfficerSession: (email: string) => Promise<void>;
  signOut: () => void;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [availableOfficers, setAvailableOfficers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const tokenRef = useRef<string | null>(null);

  const bootstrapSession = useCallback(async (email = 'marcus.chen@civicverify.gov') => {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, mode: 'bootstrap' }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          token: string;
          user: PublicUser;
          availableOfficers: PublicUser[];
        };
        tokenRef.current = data.token;
        setToken(data.token);
        setUser(data.user);
        setAvailableOfficers(data.availableOfficers ?? []);
      }
    } catch (error) {
      console.error('Session initialization failed:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void bootstrapSession();
    }, 0);
    return () => clearTimeout(t);
  }, [bootstrapSession]);

  const signInWithCredentials = useCallback(
    async (email: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, mode: 'credentials' }),
        });
        const data = (await res.json()) as {
          token?: string;
          user?: PublicUser;
          availableOfficers?: PublicUser[];
          error?: string;
        };
        if (!res.ok || !data.token || !data.user) {
          return { ok: false, error: data.error ?? 'Authentication failed' };
        }
        tokenRef.current = data.token;
        setToken(data.token);
        setUser(data.user);
        if (data.availableOfficers) setAvailableOfficers(data.availableOfficers);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while signing in' };
      }
    },
    []
  );

  const switchOfficerSession = useCallback(async (email: string) => {
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {}),
      },
      body: JSON.stringify({ email, mode: 'bootstrap' }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        token: string;
        user: PublicUser;
        availableOfficers: PublicUser[];
      };
      tokenRef.current = data.token;
      setToken(data.token);
      setUser(data.user);
      setAvailableOfficers(data.availableOfficers ?? []);
    }
  }, []);

  const signOut = useCallback(() => {
    tokenRef.current = null;
    setToken(null);
    setUser(null);
  }, []);

  const apiFetch = useCallback(async (input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (tokenRef.current) {
      headers.set('Authorization', `Bearer ${tokenRef.current}`);
    }
    return fetch(input, { ...init, headers });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        availableOfficers,
        loading,
        signInWithCredentials,
        switchOfficerSession,
        signOut,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
