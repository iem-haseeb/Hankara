import { BadRequestException } from '@nestjs/common';
import { FILE_LIMIT } from '@hankra/shared';
import { randomUUID } from 'node:crypto';
import type { SchoolCtx } from '../common/context.js';
import { fileFrom } from '../common/files.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { StorageService } from '../storage/storage.service.js';
import { familySees, runs, staffActivities } from '../activities/access.js';
import { forMe } from '../announcements/access.js';
import { seesVouchers } from '../vouchers/access.js';
import { answerable } from '../requests/access.js';
import { myStudents } from '../students/records.js';

export const READ = ['learning.teach', 'learning.view.all', 'students.view.children', 'students.view.self'] as const;
/** Parents, and students for themselves. */
export const FAMILY = ['students.view.children', 'students.view.self'] as const;
export const STAFF = ['learning.teach', 'learning.view.all'] as const;
/** Everything here is about the current school year. Earlier work stays in the database. */
export const THIS_YEAR = { term: { year: { isCurrent: true } } } satisfies Prisma.LearningItemWhereInput;
export const META = { select: { id: true, name: true, contentType: true, size: true }, orderBy: { id: 'asc' } } as const;
/** Work that has been handed in and nobody has looked at yet. */
export const TO_MARK = { submittedAt: { not: null }, markedAt: null } satisfies Prisma.SubmissionWhereInput;

const none = { id: { in: [] as string[] } };
/** Courses someone teaches: their own subjects, and every subject of a class they look after. */
export const taught = (ctx: SchoolCtx): Prisma.CourseWhereInput =>
  ctx.permissions.includes('learning.teach') ? { OR: [{ teacherId: ctx.membershipId }, { class: { teachers: { some: { membershipId: ctx.membershipId } } } }] } : none;
/** "Every course" is spelled out, because Prisma skips an empty filter inside an OR and would then find nothing. */
export const staffCourses = (ctx: SchoolCtx): Prisma.CourseWhereInput => (ctx.permissions.includes('learning.view.all') ? { schoolId: ctx.school.id } : taught(ctx));

const isFamily = (ctx: SchoolCtx) => FAMILY.some((p) => ctx.permissions.includes(p));
/** Families see published items of the class their child is in now, and older ones their child has work in. */
export const familyItems = (ctx: SchoolCtx): Prisma.LearningItemWhereInput =>
  isFamily(ctx)
    ? { publishedAt: { not: null }, OR: [{ course: { class: { students: { some: { status: 'ACTIVE', ...myStudents(ctx) } } } } }, { work: { some: { student: myStudents(ctx) } } }] } : none;

/** One place decides who may read a file, whether a teacher gave it out or a family handed it in. */
export const readableFiles = (ctx: SchoolCtx): Prisma.LearningFileWhereInput => ({ OR: [
  { item: { ...THIS_YEAR, OR: [{ course: staffCourses(ctx) }, familyItems(ctx)] } },
  { submission: { submittedAt: { not: null }, item: { ...THIS_YEAR, course: staffCourses(ctx) } } },
  ...(isFamily(ctx) ? [{ submission: { student: myStudents(ctx) } }] : []),
  // What the school adds to an activity is for everyone it concerns. What a parent sends with an answer is for whoever runs it.
  { studentId: null, activity: { OR: [staffActivities(ctx), familySees(ctx)] } },
  { studentId: { not: null }, activity: runs(ctx) },
  ...(ctx.permissions.includes('students.view.children') ? [{ activityId: { not: null }, student: { guardians: { some: { membershipId: ctx.membershipId } } } }] : []),
  { request: { OR: [{ sentById: ctx.userId }, answerable(ctx)] } },
  { announcement: forMe(ctx) },
  ...(seesVouchers(ctx) ? [{ voucherId: { not: null } }] : []),
] });

/** Puts an upload away and returns the row to save. Call inside no transaction: storage may be slow. */
export async function keepFile(storage: StorageService, schoolId: string, body: unknown, name: unknown, folder: 'learning' | 'documents' = 'learning') {
  const f = fileFrom(body, name);
  const id = randomUUID();
  const storageKey = storage.enabled ? `schools/${schoolId}/${folder}/${id}` : null;
  if (storageKey) await storage.put(storageKey, f.bytes, f.contentType);
  return { schoolId, name: f.name, contentType: f.contentType, size: f.bytes.length, storageKey, bytes: storageKey ? null : new Uint8Array(f.bytes) };
}
export async function checkRoom(tx: Tx, where: Prisma.LearningFileWhereInput) {
  if ((await tx.learningFile.count({ where })) >= FILE_LIMIT.count) throw new BadRequestException(`Up to ${FILE_LIMIT.count} files fit here. Remove one first.`);
}

/** Class teachers with their names, to go with `taughtBy`. */
export const CLASS_TEACHERS = { select: { membershipId: true, membership: { select: { user: { select: { fullName: true } } } } } } as const;
type Named = { user: { fullName: string } } | null;
/** The subject teacher's name, or the class teacher's when the subject has no teacher of its own. */
export const taughtBy = (teacher: Named | undefined, classTeachers: { membership: NonNullable<Named> }[]) => teacher?.user.fullName ?? (classTeachers.length === 1 ? classTeachers[0]!.membership.user.fullName : null);
