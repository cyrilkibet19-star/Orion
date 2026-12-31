import React, { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, Building2, Calendar, CalendarDays, Landmark, CheckCircle2, ClipboardCheck, Clock, Compass, FileText, CreditCard, GitCompareArrows, Globe, Home, Inbox, LogOut, MessageSquare, Receipt, Settings, ShieldAlert, ShoppingBag, BookOpen, Ticket, UserCheck, Users, Waves, SlidersHorizontal, HeartPulse, HandCoins, KeyRound, ListChecks, Sparkles, UserPlus, MoreHorizontal, X, Phone, Search,
} from 'lucide-react';
import { NotificationBell } from './NotificationBell';
import { useAuth, useCapabilities } from '../lib/authContext';
import { useSurface } from '../lib/surface';
import { OfflineIndicator, PWAInstallButton } from '../lib/pwa';
import { OrionCrest } from './BrandMark';

const ROLE_OPTIONS = [
  { value: 'superadmin', label: 'Superadmin (All Pages)', path: '/superadmin' },
  { value: 'parent', label: 'Parent PWA', path: '/parent' },
  { value: 'coach', label: 'Coach PWA', path: '/coach' },
  { value: 'branch_finance_admin', label: 'Branch & Finance Admin', path: '/admin/today' },
  { value: 'general_manager', label: 'General Manager', path: '/admin/today' },
  { value: 'owner', label: 'Academy Owner', path: '/admin' },
];

const SUPERADMIN_JUMP_GROUPS = [
  {
    label: 'Engineering',
    items: [{ path: '/superadmin', label: 'Superadmin · All Pages' }, { path: '/', label: 'Public · Landing Page' }],
  },
  {
    label: 'Parent PWA',
    items: [
      { path: '/parent', label: 'Parent · Home' },
      { path: '/parent/onboarding', label: 'Parent · Onboarding' },
      { path: '/parent/training', label: 'Parent · Training days' },
      { path: '/parent/documents', label: 'Parent · Documents & Signatures' },
      { path: '/parent/contact', label: 'Parent · Contact us' },
      { path: '/parent/policies', label: 'Parent · Club policies' },
      { path: '/parent/health', label: 'Parent · Health information' },
      { path: '/parent/calendar', label: 'Parent · Calendar' },
      { path: '/parent/payments', label: 'Parent · Payments' },
      { path: '/parent/shop', label: 'Parent · Shop' },
      { path: '/parent/events', label: 'Parent · Events' },
      { path: '/parent/preferences', label: 'Parent · Comms Prefs' },
    ],
  },
  {
    label: 'Coach PWA',
    items: [
      { path: '/coach', label: 'Coach · Group Register' },
      { path: '/coach/register', label: 'Coach · Slot Register' },
      { path: '/coach/slots', label: 'Coach · Slots' },
      { path: '/coach/calendar', label: 'Coach · Calendar' },
      { path: '/coach/assessments', label: 'Coach · Assessments' },
    ],
  },
  {
    label: 'Admin & Operations',
    items: [
      { path: '/staff', label: 'Staff · Sign-in Portal' },
      { path: '/admin/today', label: 'Admin · Today' },
      { path: '/admin/slot-picks', label: 'Admin · Slot picks' },
      { path: '/admin/slots', label: 'Admin · Slots' },
      { path: '/admin/special-sessions', label: 'Admin · Special sessions' },
      { path: '/admin/attendance', label: 'Admin · Attendance Log' },
      { path: '/admin/calendar', label: 'Admin · Calendar' },
      { path: '/admin', label: 'Admin · Owner Exceptions' },
      { path: '/admin/inbox', label: 'Admin · Client Inbox' },
      { path: '/admin/assisted', label: 'Admin · Assisted Onboarding' },
      { path: '/admin/clients/1', label: 'Admin · Client 360 (OA-1042)' },
      { path: '/admin/assessments', label: 'Admin · Assessments' },
      { path: '/admin/training', label: 'Admin · Timetables' },
      { path: '/admin/attendance/conflicts', label: 'Admin · Sync Conflicts' },
    ],
  },
  {
    label: 'Finance, Shop & Comms',
    items: [
      { path: '/admin/finance/payment-settings', label: 'Finance · Payment Settings' },
      { path: '/superadmin/users', label: 'Superadmin · Users' },
      { path: '/superadmin/authority', label: 'Superadmin · Authority matrix' },
      { path: '/admin/finance/waivers', label: 'Finance · Balance waivers' },
      { path: '/admin/settings', label: 'Admin · Settings (fees, venues, pool charges)' },
      { path: '/admin/finance/runs', label: 'Finance · Billing Runs' },
      { path: '/admin/finance/verify', label: 'Finance · Payment Verify' },
      { path: '/admin/finance/daraja', label: 'Finance · Daraja Queue' },
      { path: '/admin/swimmers', label: 'Admin · Swimmers' },
      { path: '/admin/pool-fees', label: 'Admin · Pool charges tracking' },
      { path: '/admin/policies', label: 'Admin · Club policies' },
      { path: '/admin/shop', label: 'Admin · Shop Fulfilment' },
      { path: '/admin/events', label: 'Admin · Events & Camps' },
      { path: '/admin/comms', label: 'Admin · Comms Centre' },
    ],
  },
];

export const SuperadminPageJump: React.FC = () => {
  const { session } = useAuth();
  const { surface } = useSurface();
  const location = useLocation();
  const navigate = useNavigate();

  if (session?.activeRole !== 'superadmin' || surface === 'client') return null;

  return (
    <select
      aria-label="Jump to any page"
      value={location.pathname}
      onChange={(e) => {
        if (e.target.value) navigate(e.target.value);
      }}
      className="rounded-lg border border-cyan-400/50 bg-[#0B1F3A] px-2.5 py-1.5 text-xs font-medium text-cyan-200 focus:border-cyan-300 focus:outline-none whitespace-nowrap shrink-0 max-w-[175px]"
    >
      <option value="" disabled>
        All Pages
      </option>
      {SUPERADMIN_JUMP_GROUPS.map((grp) => (
        <optgroup key={grp.label} label={grp.label}>
          {grp.items.map((it) => (
            <option key={it.path} value={it.path}>
              {it.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
};

export const PortalRoleSwitcher: React.FC = () => {
  const { session, switchRole } = useAuth();
  const { surface } = useSurface();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const [switchErr, setSwitchErr] = useState<string | null>(null);

  // The client-facing site never offers staff roles.
  if (!session || surface === 'client') return null;

  const handleChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextRole = e.target.value;
    setBusy(true);
    setSwitchErr(null);
    try {
      await switchRole(nextRole);
      const target = ROLE_OPTIONS.find((r) => r.value === nextRole);
      if (target) navigate(target.path);
    } catch (err) {
      setSwitchErr(err instanceof Error ? err.message : 'Unable to switch role.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <select
      aria-label="Switch active portal role"
      title={switchErr ?? 'Switch active portal role'}
      value={session.activeRole}
      disabled={busy}
      onChange={handleChange}
      className={`rounded-lg border bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none whitespace-nowrap shrink-0 ${
        switchErr ? 'border-rose-400' : 'border-slate-200'
      }`}
    >
      {ROLE_OPTIONS.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
};

interface TabItem { to: string; label: string; icon: React.ComponentType<{ className?: string }>; end?: boolean }

/** Phone navigation: up to four main tabs plus "More", clear of the home indicator. Nothing is hidden behind a sideways scroll. */
const MobileTabs: React.FC<{ main: TabItem[]; more: TabItem[]; extra?: React.ReactNode }> = ({ main, more, extra }) => {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const { signOutUser } = useAuth();
  const inMore = more.some((m) => m.to === pathname);
  const cls = (on: boolean) => `flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${on ? 'text-[#0284C7]' : 'text-slate-500'}`;
  return (
    <div className="md:hidden no-print">
      {open && (
        <div className="fixed inset-0 z-40 bg-[#0B1F3A]/50" onClick={() => setOpen(false)}>
          <div role="dialog" aria-label="More" onClick={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-0 max-h-[80vh] space-y-1 overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(5rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between"><span className="font-display text-base font-bold text-[#0B1F3A]">More</span>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="flex h-11 w-11 items-center justify-center text-slate-500"><X className="h-5 w-5" /></button></div>
            {more.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} onClick={() => setOpen(false)} className="flex min-h-12 items-center gap-3 rounded-xl px-2 text-sm font-semibold text-[#0B1F3A]"><Icon className="h-5 w-5 text-[#0284C7]" />{label}</NavLink>
            ))}
            {extra && <div className="flex flex-wrap gap-2 border-t border-slate-100 py-3">{extra}</div>}
            <button type="button" onClick={signOutUser} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-sm font-semibold text-red-700"><LogOut className="h-5 w-5" />Sign out</button>
          </div>
        </div>
      )}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-50 flex h-[calc(3.75rem+env(safe-area-inset-bottom))] border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        {main.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)} className={({ isActive }) => cls(isActive && !open)}><Icon className="h-5 w-5" /><span>{label}</span></NavLink>
        ))}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cls(open || inMore)}><MoreHorizontal className="h-5 w-5" /><span>More</span></button>
      </nav>
    </div>
  );
};

export const ParentShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, signOutUser } = useAuth();
  const navItems = [
    { to: '/parent', label: 'Home', icon: Home, end: true },
    { to: '/parent/training', label: 'Training', icon: Waves },
    { to: '/parent/payments', label: 'Payments', icon: CreditCard },
    { to: '/parent/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/parent/documents', label: 'Documents', icon: FileText },
    { to: '/parent/onboarding', label: 'Sign-up & swimmers', icon: UserCheck },
    { to: '/parent/health', label: 'Health', icon: HeartPulse },
    { to: '/parent/shop', label: 'Shop', icon: ShoppingBag },
    { to: '/parent/events', label: 'Events', icon: Calendar },
    { to: '/parent/policies', label: 'Policies', icon: BookOpen },
    { to: '/parent/contact', label: 'Contact us', icon: Phone },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B1F3A] text-white border-b border-slate-800 no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <OrionCrest className="h-7 w-7" />
            <span className="font-display font-bold text-base tracking-tight text-white">
              Orion Aquatics
            </span>
          </Link>

          <nav className="hidden md:flex min-w-0 items-center gap-5 overflow-x-auto text-sm font-medium text-slate-300">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'text-cyan-300' : 'hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <NavLink
              to="/parent/preferences"
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 transition-colors ${
                  isActive ? 'text-cyan-300' : 'hover:text-white'
                }`
              }
            >
              Comms
            </NavLink>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            {session && <NotificationBell />}
            <div className="hidden items-center gap-2.5 md:flex"><SuperadminPageJump /><PortalRoleSwitcher /></div>
            {session && (
              <button
                type="button"
                onClick={signOutUser}
                title="Sign out"
                className="hidden md:block p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:py-6 md:pb-10">
        {children}
      </main>

      <MobileTabs
        main={navItems.slice(0, 4)}
        more={[...navItems.slice(4), { to: '/parent/preferences', label: 'Message preferences', icon: Settings }]}
        extra={<><SuperadminPageJump /><PortalRoleSwitcher /></>}
      />

      <OfflineIndicator />
    </div>
  );
};

export const CoachShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { signOutUser } = useAuth();
  const { has } = useCapabilities();
  const navItems = [
    { to: '/coach/register', label: 'Register', icon: ClipboardCheck },
    { to: '/coach', label: 'Group sessions', icon: Waves, end: true },
    { to: '/coach/slots', label: 'Slots', icon: Clock },
    ...(has('ops:special_sessions') ? [{ to: '/coach/special', label: 'Special sessions', icon: Sparkles }] : []),
    { to: '/coach/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/coach/assessments', label: 'Assessments', icon: Activity },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B1F3A] text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <OrionCrest className="h-7 w-7" />
            <span className="font-display font-bold text-base tracking-tight text-white">
              Orion Coach
            </span>
          </Link>

          <nav className="hidden md:flex min-w-0 items-center gap-5 overflow-x-auto text-sm font-medium text-slate-300">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'text-cyan-300' : 'hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <div className="hidden items-center gap-2.5 md:flex"><SuperadminPageJump /><PortalRoleSwitcher /></div>
            <button
              type="button"
              onClick={signOutUser}
              title="Sign out"
              className="hidden md:block p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:py-6">
        {children}
      </main>
      <MobileTabs main={navItems.slice(0, 4)} more={navItems.slice(4)} extra={<><SuperadminPageJump /><PortalRoleSwitcher /></>} />
      <OfflineIndicator />
    </div>
  );
};

export const AdminShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, selectedBranchId, setSelectedBranchId, signOutUser } = useAuth();
  const { has, role } = useCapabilities();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isSuperadmin = role === 'superadmin';

  const navGroups = [
    ...(isSuperadmin
      ? [
          {
            label: 'Engineering',
            items: [
              { to: '/superadmin', label: 'All Pages Directory', icon: Compass, show: true, end: true },
              { to: '/', label: 'Public Landing', icon: Globe, show: true, end: true },
            ],
          },
        ]
      : []),
    {
      label: 'Operations',
      items: [
        { to: '/admin/today', label: 'Today', icon: Home, show: true },
        { to: '/admin/swimmers', label: 'Swimmers', icon: Search, show: isSuperadmin || has('admin:insights') },
        { to: '/admin/assisted', label: 'Help a client sign up', icon: UserPlus, show: isSuperadmin || has('admin:assisted_onboard') },
        { to: '/admin/slot-picks', label: 'Slot Picks', icon: ListChecks, show: isSuperadmin || has('ops:slots_manage') },
        { to: '/admin/slots', label: 'Slots', icon: Clock, show: isSuperadmin || has('ops:slots_view') },
        { to: '/admin/special-sessions', label: 'Special & Private', icon: Sparkles, show: isSuperadmin || has('ops:special_sessions') },
        { to: '/admin/attendance', label: 'Attendance', icon: ClipboardCheck, show: isSuperadmin || has('attendance:record') },
        { to: '/admin/pool-fees', label: 'Pool Charges', icon: Ticket, show: isSuperadmin || has('pool:tracking') },
        { to: '/admin/calendar', label: 'Calendar', icon: CalendarDays, show: true },
        { to: '/admin', label: 'Owner Exceptions', icon: ShieldAlert, show: isSuperadmin || has('owner:dashboard'), end: true },
        { to: '/admin/inbox', label: 'Client Approvals', icon: Inbox, show: isSuperadmin || has('admin:inbox') },
        { to: '/admin/assessments', label: 'Assessments', icon: ClipboardCheck, show: isSuperadmin || has('admin:assessments') },
        { to: '/admin/training', label: 'Timetables & Groups', icon: Waves, show: isSuperadmin || has('admin:training') },
        { to: '/admin/attendance/conflicts', label: 'Sync Conflicts', icon: GitCompareArrows, show: isSuperadmin || has('admin:conflicts') },
      ],
    },
    {
      label: 'Finance',
      items: [
        { to: '/admin/finance/payment-settings', label: 'Payment Settings', icon: Landmark, show: isSuperadmin || has('finance:payment_settings') },
        { to: '/superadmin/users', label: 'Users', icon: Users, show: isSuperadmin },
        { to: '/superadmin/authority', label: 'Authority Matrix', icon: KeyRound, show: isSuperadmin },
        { to: '/admin/finance/waivers', label: 'Balance Waivers', icon: HandCoins, show: isSuperadmin || has('finance:waiver_propose') || has('finance:waiver_approve') },
        { to: '/admin/settings', label: 'Settings', icon: SlidersHorizontal, show: isSuperadmin || has('config:pricing') || has('config:venues') || has('config:pool_charges') || has('config:contact') },
        { to: '/admin/finance/runs', label: 'Billing Runs', icon: Receipt, show: isSuperadmin || has('finance:runs') },
        { to: '/admin/finance/verify', label: 'Payment Verify', icon: CheckCircle2, show: isSuperadmin || has('finance:verify') },
        { to: '/admin/finance/daraja', label: 'Daraja Exceptions', icon: AlertTriangle, show: isSuperadmin || has('finance:daraja') },
      ],
    },
    {
      label: 'Commerce & Comms',
      items: [
        { to: '/admin/shop', label: 'Shop', icon: ShoppingBag, show: isSuperadmin || has('admin:shop') },
        { to: '/admin/policies', label: 'Club Policies', icon: BookOpen, show: isSuperadmin || has('policies:manage') },
        { to: '/admin/events', label: 'Events & Camps', icon: Calendar, show: isSuperadmin || has('admin:events') },
        { to: '/admin/comms', label: 'Comms Centre', icon: MessageSquare, show: isSuperadmin || has('admin:comms') },
      ],
    },
    ...(isSuperadmin
      ? [
          {
            label: 'Parent & Coach PWAs',
            items: [
              { to: '/parent', label: 'Parent Home', icon: Home, show: true, end: true },
              { to: '/parent/onboarding', label: 'Parent Onboarding', icon: UserCheck, show: true },
              { to: '/parent/calendar', label: 'Parent Calendar', icon: CalendarDays, show: true },
              { to: '/parent/payments', label: 'Parent Payments', icon: CreditCard, show: true },
              { to: '/parent/shop', label: 'Parent Shop', icon: ShoppingBag, show: true },
              { to: '/parent/events', label: 'Parent Events', icon: Calendar, show: true },
              { to: '/parent/preferences', label: 'Parent Comms Prefs', icon: Settings, show: true },
              { to: '/coach', label: 'Coach Group Register', icon: ClipboardCheck, show: true, end: true },
              { to: '/coach/register', label: 'Coach Slot Register', icon: ClipboardCheck, show: true },
              { to: '/coach/assessments', label: 'Coach Assessments', icon: Activity, show: true },
            ],
          },
        ]
      : []),
  ];

  const currentTitle =
    navGroups.flatMap((g) => g.items).find((i) => i.to === location.pathname)?.label ??
    (location.pathname.startsWith('/admin/clients/') ? 'Client 360 Profile' : 'Admin Console');

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-[#0B1F3A] text-slate-300 shrink-0 border-r border-slate-800">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-800/80">
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <OrionCrest className="h-7 w-7" />
            <span className="font-display font-bold text-base tracking-tight text-white">
              Orion Console
            </span>
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-3 text-xs font-semibold text-slate-400 tracking-wide">
                {group.label}
              </div>
              <div className="mt-2 space-y-1">
                {group.items
                  .filter((i) => i.show)
                  .map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) =>
                          `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                            isActive
                              ? 'bg-[#0284C7] text-white'
                              : 'text-slate-300 hover:bg-white/5 hover:text-white'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400">
          <div className="font-medium text-slate-200 truncate">{session?.user.displayName}</div>
          <div className="truncate">{session?.user.email}</div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-expanded={mobileMenuOpen}
              className="lg:hidden min-h-11 rounded-lg border border-slate-200 px-3.5 text-sm font-semibold text-slate-700"
            >
              Menu
            </button>
            <div className="hidden truncate text-sm font-semibold text-[#0B1F3A] sm:block">{currentTitle}</div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Persistent Staff Branch Switcher */}
            <div className="flex items-center gap-1.5">
              <Building2 className="h-4 w-4 text-slate-400 hidden sm:block" />
              <select
                aria-label="Select active branch"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="rounded-lg border border-slate-200 max-w-[11rem] bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none"
              >
                <option value={0}>All Branches</option>
                {session?.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="hidden items-center gap-3 lg:flex"><SuperadminPageJump /><PortalRoleSwitcher /></div>

            <button
              type="button"
              onClick={signOutUser}
              title="Sign out"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="max-h-[75vh] space-y-4 overflow-y-auto border-b border-slate-800 bg-[#0B1F3A] px-4 py-4 text-white lg:hidden">
            {navGroups.map((g) => ({ ...g, items: g.items.filter((i) => i.show) })).filter((g) => g.items.length > 0).map((g) => (
              <div key={g.label}>
                <div className="mb-1.5 text-xs font-semibold text-slate-400">{g.label}</div>
                <div className="grid grid-cols-2 gap-2">
                  {g.items.map((item) => (
                    <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileMenuOpen(false)}
                      className={({ isActive }) => `flex min-h-11 items-center rounded-lg px-3 text-sm font-medium ${isActive ? 'bg-[#0284C7] text-white' : 'bg-white/5 text-slate-200'}`}>
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3"><SuperadminPageJump /><PortalRoleSwitcher /></div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
