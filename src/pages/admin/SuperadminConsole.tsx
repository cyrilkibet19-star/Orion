import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Play,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useAuth, useCapabilities } from '../../lib/authContext';

interface RouteEntry {
  path: string;
  title: string;
  description: string;
}

interface RouteGroup {
  bundle: string;
  subtitle: string;
  routes: RouteEntry[];
}

const ALL_PORTAL_ROUTES: RouteGroup[] = [
  {
    bundle: '01. Public & Marketing',
    subtitle: 'Unauthenticated storefront, academy pathways & branch schedule',
    routes: [
      {
        path: '/',
        title: 'Public Landing & Catalogue',
        description: 'Hero showcase, 3x/week training commitment, branches, programmes, kit & galas.',
      },
    ],
  },
  {
    bundle: '02. Parent PWA (/parent/*)',
    subtitle: 'Mobile-first household portal, onboarding, M-Pesa billing, shop & events',
    routes: [
      {
        path: '/parent',
        title: 'Parent Home',
        description: 'Household balance, onboarding progress, linked swimmers & weekly schedule.',
      },
      {
        path: '/parent/onboarding',
        title: '8-Step Onboarding Wizard',
        description: 'Guardian OTP, medical info, branch/programme, 3x weekly planner & consents.',
      },
      {
        path: '/parent/payments',
        title: 'Payments & Statements',
        description: 'Configurable M-Pesa Till or Paybill, SMS paste extractor, receipts & isolated venue fees.',
      },
      {
        path: '/parent/shop',
        title: 'Merchandise Storefront',
        description: 'Branch inventory check and per-swimmer team kit ordering.',
      },
      {
        path: '/parent/events',
        title: 'Galas & Holiday Camps',
        description: 'Age-gated event registration with mandatory event-specific consent.',
      },
      {
        path: '/parent/preferences',
        title: 'Comms Preferences',
        description: 'WhatsApp/SMS-first channel selection and quiet hours settings.',
      },
    ],
  },
  {
    bundle: '03. Coach PWA (/coach/*)',
    subtitle: 'Offline-first poolside registers & 9-criteria skill assessments',
    routes: [
      {
        path: '/coach',
        title: 'Offline Attendance Register',
        description: 'IndexedDB register caching, simulated offline mode & UUID sync queue.',
      },
      {
        path: '/coach/assessments',
        title: '9-Criteria Swimmer Assessments',
        description: 'Water confidence, buoyancy, breathing, strokes & squad recommendation.',
      },
    ],
  },
  {
    bundle: '04. Admin & Operations (/admin/*)',
    subtitle: 'Client approvals, placement gating, timetables & conflict audits',
    routes: [
      {
        path: '/admin',
        title: 'Owner Exceptions Dashboard',
        description: 'Unreconciled Daraja items, overdue approvals, unusual discounts & audit trail.',
      },
      {
        path: '/admin/inbox',
        title: 'Client Approval Inbox',
        description: 'Oldest-first onboarding queue, pricing override proposals & decisions.',
      },
      {
        path: '/admin/assessments',
        title: 'Assessment & Placement Control',
        description: 'Schedule coaches and enforce pre-enrolment assessment gating or waivers.',
      },
      {
        path: '/admin/training',
        title: 'Timetables & Squad Groups',
        description: 'Branch lane allocations, coach assignments & 3x/week deck schedule.',
      },
      {
        path: '/admin/attendance/conflicts',
        title: 'Offline Sync Conflict Queue',
        description: 'Resolve coach offline marks vs. front-desk admin overrides with audit reasons.',
      },
    ],
  },
  {
    bundle: '05. Finance, Commerce & Comms',
    subtitle: 'Billing runs, maker-checker M-Pesa verify, fulfilment & broadcasts',
    routes: [
      {
        path: '/admin/finance/runs',
        title: 'Monthly Billing Runs',
        description: 'Dry-run fee previews, draft generation & immutable bulk invoice issue.',
      },
      {
        path: '/admin/finance/verify',
        title: 'Payment Verification Workbench',
        description: 'Duplicate M-Pesa ref checks, invoice allocation & maker-checker reversal.',
      },
      {
        path: '/admin/finance/daraja',
        title: 'Daraja Exceptions Queue',
        description: 'Match unmatched C2B/STK M-Pesa webhook records to household ledgers.',
      },
      {
        path: '/admin/shop',
        title: 'Shop Order Fulfilment',
        description: 'Payment-before-completion gate for branch kit collection.',
      },
      {
        path: '/admin/events',
        title: 'Events & Camps Admin',
        description: 'Publish galas/camps with eligibility rules and transport notes.',
      },
      {
        path: '/admin/comms',
        title: 'Communications Centre',
        description: 'Targeted WhatsApp, SMS & Email broadcasts backed by delivery logs.',
      },
    ],
  },
  {
    bundle: '06. Client 360 Deep Links',
    subtitle: 'Inspect seeded household records, audit-logged medical files & SwimCloud links',
    routes: [
      {
        path: '/admin/clients/1',
        title: 'Client 360 · OA-1042 (Amina Njoroge)',
        description: 'Placed household (Zuri & Jabari), invoices, payments & medical audit.',
      },
      {
        path: '/admin/clients/2',
        title: 'Client 360 · OA-1087 (Brian Mutua)',
        description: 'Pending approval (>48h overdue KPI) with swimmer medical alerts.',
      },
      {
        path: '/admin/clients/3',
        title: 'Client 360 · OA-1094 (Priya Shah)',
        description: 'Daxton Gardens (Ongata Rongai) squad athlete with SwimCloud link.',
      },
      {
        path: '/admin/clients/4',
        title: 'Client 360 · OA-1099 (Samuel Kiprop)',
        description: 'Paused subscription with proposed 25% price override.',
      },
    ],
  },
];

interface EndpointProbe {
  label: string;
  endpoint: string;
  status: number | null;
  latencyMs: number | null;
  ok: boolean | null;
  note: string;
}

interface DelegationRow {
  id: number;
  userId: number;
  email: string;
  displayName: string;
  pendingSignIn: boolean;
  role: string;
  branchId: number | null;
  branchName: string;
  isActive: boolean;
  createdAt: string;
}

const DELEGATABLE_ROLES = [
  { value: 'branch_finance_admin', label: 'Branch & Finance Admin (Consolidated)' },
  { value: 'coach', label: 'Coach PWA' },
  { value: 'general_manager', label: 'General Manager' },
  { value: 'owner', label: 'Academy Owner' },
  { value: 'parent', label: 'Parent PWA' },
  { value: 'superadmin', label: 'Superadmin' },
];

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  branch_finance_admin: 'Branch & Finance Admin',
  coach: 'Coach PWA',
  general_manager: 'General Manager',
  owner: 'Academy Owner',
  parent: 'Parent PWA',
  superadmin: 'Superadmin',
};

const INITIAL_PROBES: EndpointProbe[] = [
  { label: 'Public Catalogue', endpoint: '/api/public/catalog', status: null, latencyMs: null, ok: null, note: 'Not tested' },
  { label: 'Parent Overview', endpoint: '/api/parent/overview', status: null, latencyMs: null, ok: null, note: 'Not tested' },
  { label: 'Coach Workspace', endpoint: '/api/coach/workspace', status: null, latencyMs: null, ok: null, note: 'Not tested' },
  { label: 'Owner Exceptions', endpoint: '/api/admin/owner/exceptions', status: null, latencyMs: null, ok: null, note: 'Not tested' },
  { label: 'Admin Inbox', endpoint: '/api/admin/inbox', status: null, latencyMs: null, ok: null, note: 'Not tested' },
  { label: 'Finance Verify', endpoint: '/api/admin/finance/verify', status: null, latencyMs: null, ok: null, note: 'Not tested' },
];

export default function SuperadminConsole() {
  const { session, selectedBranchId, setSelectedBranchId, switchRole } = useAuth();
  const { role, capabilities } = useCapabilities();
  const navigate = useNavigate();
  const [probes, setProbes] = useState<EndpointProbe[]>(INITIAL_PROBES);
  const [probing, setProbing] = useState(false);

  const [delegations, setDelegations] = useState<DelegationRow[]>([]);
  const [delegateEmail, setDelegateEmail] = useState('');
  const [delegateName, setDelegateName] = useState('');
  const [delegateRole, setDelegateRole] = useState('branch_finance_admin');
  const [delegateBranchId, setDelegateBranchId] = useState<string>('1');
  const [delegateSaving, setDelegateSaving] = useState(false);
  const [delegateNotice, setDelegateNotice] = useState<string | null>(null);
  const [delegateError, setDelegateError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const handleImpersonate = async (targetRole: string, targetPath: string) => {
    setSwitchError(null);
    try {
      await switchRole(targetRole);
      navigate(targetPath);
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : 'Failed to switch portal role');
    }
  };

  const loadDelegations = useCallback(async () => {
    try {
      const res = await authFetch('/api/superadmin/delegations');
      const d = await res.json();
      if (res.ok) setDelegations(d.delegations ?? []);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    loadDelegations();
  }, [loadDelegations]);

  const handleDelegate = async (e: React.FormEvent) => {
    e.preventDefault();
    setDelegateError(null);
    setDelegateNotice(null);
    setDelegateSaving(true);
    try {
      const res = await authFetch('/api/superadmin/delegations', {
        method: 'POST',
        body: JSON.stringify({
          email: delegateEmail,
          displayName: delegateName,
          role: delegateRole,
          branchId: delegateBranchId === '0' ? null : Number(delegateBranchId),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to delegate role');
      setDelegateNotice(
        `Delegated ${ROLE_DISPLAY_NAMES[delegateRole] ?? delegateRole} access to ${delegateEmail}.`,
      );
      setDelegateEmail('');
      setDelegateName('');
      await loadDelegations();
    } catch (err) {
      setDelegateError(err instanceof Error ? err.message : 'Delegation failed');
    } finally {
      setDelegateSaving(false);
    }
  };

  const handleRevoke = async (id: number, email: string) => {
    setDelegateError(null);
    setDelegateNotice(null);
    try {
      const res = await authFetch(`/api/superadmin/delegations/${id}`, { method: 'DELETE' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to revoke role');
      setDelegateNotice(`Revoked delegated membership for ${email}.`);
      await loadDelegations();
    } catch (err) {
      setDelegateError(err instanceof Error ? err.message : 'Revocation failed');
    }
  };

  const runDiagnostics = async () => {
    setProbing(true);
    const updated: EndpointProbe[] = [];
    for (const item of INITIAL_PROBES) {
      const t0 = performance.now();
      try {
        const res =
          item.endpoint === '/api/public/catalog'
            ? await fetch(item.endpoint)
            : await authFetch(item.endpoint);
        const latencyMs = Math.round(performance.now() - t0);
        const body = await res.json().catch(() => ({}));
        const keys = Object.keys(body).slice(0, 4).join(', ');
        updated.push({
          ...item,
          status: res.status,
          latencyMs,
          ok: res.ok,
          note: res.ok ? `Keys: ${keys}` : String((body as { error?: string }).error || 'Error'),
        });
      } catch (err) {
        updated.push({
          ...item,
          status: 0,
          latencyMs: Math.round(performance.now() - t0),
          ok: false,
          note: err instanceof Error ? err.message : 'Network error',
        });
      }
    }
    setProbes(updated);
    setProbing(false);
  };

  const totalRoutes = ALL_PORTAL_ROUTES.reduce((sum, grp) => sum + grp.routes.length, 0);

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
            <Shield className="h-4 w-4" />
            <span>Superadmin Engineering &amp; Fine-Tuning Console</span>
          </div>
          <Link to="/superadmin/users" className="mt-3 inline-block rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500">
            Manage users →
          </Link>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight">
            All Portal Pages &amp; Route Directory
          </h1>
          <p className="mt-1 text-sm text-slate-300 max-w-2xl">
            Unrestricted engineering navigation across Public, Parent PWA, Coach PWA, Finance, and
            Admin screens. Signed in as{' '}
            <strong className="text-white">{session?.user.email}</strong>.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-4 text-left sm:text-right shrink-0">
          <div>
            <div className="text-xs text-slate-400">Active Role</div>
            <div className="font-mono-num text-sm font-bold text-cyan-300">{role}</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">UI Routes</div>
            <div className="font-mono-num text-sm font-bold text-white">{totalRoutes} screens</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Capabilities</div>
            <div className="font-mono-num text-sm font-bold text-white">
              {capabilities.length} granted
            </div>
          </div>
        </div>
      </div>

      {/* Role & Branch Fine-Tuning Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Compass className="h-5 w-5 text-[#0284C7] shrink-0" />
          <div>
            <div className="text-sm font-semibold text-[#0B1F3A]">
              Quick Context &amp; Role Impersonation
            </div>
            <div className="text-xs text-slate-500">
              Filter branch context or switch to any constrained staff/parent role to verify UI gating.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter active branch"
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0B1F3A]"
          >
            <option value={0}>All Branches</option>
            {(session?.branches ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => handleImpersonate('parent', '/parent')}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Test as Parent
          </button>
          <button
            type="button"
            onClick={() => handleImpersonate('coach', '/coach')}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Test as Coach
          </button>
          <button
            type="button"
            onClick={() => handleImpersonate('branch_finance_admin', '/admin/inbox')}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Test Branch &amp; Finance Admin
          </button>
          <button
            type="button"
            onClick={() => handleImpersonate('owner', '/admin')}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Test Owner + MFA
          </button>
        </div>
      </div>

      {switchError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {switchError}
        </div>
      )}

      {/* Superadmin Role Delegation */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <UserPlus className="h-5 w-5 text-[#0284C7] shrink-0" />
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1F3A]">
                Delegate Staff Roles (Consolidated Branch &amp; Finance Admin)
              </h2>
              <p className="text-xs text-slate-500">
                Assign Branch &amp; Finance Admin, Coach, General Manager, or Owner permissions by
                Google email. Staff members receive their delegated role automatically upon sign-in.
              </p>
            </div>
          </div>
        </div>

        {delegateError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {delegateError}
          </div>
        )}
        {delegateNotice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            {delegateNotice}
          </div>
        )}

        <form onSubmit={handleDelegate} className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700">Staff Google Email</label>
            <input
              type="email"
              required
              placeholder="manager@orionaq.ke"
              value={delegateEmail}
              onChange={(e) => setDelegateEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Full Name</label>
            <input
              type="text"
              placeholder="e.g. Grace Wanjiku"
              value={delegateName}
              onChange={(e) => setDelegateName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Delegated Role</label>
            <select
              value={delegateRole}
              onChange={(e) => setDelegateRole(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              {DELEGATABLE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Branch Scope</label>
            <select
              value={delegateBranchId}
              onChange={(e) => setDelegateBranchId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="0">All Branches</option>
              {(session?.branches ?? []).map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={delegateSaving}
            className="rounded-lg bg-[#0284C7] py-2 px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap"
          >
            {delegateSaving ? 'Delegating...' : 'Delegate Role'}
          </button>
        </form>

        <div className="overflow-x-auto border-t border-slate-100 pt-3">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-semibold">Member</th>
                <th className="py-2 pr-4 font-semibold">Email</th>
                <th className="py-2 pr-4 font-semibold">Role</th>
                <th className="py-2 pr-4 font-semibold">Branch</th>
                <th className="py-2 pr-4 font-semibold">Status</th>
                <th className="py-2 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {delegations.map((d) => {
                const isSelfSuperadmin =
                  d.email.toLowerCase() === session?.user.email.toLowerCase() &&
                  d.role === 'superadmin';
                return (
                  <tr key={d.id}>
                    <td className="py-2.5 pr-4 font-medium text-[#0B1F3A]">
                      {d.displayName || 'Team Member'}
                    </td>
                    <td className="py-2.5 pr-4 font-mono-num text-slate-600">{d.email}</td>
                    <td className="py-2.5 pr-4 font-medium text-[#0284C7]">
                      {ROLE_DISPLAY_NAMES[d.role] ?? d.role}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">{d.branchName}</td>
                    <td className="py-2.5 pr-4 text-slate-500">
                      {d.pendingSignIn ? 'Pending first Google sign-in' : d.isActive ? 'Active' : 'Standby'}
                    </td>
                    <td className="py-2.5 text-right">
                      {!isSelfSuperadmin ? (
                        <button
                          type="button"
                          onClick={() => handleRevoke(d.id, d.email)}
                          className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 font-medium"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Revoke</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">Primary</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* All Route Bundles */}
      <div className="space-y-8">
        {ALL_PORTAL_ROUTES.map((group) => (
          <section key={group.bundle} className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 border-b border-slate-200 pb-2">
              <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{group.bundle}</h2>
              <span className="text-xs text-slate-500">{group.subtitle}</span>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {group.routes.map((rt) => (
                <Link
                  key={rt.path}
                  to={rt.path}
                  className="group rounded-xl border border-slate-200 bg-white p-4 hover:border-[#0284C7] transition-colors flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num text-xs font-semibold text-[#0284C7] truncate">
                        {rt.path}
                      </span>
                      <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-[#0284C7] shrink-0" />
                    </div>
                    <div className="mt-1.5 font-semibold text-sm text-[#0B1F3A]">
                      {rt.title}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{rt.description}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Live API Route Verification */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-5 w-5 text-[#0284C7]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1F3A]">
                Live Portal API Verification
              </h2>
              <p className="text-xs text-slate-500">
                Verify real PostgreSQL + Firebase Auth endpoint access across all portals.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={probing}
            onClick={runDiagnostics}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            {probing ? 'Checking Endpoints...' : 'Run Endpoint Check'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-semibold">Portal API</th>
                <th className="py-2 pr-4 font-semibold">Route</th>
                <th className="py-2 pr-4 font-semibold">HTTP</th>
                <th className="py-2 pr-4 font-semibold">Latency</th>
                <th className="py-2 font-semibold">Response Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {probes.map((p) => (
                <tr key={p.endpoint}>
                  <td className="py-2.5 pr-4 font-medium text-[#0B1F3A] whitespace-nowrap">
                    {p.label}
                  </td>
                  <td className="py-2.5 pr-4 font-mono-num text-slate-600">{p.endpoint}</td>
                  <td className="py-2.5 pr-4 font-mono-num">
                    {p.status === null ? (
                      <span className="text-slate-400">—</span>
                    ) : p.ok ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {p.status}
                      </span>
                    ) : (
                      <span className="font-semibold text-red-600">{p.status}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 font-mono-num text-slate-600">
                    {p.latencyMs !== null ? `${p.latencyMs} ms` : '—'}
                  </td>
                  <td className="py-2.5 text-slate-600">{p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Capabilities Matrix */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
          <Users className="h-4 w-4 text-[#0284C7]" />
          <span>Active Granted Capabilities ({capabilities.length})</span>
        </div>
        <div className="text-xs font-mono-num text-slate-600 leading-relaxed">
          {capabilities.join(' · ')}
        </div>
      </section>
    </div>
  );
}
