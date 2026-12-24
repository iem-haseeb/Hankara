import type { Permission } from '@hankra/shared';
import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useCurrent } from '../api';
import { Page, Select } from '../ui';

type Entry = { to: string; label: string; need: Permission[]; /** Kept beside the work it belongs to, on another page. */ away?: boolean };
const GROUPS: { name: string; list: Entry[] }[] = [
  { name: 'School', list: [
    { to: '/school', label: 'Profile', need: ['school.view'] }, { to: '/school?part=years', label: 'Years and terms', need: ['school.view'] }, { to: '/school?part=classes', label: 'Classes', need: ['school.view'] },
    { to: '/school?part=subjects', label: 'Subjects', need: ['school.view'] }, { to: '/school?part=departments', label: 'Departments', need: ['school.view'] }, { to: '/branding', label: 'Branding', need: ['branding.manage'] }] },
  { name: 'People and access', list: [{ to: '/roles', label: 'Roles', need: ['users.view'] }, { to: '/security', label: 'Security', need: ['security.manage', 'users.manage'] }, { to: '/activity', label: 'Activity log', need: ['audit.view'] }] },
  { name: 'Rules for daily work', list: [
    { to: '/attendance?show=rules', label: 'Attendance rules', need: ['academics.manage'], away: true }, { to: '/timetable?show=classes', label: 'School day', need: ['timetable.manage'], away: true },
    { to: '/results?show=grading', label: 'Grading', need: ['results.approve'], away: true }, { to: '/results?show=comments', label: 'Comments bank', need: ['results.approve'], away: true },
    { to: '/fees?tab=classes', label: 'Class fees', need: ['fees.setup'], away: true }, { to: '/fees?tab=discounts', label: 'Discounts', need: ['fees.setup'], away: true }, { to: '/fees?tab=reminders', label: 'Fee reminders', need: ['fees.setup'], away: true }] },
];
export const SETTINGS_PATHS = ['/school', '/branding', '/roles', '/security', '/activity'];

/** One place for everything that is set once and seldom changed. A list beside the page on a laptop, one menu above it on smaller screens. */
export function Settings({ children }: { children: ReactNode }) {
  const { can } = useCurrent(), { pathname, search } = useLocation(), go = useNavigate();
  const groups = GROUPS.map((g) => ({ ...g, list: g.list.filter((x) => can(...x.need)) })).filter((g) => g.list.length);
  const part = new URLSearchParams(search).get('part'), here = pathname === '/school' && part ? `/school?part=${part}` : pathname;
  return (
    <Page title="Settings">
      <div className="grid items-start gap-5 lg:grid-cols-[14rem_minmax(0,1fr)] xl:gap-8">
        <div className="lg:hidden"><Select label="Show" value={here} onChange={(e) => void go(e.target.value)}>{groups.map((g) => <optgroup key={g.name} label={g.name}>{g.list.map((x) => <option key={x.to} value={x.to}>{x.label}</option>)}</optgroup>)}</Select></div>
        <nav aria-label="Settings" className="space-y-5 max-lg:hidden lg:sticky lg:top-20">{groups.map((g) => <div key={g.name}><p className="px-3 pb-1 text-sm font-semibold text-soft">{g.name}</p>
          <ul>{g.list.map((x) => <li key={x.to}><Link to={x.to} aria-current={here === x.to ? 'page' : undefined} className={`flex min-h-10 items-center justify-between gap-2 rounded-xl px-3 ${here === x.to ? 'bg-brand-ink/10 font-semibold text-brand-ink' : 'hover:bg-surface'}`}>{x.label}{x.away && <ArrowUpRight className="size-4 shrink-0 text-soft" aria-label="opens its own page" />}</Link></li>)}</ul></div>)}</nav>
        <div className="min-w-0 space-y-4">{children}</div>
      </div>
    </Page>
  );
}
