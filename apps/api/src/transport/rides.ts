import { rideText, TRIP_HOURS, type BusRun, type RideStatus } from '@hankra/shared';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notify } from '../notices/notices.js';
import { day, iso, today } from '../students/records.js';

export const RIDER = { route: { include: { vehicle: true, driver: { include: { user: { select: { fullName: true, phone: true } } } } } }, stop: true } as const satisfies Prisma.BusRiderInclude;
const clock = (d: Date) => d.toISOString().slice(11, 16); // Ghana keeps UTC all year.

/** Where a child was on each trip. Families and staff read the same words. */
export const rideOf = (r: { status: RideStatus; stop: string; dueAt: string | null; aboardAt: Date | null; doneAt: Date | null; handedTo: string | null; trip: { id: string; run: BusRun; date: Date; closedAt: Date | null; delayMinutes: number | null; delayWhy: string | null } }) => ({
  tripId: r.trip.id, date: iso(r.trip.date), run: r.trip.run, status: r.status, text: rideText(r.status, r.trip.run), stop: r.stop, dueAt: r.dueAt, aboardAt: r.aboardAt && clock(r.aboardAt), doneAt: r.doneAt && clock(r.doneAt), handedTo: r.handedTo,
  running: !r.trip.closedAt, delay: r.trip.closedAt || !r.trip.delayMinutes ? null : { minutes: r.trip.delayMinutes, why: r.trip.delayWhy },
});

/** The bus of each of these children: route, stop, and today's trips. Children who do not go by bus are left out. */
export async function busOf(tx: Tx, studentIds: string[], back = 0) {
  if (!studentIds.length) return new Map<string, never>();
  const riders = await tx.busRider.findMany({ where: { studentId: { in: studentIds }, route: { isActive: true } }, include: RIDER });
  const rides = await tx.busRide.findMany({ where: { studentId: { in: studentIds }, trip: back ? {} : { date: day(today()) } }, include: { trip: true }, orderBy: [{ trip: { date: 'desc' } }, { trip: { startedAt: 'desc' } }], take: back ? back * studentIds.length : undefined });
  const off = await tx.busDayOff.findMany({ where: { studentId: { in: studentIds }, date: { gte: day(today()) } }, orderBy: { date: 'asc' } });
  return new Map(riders.map((r) => [r.studentId, {
    route: r.route.name, stop: r.stop.name, vehicle: r.route.vehicle && `${r.route.vehicle.name}, ${r.route.vehicle.registration}`, driver: r.route.driver?.user.fullName ?? null, driverPhone: r.route.driver?.user.phone ?? null,
    morningAt: r.morning ? r.stop.morningAt : null, afternoonAt: r.afternoon ? r.stop.afternoonAt : null, morning: r.morning, afternoon: r.afternoon,
    today: rides.filter((x) => x.studentId === r.studentId && iso(x.trip.date) === today()).map(rideOf), past: rides.filter((x) => x.studentId === r.studentId && iso(x.trip.date) !== today()).map(rideOf),
    off: off.filter((x) => x.studentId === r.studentId).map((x) => ({ date: iso(x.date), run: x.run })),
  }]));
}

/** The people who look after transport. If the school has none, the office. */
export async function transportOffice(tx: Tx) {
  const active = await tx.membership.findMany({ where: { status: 'ACTIVE', roles: { hasSome: ['TRANSPORT_OFFICER', 'ADMINISTRATOR'] } }, select: { id: true, roles: true } });
  const own = active.filter((m) => m.roles.includes('TRANSPORT_OFFICER'));
  return (own.length ? own : active).map((m) => m.id);
}
/** A trip that nobody closed may mean that nobody walked through the bus. */
export async function warnOpenTrips(tx: Tx, schoolId: string, now: Date) {
  const open = await tx.busTrip.findMany({ where: { closedAt: null, warnedAt: null, startedAt: { lt: new Date(now.getTime() - TRIP_HOURS * 3_600_000) } }, include: { route: true } });
  for (const t of open) {
    // Several processes may look at once: only one of them gets to warn.
    const { count } = await tx.busTrip.updateMany({ where: { id: t.id, warnedAt: null }, data: { warnedAt: now } });
    if (count) await notify(tx, schoolId, await transportOffice(tx), { title: `${t.route.name} is still open, started at ${clock(t.startedAt)}. Nobody has confirmed that the bus is empty`, link: `/transport?day=${iso(t.date)}`, urgent: true });
  }
}
