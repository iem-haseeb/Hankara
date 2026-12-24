import { brandTheme, DEFAULT_BRAND } from '@hankra/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/*
 * Where state lives:
 *   server data      React Query (api.ts). Never copied into a store.
 *   this browser     usePrefs: theme, menu, last school's look. Kept between visits, holds nothing private.
 *   on screen now    useToasts, and ordinary component state.
 */
export type Brand = {
  slug: string | null; schoolName: string | null; appName: string; tagline: string | null; loginMessage: string | null;
  primaryColor: string; accentColor: string; logoUrl: string | null; iconUrl: string | null;
  supportEmail: string | null; supportPhone: string | null; showPoweredBy: boolean;
};
export const HANKRA: Brand = {
  slug: null, schoolName: null, appName: 'Hankra', tagline: 'Safe inside, growing together', loginMessage: null, ...DEFAULT_BRAND,
  logoUrl: null, iconUrl: null, supportEmail: null, supportPhone: null, showPoweredBy: false,
};

type Theme = 'system' | 'light' | 'dark';
type Prefs = { theme: Theme; collapsed: boolean; brand: Brand; setTheme: (t: Theme) => void; toggleMenu: () => void; setBrand: (b: Brand) => void };
export const usePrefs = create<Prefs>()(persist((set) => ({
  theme: 'system', collapsed: false, brand: HANKRA,
  setTheme: (theme) => set({ theme }), toggleMenu: () => set((s) => ({ collapsed: !s.collapsed })), setBrand: (brand) => set({ brand }),
}), { name: 'hankra.prefs', version: 1 }));

export type Toast = { id: number; text: string; bad?: boolean };
export const useToasts = create<{ list: Toast[]; dismiss: (id: number) => void }>()((set) => ({ list: [], dismiss: (id) => set((s) => ({ list: s.list.filter((t) => t.id !== id) })) }));
let nextToast = 1;
export function toast(text: string, bad = false) {
  const id = nextToast++;
  useToasts.setState((s) => ({ list: [...s.list.slice(-2), { id, text, bad }] }));
  setTimeout(() => useToasts.getState().dismiss(id), bad ? 8000 : 4500);
}

// ---- Theme ----

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
export function useDark() {
  const system = useSyncExternalStore((f) => { darkQuery.addEventListener('change', f); return () => darkQuery.removeEventListener('change', f); }, () => darkQuery.matches);
  const theme = usePrefs((s) => s.theme);
  return theme === 'system' ? system : theme === 'dark';
}
export const themeVars = (b: Pick<Brand, 'primaryColor' | 'accentColor'>, dark: boolean) =>
  Object.fromEntries(Object.entries(brandTheme(b, dark)).map(([k, v]) => [`--c-${k}`, v]));

/** Dresses the whole page, browser tab and installed app in the current brand. */
export function useApplyBrand() {
  const brand = usePrefs((s) => s.brand);
  const dark = useDark();
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    for (const [k, v] of Object.entries(themeVars(brand, dark))) root.style.setProperty(k, v);
    document.title = brand.schoolName && brand.appName === HANKRA.appName ? `${brand.appName} at ${brand.schoolName}` : brand.appName;
    const set = (selector: string, attr: string, value: string) => document.querySelector(selector)?.setAttribute(attr, value);
    set('meta[name=theme-color]', 'content', brand.primaryColor);
    set('link[rel=icon]', 'href', brand.iconUrl ?? '/icon.svg');
    set('link[rel=manifest]', 'href', `/api/branding/manifest${brand.slug ? `?school=${brand.slug}` : ''}`);
  }, [brand, dark]);
}

// ---- Activity, shared by every tab ----

const SEEN = 'hankra.last-active';
const read = () => { try { return Number(localStorage.getItem(SEEN)) || 0; } catch { return 0; } };
let mine = Date.now();
export const lastActive = () => Math.max(mine, read());
export function markActive() {
  const now = Date.now();
  if (now - mine < 1000) return;
  mine = now;
  try { localStorage.setItem(SEEN, String(now)); } catch { /* Private browsing: this tab still counts for itself. */ }
}
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) addEventListener(e, markActive, { passive: true });

/** Tells other tabs that the sign-in changed, so none keeps showing the previous person's data. */
export const tabs = new BroadcastChannel('hankra');
