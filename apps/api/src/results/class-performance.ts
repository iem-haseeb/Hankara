import { gradeKey, schemeFor } from '@hankra/shared';
import type { ClassPerformance } from '../papers/documents.js';
import type { OutSheet } from '../students/spreadsheet.js';
import type { classResults } from './access.js';

const mean = (list: number[]) => (list.length ? Math.round((list.reduce((n, x) => n + x, 0) / list.length) * 10) / 10 : null);

/** The whole class on one sheet, worked out from the marks as they are now. */
export function classPerformance(r: Awaited<ReturnType<typeof classResults>>, o: { term: string; approved: boolean }): ClassPerformance {
  const subjects = r.courses.map((k, i) => {
    const cells = r.rows.map((x) => x.subjects[i]!), totals = cells.flatMap((x) => (x.total === null ? [] : [x.total])), scored = k.subject.gradeType === 'SCORE';
    const names = scored ? schemeFor(r.grading, k.curriculum).bands.map((b) => b.grade) : [...new Set([...r.grading.ratings, ...cells.flatMap((x) => x.remark ?? [])])];
    return { name: k.subject.name, curriculum: k.curriculum && r.grading.curricula[k.curriculum] ? k.curriculum : null, scored, teacher: k.teacher?.user.fullName ?? (r.teachers.length === 1 ? r.teachers[0]! : null),
      marked: scored ? totals.length : cells.filter((x) => x.remark).length, average: mean(totals), highest: totals.length ? Math.max(...totals) : null, lowest: totals.length ? Math.min(...totals) : null,
      grades: names.map((grade) => ({ grade, count: cells.filter((x) => (scored ? x.grade : x.remark) === grade).length })) };
  });
  const students = r.rows.map((x) => ({ fullName: x.student.fullName, admissionNo: x.student.admissionNo, average: x.average, place: x.place, here: x.attendance.here, marked: x.attendance.marked,
    marks: x.subjects.map((s) => ({ total: s.total, text: s.gradeType === 'SCORE' ? [s.total, s.grade].filter((v) => v !== null).join(' ') : s.remark ?? '' })) }));
  return { className: r.class.name, ...o, teachers: r.teachers, average: mean(students.flatMap((s) => s.average ?? [])), subjects, students,
    keys: gradeKey({ subjects: r.rows.flatMap((x) => x.subjects), grading: r.grading }) };
}

export function classReportSheets(d: ClassPerformance): OutSheet[] {
  const num = (v: number | null) => v ?? '';
  return [
    { name: 'Students', columns: [{ label: 'Admission no.', width: 16, keepAsText: true }, { label: 'Student', width: 28 }, ...d.subjects.flatMap((s) => (s.scored ? [{ label: s.name, width: 14 }, { label: `${s.name} grade`, width: 10 }] : [{ label: s.name, width: 18 }])), { label: 'Average', width: 10 }, { label: 'Place', width: 8 }, { label: 'Days at school', width: 14 }, { label: 'Days marked', width: 12 }],
      rows: d.students.map((x) => [x.admissionNo, x.fullName, ...x.marks.flatMap((m, i) => (d.subjects[i]!.scored ? [num(m.total), m.total === null ? '' : m.text.split(' ').slice(1).join(' ')] : [m.text])), num(x.average), num(x.place), x.here, x.marked]) },
    { name: 'Subjects', columns: [{ label: 'Subject', width: 30 }, { label: 'Curriculum' }, { label: 'Teacher', width: 26 }, { label: 'Students marked' }, { label: 'Average' }, { label: 'Highest' }, { label: 'Lowest' }, { label: 'Grades', width: 50 }],
      rows: d.subjects.map((s) => [s.name, s.curriculum ?? '', s.teacher ?? '', s.marked, num(s.average), num(s.highest), num(s.lowest), s.grades.filter((g) => g.count).map((g) => `${g.grade}: ${g.count}`).join(', ')]) },
    { name: 'About', columns: [{ label: 'About', width: 20 }, { label: '', width: 60 }], rows: [['Class', d.className], ['Term', d.term], ['Class teacher', d.teachers.join(', ')], ['Status', d.approved ? 'Approved' : 'Draft, not approved yet'], ['Class average', num(d.average)]] },
  ];
}
