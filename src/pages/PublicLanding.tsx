import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Calendar, MapPin, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { PWAInstallButton } from '../lib/pwa';
import { OrionCrest, ProductVisual } from '../components/BrandMark';
import { TrainingScheduleCard } from '../components/TrainingScheduleCard';

interface PublicCatalog {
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
      <header className="sticky top-0 z-30 bg-[#0B1F3A]/95 backdrop-blur-md border-b border-slate-800 text-white">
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

      {/* Hero Split */}
      <section className="bg-[#0B1F3A] text-white border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-14 lg:py-20 grid lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="text-xs font-semibold tracking-wider text-cyan-300">
              The Swimming Constellation · Nairobi
            </div>
            <h1
              className="mt-3 font-display font-bold tracking-tight text-white leading-[1.08] max-w-xl"
              style={{ fontSize: 'clamp(2.25rem, 4vw, 3.75rem)', textWrap: 'balance' }}
            >
              Swim. Train. Compete with structured precision.
            </h1>
            <p className="mt-5 text-base text-slate-300 leading-relaxed max-w-xl">
              From water-confidence foundations to 50m Olympic squad timing. Every swimmer enters
              through a 9-criteria poolside assessment, trains in ratio-capped lanes, and connects
              families with unified M-Pesa billing and gala registration.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handlePortalEnter}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-6 py-3 text-sm font-semibold text-white hover:bg-[#06B6D4] transition-colors whitespace-nowrap shrink-0"
              >
                <span>{firebaseUser ? 'Enter Academy Portal' : 'Enroll & Sign In'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#programmes"
                className="inline-flex items-center rounded-lg border border-slate-600 px-5 py-3 text-sm font-medium text-slate-200 hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                Explore Squads
              </a>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[300px] lg:min-h-[420px] rounded-2xl overflow-hidden border border-slate-700/80 bg-slate-900">
              <img
                src="/assets/aistudio/file_00000000db988211af603064b32343ac_c4828946.png"
                alt="Orion Aquatics official Midnight Navy and Cyan team jersey showcase"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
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
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">Offline</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Poolside Coach PWA</div>
            <div className="text-xs text-slate-500">IndexedDB registers with conflict audit</div>
          </div>
          <div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">M-Pesa</div>
            <div className="mt-1 text-sm font-semibold text-slate-800">Till &amp; Paybill Ledger</div>
            <div className="text-xs text-slate-500">SMS auto-extraction &amp; maker-checker</div>
          </div>
        </div>
      </section>

      {/* Programmes */}
      <section id="programmes" className="max-w-7xl mx-auto w-full px-6 py-16">
        <div className="max-w-2xl">
          <h2 className="font-display text-3xl font-bold text-[#0B1F3A] tracking-tight">
            Progressive Aquatic Pathways
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Swimmers are matched to lane groups by skill assessment rather than age alone, with a
            minimum commitment of three coached sessions weekly.
          </p>
        </div>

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
                    0{idx + 1}. {prog.level} · {prog.ageRange}
                  </span>
                  <span className="font-mono-num font-semibold text-[#0284C7]">
                    KES {prog.monthlyFeeKes.toLocaleString()}/mo
                  </span>
                </div>
                <h3 className="mt-2 font-display text-xl font-bold text-[#0B1F3A]">{prog.name}</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{prog.description}</p>
              </div>
              <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>{prog.sessionsPerWeek} coached sessions / week</span>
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
            <Link to="/coach" className="hover:text-[#0B1F3A]">Coach PWA</Link>
            <Link to="/admin" className="hover:text-[#0B1F3A]">Admin Console</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
