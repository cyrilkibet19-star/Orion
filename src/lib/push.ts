import { authFetch } from './firebase';

/** Phone alerts through the browser. On an iPhone they work only once Orion is on the Home Screen. */
export const canPush = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => (canPush() ? (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null : null);
const save = async (s: PushSubscription) => {
  const res = await authFetch('/api/parent/push', { method: 'POST', body: JSON.stringify(s.toJSON()) });
  if (!res.ok) throw new Error((await res.json()).error || 'Could not turn on phone alerts.');
};
/** True when this phone gets alerts. Also links the phone to whoever is signed in now. */
export async function syncPush(): Promise<boolean> {
  const s = canPush() && Notification.permission === 'granted' ? await current() : null;
  if (s) await save(s);
  return !!s;
}
export async function turnOnPush(key: string) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Alerts are blocked for Orion. Allow notifications in your phone settings, then try again.');
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('The app is still loading. Try again in a moment.')), 10_000))]);
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  await save(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }));
}
/** Also used at sign-out, so the next person on this phone does not see this family's alerts. */
export async function turnOffPush() {
  const s = await current();
  if (!s) return;
  await authFetch('/api/parent/push/off', { method: 'POST', body: JSON.stringify({ endpoint: s.endpoint }) }).catch(() => {});
  await s.unsubscribe();
}
