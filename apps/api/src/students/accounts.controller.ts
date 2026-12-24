import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { accountStatusSchema, classAccountsSchema, PUPIL_DOMAIN, suggestUsername, usernameOf } from '@hankra/shared';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { hashPassword } from '../common/crypto.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import { familiesOf, notify } from '../notices/notices.js';
import { newPupilPassword } from './passwords.js';
import { lockStudents, visibleStudents } from './records.js';

const Id = () => Param('id', ParseUUIDPipe);
type New = { id: string; fullName: string; username: string; password: string };

/**
 * A student's own sign-in. The office makes it, and parents hear about it and can switch it off.
 * The password is shown once, to whoever made it: only its hash is kept.
 */
@Controller('students')
export class AccountsController {
  constructor(private readonly db: Db) {}

  @Get(':id/account') @Can('students.view.all', 'students.view.assigned', 'students.view.children')
  show(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { s, may } = await this.find(tx, ctx, id);
      if (!may.see) return { account: null, may };
      const last = s.account && (await tx.session.findFirst({ where: { userId: s.account.userId }, orderBy: { lastSeenAt: 'desc' }, select: { lastSeenAt: true } }));
      return { account: s.account && { username: usernameOf(s.account.user.email), active: s.account.status === 'ACTIVE', lastSeenAt: last?.lastSeenAt ?? null }, may };
    });
  }

  @Post(':id/account') @Can('students.manage')
  async create(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const [made] = await this.make(ctx, async (tx) => {
      const { s } = await this.find(tx, ctx, id);
      if (s.account) throw new BadRequestException('This student already has a sign-in');
      if (s.status !== 'ACTIVE') throw new BadRequestException('This student has left the school');
      return [s];
    });
    if (!made) throw new BadRequestException('This student already has a sign-in');
    return made;
  }
  /** For a whole class at once. Students who already have a sign-in are left alone. */
  @Post('accounts') @Can('students.manage')
  createForClass(@CurrentSchool() ctx: SchoolCtx, @Body(zod(classAccountsSchema)) { classId }: z.output<typeof classAccountsSchema>) {
    return this.make(ctx, async (tx) => {
      if (!(await tx.schoolClass.findUnique({ where: { id: classId } }))) throw new NotFoundException('Class not found');
      return tx.student.findMany({ where: { classId, status: 'ACTIVE', accountId: null }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true } });
    });
  }

  private async make(ctx: SchoolCtx, pick: (tx: Tx) => Promise<{ id: string; fullName: string }[]>): Promise<New[]> {
    const schoolId = ctx.school.id;
    // Hashing is slow on purpose, so it happens before the transaction that holds the lock.
    const wanted = await this.db.forSchool(schoolId, pick);
    const ready: { id: string; fullName: string; password: string; passwordHash: string }[] = [];
    for (const s of wanted) { const password = newPupilPassword(); ready.push({ ...s, password, passwordHash: await hashPassword(password) }); }
    return this.db.forSchool(schoolId, async (tx) => {
      await lockStudents(tx, schoolId);
      const still = new Set((await tx.student.findMany({ where: { id: { in: ready.map((r) => r.id) }, accountId: null, status: 'ACTIVE' }, select: { id: true } })).map((s) => s.id));
      const made: New[] = [];
      for (const { id, fullName, password, passwordHash } of ready.filter((r) => still.has(r.id))) {
        const base = suggestUsername(fullName);
        const taken = new Set((await tx.user.findMany({ where: { email: { startsWith: base, endsWith: PUPIL_DOMAIN } }, select: { email: true } })).map((u) => u.email));
        let n = 1;
        while (taken.has(`${base}${n > 1 ? n : ''}${PUPIL_DOMAIN}`)) n++;
        const username = `${base}${n > 1 ? n : ''}`;
        const user = await tx.user.create({ data: { email: username + PUPIL_DOMAIN, fullName, passwordHash } });
        const m = await tx.membership.create({ data: { schoolId, userId: user.id, roles: ['STUDENT'], status: 'ACTIVE', acceptedAt: new Date() } });
        await tx.student.update({ where: { id }, data: { accountId: m.id } });
        await this.log(tx, ctx, 'student.account_created', id, { student: fullName, username });
        await this.tellParents(tx, ctx, id, `${fullName} can now sign in to ${ctx.school.name}. You can switch this off`);
        made.push({ id, fullName, username, password });
      }
      return made;
    }, LONG);
  }

  /** Nobody needs the old password: the office, a parent or the class teacher hands over a new one. */
  @Post(':id/account/password') @Can('students.manage', 'students.view.assigned', 'students.view.children') @HttpCode(200)
  async reset(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const password = newPupilPassword(), passwordHash = await hashPassword(password);
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { s, may } = await this.find(tx, ctx, id);
      if (!may.reset) throw new ForbiddenException('Ask the school office, a parent or the class teacher');
      if (!s.account) throw new BadRequestException('This student has no sign-in yet');
      await tx.user.update({ where: { id: s.account.userId }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
      await tx.session.deleteMany({ where: { userId: s.account.userId } });
      await tx.pushDevice.deleteMany({ where: { userId: s.account.userId } });
      await this.log(tx, ctx, 'student.account_password', id, { student: s.fullName });
      return { id, fullName: s.fullName, username: usernameOf(s.account.user.email)!, password } satisfies New;
    });
  }

  @Put(':id/account/status') @Can('students.manage', 'students.view.children') @HttpCode(204)
  async status(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(accountStatusSchema)) { active }: z.output<typeof accountStatusSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { s, may } = await this.find(tx, ctx, id);
      if (!may.switch) throw new ForbiddenException('Only the school office or a parent can do this');
      if (!s.account) throw new BadRequestException('This student has no sign-in yet');
      if (active && s.status !== 'ACTIVE') throw new BadRequestException('This student has left the school');
      if ((s.account.status === 'ACTIVE') === active) return;
      await tx.membership.update({ where: { id: s.account.id }, data: { status: active ? 'ACTIVE' : 'DEACTIVATED' } });
      if (!active) await tx.session.deleteMany({ where: { userId: s.account.userId } });
      await this.log(tx, ctx, active ? 'student.account_on' : 'student.account_off', id, { student: s.fullName });
      await this.tellParents(tx, ctx, id, `${s.fullName}’s sign-in was switched ${active ? 'on' : 'off'} by ${ctx.fullName}`);
    });
  }

  private async find(tx: Tx, ctx: SchoolCtx, id: string) {
    const mine = { where: { membershipId: ctx.membershipId } };
    const s = await tx.student.findFirst({ where: { AND: [{ id }, visibleStudents(ctx)] }, include: { account: { include: { user: true } }, guardians: mine, class: { include: { teachers: mine } } } });
    if (!s) throw new NotFoundException('Student not found');
    const office = ctx.permissions.includes('students.manage'), parent = s.guardians.length > 0 && ctx.permissions.includes('students.view.children');
    const teacher = !!s.class?.teachers.length && ctx.permissions.includes('students.view.assigned');
    return { s, may: { see: office || parent || teacher || ctx.permissions.includes('students.view.all'), create: office && s.status === 'ACTIVE', reset: office || parent || teacher, switch: office || parent } };
  }
  private async tellParents(tx: Tx, ctx: SchoolCtx, id: string, title: string) {
    await notify(tx, ctx.school.id, (await familiesOf(tx, { id })).flatMap((f) => f.parents).filter((p) => p !== ctx.membershipId), { title, link: `/students/${id}` });
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Record<string, string>) =>
    audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Student', entityId, detail });
}
