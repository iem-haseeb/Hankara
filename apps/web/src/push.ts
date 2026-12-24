import { api } from './api';

/** Which person switched notices on in this browser. Nothing else is kept. */
const MINE = 'hankra.push';
type Mine = { who: string; hide: boolean };
const read = (): Mine | null => { try { return JSON.parse(localStorage.getItem(MINE) ?? 'null'); } catch { return null; } };

export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** Apple allows notices only after the app was added to the Home Screen. */
export const isApplePhone = () => /iphone|ipad/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const pushChoice = (who: string | null) => { const m = read(); return m && m.who === who && Notification.permission === 'granted' ? m : null; };

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const subscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
async function send(sub: PushSubscription, hideDetails: boolean) {
  const { endpoint, keys } = sub.toJSON();
  await api('POST', '/push', { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth }, hideDetails });
}

export async function pushOn(who: string, key: string, hide: boolean) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('This browser is set to block notices from this site. Allow them in the browser’s settings, then try again.');
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const sub = (await pushManager.getSubscription()) ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
    .catch(() => { throw new Error('This browser could not switch notices on. Check the connection, or try another browser.'); }));
  await send(sub, hide);
  localStorage.setItem(MINE, JSON.stringify({ who, hide }));
}
export async function pushOff() {
  localStorage.removeItem(MINE);
  if (!canPush()) return;
  const sub = await subscription();
  if (!sub) return;
  await api('POST', '/push/off', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
export async function pushTest() {
  const sub = await subscription();
  if (!sub || !(await api<{ sent: boolean }>('POST', '/push/test', { endpoint: sub.endpoint })).sent) throw new Error('The test could not be sent. Switch notices off and on again.');
}
/** Each time the app opens: tells the school this browser still belongs to this person, and cuts it off from anyone who used it before. */
export async function pushSync(who: string) {
  if (!canPush()) return;
  const m = read(), sub = await subscription();
  if (!sub) return;
  if (m?.who === who && Notification.permission === 'granted') await send(sub, m.hide).catch(() => {});
  else await sub.unsubscribe().catch(() => {});
}
