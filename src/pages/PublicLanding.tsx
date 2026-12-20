import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Calendar, MapPin, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { PWAInstallButton } from '../lib/pwa';
import { OrionCrest, ProductVisual } from '../components/BrandMark';
import { TrainingScheduleCard } from '../components/TrainingScheduleCard';
import { WEEKS_PER_MONTH } from '../shared/fees';
import { POOL_BASIS_LABEL, type PoolChargeBasis } from '../shared/config';
import { PATHWAY_PHILOSOPHY, PATHWAY_SQUADS, squadForProgramme } from '../shared/pathway';

interface PublicCatalog {
  packages: Array<{ programmeId: number; priceKes: number; sessionsIncluded: number }>;
  poolCharges: Array<{ id: number; branchId: number; name: string; amountKes: number; basis: string; note: string }>;
  branches: Array<{
    id: number;
    code: string;
    name: string;
    location: string;
    poolSpec: string;
  }>;
  programmes: Array<{
    id: number;
    branchId: number;
    name: string;
    level: string;
    ageRange: string;
    description: string;
    monthlyFeeKes: number;
    sessionsPerWeek: number;
  }>;
  products: Array<{
    id: number;
    name: string;
    category: string;
    description: string;
    priceKes: number;
    imageUrl: string;
  }>;
  events: Array<{
    id: number;
    title: string;
    eventType: string;
    eventDate: string;
    venue: string;
    feeKes: number;
  }>;
}

export default function PublicLanding() {
  const { firebaseUser, session, signIn } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    fetch('/api/public/catalog')
      .then((r) => r.json())
      .then((d) => setCatalog(d))
      .catch(() => {});
  }, []);

  // Fee tiers come from the live packages that admins configure; defaults only until they load.
  const tiers = (() => {
    const m = new Map<number, number>();
    for (const p of catalog?.packages ?? []) {
      if (p.sessionsIncluded % WEEKS_PER_MONTH === 0) m.set(p.sessionsIncluded / WEEKS_PER_MONTH, p.priceKes);
    }
    const list = [...m.entries()].sort((a, b) => a[0] - b[0]).map(([n, fee]) => ({ sessionsPerWeek: n, monthlyFeeKes: fee, label: n === 1 ? '1 session' : `${n} sessions` }));
    return catalog ? list : [];
  })();
  const cheapest = tiers[0]?.monthlyFeeKes;

  const handlePortalEnter = async () => {
    if (firebaseUser && session) {
      if (session.activeRole === 'superadmin') navigate('/superadmin');
      else if (session.activeRole === 'coach') navigate('/coach');
      else if (session.activeRole !== 'parent') navigate('/admin');
      else navigate('/parent');
      return;
    }
    setSigningIn(true);
    try {
      await signIn();
      navigate('/parent');
    } catch {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#000110] border-b border-white/10 text-white">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <OrionCrest className="h-7 w-7" />
            <span className="font-display text-lg font-bold tracking-tight text-white">
              Orion Aquatics
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a href="#programmes" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Programmes
            </a>
            <a href="#branches" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Branches
            </a>
            <a href="#kit" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Team Kit
            </a>
            <a href="#events" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Galas
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={handlePortalEnter}
              disabled={signingIn}
              className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06B6D4] transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Open Portal' : signingIn ? 'Signing in...' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero: the Orion logo is the backdrop; the copy simply welcomes visitors */}
      <section
        className="relative isolate overflow-hidden bg-[#00010c] text-white"
        style={{ ['--logo' as string]: 'min(62svh, 100vw, 700px)' }}
      >
        <img
          src="/assets/orion-logo-bg.webp"
          alt="Orion Aquatics, The Swimming Constellation"
          fetchPriority="high"
          className="pointer-events-none absolute left-1/2 top-0 -z-10 -translate-x-1/2 select-none"
          style={{
            height: 'var(--logo)',
            width: 'var(--logo)',
            maxWidth: 'none',
            WebkitMaskImage: 'radial-gradient(circle at 50% 46%, #000 66%, transparent 82%)',
            maskImage: 'radial-gradient(circle at 50% 46%, #000 66%, transparent 82%)',
          }}
        />
        <div
          className="mx-auto flex max-w-4xl flex-col items-center px-6 pb-16 text-center sm:pb-20"
          style={{ paddingTop: 'calc(var(--logo) - 2.5rem)' }}
        >
          <h1
            className="font-display font-bold leading-tight tracking-tight text-white"
            style={{ fontSize: 'clamp(1.75rem, 3.2vw, 2.5rem)', textWrap: 'balance' }}
          >
            Welcome. We&rsquo;re so glad you&rsquo;re here.
          </h1>
          <p className="mt-3 max-w-md text-base leading-relaxed text-slate-300">
            Come in, take a look around, and when you&rsquo;re ready, we&rsquo;ll see you at the pool.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={handlePortalEnter}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#0284C7] px-6 py-3 text-sm font-semibold text-white shadow-[0_0_28px_rgba(2,132,199,0.45)] transition-colors hover:bg-[#06B6D4]"
            >
              <span>{firebaseUser ? 'Open my portal' : 'Join us / Sign in'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <a
              href="#programmes"
              className="inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border border-white/20 px-5 py-3 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10"
            >
              See our programmes
            </a>
          </div>
        </div>
      </section>

      {/* 4-Column Structural Proof Strip */}
      <section className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6">
          <div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">02</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Academy Pool Branches</div>
            <div className="text-xs text-slate-500">Kerarapon (Karen) &amp; Maasai Lodge (Ongata Rongai)</div>
          </div>
          <div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">9-Point</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Mandatory Assessment</div>
            <div className="text-xs text-slate-500">Assessed placement before squad entry</div>
          </div>
          <div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">Small</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Coached Lane Groups</div>
            <div className="text-xs text-slate-500">Ratio-capped so every swimmer is seen</div>
          </div>
          <div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">M-Pesa</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Simple Payments</div>
            <div className="text-xs text-slate-500">Pay by M-Pesa and track it in your portal</div>
          </div>
        </div>
      </section>

      {/* Squad Structure & Development Pathway */}
      <section id="programmes" className="max-w-7xl mx-auto w-full px-6 py-16">
        <div className="max-w-2xl">
          <div className="text-xs font-semibold tracking-wider text-[#0284C7]">THE ORION PATHWAY</div>
          <h2 className="mt-1 font-display text-3xl font-bold text-[#0B1F3A] tracking-tight">
            Three squads. One journey.
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{PATHWAY_PHILOSOPHY}</p>
        </div>

        <ol className="relative mt-10 grid gap-6 lg:grid-cols-3">
          <div
            aria-hidden
            className="pointer-events-none absolute left-0 right-0 top-[19px] hidden h-px bg-gradient-to-r from-transparent via-[#0284C7]/40 to-transparent lg:block"
          />
          {PATHWAY_SQUADS.map((sq) => (
            <li
              key={sq.key}
              className="relative rounded-2xl border border-slate-200 bg-white p-6 pt-8 shadow-sm"
            >
              <span className="absolute -top-3 left-6 inline-flex h-10 items-center gap-2 rounded-full bg-[#00010c] px-4 font-mono-num text-xs font-bold text-cyan-300 ring-4 ring-white">
                <span aria-hidden>&#10022;</span> {sq.step}
              </span>
              <div className="text-xs font-semibold tracking-wider text-[#0284C7]">
                {sq.tag.toUpperCase()}
              </div>
              <h3 className="mt-1 font-display text-2xl font-bold text-[#0B1F3A]">{sq.name}</h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-700">{sq.focus}.</p>
              <p className="mt-2 text-sm text-slate-500">{sq.summary}</p>
              {sq.levels && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {sq.levels.map((l) => (
                    <span
                      key={l}
                      className="rounded-full border border-[#0284C7]/30 bg-sky-50 px-3 py-1 text-xs font-semibold text-[#0B1F3A]"
                    >
                      {l}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>

        {tiers.length > 0 && (
          <div id="fees" className="mt-14 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <div>
              <h3 className="font-display text-xl font-bold text-[#0B1F3A]">Training fees</h3>
              <p className="mt-1 text-sm text-slate-600">
                One simple set of fees for every squad: Rubber Ducks, Development I, Development II and
                Constellation. All fees in Kenya Shillings (KES).
              </p>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {tiers.map((t) => (
                <div key={t.sessionsPerWeek} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="text-xs font-semibold text-slate-500">{t.label} / week</div>
                  <div className="mt-1 font-mono-num text-lg font-bold text-[#0B1F3A]">
                    KES {t.monthlyFeeKes.toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500">per month</div>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-slate-500">
              Pool charges are separate and paid directly to the venue (see Branches below).
            </p>
          </div>
        )}

        <h3 className="mt-14 font-display text-xl font-bold text-[#0B1F3A]">Where to join</h3>
        <p className="mt-1 text-sm text-slate-600">
          Swimmers are placed by assessment rather than age alone. Ages shown per branch.
        </p>

        <div className="mt-8">
          <TrainingScheduleCard />
        </div>

        <div className="mt-8 grid md:grid-cols-2 gap-6">
          {(catalog?.programmes ?? []).map((prog, idx) => (
            <div
              key={prog.id}
              className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-4 text-xs text-slate-500">
                  <span>
                    {squadForProgramme(prog.name)?.tag ?? `0${idx + 1}`} · {prog.level} · {prog.ageRange}
                  </span>
                  <span className="font-mono-num font-semibold text-[#0284C7]">
                    {cheapest ? `from KES ${cheapest.toLocaleString()}/mo` : ''}
                  </span>
                </div>
                <h3 className="mt-2 font-display text-xl font-bold text-[#0B1F3A]">{prog.name}</h3>
                <p className="mt-0.5 text-xs font-medium text-slate-500">{catalog?.branches.find((b) => b.id === prog.branchId)?.name}</p>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{prog.description}</p>
              </div>
              <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>{tiers.length > 0 ? `${tiers[0]!.sessionsPerWeek}–${tiers[tiers.length - 1]!.sessionsPerWeek} coached sessions / week` : ''}</span>
                <button
                  type="button"
                  onClick={handlePortalEnter}
                  className="font-semibold text-[#0284C7] hover:text-[#0B1F3A] transition-colors"
                >
                  Apply via Onboarding →
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Official Kit & Branches */}
      <section id="kit" className="bg-slate-50 border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-16 grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6">
            <div className="rounded-xl overflow-hidden border border-slate-200 bg-white">
              <img
                src="/assets/aistudio/IMG-20261209-WA0008_dc9b7f62.jpg"
                alt="Orion Aquatics custom-made squad t-shirt front and back technical artwork"
                referrerPolicy="no-referrer"
                className="w-full h-auto object-cover"
              />
            </div>
          </div>
          <div className="lg:col-span-6">
            <h2 className="font-display text-3xl font-bold text-[#0B1F3A] tracking-tight">
              Official Orion Team Apparel &amp; Branch Kit
            </h2>
            <p className="mt-3 text-sm text-slate-600 leading-relaxed">
              Every custom-made squad jersey, competition cap, and training board is stocked per
              branch and assigned directly to your swimmer in the Parent Shop. Collection is unlocked
              once payment verification clears.
            </p>
            <div className="mt-6 grid sm:grid-cols-2 gap-4">
              {(catalog?.products ?? []).slice(0, 2).map((prod) => (
                <div key={prod.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <ProductVisual imageUrl={prod.imageUrl} alt={prod.name} className="h-32 rounded-lg" />
                  <div className="mt-3 text-sm font-semibold text-[#0B1F3A] truncate">{prod.name}</div>
                  <div className="mt-1 font-mono-num text-xs font-semibold text-[#0284C7]">
                    KES {prod.priceKes.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Branches & Galas */}
      <section id="branches" className="max-w-7xl mx-auto w-full px-6 py-16 grid lg:grid-cols-2 gap-12">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Academy Branches
          </h2>
          <div className="mt-6 space-y-4">
            {(catalog?.branches ?? []).map((b) => (
              <div key={b.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-semibold text-[#0B1F3A]">{b.name}</h3>
                    <p className="mt-1 text-xs text-slate-500 flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[#0284C7]" />
                      {b.location}
                    </p>
                    <p className="mt-2 text-xs text-slate-600">{b.poolSpec}</p>
                    {(catalog?.poolCharges ?? []).filter((c) => c.branchId === b.id).length > 0 && (
                      <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[11px] font-semibold text-slate-500">Pool charges, paid directly to the venue</div>
                        {(catalog?.poolCharges ?? []).filter((c) => c.branchId === b.id).map((c) => (
                          <div key={c.id} className="mt-1 flex items-baseline justify-between gap-3 text-xs text-slate-700">
                            <span>{c.name}{c.note ? <span className="text-slate-400"> · {c.note}</span> : null}</span>
                            <span className="font-mono-num font-semibold text-[#0B1F3A] whitespace-nowrap">
                              KES {c.amountKes.toLocaleString()} {POOL_BASIS_LABEL[c.basis as PoolChargeBasis] ?? ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="font-mono-num text-xs font-semibold text-slate-500">{b.code}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div id="events">
          <h2 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Upcoming Galas &amp; Camps
          </h2>
          <div className="mt-6 space-y-4">
            {(catalog?.events ?? []).map((ev) => (
              <div key={ev.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-[#0284C7]" />
                    {ev.eventDate} · {ev.venue}
                  </span>
                  <span className="font-mono-num font-semibold text-[#0B1F3A]">
                    KES {ev.feeKes.toLocaleString()}
                  </span>
                </div>
                <h3 className="mt-2 font-semibold text-[#0B1F3A]">{ev.title}</h3>
                <div className="mt-3 flex items-center justify-between text-xs">
                  <span className="text-slate-500 flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    Safeguarding &amp; Consent Gated
                  </span>
                  <button
                    type="button"
                    onClick={handlePortalEnter}
                    className="font-semibold text-[#0284C7] hover:underline"
                  >
                    Register Swimmer
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="mt-auto border-t border-slate-200 bg-slate-50">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div>Orion Aquatics · The Swimming Constellation · Swim · Train · Compete</div>
          <div className="flex items-center gap-5">
            <Link to="/parent" className="hover:text-[#0B1F3A]">Parent Portal</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
