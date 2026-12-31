import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useLiveRefresh } from '../lib/api';
import { authFetch } from '../lib/firebase';

/** The bell on every client page, with how many notifications are new. */
export const NotificationBell: React.FC = () => {
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const load = useCallback(() => authFetch('/api/parent/notifications').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setUnread(d.unread); }).catch(() => {}), []);
  useEffect(() => { void load(); }, [load, pathname]);
  useLiveRefresh(load, 60_000);
  const n = pathname === '/parent/notifications' ? 0 : unread;
  return (
    <Link to="/parent/notifications" aria-label={n ? `Notifications, ${n} new` : 'Notifications'} className="relative flex h-11 w-11 items-center justify-center rounded-lg text-slate-200 hover:text-white">
      <Bell className="h-5 w-5" />
      {n > 0 && <span className="absolute right-0.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
};
