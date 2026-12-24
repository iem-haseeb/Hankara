import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { canRide, dayOffSchema, daySchema, delaySchema, isStaff, problemSchema, riderSchema, rideSchema, routeSchema, RUN_LABELS, startTripSchema, vehicleSchema, type BusRun, type RideStatus } from '@hankra/shared';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { rulesOf, whyClosed } from '../attendance/rules.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { familiesOf, forget, notify } from '../notices/notices.js';
import { day, iso, isoOrNull, myStudents, today, visibleStudents } from '../students/records.js';
import { busOf, rideOf, transportOffice } from './rides.js';

const Id = () => Param('id', ParseUUIDPipe);
const OFFICE = ['transport.view', 'transport.manage'] as const, DRIVE = ['transport.drive', 'transport.manage'] as const;
const NAME = { include: { user: { select: { fullName: true } } } } as const;
const TRIP = { include: { route: { include: { vehicle: true } }, rides: { orderBy: [{ position: 'asc' }, { student: { fullName: 'asc' } }], include: { student: { select: { id: true, fullName: true, photo: { select: { id: true } }, class: { select: { name: true } } } } } } } } as const satisfies Prisma.BusTripDefaultArgs;
type Trip = Prisma.BusTripGetPayload<typeof TRIP>;
type VehicleInput = z.output<typeof vehicleSchema>;
const linkFor = (studentId: string, tripId: string, about: string) => `/transport?child=${studentId}&trip=${tripId}&about=${about}`;
const vehicleData = (v: VehicleInput) => ({ ...v, roadworthyTo: v.roadworthyTo ? day(v.roadworthyTo) : null, insuredTo: v.insuredTo ? day(v.insuredTo) : null, nextServiceOn: v.nextServiceOn ? day(v.nextServiceOn) : null });

/** School buses: who rides on which route, and where each child is while a trip runs. */
@Controller('transport')
export class TransportController {
  constructor(private readonly db: Db) {}

  // ---- Set-up ----

  @Get('setup') @Can(...OFFICE)
  setup(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const vehicles = await tx.vehicle.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
      const routes = await tx.busRoute.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }], include: { vehicle: true, driver: NAME, escort: NAME, stops: { orderBy: { position: 'asc' } }, riders: { where: { student: { status: 'ACTIVE' } }, include: { student: { select: { id: true, fullName: true, class: { select: { name: true } } } } }, orderBy: { student: { fullName: 'asc' } } } } });
      const staff = ctx.permissions.includes('transport.manage') ? (await tx.membership.findMany({ where: { status: 'ACTIVE' }, ...NAME, orderBy: { user: { fullName: 'asc' } } })).filter((m) => isStaff(m.roles)) : [];
      return {
        canEdit: ctx.permissions.includes('transport.manage'),
        vehicles: vehicles.map((v) => ({ id: v.id, name: v.name, registration: v.registration, seats: v.seats, isActive: v.isActive, roadworthyTo: isoOrNull(v.roadworthyTo), insuredTo: isoOrNull(v.insuredTo), nextServiceOn: isoOrNull(v.nextServiceOn) })),
        routes: routes.map((r) => ({
          id: r.id, name: r.name, isActive: r.isActive, vehicleId: r.vehicleId, vehicle: r.vehicle?.name ?? null, seats: r.vehicle?.seats ?? null, driverId: r.driverId, driver: r.driver?.user.fullName ?? null, escortId: r.escortId, escort: r.escort?.user.fullName ?? null,
          stops: r.stops.map((s) => ({ id: s.id, name: s.name, gps: s.gps, morningAt: s.morningAt, afternoonAt: s.afternoonAt })),
          riders: r.riders.map((x) => ({ id: x.studentId, fullName: x.student.fullName, className: x.student.class?.name ?? null, stopId: x.stopId, morning: x.morning, afternoon: x.afternoon })),
        })),
        drivers: staff.filter((m) => m.roles.includes('DRIVER')).map((m) => ({ id: m.id, fullName: m.user.fullName })),
      };
    });
  }
  /** Names and classes only: this is all that is needed to give a child a seat. */
  @Get('students') @Can('transport.manage')
  students(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await tx.student.findMany({ where: { status: 'ACTIVE' }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true, class: { select: { name: true } }, busRider: { select: { route: { select: { name: true } } } } } })).map((s) => ({ id: s.id, fullName: s.fullName, className: s.class?.name ?? null, route: s.busRider?.route.name ?? null })));
  }

  @Post('vehicles') @Can('transport.manage')
  addVehicle(@CurrentSchool() ctx: SchoolCtx, @Body(zod(vehicleSchema)) dto: VehicleInput) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { id } = await tx.vehicle.create({ data: { ...vehicleData(dto), schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'transport.vehicle_added', 'Vehicle', id, { bus: dto.name });
      return { id };
    });
  }
  @Put('vehicles/:id') @Can('transport.manage') @HttpCode(204)
  async changeVehicle(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(vehicleSchema)) dto: VehicleInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const old = await tx.vehicle.findUniqueOrThrow({ where: { id }, include: { routes: true } });
      for (const r of old.routes) await this.checkSeats(tx, r.id, r.name, dto.seats);
      if (!dto.isActive && old.routes.some((r) => r.isActive)) throw new BadRequestException(`${old.routes.find((r) => r.isActive)!.name} still uses this bus. Choose another bus there first.`);
      await tx.vehicle.update({ where: { id }, data: vehicleData(dto) });
      await this.log(tx, ctx, 'transport.vehicle_updated', 'Vehicle', id, { bus: dto.name, ...diff({ ...old, roadworthyTo: isoOrNull(old.roadworthyTo), insuredTo: isoOrNull(old.insuredTo), nextServiceOn: isoOrNull(old.nextServiceOn) }, dto) });
    });
  }

  @Post('routes') @Can('transport.manage')
  addRoute(@CurrentSchool() ctx: SchoolCtx, @Body(zod(routeSchema)) { stops, ...dto }: z.output<typeof routeSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.checkPeople(tx, dto);
      const { id } = await tx.busRoute.create({ data: { ...dto, schoolId: ctx.school.id } });
      await tx.busStop.createMany({ data: stops.map(({ id: _, ...s }, position) => ({ ...s, position, routeId: id, schoolId: ctx.school.id })) });
      await this.log(tx, ctx, 'transport.route_added', 'BusRoute', id, { route: dto.name, stops: stops.length });
      return { id };
    });
  }
  @Put('routes/:id') @Can('transport.manage') @HttpCode(204)
  async changeRoute(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(routeSchema)) { stops, ...dto }: z.output<typeof routeSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const old = await tx.busRoute.findUniqueOrThrow({ where: { id }, include: { stops: { include: { riders: { where: { student: { status: 'ACTIVE' } }, select: { studentId: true } } } } } });
      const vehicle = await this.checkPeople(tx, dto);
      if (vehicle) await this.checkSeats(tx, id, dto.name, vehicle.seats);
      if (stops.some((s) => s.id && !old.stops.some((o) => o.id === s.id))) throw new NotFoundException('Stop not found');
      const gone = old.stops.filter((o) => !stops.some((s) => s.id === o.id)), used = gone.find((o) => o.riders.length);
      if (used) throw new BadRequestException(`${used.riders.length} ${used.riders.length === 1 ? 'child uses' : 'children use'} the stop ${used.name}. Move them to another stop first.`);
      if (!dto.isActive && old.stops.some((s) => s.riders.length)) throw new BadRequestException('Children still ride on this route. Move them to another route first.');
      await tx.busRider.deleteMany({ where: { stopId: { in: gone.map((g) => g.id) } } }); // Only children who have left the school.
      await tx.busStop.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
      await tx.busRoute.update({ where: { id }, data: dto });
      for (const [position, { id: stopId, ...s }] of stops.entries()) if (stopId) await tx.busStop.update({ where: { id: stopId }, data: { ...s, position } }); else await tx.busStop.create({ data: { ...s, position, routeId: id, schoolId } });
      // A new time at a stop is something the families there have to know.
      for (const o of old.stops) {
        const s = stops.find((x) => x.id === o.id);
        if (!s || !o.riders.length || (s.morningAt === o.morningAt && s.afternoonAt === o.afternoonAt)) continue;
        const times = [s.morningAt && `${s.morningAt} in the morning`, s.afternoonAt && `${s.afternoonAt} in the afternoon`].filter(Boolean).join(' and ');
        await notify(tx, schoolId, (await familiesOf(tx, { id: { in: o.riders.map((r) => r.studentId) } })).flatMap((f) => f.parents), { title: `New bus times at ${s.name}: ${times || 'ask the school'}`, link: '/transport' });
      }
      await this.log(tx, ctx, 'transport.route_changed', 'BusRoute', id, { route: dto.name, stops: stops.length });
    });
  }

  /** A child has one seat: giving a second one moves them. */
  @Put('riders') @Can('transport.manage') @HttpCode(204)
  async setRider(@CurrentSchool() ctx: SchoolCtx, @Body(zod(riderSchema)) dto: z.output<typeof riderSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const stop = await tx.busStop.findUniqueOrThrow({ where: { id: dto.stopId }, include: { route: { include: { vehicle: true } } } });
      // One at a time per route, so the last seat cannot be given out twice.
      await tx.$queryRaw`SELECT id FROM "BusRoute" WHERE id = ${stop.routeId}::uuid FOR UPDATE`;
      const s = await tx.student.findFirst({ where: { id: dto.studentId, status: 'ACTIVE' }, include: { busRider: true } });
      if (!s) throw new NotFoundException('Student not found');
      if (!stop.route.isActive) throw new BadRequestException('This route is not in use');
      const { studentId, ...data } = { ...dto, routeId: stop.routeId };
      await tx.busRider.upsert({ where: { studentId }, update: data, create: { ...data, studentId, schoolId } });
      if (stop.route.vehicle) await this.checkSeats(tx, stop.routeId, stop.route.name, stop.route.vehicle.seats);
      if (s.busRider?.stopId !== dto.stopId) await notify(tx, schoolId, (await familiesOf(tx, { id: studentId })).flatMap((f) => f.parents), { title: `${s.fullName} now goes by bus: ${stop.route.name}, stop ${stop.name}`, link: '/transport' });
      await this.log(tx, ctx, 'transport.rider_set', 'Student', studentId, { student: s.fullName, route: stop.route.name });
    });
  }
  @Delete('riders/:id') @Can('transport.manage') @HttpCode(204)
  async removeRider(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const r = await tx.busRider.delete({ where: { studentId }, include: { student: true, route: true } });
      await this.log(tx, ctx, 'transport.rider_removed', 'Student', studentId, { student: r.student.fullName, route: r.route.name });
    });
  }

  // ---- The day, for the office ----

  @Get('day') @Can(...OFFICE)
  day(@CurrentSchool() ctx: SchoolCtx, @Query(zod(daySchema)) q: z.output<typeof daySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const date = q.date ?? today();
      const routes = await tx.busRoute.findMany({ where: { OR: [{ isActive: true }, { trips: { some: { date: day(date) } } }] }, orderBy: { name: 'asc' }, include: { vehicle: true, driver: NAME, _count: { select: { riders: { where: { student: { status: 'ACTIVE' } } } } } } });
      const trips = await tx.busTrip.findMany({ where: { date: day(date) }, ...TRIP });
      const open = await tx.busTrip.findMany({ where: { closedAt: null, date: { lt: day(today()) } }, include: { route: true } });
      return {
        date, today: today(), closed: await whyClosed(tx, await rulesOf(tx), date), left: open.map((t) => ({ id: t.id, route: t.route.name, date: iso(t.date), run: t.run })),
        routes: routes.map((r) => ({ id: r.id, name: r.name, vehicle: r.vehicle?.name ?? null, driver: r.driver?.user.fullName ?? null, riders: r._count.riders, trips: trips.filter((t) => t.routeId === r.id).map((t) => this.show(t)) })),
      };
    });
  }

  // ---- Driver mode ----

  @Get('drive') @Can(...DRIVE)
  drive(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const routes = await tx.busRoute.findMany({ where: { AND: [{ isActive: true }, this.driven(ctx)] }, orderBy: { name: 'asc' }, include: { vehicle: true, stops: { orderBy: { position: 'asc' }, include: { riders: { where: { student: { status: 'ACTIVE' } }, select: { morning: true, afternoon: true } } } }, trips: { where: { OR: [{ date: day(today()) }, { closedAt: null }] }, orderBy: { startedAt: 'asc' } } } });
      return {
        date: today(), closed: await whyClosed(tx, await rulesOf(tx), today()),
        routes: routes.map((r) => ({
          id: r.id, name: r.name, vehicle: r.vehicle && { name: r.vehicle.name, registration: r.vehicle.registration, seats: r.vehicle.seats },
          stops: r.stops.map((s) => ({ name: s.name, morningAt: s.morningAt, afternoonAt: s.afternoonAt })), morning: r.stops.flatMap((s) => s.riders).filter((x) => x.morning).length, afternoon: r.stops.flatMap((s) => s.riders).filter((x) => x.afternoon).length,
          trips: r.trips.map((t) => ({ id: t.id, run: t.run, date: iso(t.date), closedAt: t.closedAt })),
        })),
      };
    });
  }

  /** The list is copied when the trip starts. Children the school knows are away are marked already. */
  @Post('routes/:id/trips') @Can(...DRIVE)
  start(@CurrentSchool() ctx: SchoolCtx, @Id() routeId: string, @Body(zod(startTripSchema)) { run }: z.output<typeof startTripSchema>) {
    const schoolId = ctx.school.id, date = day(today());
    return this.db.forSchool(schoolId, async (tx) => {
      const r = await tx.busRoute.findFirst({ where: { AND: [{ id: routeId, isActive: true }, this.driven(ctx)] }, include: { riders: { where: { student: { status: 'ACTIVE' }, [run === 'MORNING' ? 'morning' : 'afternoon']: true }, include: { stop: true } } } });
      if (!r) throw new NotFoundException('Route not found');
      if (!r.riders.length) throw new BadRequestException('No children ride on this trip');
      const had = await tx.busTrip.findUnique({ where: { routeId_date_run: { routeId, date, run } } });
      if (had) { if (had.closedAt) throw new ConflictException('This trip has already been driven today'); return { id: had.id }; }
      const ids = r.riders.map((x) => x.studentId);
      const off = new Map((await tx.busDayOff.findMany({ where: { studentId: { in: ids }, date, run } })).map((x) => [x.studentId, x.by]));
      for (const n of await tx.absenceNote.findMany({ where: { studentId: { in: ids }, startsOn: { lte: date }, endsOn: { gte: date } } })) off.set(n.studentId, n.createdBy);
      if (run === 'AFTERNOON') for (const m of await tx.registerMark.findMany({ where: { studentId: { in: ids }, code: { in: ['A', 'I', 'E'] }, register: { date } }, select: { studentId: true } })) off.set(m.studentId, 'The register');
      const t = await tx.busTrip.create({ data: { schoolId, routeId, date, run, startedBy: ctx.fullName } });
      const last = Math.max(...r.riders.map((x) => x.stop.position));
      await tx.busRide.createMany({ data: r.riders.map((x) => ({
        schoolId, tripId: t.id, studentId: x.studentId, stop: x.stop.name, dueAt: run === 'MORNING' ? x.stop.morningAt : x.stop.afternoonAt,
        // Going home the bus may take the stops in another order, so the times decide where there are any.
        position: run === 'MORNING' ? x.stop.position : x.stop.afternoonAt ? Number(x.stop.afternoonAt.replace(':', '')) : 10_000 + last - x.stop.position,
        ...(off.has(x.studentId) ? { status: 'MISSED' as const, by: `${off.get(x.studentId)} told the school` } : {}),
      })) });
      await this.log(tx, ctx, 'transport.trip_started', 'BusTrip', t.id, { route: r.name, run: RUN_LABELS[run], children: r.riders.length - off.size });
      return { id: t.id };
    });
  }

  @Get('trips/:id') @Can(...DRIVE, 'transport.view')
  trip(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await tx.busTrip.findFirst({ where: { AND: [{ id }, ctx.permissions.includes('transport.view') ? {} : { route: this.driven(ctx) }] }, ...TRIP });
      if (!t) throw new NotFoundException('Trip not found');
      const ids = t.rides.map((r) => r.studentId), open = !t.closedAt;
      // Who may collect a child is shown only while it is needed.
      const contacts = open ? await tx.studentContact.findMany({ where: { studentId: { in: ids }, OR: [{ mayCollect: true }, { isEmergency: true }] }, include: { contact: true } }) : [];
      const others = open && t.run === 'AFTERNOON' ? await tx.familyRequest.findMany({ where: { studentId: { in: ids }, kind: 'OTHER_COLLECTOR', status: 'APPROVED', startsOn: t.date } }) : [];
      const mayDrive = !!(await tx.busRoute.count({ where: { AND: [{ id: t.routeId }, this.driven(ctx)] } }));
      return { ...this.show(t), route: t.route.name, vehicle: t.route.vehicle && `${t.route.vehicle.name}, ${t.route.vehicle.registration}`, canDrive: open && mayDrive,
        people: Object.fromEntries(t.rides.map((r) => [r.studentId, contacts.filter((c) => c.studentId === r.studentId).map((c) => ({ fullName: c.contact.fullName, relationship: c.relationship, phone: c.contact.phone, mayCollect: c.mayCollect }))])),
        today: Object.fromEntries(others.map((o) => [o.studentId, o.details])) };
    });
  }

  @Put('trips/:id/riders/:studentId') @Can(...DRIVE) @HttpCode(204)
  async ride(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body(zod(rideSchema)) { status, handedTo }: z.output<typeof rideSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.running(tx, ctx, id), r = t.rides.find((x) => x.studentId === studentId);
      if (!r) throw new NotFoundException('This child is not on this trip');
      if (r.status === status) return; // A second tap, or a phone that tried again.
      if (!canRide(t.run, r.status, status)) throw new ConflictException('This child was marked in the meantime. Look at the list again.');
      if (status === 'DELIVERED' && t.run === 'AFTERNOON' && !handedTo) throw new BadRequestException({ message: 'Say who collected the child', fields: { handedTo: 'Required' } });
      await this.setRide(tx, ctx, t, [r], status, handedTo);
    });
  }
  /** Everyone on board has arrived. */
  @Post('trips/:id/arrived') @Can(...DRIVE) @HttpCode(204)
  async arrived(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.running(tx, ctx, id);
      if (t.run !== 'MORNING') throw new BadRequestException('Going home, each child is handed over at their own stop');
      await this.setRide(tx, ctx, t, t.rides.filter((r) => r.status === 'ABOARD'), 'DELIVERED', null);
    });
  }
  @Post('trips/:id/delay') @Can(...DRIVE) @HttpCode(204)
  async delay(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(delaySchema)) { minutes, why }: z.output<typeof delaySchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.running(tx, ctx, id);
      await tx.busTrip.update({ where: { id }, data: { delayMinutes: minutes, delayWhy: why, delayAt: new Date() } });
      const people = (await familiesOf(tx, { id: { in: t.rides.filter((r) => r.status === 'WAITING' || r.status === 'ABOARD').map((r) => r.studentId) } })).flatMap((f) => f.parents);
      await notify(tx, ctx.school.id, [...new Set([...people, ...(await transportOffice(tx))])], { title: `The bus ${t.route.name} is about ${minutes} minutes late${why ? `: ${why}` : ''}`, link: '/transport', urgent: true });
      await this.log(tx, ctx, 'transport.delayed', 'BusTrip', id, { route: t.route.name, minutes, why });
    });
  }
  /** A breakdown or an accident. The office hears of it, and decides what families are told. */
  @Post('trips/:id/problem') @Can(...DRIVE) @HttpCode(204)
  async problem(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(problemSchema)) { problem }: z.output<typeof problemSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.running(tx, ctx, id);
      await tx.busTrip.update({ where: { id }, data: { problem, problemAt: new Date() } });
      const leaders = await tx.membership.findMany({ where: { status: 'ACTIVE', roles: { hasSome: ['HEADTEACHER', 'ADMINISTRATOR', 'PROPRIETOR'] } }, select: { id: true } });
      await notify(tx, ctx.school.id, [...new Set([...leaders.map((l) => l.id), ...(await transportOffice(tx))])], { title: `Problem on ${t.route.name}, ${t.rides.filter((r) => r.status === 'ABOARD').length} children on board: ${problem}`, link: `/transport?day=${iso(t.date)}`, urgent: true });
      await this.log(tx, ctx, 'transport.problem', 'BusTrip', id, { route: t.route.name });
    });
  }
  /** Sending this says that someone walked through the bus and every seat is empty. */
  @Post('trips/:id/close') @Can(...DRIVE) @HttpCode(204)
  async close(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.running(tx, ctx, id), open = t.rides.filter((r) => r.status === 'WAITING' || r.status === 'ABOARD');
      if (open.length) throw new BadRequestException(`Not finished yet: ${open.slice(0, 3).map((r) => r.student.fullName).join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}`);
      await tx.busTrip.update({ where: { id }, data: { closedAt: new Date(), closedBy: ctx.fullName } });
      const n = (s: RideStatus) => t.rides.filter((r) => r.status === s).length;
      await this.log(tx, ctx, 'transport.trip_closed', 'BusTrip', id, { route: t.route.name, run: RUN_LABELS[t.run], delivered: n('DELIVERED'), missed: n('MISSED'), ...(n('RETURNED') ? { returned: n('RETURNED') } : {}) });
    });
  }

  // ---- Families ----

  @Get('mine') @Can('students.view.children', 'students.view.self')
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const kids = await tx.student.findMany({ where: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] }, orderBy: { fullName: 'asc' }, include: { class: true, photo: { select: { id: true } } } });
      const bus = await busOf(tx, kids.map((k) => k.id), 10);
      return kids.map((k) => ({ id: k.id, fullName: k.fullName, photoId: k.photo?.id ?? null, className: k.class?.name ?? null, bus: bus.get(k.id) ?? null, canTell: ctx.permissions.includes('students.view.children') }));
    });
  }
  /** One child's bus, on their own page. */
  @Get('students/:id') @Can(...OFFICE, 'students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self')
  student(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id }, ctx.permissions.includes('transport.view') ? { schoolId: ctx.school.id } : visibleStudents(ctx)] }, select: { id: true } });
      if (!s) throw new NotFoundException('Student not found');
      return { bus: (await busOf(tx, [id], 10)).get(id) ?? null };
    });
  }
  /** So that the bus does not wait. */
  @Put('students/:id/day-off') @Can('students.view.children', 'transport.manage') @HttpCode(204)
  async dayOff(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(dayOffSchema)) { date, run, off }: z.output<typeof dayOffSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id, status: 'ACTIVE' }, ctx.permissions.includes('transport.manage') ? { schoolId } : { guardians: { some: { membershipId: ctx.membershipId } } }] }, include: { busRider: { include: { route: true } } } });
      if (!s?.busRider) throw new NotFoundException('This child does not go by bus');
      const r = s.busRider.route, trip = await tx.busTrip.findUnique({ where: { routeId_date_run: { routeId: r.id, date: day(date), run } } });
      if (trip) await tx.$queryRaw`SELECT id FROM "BusTrip" WHERE id = ${trip.id}::uuid FOR UPDATE`;
      const ride = trip && (await tx.busRide.findUnique({ where: { tripId_studentId: { tripId: trip.id, studentId: id } } }));
      if (ride && (!off || ride.status !== 'WAITING')) throw new BadRequestException('This trip has started. Please call the school.');
      const key = { studentId: id, date: day(date), run };
      if (!off) await tx.busDayOff.deleteMany({ where: key });
      else {
        await tx.busDayOff.createMany({ skipDuplicates: true, data: { ...key, schoolId, by: ctx.fullName } });
        if (ride) await tx.busRide.update({ where: { tripId_studentId: { tripId: trip.id, studentId: id } }, data: { status: 'MISSED', by: `${ctx.fullName} told the school`, doneAt: new Date() } });
      }
      const when = date === today() ? 'today' : `on ${day(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`;
      await notify(tx, schoolId, [r.driverId, r.escortId].filter((m) => m !== ctx.membershipId), { title: `${s.fullName} ${off ? 'will not take' : 'takes'} the bus ${when} (${RUN_LABELS[run].toLowerCase()})`, link: '/transport', urgent: date === today() });
      await this.log(tx, ctx, 'transport.day_off', 'Student', id, { student: s.fullName, date, run: RUN_LABELS[run], rides: !off });
    });
  }

  // ---- Helpers ----

  /** Routes this person drives or goes along on. Whoever manages transport can step in on any. */
  private readonly driven = (ctx: SchoolCtx): Prisma.BusRouteWhereInput => (ctx.permissions.includes('transport.manage') ? { schoolId: ctx.school.id } : { OR: [{ driverId: ctx.membershipId }, { escortId: ctx.membershipId }] });
  private show(t: Trip) {
    const n = (s: RideStatus) => t.rides.filter((r) => r.status === s).length;
    return {
      id: t.id, run: t.run, date: iso(t.date), startedAt: t.startedAt, startedBy: t.startedBy, closedAt: t.closedAt, closedBy: t.closedBy, problem: t.problem, delay: t.delayMinutes ? { minutes: t.delayMinutes, why: t.delayWhy, at: t.delayAt } : null,
      counts: { WAITING: n('WAITING'), ABOARD: n('ABOARD'), DELIVERED: n('DELIVERED'), MISSED: n('MISSED'), RETURNED: n('RETURNED') },
      rides: t.rides.map((r) => ({ ...rideOf({ ...r, trip: t }), id: r.studentId, fullName: r.student.fullName, photoId: r.student.photo?.id ?? null, className: r.student.class?.name ?? null, by: r.by })),
    };
  }
  /** The trip, held until this change is saved, so that two phones on one bus take turns. */
  private async running(tx: Tx, ctx: SchoolCtx, id: string) {
    await tx.$queryRaw`SELECT id FROM "BusTrip" WHERE id = ${id}::uuid FOR UPDATE`;
    const t = await tx.busTrip.findFirst({ where: { AND: [{ id }, { route: this.driven(ctx) }] }, ...TRIP });
    if (!t) throw new NotFoundException('Trip not found');
    if (t.closedAt) throw new ConflictException('This trip is closed');
    return t;
  }
  private async setRide(tx: Tx, ctx: SchoolCtx, t: Trip, rides: Trip['rides'], status: RideStatus, handedTo: string | null) {
    const schoolId = ctx.school.id, now = new Date(), at = now.toISOString().slice(11, 16);
    if (!rides.length) return;
    const ids = rides.map((r) => r.studentId);
    await tx.busRide.updateMany({ where: { tripId: t.id, studentId: { in: ids } }, data: { status, by: ctx.fullName, handedTo: status === 'DELIVERED' ? handedTo : null, ...(status === 'WAITING' ? { aboardAt: null, doneAt: null } : status === 'ABOARD' ? { aboardAt: now } : { doneAt: now }) } });
    for (const f of await familiesOf(tx, { id: { in: ids } })) {
      const r = rides.find((x) => x.studentId === f.id)!;
      if (status === 'WAITING') {
        // Notices nobody has read yet disappear. Whoever did read one is put right.
        let read: string[] = [];
        for (const s of ['ABOARD', 'DELIVERED', 'MISSED', 'RETURNED']) { const link = linkFor(f.id, t.id, s); read = [...read, ...(await tx.notification.findMany({ where: { link, readAt: { not: null } }, select: { membershipId: true } })).map((x) => x.membershipId)]; await forget(tx, link); }
        await notify(tx, schoolId, [...new Set(read)], { title: `Correction: the last bus notice about ${f.fullName} was a mistake. ${t.run === 'MORNING' ? 'The bus has not picked them up yet' : 'They are still at school'}`, link: linkFor(f.id, t.id, 'WAITING'), urgent: true });
        await this.log(tx, ctx, 'transport.ride_corrected', 'Student', f.id, { student: f.fullName, route: t.route.name });
        continue;
      }
      await notify(tx, schoolId, f.parents, { title: this.words(t.run, status, f.fullName, r.stop, at, handedTo), link: linkFor(f.id, t.id, status), urgent: true });
    }
    if (status === 'RETURNED') await notify(tx, schoolId, await transportOffice(tx), { title: `${rides[0]!.student.fullName} comes back to school: nobody was at ${rides[0]!.stop}`, link: `/transport?day=${iso(t.date)}`, urgent: true });
  }
  private words(run: BusRun, s: RideStatus, name: string, stop: string, at: string, to: string | null) {
    if (run === 'MORNING') return s === 'ABOARD' ? `${name} got on the bus at ${at}` : s === 'DELIVERED' ? `${name} arrived at school on the bus at ${at}` : `${name} was not at the bus stop, so the bus left without them at ${at}`;
    return s === 'ABOARD' ? `${name} is on the bus home, ${at}` : s === 'DELIVERED' ? `${name} was dropped off at ${stop} at ${at}: ${to}` : s === 'RETURNED' ? `Nobody was at ${stop} for ${name}, who is on the way back to school. Please call the school` : `${name} did not take the bus home`;
  }
  private async checkPeople(tx: Tx, dto: { vehicleId: string | null; driverId: string | null; escortId: string | null }) {
    const bad = (field: string, message: string) => new BadRequestException({ message, fields: { [field]: message } });
    const vehicle = dto.vehicleId ? await tx.vehicle.findUnique({ where: { id: dto.vehicleId } }) : null;
    if (dto.vehicleId && !vehicle?.isActive) throw bad('vehicleId', 'Choose a bus that is in use');
    for (const k of ['driverId', 'escortId'] as const) if (dto[k] && !(await tx.membership.count({ where: { id: dto[k], status: 'ACTIVE', roles: { has: 'DRIVER' } } }))) throw bad(k, 'Choose someone with the Driver / Escort role');
    return vehicle;
  }
  private async checkSeats(tx: Tx, routeId: string, name: string, seats: number) {
    for (const run of ['morning', 'afternoon'] as const) {
      const n = await tx.busRider.count({ where: { routeId, [run]: true, student: { status: 'ACTIVE' } } });
      if (n > seats) throw new BadRequestException(`${name} has ${n} children in the ${run} and only ${seats} seats`);
    }
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entity: string, entityId: string, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity, entityId, detail });
}
