import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { teachingSchema } from '@hankra/shared';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AT_SCHOOL, myStudents, teaches, visibleStudents } from '../students/records.js';

const VIEW = ['school.view', 'students.view.children', 'students.view.self'] as const;
const PERSON = { include: { user: { select: { fullName: true } }, photo: { select: { id: true } }, staff: { select: { jobTitle: true } } } } as const;
const INCLUDE = {
  teachers: { where: AT_SCHOOL, include: { membership: PERSON } },
  courses: { orderBy: { subject: { name: 'asc' } }, include: { subject: true, teacher: PERSON } },
} satisfies Prisma.SchoolClassInclude;
type Teacher = Prisma.MembershipGetPayload<typeof PERSON>;
const teacher = (m: Teacher) => ({ id: m.id, fullName: m.user.fullName, photoId: m.photo?.id ?? null, jobTitle: m.staff?.jobTitle ?? null });

@Controller('classes')
export class ClassesController {
  constructor(private readonly db: Db) {}

  /** Staff see every class that is in use. Families see the classes their children are in. */
  private readonly visible = (ctx: SchoolCtx): Prisma.SchoolClassWhereInput =>
    ctx.permissions.includes('school.view') ? {} : { students: { some: myStudents(ctx) } };

  @Get() @Can(...VIEW)
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const mine = new Set((await tx.schoolClass.findMany({ where: teaches(ctx.membershipId), select: { id: true } })).map((c) => c.id));
      const all = ctx.permissions.includes('students.view.all');
      const rows = await tx.schoolClass.findMany({ where: { AND: [{ isActive: true }, this.visible(ctx)] }, orderBy: [{ level: 'asc' }, { name: 'asc' }], include: { ...INCLUDE, _count: { select: { students: true } } } });
      return rows.map((c) => ({ id: c.id, name: c.name, mine: mine.has(c.id), students: all || mine.has(c.id) ? c._count.students : null, subjects: c.courses.length, teachers: c.teachers.map((t) => teacher(t.membership)) }));
    });
  }

  /** People who can be put in front of a class. */
  @Get('teachers') @Can('academics.manage')
  teachers(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) =>
      (await tx.membership.findMany({ where: { roles: { has: 'TEACHER' }, status: { not: 'DEACTIVATED' } }, orderBy: { user: { fullName: 'asc' } }, ...PERSON })).map(teacher));
  }

  /** The student list follows the usual rule, so a parent finds only their own child in it. */
  @Get(':id') @Can(...VIEW)
  one(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await tx.schoolClass.findFirst({ where: { AND: [{ id }, this.visible(ctx)] }, include: INCLUDE });
      if (!c) throw new NotFoundException('Class not found');
      const students = await tx.student.findMany({ where: { AND: [{ classId: id }, visibleStudents(ctx)] }, orderBy: { fullName: 'asc' }, include: { photo: { select: { id: true } } } });
      const all = ctx.permissions.includes('learning.view.all'), teach = ctx.permissions.includes('learning.teach'), looksAfter = c.teachers.some((t) => t.membershipId === ctx.membershipId);
      return {
        id: c.id, name: c.name, isActive: c.isActive, teachers: c.teachers.map((t) => teacher(t.membership)),
        courses: c.courses.map((k) => ({ id: k.id, subjectId: k.subjectId, subject: k.subject.name, teacher: k.teacher && k.teacher.status !== 'DEACTIVATED' ? teacher(k.teacher) : null, canOpen: all || (teach && (looksAfter || k.teacherId === ctx.membershipId)) })),
        students: students.map((s) => ({ id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, sex: s.sex, photoId: s.photo?.id ?? null })),
        /** The list is the whole class only for the office and for its own teachers. */
        wholeClass: ctx.permissions.includes('students.view.all') || (ctx.permissions.includes('students.view.assigned') && (looksAfter || c.courses.some((k) => k.teacherId === ctx.membershipId))),
      };
    });
  }

  @Put(':id/teaching') @Can('academics.manage') @HttpCode(204)
  async teaching(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(teachingSchema)) dto: z.output<typeof teachingSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const c = await tx.schoolClass.findUniqueOrThrow({ where: { id: classId }, include: { teachers: { include: { membership: { include: { user: true } } } }, courses: { include: { subject: true, _count: { select: { items: true, results: true, lessons: true, exams: true } } } } } });
      const wanted = [...new Set([...dto.teacherIds, ...dto.courses.flatMap((k) => k.teacherId ?? [])])];
      const people = new Map((await tx.membership.findMany({ where: { id: { in: wanted }, roles: { has: 'TEACHER' }, status: { not: 'DEACTIVATED' } }, include: { user: true } })).map((m) => [m.id, m.user.fullName]));
      if (people.size !== wanted.length) throw new BadRequestException('Choose people who have the Teacher role');
      const subjects = new Map((await tx.subject.findMany()).map((s) => [s.id, s.name]));
      if (dto.courses.some((k) => !subjects.has(k.subjectId))) throw new BadRequestException('One of those subjects was not found');
      const gone = c.courses.filter((k) => !dto.courses.some((x) => x.subjectId === k.subjectId));
      const inUse = gone.find((k) => k._count.items);
      if (inUse) throw new BadRequestException(`${inUse.subject.name} already has lessons, homework or quizzes in this class, so it stays`);
      const marked = gone.find((k) => k._count.results);
      if (marked) throw new BadRequestException(`${marked.subject.name} already has report marks in this class, so it stays`);
      const planned = gone.find((k) => k._count.lessons || k._count.exams);
      if (planned) throw new BadRequestException(`${planned.subject.name} is still on this class’s timetable. Take it off there first.`);
      await tx.resultSheet.deleteMany({ where: { courseId: { in: gone.map((k) => k.id) } } });

      await tx.classTeacher.deleteMany({ where: { classId, membershipId: { notIn: dto.teacherIds } } });
      await tx.classTeacher.createMany({ skipDuplicates: true, data: dto.teacherIds.map((membershipId) => ({ schoolId, classId, membershipId })) });
      await tx.course.deleteMany({ where: { id: { in: gone.map((k) => k.id) } } });
      for (const k of dto.courses) await tx.course.upsert({ where: { classId_subjectId: { classId, subjectId: k.subjectId } }, update: { teacherId: k.teacherId }, create: { ...k, classId, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'class.teaching_changed', entity: 'SchoolClass', entityId: classId, detail: {
        class: c.name, teachers: dto.teacherIds.map((t) => people.get(t)!), subjects: dto.courses.map((k) => `${subjects.get(k.subjectId)}${k.teacherId ? ` (${people.get(k.teacherId)})` : ''}`),
      } });
    });
  }
}
