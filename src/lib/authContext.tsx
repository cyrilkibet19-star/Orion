import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { turnOffPush } from './push';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, authFetch, logOut, refreshConfirmation, signInWithGoogle } from './firebase';

export interface BranchInfo {
  id: number;
  code: string;
  name: string;
  location: string;
  poolSpec: string;
  mpesaPaybill: string;
  active: boolean;
}

export interface SessionProfile {
  user: {
    id: number;
    uid: string;
    email: string;
    displayName: string;
    mfaVerified: boolean;
  };
  emailVerified: boolean;
  inactive: { requestedOn: string | null } | null;
  activeRole: string;
  activeBranchId: number;
  capabilities: string[];
  branches: BranchInfo[];
  memberships: Array<{ id: number; role: string; branchId: number | null; isActive: boolean }>;
}

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  authLoading: boolean;
  session: SessionProfile | null;
  sessionError: string | null;
  /** This email was invited by Orion, so it must be confirmed before anything opens. */
  mustConfirm: boolean;
  selectedBranchId: number;
  setSelectedBranchId: (id: number) => void;
  signIn: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshSession: () => Promise<void>;
  switchRole: (role: string, branchId?: number) => Promise<void>;
  verifyMfa: (code: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const PRIVILEGED_ROLES = new Set([
  'superadmin',
  'owner',
  'general_manager',
  'branch_finance_admin',
]);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState<SessionProfile | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [mustConfirm, setMustConfirm] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(1);

  const bootstrap = useCallback(async () => {
    try {
      await refreshConfirmation();
      const res = await authFetch('/api/auth/bootstrap', { method: 'POST' });
      const data = await res.json();
      setMustConfirm(data.code === 'EMAIL_NOT_VERIFIED');
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initialize session');
      }
      setSessionError(null);
      setSession(data);
      setSelectedBranchId((prev) => prev || data.activeBranchId || data.branches?.[0]?.id || 1);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Session error');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await bootstrap();
      } else {
        setSession(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, [bootstrap]);

  const signIn = async () => {
    await signInWithGoogle();
  };

  const signOutUser = async () => {
    await Promise.race([turnOffPush().catch(() => {}), new Promise((ok) => setTimeout(ok, 3_000))]);
    await logOut();
    setSession(null);
  };

  const switchRole = async (role: string, branchId?: number) => {
    const requestedBranch = branchId ?? selectedBranchId;
    const res = await authFetch('/api/auth/switch-role', {
      method: 'POST',
      body: JSON.stringify({
        role,
        branchId: requestedBranch > 0 ? requestedBranch : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to switch role');
    setSession((prev) =>
      prev
        ? {
            ...prev,
            activeRole: data.activeRole,
            activeBranchId: data.activeBranchId,
            capabilities: data.capabilities,
            user: { ...prev.user, mfaVerified: data.mfaVerified },
          }
        : prev,
    );
  };

  const verifyMfa = async (code: string) => {
    const res = await authFetch('/api/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'MFA verification failed');
    setSession((prev) =>
      prev ? { ...prev, user: { ...prev.user, mfaVerified: true } } : prev,
    );
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        authLoading,
        session,
        sessionError,
        mustConfirm,
        selectedBranchId,
        setSelectedBranchId,
        signIn,
        signOutUser,
        refreshSession: bootstrap,
        switchRole,
        verifyMfa,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function useCapabilities() {
  const { session } = useAuth();
  const caps = new Set(session?.capabilities ?? []);
  const role = session?.activeRole ?? 'guest';
  return {
    role,
    capabilities: session?.capabilities ?? [],
    has: (cap: string) => role === 'superadmin' || caps.has(cap),
    isSuperadmin: role === 'superadmin',
    isStaff: session ? session.activeRole !== 'parent' : false,
    isPrivileged: session ? PRIVILEGED_ROLES.has(session.activeRole) : false,
    mfaVerified: role === 'superadmin' || (session?.user.mfaVerified ?? false),
  };
}
