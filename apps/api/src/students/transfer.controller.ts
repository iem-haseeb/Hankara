import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import {
  exportSchema, findHeaderRow, guessMapping, IMPORT_FIELDS, IMPORT_KEYS, IMPORT_LIMIT, importRowsSchema, normalisePhone, parseBloodGroup, parseDate, parseGenotype, parseSex, showPhone, type ImportKey,
} from '@hankra/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma, Sex } from '../generated/prisma/client.js';
import { contactKeys, currentYearId, day, eventRow, isoOrNull, lockStudents, nextNumbers, sameName, today, type ContactInput, type NewEvent } from './records.js';
import { readSpreadsheet, writeCsv, writeXlsx, type Column } from './spreadsheet.js';

const MEDICAL = ['bloodGroup', 'genotype', 'allergies', 'conditions', 'medication', 'dietaryNeeds'] as const satisfies ImportKey[];
const LIMITS: Partial<Record<ImportKey, number>> = {
  admissionNo: 30, preferredName: 60, previousSchool: 160, address: 300, ghanaPostGps: 20, contact1Relationship: 40, contact2Relationship: 40, allergies: 1000, conditions: 1000, medication: 1000, dietaryNeeds: 1000,
};
const AS_TEXT: ImportKey[] = ['admissionNo', 'dateOfBirth', 'admittedOn', 'contact1Phone', 'contact2Phone'];
const columnFor = (k: ImportKey): Column => ({ label: IMPORT_FIELDS[k].label, width: /Name|address|School|allerg|condition|medication|Email/i.test(k) ? 28 : 18, keepAsText: AS_TEXT.includes(k) });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Message = { level: 'error' | 'warning'; text: string };
export type RowResult = { row: number; action: 'create' | 'update' | 'skip' | 'error'; name: string; admissionNo: string | null; className: string | null; messages: Message[] };
type Contact = ContactInput & { relationship: string };
type Parsed = {
  result: RowResult; existingId?: string; contacts: Contact[]; classId?: string | null; medical: Partial<Record<(typeof MEDICAL)[number], string>>;
  data: { fullName?: string; preferredName?: string; sex?: Sex; dateOfBirth?: Date; admittedOn?: Date; previousSchool?: string; address?: string; ghanaPostGps?: string };
};

@Controller('students')
export class TransferController {
  constructor(private readonly db: Db) {}

  // ---- Import: read the file, check every row, then save. The file itself is never stored. ----

  @Get('import/template') @Can('students.manage')
  async template(@CurrentSchool() ctx: SchoolCtx, @Res() res: Response) {
    const classes = await this.db.forSchool(ctx.school.id, (tx) => tx.schoolClass.findMany({ where: { isActive: true }, orderBy: [{ level: 'asc' }, { name: 'asc' }] }));
    const keys = this.columns(ctx.permissions.includes('students.medical.manage'));
    const notes: [string, string][] = [
      ['Full name', 'The only column you must fill in. One student on each row.'], ['Admission number', 'Leave empty to get the next number automatically.'],
      ['Sex', 'Female or Male, or F or M.'], ['Dates', 'Day first, for example 24/12/2018.'], ['Class', 'Exactly as in Hankra. Your classes are listed below.'],
      ['Contacts', 'Brothers and sisters: write the parent’s name and phone the same way on each row, and Hankra keeps them as one person.'], ['', ''], ['Your classes', ''], ...classes.map((c): [string, string] => ['', c.name]),
    ];
    this.send(res, 'students-template.xlsx', writeXlsx([
      { name: 'Students', columns: keys.map(columnFor), rows: [] },
      { name: 'How to fill it in', columns: [{ label: 'Column', width: 22 }, { label: 'What to write', width: 90 }], rows: notes },
    ]));
  }

  @Post('import/file') @Can('students.manage') @HttpCode(200)
  read(@Req() req: Request) {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new BadRequestException('Choose an Excel or CSV file');
    const rows = readSpreadsheet(req.body);
    const at = findHeaderRow(rows.map((r) => r.cells));
    const width = Math.max(...rows.slice(at).map((r) => r.cells.length));
    const headers = Array.from({ length: width }, (_, i) => rows[at]!.cells[i] ?? '');
    const data = rows.slice(at + 1);
    if (!data.length) throw new BadRequestException('This file has headings but no students');
    if (data.length > IMPORT_LIMIT) throw new BadRequestException(`This file has ${data.length} students. The most at once is ${IMPORT_LIMIT}, so split it into smaller files.`);
    return { headers, mapping: guessMapping(headers), rows: data };
  }

  /** With `save: false` it only checks. Saving checks everything again, so what was shown can never be out of date. */
  @Post('import') @Can('students.manage') @HttpCode(200)
  import(@CurrentSchool() ctx: SchoolCtx, @Body(zod(importRowsSchema)) dto: z.output<typeof importRowsSchema>) {
    if (!ctx.permissions.includes('students.medical.manage') && dto.rows.some((r) => MEDICAL.some((k) => r.values[k]))) throw new ForbiddenException('You cannot import medical information');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      if (dto.save) await lockStudents(tx, ctx.school.id);
      const parsed = await this.check(tx, dto);
      if (dto.save) await this.save(tx, ctx, parsed);
      const count = (a: RowResult['action']) => parsed.filter((p) => p.result.action === a).length;
      return { saved: dto.save, created: count('create'), updated: count('update'), skipped: count('skip'), errors: count('error'), rows: parsed.map((p) => p.result) };
    }, LONG);
  }

  private async check(tx: Tx, dto: z.output<typeof importRowsSchema>): Promise<Parsed[]> {
    const classes = new Map((await tx.schoolClass.findMany({ where: { isActive: true } })).map((c) => [sameName(c.name), c]));
    const known = await tx.student.findMany({ select: { id: true, admissionNo: true, fullName: true, dateOfBirth: true, classId: true, status: true, class: { select: { name: true } } } });
    const byNumber = new Map(known.map((s) => [sameName(s.admissionNo), s]));
    // Without an admission number, a child is recognised by name and date of birth, or by name and class if no date is known.
    const key = (name: string, born: string | null, classId: string | null | undefined) => `${sameName(name)}|${born ?? `class ${classId ?? ''}`}`;
    const byKey = new Map(known.map((s) => [key(s.fullName, isoOrNull(s.dateOfBirth), s.classId), s]));
    const byName = new Map(known.map((s) => [sameName(s.fullName), s]));
    const seen = new Map<string, number>();

    return dto.rows.map(({ row, values: v }) => {
      const messages: Message[] = [];
      const error = (text: string) => { messages.push({ level: 'error', text }); };
      const warn = (text: string) => { messages.push({ level: 'warning', text }); };
      for (const [k, max] of Object.entries(LIMITS) as [ImportKey, number][]) if ((v[k]?.length ?? 0) > max) error(`${IMPORT_FIELDS[k].label} is longer than ${max} letters`);
      const date = (k: 'dateOfBirth' | 'admittedOn') => {
        if (!v[k]) return null;
        const d = parseDate(v[k]);
        if (!d) error(`${IMPORT_FIELDS[k].label} “${v[k].slice(0, 30)}” is not clear. Write it day first, like 24/12/2018`);
        else if (k === 'dateOfBirth' && (d > today() || d < '1990-01-01')) error(`Date of birth ${v[k]} cannot be right`);
        return d;
      };
      const fullName = (v.fullName ?? [v.firstName, v.otherNames, v.surname].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
      const born = date('dateOfBirth');
      const admitted = date('admittedOn');
      const sex = v.sex ? parseSex(v.sex) : null;
      if (v.sex && !sex) error(`Sex “${v.sex.slice(0, 20)}” should be Female or Male`);
      const cls = v.className ? classes.get(sameName(v.className)) : null;
      if (v.className && !cls) error(`There is no class called “${v.className.slice(0, 60)}”`);

      // A genotype is often written in the blood group column, so it is taken from there too.
      const { bloodGroup: rawBlood, genotype: rawGenotype } = v;
      const bloodGroup = rawBlood ? parseBloodGroup(rawBlood) : null, genotype = parseGenotype(rawGenotype ?? '') ?? parseGenotype(rawBlood ?? '');
      if (rawBlood && !bloodGroup && !parseGenotype(rawBlood)) warn(`Blood group “${rawBlood.slice(0, 20)}” is not clear, so it is left out. Write it like O+ or AB-`);
      if (rawGenotype && !parseGenotype(rawGenotype)) warn(`Genotype “${rawGenotype.slice(0, 20)}” is not clear, so it is left out. Write it like AA or AS`);
      const health = { ...v, bloodGroup: bloodGroup ?? undefined, genotype: genotype ?? undefined };

      const contacts: Contact[] = [];
      for (const n of [1, 2] as const) {
        const name = v[`contact${n}Name`]?.replace(/\s+/g, ' '), rawPhone = v[`contact${n}Phone`], mail = v[`contact${n}Email`]?.toLowerCase();
        if (!name) { if (rawPhone || mail) warn(`Contact ${n} has no name, so it is left out`); continue; }
        if (name.length > 120) { error(`Contact ${n} name is longer than 120 letters`); continue; }
        // Two numbers in one cell are common: "0244123456 / 0201234567".
        const [phone, altPhone] = rawPhone ? [rawPhone, null].flatMap((p) => (p && !normalisePhone(p) ? p.split(/[/,;]|\bor\b/) : [p])).filter((p): p is string => !!p?.trim()).map((p) => normalisePhone(p)) : [null, null];
        if (rawPhone && !phone) warn(`Phone “${rawPhone.slice(0, 30)}” for ${name} is not valid, so it is left out`);
        const email = mail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) && mail.length <= 200 ? mail : null;
        if (mail && !email) warn(`Email “${mail.slice(0, 40)}” for ${name} is not valid, so it is left out`);
        contacts.push({ fullName: name, phone: phone ?? null, altPhone: altPhone ?? null, email, relationship: v[`contact${n}Relationship`] ?? 'Guardian' });
      }

      let existing = v.admissionNo ? byNumber.get(sameName(v.admissionNo)) : undefined;
      if (!existing && !v.admissionNo && fullName) existing = byKey.get(key(fullName, born, cls?.id ?? null));
      if (!existing) {
        if (!fullName) error('The name is missing');
        else if (fullName.length > 120) error('The name is longer than 120 letters');
        else if (byName.has(sameName(fullName))) warn(`A student called ${byName.get(sameName(fullName))!.fullName} is already here, with number ${byName.get(sameName(fullName))!.admissionNo}. Check this is a different child`);
        if (!v.className) warn('No class given');
      } else if (dto.existing === 'update') {
        if (existing.status !== 'ACTIVE') error(`${existing.fullName} has left the school. Bring them back on their own page first`);
        else if (cls && cls.id !== existing.classId) warn(`Moves from ${existing.class?.name ?? 'no class'} to ${cls.name}`);
        if (v.admissionNo && fullName && sameName(fullName) !== sameName(existing.fullName)) warn(`Changes the name from ${existing.fullName}`);
      }
      const marks = [v.admissionNo && `no ${sameName(v.admissionNo)}`, !v.admissionNo && fullName && `key ${key(fullName, born, cls?.id ?? null)}`, existing && `id ${existing.id}`].filter((x): x is string => !!x);
      const twin = marks.map((k) => seen.get(k)).find((x) => x !== undefined);
      if (twin !== undefined) error(`The same student is on row ${twin}`);
      marks.forEach((k) => { if (!seen.has(k)) seen.set(k, row); });

      const failed = messages.some((m) => m.level === 'error');
      const skip = existing && dto.existing === 'skip';
      return {
        result: {
          row, action: skip ? 'skip' : failed ? 'error' : existing ? 'update' : 'create', name: fullName || existing?.fullName || '(no name)', admissionNo: existing?.admissionNo ?? v.admissionNo ?? null,
          className: cls?.name ?? existing?.class?.name ?? v.className ?? null, messages: skip ? [{ level: 'warning', text: `Already here as ${existing!.admissionNo}` }] : messages,
        },
        existingId: existing?.id, contacts, classId: cls?.id, medical: Object.fromEntries(MEDICAL.flatMap((k) => (health[k] ? [[k, health[k]]] : []))),
        // Empty cells are left out here, so they never wipe what is already recorded.
        data: {
          fullName: fullName || undefined, preferredName: v.preferredName, sex: sex ?? undefined, dateOfBirth: born ? day(born) : undefined, admittedOn: admitted ? day(admitted) : undefined,
          previousSchool: v.previousSchool, address: v.address, ghanaPostGps: v.ghanaPostGps,
        },
      };
    });
  }

  private async save(tx: Tx, ctx: SchoolCtx, parsed: Parsed[]) {
    const schoolId = ctx.school.id;
    const yearId = await currentYearId(tx);
    const create = parsed.filter((p) => p.result.action === 'create');
    const update = parsed.filter((p) => p.result.action === 'update');
    const events: NewEvent[] = [];
    const ids = new Map<Parsed, string>();

    const unnumbered = create.filter((p) => !p.result.admissionNo);
    if (unnumbered.length) {
      const numbers = await nextNumbers(tx, schoolId, unnumbered.map((p) => (p.data.admittedOn ?? new Date()).toISOString().slice(0, 4)), create.flatMap((p) => p.result.admissionNo ?? []));
      unnumbered.forEach((p, i) => { p.result.admissionNo = numbers[i]!; });
    }
    if (create.length) await tx.student.createMany({ data: create.map((p) => {
      const id = randomUUID();
      ids.set(p, id);
      // An unknown admission date stays unknown. The history then starts on the day of the import.
      events.push({ studentId: id, type: 'ADMITTED', on: isoOrNull(p.data.admittedOn ?? null) ?? today(), yearId: p.data.admittedOn ? null : yearId, toClassId: p.classId, note: 'Imported' });
      return { ...p.data, id, schoolId, fullName: p.data.fullName!, admissionNo: p.result.admissionNo!, classId: p.classId };
    }) });

    const before = new Map((await tx.student.findMany({ where: { id: { in: update.map((p) => p.existingId!) } } })).map((s) => [s.id, s]));
    for (const p of update) {
      const old = before.get(p.existingId!)!;
      ids.set(p, old.id);
      await tx.student.update({ where: { id: old.id }, data: { ...p.data, classId: p.classId } });
      if (p.data.fullName && p.data.fullName !== old.fullName) await tx.user.updateMany({ where: { memberships: { some: { student: { id: old.id } } } }, data: { fullName: p.data.fullName } });
      if (p.classId && p.classId !== old.classId) events.push({ studentId: old.id, type: 'CLASS_CHANGED', on: today(), yearId, fromClassId: old.classId, toClassId: p.classId, note: 'Imported' });
    }
    if (events.length) await tx.studentEvent.createMany({ data: events.map((e) => eventRow(ctx, e)) });
    await this.saveContacts(tx, schoolId, [...create, ...update].map((p) => ({ studentId: ids.get(p)!, contacts: p.contacts })));
    for (const p of [...create, ...update]) {
      if (!Object.keys(p.medical).length) continue;
      const studentId = ids.get(p)!;
      await tx.studentMedical.upsert({ where: { studentId }, update: p.medical, create: { ...p.medical, studentId, schoolId } });
    }
    if (create.length || update.length) await audit(tx, { schoolId, actor: ctx, action: 'student.imported', entity: 'Student', detail: { added: create.length, changed: update.length, medical: parsed.some((p) => Object.keys(p.medical).length > 0) } });
  }

  private async saveContacts(tx: Tx, schoolId: string, list: { studentId: string; contacts: Contact[] }[]) {
    const people = await tx.contact.findMany();
    const byKey = new Map(people.flatMap((c) => contactKeys(c).map((k) => [k, c.id] as const)));
    const links = new Map<string, { contactId: string; name: string; position: number }[]>();
    for (const l of await tx.studentContact.findMany({ where: { studentId: { in: list.map((x) => x.studentId) } }, include: { contact: true } }))
      links.set(l.studentId, [...(links.get(l.studentId) ?? []), { contactId: l.contactId, name: sameName(l.contact.fullName), position: l.position }]);
    const newPeople: Prisma.ContactCreateManyInput[] = [];
    const newLinks: Prisma.StudentContactCreateManyInput[] = [];
    for (const { studentId, contacts } of list) for (const { relationship, ...c } of contacts) {
      const mine = links.get(studentId) ?? [];
      const already = mine.find((x) => x.name === sameName(c.fullName));
      if (already) { // A new number for someone we know: change them, for all their children.
        const change = Object.fromEntries(Object.entries({ phone: c.phone, altPhone: c.altPhone, email: c.email }).filter(([, v]) => v));
        if (Object.keys(change).length && people.some((p) => p.id === already.contactId)) await tx.contact.update({ where: { id: already.contactId }, data: change });
        continue;
      }
      const keys = contactKeys(c);
      let id = keys.map((k) => byKey.get(k)).find(Boolean);
      if (!id) { id = randomUUID(); newPeople.push({ ...c, id, schoolId }); }
      for (const k of keys) byKey.set(k, id);
      if (mine.some((x) => x.contactId === id)) continue;
      const position = Math.max(-1, ...mine.map((x) => x.position)) + 1;
      links.set(studentId, [...mine, { contactId: id, name: sameName(c.fullName), position }]);
      newLinks.push({ schoolId, studentId, contactId: id, relationship, position, isEmergency: position === 0 });
    }
    if (newPeople.length) await tx.contact.createMany({ data: newPeople });
    if (newLinks.length) await tx.studentContact.createMany({ data: newLinks });
  }

  // ---- Export ----

  @Get('export') @Can('students.export')
  async export(@CurrentSchool() ctx: SchoolCtx, @Query(zod(exportSchema)) q: z.output<typeof exportSchema>, @Res() res: Response) {
    if (q.medical && !ctx.permissions.includes('students.medical.view')) throw new ForbiddenException('You cannot download medical information');
    const keys = this.columns(q.medical);
    const { rows, className } = await this.db.forSchool(ctx.school.id, async (tx) => {
      const cls = q.classId ? await tx.schoolClass.findUniqueOrThrow({ where: { id: q.classId } }) : null;
      const students = await tx.student.findMany({
        where: { classId: q.classId, status: q.who === 'all' ? undefined : q.who === 'current' ? 'ACTIVE' : { not: 'ACTIVE' } },
        orderBy: [{ class: { level: 'asc' } }, { class: { name: 'asc' } }, { fullName: 'asc' }],
        include: { class: true, medical: q.medical, contacts: { orderBy: { position: 'asc' }, take: 2, include: { contact: true } } },
      });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'student.exported', entity: 'Student', detail: { students: students.length, class: cls?.name ?? 'all', who: q.who, medical: q.medical } });
      const rows = students.map((s) => {
        const medical = (s as { medical?: Record<string, unknown> | null }).medical;
        const v: Partial<Record<ImportKey, string | null>> = {
          admissionNo: s.admissionNo, fullName: s.fullName, preferredName: s.preferredName, sex: s.sex && (s.sex === 'FEMALE' ? 'Female' : 'Male'), dateOfBirth: isoOrNull(s.dateOfBirth),
          className: s.class?.name, admittedOn: isoOrNull(s.admittedOn), previousSchool: s.previousSchool, address: s.address, ghanaPostGps: s.ghanaPostGps,
        };
        ([1, 2] as const).forEach((n) => {
          const c = s.contacts[n - 1];
          if (c) Object.assign(v, { [`contact${n}Name`]: c.contact.fullName, [`contact${n}Relationship`]: c.relationship, [`contact${n}Phone`]: c.contact.phone && showPhone(c.contact.phone), [`contact${n}Email`]: c.contact.email });
        });
        for (const k of q.medical ? MEDICAL : []) v[k] = medical?.[k] as string | null;
        const left = q.who === 'current' ? [] : [{ ACTIVE: 'Current', WITHDRAWN: 'Withdrawn', TRANSFERRED: 'Transferred', GRADUATED: 'Graduated' }[s.status], isoOrNull(s.leftOn) ?? ''];
        return [...keys.map((k) => v[k] ?? ''), ...left];
      });
      return { rows, className: cls?.name };
    });
    const sheet = { name: className ?? 'Students', columns: [...keys.map((k) => ({ ...columnFor(k), keepAsText: false })), ...(q.who === 'current' ? [] : [{ label: 'Status' }, { label: 'Leaving date' }])], rows };
    this.send(res, `students${className ? `-${className.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : ''}-${today()}.${q.format}`, q.format === 'csv' ? writeCsv(sheet) : writeXlsx([sheet]));
  }

  private columns(medical: boolean) {
    return IMPORT_KEYS.filter((k) => !IMPORT_FIELDS[k].importOnly && (medical || IMPORT_FIELDS[k].group !== 'Medical'));
  }
  private send(res: Response, name: string, body: Buffer) {
    res.set({ 'Content-Type': name.endsWith('.csv') ? 'text/csv; charset=utf-8' : XLSX, 'Content-Disposition': `attachment; filename="${name}"` }).send(body);
  }
}
