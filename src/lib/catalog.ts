import { useEffect, useState } from 'react';

export interface PublicSlot {
  id: number; branchId: number; programmeId: number; title: string;
  dayOfWeek: number; startTime: string; endTime: string;
}
export interface PublicCatalogData {
  branches: Array<{ id: number; code: string; name: string; location: string; poolSpec: string }>;
  programmes: Array<{ id: number; branchId: number; name: string; level: string; ageRange: string; description: string; monthlyFeeKes: number; sessionsPerWeek: number }>;
  packages: Array<{ id: number; programmeId: number; name: string; billingCycle: string; priceKes: number; sessionsIncluded: number }>;
  products: Array<{ id: number; name: string; category: string; description: string; priceKes: number; imageUrl: string }>;
  events: Array<{ id: number; branchId: number; title: string; eventType: string; eventDate: string; venue: string; feeKes: number; minAge: number; maxAge: number; eligibleProgrammes: string; description: string; capacity: number; registeredCount: number }>;
  poolCharges: Array<{ id: number; branchId: number; name: string; amountKes: number; basis: string; note: string }>;
  schedule: PublicSlot[];
  settings: { recommendedSessionsPerWeek: number };
}

let inflight: Promise<PublicCatalogData | null> | null = null;
export function loadCatalog(force = false): Promise<PublicCatalogData | null> {
  if (!inflight || force) {
    inflight = fetch('/api/public/catalog')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    // Keep the cache short-lived so admin changes show up on the next visit.
    setTimeout(() => { inflight = null; }, 30_000);
  }
  return inflight;
}

export function useCatalog(): PublicCatalogData | null {
  const [data, setData] = useState<PublicCatalogData | null>(null);
  useEffect(() => {
    let live = true;
    loadCatalog().then((d) => { if (live) setData(d); });
    return () => { live = false; };
  }, []);
  return data;
}

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday-first ordering for display. */
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** "16:30" -> "4:30 PM" */
export function clock12(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const hh = (h ?? 0) % 12 === 0 ? 12 : (h ?? 0) % 12;
  return `${hh}:${String(m ?? 0).padStart(2, '0')} ${(h ?? 0) >= 12 ? 'PM' : 'AM'}`;
}

/** Distinct training days (earliest start per day) for a venue, for sign-up day pickers. */
export function trainingDays(schedule: PublicSlot[], branchId?: number) {
  const byDay = new Map<number, string>();
  for (const s of schedule.filter((x) => branchId === undefined || x.branchId === branchId)) {
    const cur = byDay.get(s.dayOfWeek);
    if (!cur || s.startTime < cur) byDay.set(s.dayOfWeek, s.startTime);
  }
  return DAY_ORDER.filter((d) => byDay.has(d)).map((d) => ({ day: DAY_LONG[d]!, shortDay: DAY_SHORT[d]!, time: clock12(byDay.get(d)!) }));
}
