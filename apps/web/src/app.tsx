import { ROLE_LABELS, type Permission } from '@hankra/shared';
import { BookOpen, Building2, Bus, CalendarCheck, CalendarDays, ClipboardCheck, Clock, Ellipsis, FileBadge, GraduationCap, House, LogOut, Megaphone, MessageSquareText, Moon, Package, PanelLeftClose, PanelLeftOpen, Presentation, Receipt, Search, Settings as SettingsIcon, Sun, UserRound, Users, Wallet } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, photoUrl, startAfresh, useGet, useMe, useSend, type Me, type Student } from './api';
import { pushOff, pushSync } from './push';
import { useRegisterSender } from './drafts';
import { Activities, ActivityPage } from './pages/activities';
import { AttendancePage } from './pages/attendance';
import { ClockIn, ClockScreen } from './pages/clock';
import { RegisterPage } from './pages/register';
import { Account } from './pages/account';
import { AcceptInvite, Forgot, Login, MfaGate, ResetPassword } from './pages/auth';
import { ClassPage, Classes } from './pages/classes';
import { Home } from './pages/home';
import { CoursePage, ItemPage, Learning } from './pages/learning';
import { Bell, NoticesPage } from './pages/notices';
import { PersonPage } from './pages/person';
import { ReceiptPage } from './pages/fees';
import { StudentPage } from './pages/student';
import { Students } from './pages/students';
import { Requests, RequestPage } from './pages/requests';
import { Settings, SETTINGS_PATHS } from './pages/settings';
import { People } from './pages/users';
import { lastActive, markActive, useApplyBrand, useDark, usePrefs } from './state';
import { Avatar, BrandMark, Button, Dialog, ErrorNote, Skeleton, Toaster } from './ui';

// Loaded when first opened, to keep the first visit light on data.
const AuditLog = lazy(() => import('./pages/audit').then((m) => ({ default: m.AuditLog })));
const Branding = lazy(() => import('./pages/branding').then((m) => ({ default: m.Branding })));
const TransportPage = lazy(() => import('./pages/transport').then((m) => ({ default: m.TransportPage })));
const TranscriptPage = lazy(() => import('./pages/progress').then((m) => ({ default: m.TranscriptPage })));
const Platform = lazy(() => import('./pages/platform').then((m) => ({ default: m.Platform })));
const Roles = lazy(() => import('./pages/roles').then((m) => ({ default: m.Roles })));
const SchoolSetup = lazy(() => import('./pages/school').then((m) => ({ default: m.SchoolSetup })));
const Security = lazy(() => import('./pages/security').then((m) => ({ default: m.Security })));
const ImportStudents = lazy(() => import('./pages/student-import').then((m) => ({ default: m.ImportStudents })));
const NewSchoolYear = lazy(() => import('./pages/student-year').then((m) => ({ default: m.NewSchoolYear })));
const StaffAttendance = lazy(() => import('./pages/staff-attendance').then((m) => ({ default: m.StaffAttendance })));
const RegisterStudent = lazy(() => import('./pages/student-new').then((m) => ({ default: m.RegisterStudent })));
const ReportsPage = lazy(() => import('./pages/results').then((m) => ({ default: m.ReportsPage })));
const SheetPage = lazy(() => import('./pages/results').then((m) => ({ default: m.SheetPage })));
const ClassReportPage = lazy(() => import('./pages/class-report').then((m) => ({ default: m.ClassReportPage })));
const CardPage = lazy(() => import('./pages/report-card').then((m) => ({ default: m.CardPage })));
const ClassCardsPage = lazy(() => import('./pages/report-card').then((m) => ({ default: m.ClassCardsPage })));
const Announcements = lazy(() => import('./pages/announcements').then((m) => ({ default: m.Announcements })));
const AnnouncementPage = lazy(() => import('./pages/announcements').then((m) => ({ default: m.AnnouncementPage })));
const SpendingPage = lazy(() => import('./pages/spending').then((m) => ({ default: m.SpendingPage })));
const VoucherPage = lazy(() => import('./pages/spending').then((m) => ({ default: m.VoucherPage })));
const StockPage = lazy(() => import('./pages/stock').then((m) => ({ default: m.StockPage })));
const StockItemPage = lazy(() => import('./pages/stock').then((m) => ({ default: m.StockItemPage })));
const OrderPage = lazy(() => import('./pages/stock').then((m) => ({ default: m.OrderPage })));
const FeesPage = lazy(() => import('./pages/fee-office').then((m) => ({ default: m.FeesPage })));
const TimetablePage = lazy(() => import('./pages/timetable').then((m) => ({ default: m.TimetablePage })));

export function App() {
  useApplyBrand();
  return <>
    <Routes>
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/clock-screen/:school/:key" element={<ClockScreen />} />
      <Route path="*" element={<Gate />} />
    </Routes>
    <Toaster />
  </>;
}

function Gate() {
  const me = useMe();
  if (me.isPending) return <p role="status" className="grid min-h-dvh place-items-center text-soft">Loading…</p>;
  if (me.data === undefined) return <div className="mx-auto max-w-sm space-y-3 px-4 pt-32"><ErrorNote error={me.error} /><Button onClick={() => me.refetch()}>Try again</Button></div>;
  if (!me.data) return <Routes><Route path="/forgot-password" element={<Forgot />} /><Route path="/s/:slug" element={<Login />} /><Route path="*" element={<Login />} /></Routes>;
  if (me.data.mfa !== 'ok') return <MfaGate me={me.data} />;
  return <><Workspace me={me.data} />{me.data.idleMinutes && <IdleWatch minutes={me.data.idleMinutes} />}</>;
}

/** Warns a minute before an unattended session ends. Activity in any tab counts; the server enforces the same limit. */
function IdleWatch({ minutes }: { minutes: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    let pinged = Date.now();
    let ending = false;
    const timer = setInterval(() => {
      const seen = lastActive();
      const seconds = Math.ceil((seen + minutes * 60_000 - Date.now()) / 1000);
      if (seconds <= 0 && !ending) {
        ending = true;
        sessionStorage.setItem('hankra.idle', '1');
        void api('POST', '/auth/logout').catch(() => {}).finally(() => startAfresh());
      }
      setLeft(seconds <= 60 ? Math.max(0, seconds) : null);
      // Someone reading a long page sends nothing else, so let the server know they are there.
      if (seen > pinged && Date.now() - pinged > 45_000) { pinged = Date.now(); void api('POST', '/auth/ping').catch(() => {}); }
    }, 1000);
    return () => clearInterval(timer);
  }, [minutes]);
  if (left === null) return null;
  const stay = () => { markActive(); setLeft(null); void api('POST', '/auth/ping').catch(() => {}); };
  return (
    <Dialog title="Are you still there?" onClose={stay}>
      <p>You will be signed out in <strong>{left} {left === 1 ? 'second' : 'seconds'}</strong> to protect the school’s information.</p>
      <Button className="mt-5" onClick={stay}>Stay signed in</Button>
    </Dialog>
  );
}

/** Finds a student from any screen. The list is fetched the first time someone clicks here. */
function FindStudent() {
  const [q, setQ] = useState(''), [on, setOn] = useState(false), go = useNavigate();
  const students = useGet<Student[]>('/students', { enabled: on });
  const words = q.trim().toLowerCase();
  const found = words.length < 2 ? [] : (students.data ?? []).filter((s) => s.status === 'ACTIVE' && `${s.fullName} ${s.admissionNo}`.toLowerCase().includes(words)).slice(0, 7);
  const leave = () => { setQ(''); (document.activeElement as HTMLElement | null)?.blur(); };
  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') return leave();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault(); const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, a')], i = all.indexOf(document.activeElement as HTMLElement);
    all[Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  return (
    <form role="search" className="relative w-64 max-md:hidden lg:w-96" onKeyDown={arrows} onFocus={() => setOn(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQ(''); }}
      onSubmit={(e) => { e.preventDefault(); if (!words) return; void go(found.length === 1 ? `/students/${found[0]!.id}` : `/students?q=${encodeURIComponent(q.trim())}`); leave(); }}>
      <Search className="pointer-events-none absolute left-3 top-3 size-4 text-soft" aria-hidden />
      <input type="search" aria-label="Find a student" placeholder="Find a student" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} className="min-h-10 w-full rounded-xl border border-line bg-page pl-9 pr-3 text-sm" />
      {words.length > 1 && students.data && <div className="absolute inset-x-0 top-12 rounded-xl border border-line bg-surface p-1 shadow-lg">{found.length ? found.map((s) => (
        <Link key={s.id} to={`/students/${s.id}`} onClick={leave} className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-sm hover:bg-page"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="min-w-0 flex-1 truncate font-medium">{s.fullName}</span><span className="text-soft">{s.class?.name ?? 'No class'}</span></Link>
      )) : <p className="px-3 py-2.5 text-sm text-soft">No student matches.</p>}</div>}
    </form>
  );
}

type Item = { to: string; label: string; icon: typeof House; page: ReactNode; show: boolean; group: string };

function Workspace({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  useRegisterSender(me.membershipId);
  // Cleared once someone is in, not when the sign-in page shows: that page may load twice while signing out.
  useEffect(() => sessionStorage.removeItem('hankra.idle'), []);
  const { collapsed, toggleMenu, setTheme, brand: remembered } = usePrefs();
  const dark = useDark();
  const { pathname } = useLocation();
  const brand = me.school ? me.branding : remembered;
  const can = (...p: Permission[]) => p.some((x) => me.permissions.includes(x));
  const seesStudents = can('students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self');
  const learns = can('learning.teach', 'learning.view.all', 'students.view.children', 'students.view.self');
  const joins = can('activities.manage', 'activities.run', 'students.view.children', 'students.view.self');
  const family = can('students.view.children', 'students.view.self') && !can('students.view.all', 'students.view.assigned');
  const vouchers = can('vouchers.create', 'vouchers.approve', 'vouchers.pay');
  // Hiding a screen is a convenience. The API makes the real decision on every request.
  const all: Item[] = [
    { group: '', to: '/', label: 'Home', icon: House, page: <Home />, show: true },
    { group: '', to: `/students/${me.studentId}`, label: 'My page', icon: GraduationCap, page: null, show: !!me.studentId },
    { group: '', to: '/announcements', label: 'Announcements', icon: Megaphone, page: <Announcements />, show: !!me.school },
    { group: family ? '' : 'School day', to: '/attendance', label: 'Attendance', icon: ClipboardCheck, page: <AttendancePage />, show: can('attendance.view.all', 'attendance.record', 'students.view.children', 'students.view.self') },
    { group: family ? '' : 'School day', to: '/timetable', label: 'Timetable', icon: CalendarDays, page: <TimetablePage />, show: can('school.view', 'students.view.children', 'students.view.self') },
    { group: family ? '' : 'School day', to: '/learning', label: family ? 'Homework' : 'Learning', icon: BookOpen, page: <Learning />, show: learns },
    { group: family ? '' : 'School day', to: '/results', label: family ? 'Reports' : 'Results', icon: FileBadge, page: <ReportsPage />, show: can('results.record', 'results.approve', 'students.view.children', 'students.view.self') },
    { group: family ? '' : 'School day', to: '/activities', label: 'Activities', icon: CalendarCheck, page: <Activities />, show: joins },
    { group: family ? '' : 'School day', to: '/requests', label: 'Requests', icon: MessageSquareText, page: <Requests />, show: can('requests.answer', 'students.view.children') },
    { group: family ? '' : 'School day', to: '/transport', label: can('transport.view', 'transport.manage') ? 'Transport' : can('transport.drive') ? 'My trips' : 'School bus', icon: Bus, page: <TransportPage />, show: can('transport.view', 'transport.manage', 'transport.drive', 'students.view.children', 'students.view.self') },
    { group: family ? '' : 'Records', to: '/students', label: can('students.view.all') ? 'Students' : can('students.view.assigned') ? 'My students' : 'My children', icon: GraduationCap, page: <Students />, show: can('students.view.all', 'students.view.assigned', 'students.view.children') },
    { group: family ? '' : 'Records', to: '/classes', label: family ? 'Class' : 'Classes', icon: Presentation, page: <Classes />, show: seesStudents || can('academics.manage') },
    { group: family ? '' : 'Records', to: '/people', label: 'People', icon: Users, page: <People />, show: can('users.view') },
    { group: family ? '' : 'Records', to: '/staff-attendance', label: 'Staff times', icon: Clock, page: <StaffAttendance />, show: can('staff.view', 'users.manage') },
    { group: family ? '' : 'Money and stores', to: '/fees', label: 'Fees', icon: Wallet, page: <FeesPage />, show: can('fees.view', 'students.view.children') },
    { group: 'Money and stores', to: '/spending', label: 'Spending', icon: Receipt, page: <SpendingPage />, show: vouchers },
    { group: 'Money and stores', to: '/stock', label: 'Stock', icon: Package, page: <StockPage />, show: can('inventory.view') },
    { group: 'School', to: '/school', label: 'Settings', icon: SettingsIcon, page: <Settings><SchoolSetup /></Settings>, show: can('school.view') },
    { group: 'Platform', to: '/platform', label: 'Schools', icon: Building2, page: <Platform />, show: me.isPlatformAdmin },
  ];
  const items = all.filter((i) => i.show);
  // Settings is one entry in the menu with several addresses.
  const on = (to: string, active: boolean) => active || (to === '/school' && SETTINGS_PATHS.includes(pathname));
  // A parent looks for their children first.
  if (family) items.sort((a, b) => Number(b.to === '/') - Number(a.to === '/') || Number(b.to === '/students') - Number(a.to === '/students'));
  const logout = useSend(async () => { await pushOff(); await api('POST', '/auth/logout'); }, () => startAfresh());
  const go = useNavigate();
  useEffect(() => { if (me.membershipId) void pushSync(me.membershipId); }, [me.membershipId]);
  // Tapping a notice on the phone brings this page to the front, then opens the right place in it.
  useEffect(() => {
    const open = (e: MessageEvent) => { if (typeof e.data?.go === 'string' && e.data.go.startsWith('/')) void go(e.data.go); };
    navigator.serviceWorker?.addEventListener('message', open);
    return () => navigator.serviceWorker?.removeEventListener('message', open);
  }, [go]);
  const switchSchool = useSend((schoolId: string) => api('POST', '/auth/switch-school', { schoolId }), () => startAfresh());
  useEffect(() => { setOpen(false); scrollTo(0, 0); }, [pathname]);
  // The four things each kind of person needs most, then everything else under More.
  const wanted = can('transport.drive') ? ['/', '/transport'] : can('transport.manage') && !can('students.view.all') ? ['/', '/transport'] : can('timetable.manage') && !can('academics.manage') ? ['/', '/timetable', '/classes'] : family ? ['/', '/learning', '/attendance', '/results'] : can('learning.teach') ? ['/', '/attendance', '/learning', '/results'] : can('inventory.manage') && !can('students.view.all') ? ['/', '/stock', '/announcements'] : can('fees.manage') && !can('attendance.view.all') ? ['/', '/fees', '/spending', '/students'] : can('fees.manage') ? ['/', '/students', '/fees', '/attendance'] : ['/', '/attendance', '/students', '/results', '/people', '/timetable', '/staff-attendance'];
  const tabs = [...new Set([...wanted, ...items.map((i) => i.to)])].map((to) => items.find((i) => i.to === to)).filter((i) => i !== undefined).slice(0, 4);
  const iconButton = 'grid size-11 shrink-0 place-items-center rounded-lg';
  const theme = () => setTheme(dark ? 'light' : 'dark');
  const schoolPicker = me.schools.length > 1 && (
    <select aria-label="School" value={me.school?.id} onChange={(e) => switchSchool.mutate(e.target.value)} className="min-h-11 w-full rounded-lg bg-brand-strong px-2 text-base font-semibold sm:text-sm">
      {me.schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );

  return (
    <div className={`md:grid md:min-h-dvh md:grid-cols-[6rem_1fr] print:block ${collapsed ? '' : 'lg:grid-cols-[16rem_1fr]'}`}>
      <a href="#main" className="sr-only z-50 rounded-lg bg-surface px-4 py-3 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>

      {/* Tablets get icons with a name under each. Laptops get the full menu, unless it was made narrow. */}
      <aside className="hidden flex-col bg-brand px-2 pb-3 text-on-brand md:sticky md:top-0 md:flex md:h-dvh md:pt-4 print:hidden">
        <div className={`flex justify-center ${collapsed ? '' : 'lg:justify-start lg:px-3 lg:pt-1'}`}>
          <span className={collapsed ? '' : 'lg:hidden'}><BrandMark brand={brand} compact /></span>
          {!collapsed && <span className="hidden lg:block"><BrandMark brand={brand} /></span>}
        </div>
        <div className={`hidden px-3 py-5 text-sm ${collapsed ? '' : 'lg:block'}`}>{schoolPicker || <p className="font-semibold">{me.school?.name ?? (me.isPlatformAdmin ? 'Platform' : 'No active school')}</p>}</div>
        <nav aria-label="Main" className={`flex-1 space-y-0.5 overflow-y-auto pt-4 [scrollbar-width:thin] ${collapsed ? '' : 'lg:pt-0'}`}>
          {items.map(({ to, label, icon: Icon, group }, i) => (
            <div key={to}>
              {group && group !== items[i - 1]?.group && <p className={`pb-1 pt-4 text-xs font-semibold text-accent-on-brand ${collapsed ? 'invisible h-0 !p-0' : 'max-lg:invisible max-lg:h-0 max-lg:!p-0 lg:px-3'}`}>{group}</p>}
              <NavLink to={to} end={to === '/'}
                className={({ isActive }) => `flex min-h-13 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-center text-[11px] leading-tight ${collapsed ? '' : 'lg:min-h-10 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:py-0 lg:text-left lg:text-[15px]'} ${on(to, isActive) ? 'bg-surface font-semibold text-brand-ink' : 'hover:bg-brand-strong'}`}>
                <Icon className="size-5 shrink-0" aria-hidden />{to === '/announcements' ? <><span className={collapsed ? '' : 'lg:hidden'}>News</span><span className={collapsed ? 'hidden' : 'max-lg:hidden'}>{label}</span></> : <span>{label}</span>}
              </NavLink>
            </div>
          ))}
        </nav>
        <button type="button" onClick={toggleMenu} aria-label={collapsed ? 'Widen the menu' : 'Narrow the menu'} className={`hidden min-h-11 items-center gap-3 rounded-xl px-3 text-sm hover:bg-brand-strong lg:flex ${collapsed ? 'justify-center' : ''}`}>
          {collapsed ? <PanelLeftOpen className="size-5" /> : <><PanelLeftClose className="size-5" />Narrow the menu</>}
        </button>
        {brand.showPoweredBy && brand.appName !== 'Hankra' && !collapsed && <p className="hidden px-3 pt-2 text-xs lg:block">Powered by Hankra</p>}
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 bg-brand px-4 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-on-brand md:border-b md:border-line md:bg-surface md:text-ink lg:px-8 print:hidden">
          <span className="flex min-w-0 items-center gap-3">
            <Link to="/" aria-label="Home" className="grid size-11 shrink-0 place-items-center md:hidden"><BrandMark brand={brand} compact /></Link>
            <span className="truncate font-semibold md:hidden">{me.school?.name ?? brand.appName}</span>
            {can('students.view.all', 'students.view.assigned') ? <FindStudent /> : <span className="text-sm text-soft max-md:hidden">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span>}
          </span>
          <div className="flex shrink-0 items-center">
            {me.school && <Bell />}
            <button type="button" onClick={theme} aria-label={dark ? 'Use light mode' : 'Use dark mode'} title={dark ? 'Light mode' : 'Dark mode'} className={`${iconButton} hover:bg-page max-md:hidden`}>{dark ? <Sun className="size-5" /> : <Moon className="size-5" />}</button>
            <Link to="/account" className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-page max-md:hidden"><Avatar name={me.fullName} /><span className="max-w-48 leading-tight max-lg:sr-only"><span className="block truncate font-semibold">{me.fullName}</span><span className="block truncate text-xs text-soft">{me.roles.map((r) => ROLE_LABELS[r]).join(', ')}</span></span></Link>
            <button type="button" onClick={() => logout.mutate()} aria-label="Sign out" title="Sign out" className={`${iconButton} hover:bg-page max-md:hidden`}><LogOut className="size-5" /></button>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl px-4 pt-5 pb-[calc(var(--tabs)+1.5rem)] lg:px-8 lg:py-8 2xl:max-w-[96rem] print:max-w-none print:p-0">
          <Suspense fallback={<Skeleton rows={5} />}><Routes>
            {items.filter((i) => i.page).map((i) => <Route key={i.to} path={i.to} element={i.page} />)}
            {can('branding.manage') && <Route path="/branding" element={<Settings><Branding /></Settings>} />}
            {can('users.view') && <Route path="/roles" element={<Settings><Roles /></Settings>} />}
            {can('security.manage', 'users.manage') && <Route path="/security" element={<Settings><Security /></Settings>} />}
            {can('audit.view') && <Route path="/activity" element={<Settings><AuditLog /></Settings>} />}
            {can('requests.answer', 'students.view.children') && <Route path="/requests/:id" element={<RequestPage />} />}
            {can('results.record', 'results.approve', 'students.manage', 'students.view.children', 'students.view.self') && <Route path="/results/students/:id/transcript" element={<TranscriptPage />} />}
            {can('students.manage') && <Route path="/students/new" element={<RegisterStudent />} />}
            {can('fees.view', 'students.view.children') && <Route path="/fees/receipts/:id" element={<ReceiptPage />} />}
            {can('students.manage') && <Route path="/students/import" element={<ImportStudents />} />}
            {can('students.manage') && <Route path="/students/new-year" element={<NewSchoolYear />} />}
            {seesStudents && <Route path="/students/:id" element={<StudentPage />} />}
            {(seesStudents || can('academics.manage')) && <Route path="/classes/:id" element={<ClassPage />} />}
            {learns && <Route path="/learning/courses/:id" element={<CoursePage />} />}
            {learns && <Route path="/learning/items/:id" element={<ItemPage />} />}
            {joins && <Route path="/activities/:id" element={<ActivityPage />} />}
            {me.school && <Route path="/notices" element={<NoticesPage />} />}
            {me.school && <Route path="/people/:id" element={<PersonPage />} />}
            {can('attendance.record', 'attendance.view.all') && <Route path="/attendance/:classId/:date" element={<RegisterPage />} />}
            {can('results.record', 'results.approve') && <Route path="/results/courses/:id" element={<SheetPage />} />}
            {can('results.record', 'results.approve') && <Route path="/results/classes/:id" element={<ClassReportPage />} />}
            {can('results.record', 'results.approve') && <Route path="/results/classes/:id/cards" element={<ClassCardsPage />} />}
            {me.school && <Route path="/announcements/:id" element={<AnnouncementPage />} />}
            {vouchers && <Route path="/spending/:id" element={<VoucherPage />} />}
            {can('inventory.view') && <Route path="/stock/items/:id" element={<StockItemPage />} />}
            {can('inventory.view') && <Route path="/stock/orders/:id" element={<OrderPage />} />}
            <Route path="/results/cards/:id" element={<CardPage />} />
            <Route path="/clock" element={<ClockIn />} />
            <Route path="/account" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes></Suspense>
        </main>
      </div>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden">
        {tabs.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `flex h-15 min-w-0 flex-col items-center justify-center gap-0.5 border-t-2 px-0.5 text-[11px] ${on(to, isActive) ? 'border-brand-ink font-bold text-brand-ink' : 'border-transparent text-soft'}`}>
            <Icon className="size-5.5" aria-hidden /><span className="max-w-full truncate">{to === '/announcements' ? 'News' : label}</span>
          </NavLink>
        ))}
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={`col-start-5 flex h-15 flex-col items-center justify-center gap-0.5 border-t-2 text-[11px] ${tabs.some((t) => t.to === pathname || (t.to !== '/' && pathname.startsWith(`${t.to}/`))) ? 'border-transparent text-soft' : 'border-brand-ink font-bold text-brand-ink'}`}><Ellipsis className="size-5.5" aria-hidden />More</button>
      </nav>
      {open && (
        <Dialog title={me.fullName} onClose={() => setOpen(false)}>
          <div className="space-y-4">
            {schoolPicker ? <div className="rounded-lg bg-brand p-1 text-on-brand">{schoolPicker}</div> : <p className="text-soft">{me.school?.name ?? 'Platform'}</p>}
            <nav aria-label="Everything" className="grid grid-cols-3 gap-2 min-[26rem]:grid-cols-4">
              {items.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)} className={({ isActive }) => `flex min-h-19 flex-col items-center justify-center gap-1.5 rounded-xl border p-1.5 text-center text-xs leading-tight ${on(to, isActive) ? 'border-brand-ink bg-page font-bold text-brand-ink' : 'border-line'}`}><Icon className="size-5" aria-hidden />{label}</NavLink>
              ))}
            </nav>
            <div className="grid gap-2 border-t border-line pt-4 text-sm font-semibold">
              <Link to="/account" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-page"><UserRound className="size-5" aria-hidden />My account</Link>
              <button type="button" onClick={theme} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-page">{dark ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}{dark ? 'Use light mode' : 'Use dark mode'}</button>
              <button type="button" onClick={() => logout.mutate()} className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-danger hover:bg-page"><LogOut className="size-5" aria-hidden />Sign out</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
