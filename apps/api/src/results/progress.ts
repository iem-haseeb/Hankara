import { gradeKey, type IssuedCard, type Transcript } from '@hankra/shared';
import type { Tx } from '../db/db.service.js';
import { CLASS_TEACHERS, taughtBy, THIS_YEAR } from '../learning/access.js';
import { iso, isoOrNull } from '../students/records.js';
import { gradingOf } from './access.js';

const mean = (list: number[]) => (list.length ? Math.round((list.reduce((n, x) => n + x, 0) / list.length) * 10) / 10 : null);
/** Below this, an average would say too much about the other children. */
const ENOUGH = 5;

/** How one child is doing in each subject: every approved report, and this year's homework and quizzes. Marks that are not approved yet are never in here. */
export async function progressOf(tx: Tx, studentId: string) {
  const s = await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { photo: { select: { id: true } }, class: { include: { teachers: CLASS_TEACHERS, courses: { include: { subject: true, teacher: { include: { user: { select: { fullName: true } } } } } } } } } });
  const { showAverage, bands } = await gradingOf(tx);
  const cards = await tx.reportCard.findMany({ where: { studentId, issuedAt: { not: null } }, include: { term: { include: { year: true } } }, orderBy: { term: { startsOn: 'asc' } } });
  const others = showAverage && cards.length ? await tx.reportCard.findMany({ where: { issuedAt: { not: null }, OR: cards.map((c) => ({ termId: c.termId, classId: c.classId })) }, select: { termId: true, issued: true } }) : [];
  const classmates = (termId: string) => others.filter((o) => o.termId === termId).map((o) => o.issued as IssuedCard);
  const classMean = (list: (number | null | undefined)[]) => { const got = list.filter((x) => typeof x === 'number'); return got.length >= ENOUGH ? mean(got) : null; };
  const work = await tx.submission.findMany({ where: { studentId, mark: { not: null }, markedAt: { not: null }, item: { ...THIS_YEAR, publishedAt: { not: null }, maxMark: { not: null } } }, include: { item: { include: { course: { include: { subject: true } } } } }, orderBy: { markedAt: 'desc' } });
  const terms = cards.map((c) => { const card = c.issued as IssuedCard; return { id: c.termId, cardId: c.id, name: c.term.name, year: c.term.year.name, className: card.className, average: card.average, classAverage: classMean(classmates(c.termId).map((x) => x.average)) }; });
  const names = [...new Set([...(s.class?.courses.map((k) => k.subject.name) ?? []), ...cards.flatMap((c) => (c.issued as IssuedCard).subjects.map((x) => x.subject)), ...work.map((w) => w.item.course.subject.name)])].sort();
  return {
    id: s.id, fullName: s.fullName, photoId: s.photo?.id ?? null, className: s.class?.name ?? null, bands, terms,
    subjects: names.map((name) => {
      const done = work.filter((w) => w.item.course.subject.name === name), max = done.reduce((n, w) => n + w.item.maxMark!, 0), course = s.class?.courses.find((k) => k.subject.name === name);
      return {
        name, now: !!course, teacher: course ? taughtBy(course.teacher, s.class!.teachers) : null,
        reports: cards.map((c) => { const x = (c.issued as IssuedCard).subjects.find((y) => y.subject === name); return x ? { total: x.total, classScore: x.classScore, examScore: x.examScore, grade: x.grade, remark: x.remark, comment: x.comment, classAverage: x.total === null ? null : classMean(classmates(c.termId).map((y) => y.subjects.find((z) => z.subject === name)?.total)) } : null; }),
        work: { average: max ? Math.round((done.reduce((n, w) => n + w.mark!, 0) / max) * 100) : null, pieces: done.length, latest: done.slice(0, 5).map((w) => ({ id: w.itemId, title: w.item.title, mark: w.mark!, maxMark: w.item.maxMark!, on: iso(w.markedAt!), feedback: w.feedback })) },
      };
    }).filter((x) => x.now || x.reports.some(Boolean) || x.work.pieces),
  };
}

/** Everything the school has approved about one student, exactly as it stood on each report card. */
export async function transcriptOf(tx: Tx, studentId: string): Promise<Transcript> {
  const s = await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { class: true } });
  const rows = await tx.reportCard.findMany({ where: { studentId, issuedAt: { not: null } }, include: { term: { include: { year: true } } }, orderBy: { term: { startsOn: 'asc' } } });
  const cards = rows.map((r) => ({ id: r.id, year: r.term.year.name, card: r.issued as IssuedCard }));
  const years = [...new Set(cards.map((c) => c.year))].map((name) => {
    const own = cards.filter((c) => c.year === name);
    const subjects = [...new Set(own.flatMap((c) => c.card.subjects.map((x) => x.subject)))].sort().map((subject) => {
      const results = own.map((c) => { const x = c.card.subjects.find((y) => y.subject === subject); return x ? { total: x.total, grade: x.grade, remark: x.remark } : null; });
      return { subject, results, average: mean(results.flatMap((r) => r?.total ?? [])) };
    });
    return { name, className: [...new Set(own.map((c) => c.card.className))].join(', '), terms: own.map((c) => ({ cardId: c.id, name: c.card.term, average: c.card.average, attendance: c.card.attendance })), subjects, average: mean(own.flatMap((c) => c.card.average ?? [])) };
  });
  return {
    student: { id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, dateOfBirth: isoOrNull(s.dateOfBirth), sex: s.sex, admittedOn: isoOrNull(s.admittedOn), leftOn: isoOrNull(s.leftOn), status: s.status, className: s.class?.name ?? null },
    years, keys: gradeKey({ subjects: cards.flatMap((c) => c.card.subjects), grading: cards.findLast((c) => c.card.grading.curricula)?.card.grading ?? cards.at(-1)?.card.grading ?? (await gradingOf(tx)) }), bands: cards.at(-1)?.card.grading.bands ?? (await gradingOf(tx)).bands, average: mean(cards.flatMap((c) => c.card.average ?? [])),
  };
}
