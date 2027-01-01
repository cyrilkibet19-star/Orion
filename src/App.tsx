import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth, useCapabilities } from './lib/authContext';
import { AdminShell, CoachShell, ParentShell } from './components/Shells';
import { ConfirmEmail } from './components/ConfirmEmail';
import { SignInForm } from './components/SignInForm';
import { MfaGate } from './components/MfaGate';
import { OrionCrest } from './components/BrandMark';
import { SurfaceProvider, useSurface } from './lib/surface';

// Lazy-loaded, code-split route groups per Phase 0 specification
const PublicLanding = lazy(() => import('./pages/PublicLanding'));

// Parent PWA bundle
const ParentHome = lazy(() => import('./pages/parent/ParentHome'));
const ParentOnboarding = lazy(() => import('./pages/parent/ParentOnboarding'));
const ParentPayments = lazy(() => import('./pages/parent/ParentPayments'));
const ParentShop = lazy(() => import('./pages/parent/ParentShop'));
const ParentEvents = lazy(() => import('./pages/parent/ParentEvents'));
const ParentPreferences = lazy(() => import('./pages/parent/ParentPreferences'));
const ParentNotifications = lazy(() => import('./pages/parent/ParentNotifications'));
const InactiveAccount = lazy(() => import('./pages/parent/InactiveAccount').then((m) => ({ default: m.InactiveAccount })));
const ParentContact = lazy(() => import('./pages/parent/ParentContact'));
const ParentPolicies = lazy(() => import('./pages/parent/ParentPolicies'));
const ParentTraining = lazy(() => import('./pages/parent/ParentTraining'));
const ParentHealth = lazy(() => import('./pages/parent/ParentHealth'));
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
const SuperadminUsers = lazy(() => import('./pages/admin/SuperadminUsers'));
const AdminFamilyDocuments = lazy(() => import('./pages/admin/AdminFamilyDocuments'));
const AdminAssistedOnboarding = lazy(() => import('./pages/admin/AdminAssistedOnboarding'));
const AdminPaymentSettings = lazy(() => import('./pages/admin/AdminPaymentSettings'));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings'));
const AdminWaivers = lazy(() => import('./pages/admin/AdminWaivers'));
const SuperadminAuthority = lazy(() => import('./pages/admin/SuperadminAuthority'));
const AdminSwimmers = lazy(() => import('./pages/admin/AdminSwimmers'));
const AdminPoolFees = lazy(() => import('./pages/admin/AdminPoolFees'));
const AdminPolicies = lazy(() => import('./pages/admin/AdminPolicies'));
const AdminToday = lazy(() => import('./pages/admin/AdminToday'));

// Shared by coaches and admins
const SlotsPage = lazy(() => import('./pages/staff/SlotsPage'));
const SlotPicksPage = lazy(() => import('./pages/staff/SlotPicksPage'));
const SpecialSessionsPage = lazy(() => import('./pages/staff/SpecialSessionsPage'));
const AttendancePage = lazy(() => import('./pages/staff/AttendancePage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const StaffPortal = lazy(() => import('./pages/staff/StaffPortal'));

const LoadingScreen: React.FC = () => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
    <div className="flex items-center gap-3 text-sm font-medium text-[#0B1F3A]">
      <OrionCrest className="h-8 w-8 animate-pulse" />
      <span>Loading Orion Aquatics...</span>
    </div>
  </div>
);

const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, authLoading, session, sessionError, mustConfirm, signIn, signOutUser } = useAuth();
  const { surface } = useSurface();

  if (authLoading) return <LoadingScreen />;

  // On the staff hostname every sign-in goes through the staff portal (it handles the second factor).
  if (!firebaseUser && surface === 'staff') return <Navigate to="/staff" replace />;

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
          <button
            type="button"
            onClick={() => signIn()}
            className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white hover:bg-[#0369A1] transition-colors"
          >
            Continue with Google
          </button>
          <div className="flex items-center gap-3 text-xs text-slate-500"><span className="h-px flex-1 bg-slate-200" />or use any email<span className="h-px flex-1 bg-slate-200" /></div>
          <SignInForm />
        </div>
      </div>
    );
  }

  if (mustConfirm) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md space-y-3"><ConfirmEmail email={firebaseUser.email ?? ''}>Orion has already opened an account for this email, so we must check that it is yours.</ConfirmEmail>
          <button type="button" onClick={() => void signOutUser()} className="min-h-11 text-sm font-semibold text-slate-600">Sign out</button></div>
      </div>
    );
  }

  if (sessionError && !session) {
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

/**
 * Staff pages exist only on the staff surface. On the client-facing hostname they redirect to the
 * landing page, and the server answers 404 for the same paths and for every staff API.
 */
const StaffSurface: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { surface, ready } = useSurface();
  if (!ready) return <LoadingScreen />;
  if (surface === 'client') return <Navigate to="/" replace />;
  return <>{children}</>;
};

/** On the staff hostname there is no public landing page: go straight to the staff portal. */
const Landing: React.FC = () => {
  const { surface, ready } = useSurface();
  if (!ready) return <LoadingScreen />;
  if (surface === 'staff') return <Navigate to="/staff" replace />;
  return <PublicLanding />;
};

/** An inactive family sees only that, whichever page they open. */
const ActiveOnly: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session } = useAuth();
  return session?.inactive ? <InactiveAccount requestedOn={session.inactive.requestedOn} /> : <>{children}</>;
};
const parentPage = (el: React.ReactElement) => (
  <AuthGate><ActiveOnly>
    <ParentShell>{el}</ParentShell>
  </ActiveOnly></AuthGate>
);
const coachPage = (el: React.ReactElement) => (
  <StaffSurface>
    <AuthGate>
      <CoachGuard>{el}</CoachGuard>
    </AuthGate>
  </StaffSurface>
);
const adminPage = (el: React.ReactElement) => (
  <StaffSurface>
    <AuthGate>
      <AdminGuard>{el}</AdminGuard>
    </AuthGate>
  </StaffSurface>
);

export default function App() {
  return (
    <SurfaceProvider>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              <Route path="/" element={<Landing />} />

              {/* Staff sign-in: its own entrance, never linked from the client site */}
              <Route path="/staff" element={<StaffSurface><StaffPortal /></StaffSurface>} />

              {/* Parent PWA */}
              <Route path="/parent" element={parentPage(<ParentHome />)} />
              <Route path="/parent/onboarding" element={parentPage(<ParentOnboarding />)} />
              <Route path="/parent/training" element={parentPage(<ParentTraining />)} />
              <Route path="/parent/notifications" element={parentPage(<ParentNotifications />)} />
              <Route path="/parent/contact" element={parentPage(<ParentContact />)} />
              <Route path="/parent/policies" element={parentPage(<ParentPolicies />)} />
              <Route path="/parent/health" element={parentPage(<ParentHealth />)} />
              <Route path="/parent/documents" element={parentPage(<ParentDocuments />)} />
              <Route path="/parent/payments" element={parentPage(<ParentPayments />)} />
              <Route path="/parent/shop" element={parentPage(<ParentShop />)} />
              <Route path="/parent/events" element={parentPage(<ParentEvents />)} />
              <Route path="/parent/calendar" element={parentPage(<CalendarPage />)} />
              <Route path="/parent/preferences" element={parentPage(<ParentPreferences />)} />

              {/* Coach PWA */}
              <Route path="/coach" element={coachPage(<CoachAttendance />)} />
              <Route path="/coach/register" element={coachPage(<AttendancePage />)} />
              <Route path="/coach/slots" element={coachPage(<SlotsPage />)} />
              <Route path="/coach/special" element={coachPage(<SpecialSessionsPage />)} />
              <Route path="/coach/calendar" element={coachPage(<CalendarPage />)} />
              <Route path="/coach/assessments" element={coachPage(<CoachAssessments />)} />

              {/* Admin console (MFA protected) */}
              <Route path="/admin" element={adminPage(<OwnerDashboard />)} />
              <Route path="/admin/today" element={adminPage(<AdminToday />)} />
              <Route path="/admin/slots" element={adminPage(<SlotsPage />)} />
              <Route path="/admin/slot-picks" element={adminPage(<SlotPicksPage />)} />
              <Route path="/admin/special-sessions" element={adminPage(<SpecialSessionsPage />)} />
              <Route path="/admin/finance/waivers" element={adminPage(<AdminWaivers />)} />
              <Route path="/admin/attendance" element={adminPage(<AttendancePage />)} />
              <Route path="/admin/calendar" element={adminPage(<CalendarPage />)} />
              <Route path="/admin/inbox" element={adminPage(<AdminInbox />)} />
              <Route path="/admin/clients/:id/documents" element={adminPage(<AdminFamilyDocuments />)} />
              <Route path="/admin/assisted" element={adminPage(<AdminAssistedOnboarding />)} />
              <Route path="/admin/clients/:id" element={adminPage(<AdminClient360 />)} />
              <Route path="/admin/assessments" element={adminPage(<AdminAssessments />)} />
              <Route path="/admin/training" element={adminPage(<AdminTraining />)} />
              <Route path="/admin/finance/payment-settings" element={adminPage(<AdminPaymentSettings />)} />
              <Route path="/admin/settings" element={adminPage(<AdminSettings />)} />
              <Route path="/admin/finance/runs" element={adminPage(<AdminBillingRuns />)} />
              <Route path="/admin/finance/verify" element={adminPage(<AdminPaymentVerify />)} />
              <Route path="/admin/finance/daraja" element={adminPage(<AdminDaraja />)} />
              <Route path="/admin/swimmers" element={adminPage(<AdminSwimmers />)} />
              <Route path="/admin/pool-fees" element={adminPage(<AdminPoolFees />)} />
              <Route path="/admin/policies" element={adminPage(<AdminPolicies />)} />
              <Route path="/admin/shop" element={adminPage(<AdminShop />)} />
              <Route path="/admin/events" element={adminPage(<AdminEvents />)} />
              <Route path="/admin/comms" element={adminPage(<AdminComms />)} />
              <Route path="/admin/attendance/conflicts" element={adminPage(<AdminSyncConflicts />)} />

              {/* Superadmin engineering directory */}
              <Route
                path="/superadmin"
                element={
                  <StaffSurface>
                    <AuthGate>
                      <SuperadminGuard>
                        <SuperadminConsole />
                      </SuperadminGuard>
                    </AuthGate>
                  </StaffSurface>
                }
              />

              <Route
                path="/superadmin/users"
                element={
                  <StaffSurface>
                    <AuthGate>
                      <SuperadminGuard>
                        <SuperadminUsers />
                      </SuperadminGuard>
                    </AuthGate>
                  </StaffSurface>
                }
              />

              <Route
                path="/superadmin/authority"
                element={
                  <StaffSurface>
                    <AuthGate>
                      <SuperadminGuard>
                        <SuperadminAuthority />
                      </SuperadminGuard>
                    </AuthGate>
                  </StaffSurface>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </SurfaceProvider>
  );
}
