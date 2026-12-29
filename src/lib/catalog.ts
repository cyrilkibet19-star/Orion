import { apiUrl } from './api';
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
  events: unknown[];
  schedule: PublicSlot[];
  settings: { recommendedSessionsPerWeek: number };
}

let inflight: Promise<PublicCatalogData | null> | null = null;
export function loadCatalog(force = false): Promise<PublicCatalogData | null> {
  if (!inflight || force) {
    inflight = fetch(apiUrl('/api/public/catalog'))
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
