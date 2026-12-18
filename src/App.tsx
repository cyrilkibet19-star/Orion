import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth, useCapabilities } from './lib/authContext';
import { AdminShell, CoachShell, ParentShell } from './components/Shells';
import { MfaGate } from './components/MfaGate';
import { OrionCrest } from './components/BrandMark';

// Lazy-loaded, code-split route groups per Phase 0 specification
const PublicLanding = lazy(() => import('./pages/PublicLanding'));

// Parent PWA bundle
const ParentHome = lazy(() => import('./pages/parent/ParentHome'));
const ParentOnboarding = lazy(() => import('./pages/parent/ParentOnboarding'));
const ParentPayments = lazy(() => import('./pages/parent/ParentPayments'));
const ParentShop = lazy(() => import('./pages/parent/ParentShop'));
const ParentEvents = lazy(() => import('./pages/parent/ParentEvents'));
const ParentPreferences = lazy(() => import('./pages/parent/ParentPreferences'));
const ParentDocuments = lazy(() => import('./pages/parent/ParentDocuments'));

// Coach PWA bundle
const CoachAttendance = lazy(() => import('./pages/coach/CoachAttendance'));
const CoachAssessments = lazy(() => import('./pages/coach/CoachAssessments'));

// Admin Console bundle
const OwnerDashboard = lazy(() => import('./pages/admin/OwnerDashboard'));
const AdminInbox = lazy(() => import('./pages/admin/AdminInbox'));
const AdminClient360 = lazy(() => import('./pages/admin/AdminClient360'));
const AdminAssessments = lazy(() => import('./pages/admin/AdminAssessments'));
const AdminTraining = lazy(() => import('./pages/admin/AdminTraining'));
const AdminBillingRuns = lazy(() => import('./pages/admin/AdminBillingRuns'));
const AdminPaymentVerify = lazy(() => import('./pages/admin/AdminPaymentVerify'));
const AdminDaraja = lazy(() => import('./pages/admin/AdminDaraja'));
const AdminShop = lazy(() => import('./pages/admin/AdminShop'));
const AdminEvents = lazy(() => import('./pages/admin/AdminEvents'));
const AdminComms = lazy(() => import('./pages/admin/AdminComms'));
const AdminSyncConflicts = lazy(() => import('./pages/admin/AdminSyncConflicts'));
const SuperadminConsole = lazy(() => import('./pages/admin/SuperadminConsole'));
const AdminFamilyDocuments = lazy(() => import('./pages/admin/AdminFamilyDocuments'));
const AdminAssistedOnboarding = lazy(() => import('./pages/admin/AdminAssistedOnboarding'));

const LoadingScreen: React.FC = () => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
    <div className="flex items-center gap-3 text-sm font-medium text-[#0B1F3A]">
      <OrionCrest className="h-8 w-8 animate-pulse" />
      <span>Loading Orion Aquatics...</span>
    </div>
  </div>
);

const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, authLoading, session, sessionError, signIn } = useAuth();

  if (authLoading) return <LoadingScreen />;

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#0B1F3A] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 border border-slate-200 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <OrionCrest className="h-9 w-9" />
            <div>
              <h1 className="font-display text-xl font-bold text-[#0B1F3A]">
                Sign in to Orion Aquatics
              </h1>
              <p className="text-xs text-slate-500">The Swimming Constellation Portal</p>
            </div>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Authenticate with Google to access your Parent PWA, Coach Poolside Register, or Admin
            Operations Console.
          </p>
          <button
            type="button"
            onClick={() => signIn()}
            className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white hover:bg-[#0369A1] transition-colors"
          >
            Continue with Google
          </button>
        </div>
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
          {sessionError}
        </div>
      </div>
    );
  }

  if (!session) return <LoadingScreen />;

  return <>{children}</>;
};

const CoachGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isStaff } = useCapabilities();
  const { switchRole } = useAuth();

  if (!isStaff) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
            Coach Portal Access
          </h2>
          <p className="text-sm text-slate-600">
            Your active session role is currently Parent. Switch to Coach PWA to access poolside
            registers and assessments.
          </p>
          <button
            type="button"
            onClick={() => switchRole('coach')}
            className="w-full rounded-xl bg-[#0284C7] py-2.5 text-xs font-semibold text-white"
          >
            Switch to Coach PWA
          </button>
        </div>
      </div>
    );
  }

  return <CoachShell>{children}</CoachShell>;
};

const AdminGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isPrivileged } = useCapabilities();
  const { switchRole } = useAuth();

  if (!isPrivileged) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
            Privileged Staff Console
          </h2>
          <p className="text-sm text-slate-600">
            Admin routes require a Branch &amp; Finance Admin, General Manager, Owner, or Superadmin
            role and mandatory MFA verification.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => switchRole('branch_finance_admin')}
              className="rounded-xl border border-slate-300 py-2.5 text-xs font-semibold text-[#0B1F3A]"
            >
              Branch &amp; Finance Admin
            </button>
            <button
              type="button"
              onClick={() => switchRole('owner')}
              className="rounded-xl bg-[#0B1F3A] py-2.5 text-xs font-semibold text-white"
            >
              Switch to Owner
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <MfaGate>
      <AdminShell>{children}</AdminShell>
    </MfaGate>
  );
};

const SuperadminGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isSuperadmin } = useCapabilities();
  const { switchRole } = useAuth();

  if (!isSuperadmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
            Superadmin Engineering Directory
          </h2>
          <p className="text-sm text-slate-600">
            Switch your active role to Superadmin to browse every Public, Parent, Coach, Finance,
            and Admin screen from a single console.
          </p>
          <button
            type="button"
            onClick={() => switchRole('superadmin')}
            className="w-full rounded-xl bg-[#0B1F3A] py-2.5 text-xs font-semibold text-white hover:bg-slate-900"
          >
            Switch to Superadmin (All Pages)
          </button>
        </div>
      </div>
    );
  }

  return <AdminShell>{children}</AdminShell>;
};

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<LoadingScreen />}>
          <Routes>
            {/* Public Bundle */}
            <Route path="/" element={<PublicLanding />} />

            {/* Parent PWA Bundle */}
            <Route
              path="/parent"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentHome />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/onboarding"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentOnboarding />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/documents"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentDocuments />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/payments"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentPayments />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/shop"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentShop />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/events"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentEvents />
                  </ParentShell>
                </AuthGate>
              }
            />
            <Route
              path="/parent/preferences"
              element={
                <AuthGate>
                  <ParentShell>
                    <ParentPreferences />
                  </ParentShell>
                </AuthGate>
              }
            />

            {/* Coach PWA Bundle */}
            <Route
              path="/coach"
              element={
                <AuthGate>
                  <CoachGuard>
                    <CoachAttendance />
                  </CoachGuard>
                </AuthGate>
              }
            />
            <Route
              path="/coach/assessments"
              element={
                <AuthGate>
                  <CoachGuard>
                    <CoachAssessments />
                  </CoachGuard>
                </AuthGate>
              }
            />

            {/* Admin Console Bundle (MFA Protected) */}
            <Route
              path="/admin"
              element={
                <AuthGate>
                  <AdminGuard>
                    <OwnerDashboard />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/inbox"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminInbox />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/clients/:id/documents"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminFamilyDocuments />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/assisted"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminAssistedOnboarding />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/clients/:id"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminClient360 />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/assessments"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminAssessments />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/training"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminTraining />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/finance/runs"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminBillingRuns />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/finance/verify"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminPaymentVerify />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/finance/daraja"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminDaraja />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/shop"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminShop />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/events"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminEvents />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/comms"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminComms />
                  </AdminGuard>
                </AuthGate>
              }
            />
            <Route
              path="/admin/attendance/conflicts"
              element={
                <AuthGate>
                  <AdminGuard>
                    <AdminSyncConflicts />
                  </AdminGuard>
                </AuthGate>
              }
            />

            {/* Superadmin Engineering Directory */}
            <Route
              path="/superadmin"
              element={
                <AuthGate>
                  <SuperadminGuard>
                    <SuperadminConsole />
                  </SuperadminGuard>
                </AuthGate>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
