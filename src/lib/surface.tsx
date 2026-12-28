import { apiUrl } from './api';
import React, { createContext, useContext, useEffect, useState } from 'react';

// "client" = parent-facing hostname, "staff" = in-house hostname, "combined" = local development.
export type Surface = 'client' | 'staff' | 'combined';

interface SurfaceValue {
  surface: Surface;
  clientUrl: string | null;
  ready: boolean;
}

const SurfaceContext = createContext<SurfaceValue>({ surface: 'client', clientUrl: null, ready: false });

export const SurfaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [value, setValue] = useState<SurfaceValue>({ surface: 'client', clientUrl: null, ready: false });
  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/public/surface'))
      .then((r) => r.json())
      .then((d: { surface?: Surface; clientUrl?: string | null }) => {
        if (cancelled) return;
        const surface = d.surface === 'staff' || d.surface === 'combined' ? d.surface : 'client';
        setValue({ surface, clientUrl: d.clientUrl ?? null, ready: true });
      })
      // If the server cannot say, fail closed: behave as the client surface (no staff pages).
      .catch(() => !cancelled && setValue({ surface: 'client', clientUrl: null, ready: true }));
    return () => {
      cancelled = true;
    };
  }, []);
  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>;
};

export function useSurface() {
  return useContext(SurfaceContext);
}
