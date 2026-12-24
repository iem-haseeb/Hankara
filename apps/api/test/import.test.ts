import { applyMapping, guessMapping, normalisePhone, parseDate, type ImportRow } from '@hankra/shared';
import { strToU8, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readSpreadsheet, writeCsv, writeXlsx } from '../src/students/spreadsheet.js';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const file = (name: string) => readFileSync(new URL(`files/${name}`, import.meta.url));
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, admin: Member;
beforeAll(async () => { w = await boot(); });
beforeEach(async () => {
  schoolId = (await makeSchool(w.db)).id;
  admin = await makeMember(w, schoolId, 'ADMINISTRATOR');
  await w.db.forSchool(schoolId, (tx) => tx.schoolClass.createMany({ data: ['Robins', 'Hawks'].map((name, level) => ({ schoolId, name, level })) }));
});
afterAll(() => w.app.close());

const upload = (b: Buffer) => admin.api.post('/students/import/file').set('Content-Type', 'application/octet-stream').send(b);
const rowsOf = ({ headers, mapping, rows }: { headers: string[]; mapping: never; rows: never }) => applyMapping(headers, mapping, rows);
const bring = async (rows: ImportRow[], o: object = {}) => { const r = await admin.api.post('/students/import', { rows, save: true, ...o }); expect(r.status, r.text).toBe(200); return r.body; };
const row = (n: number, values: ImportRow['values']): ImportRow => ({ row: n, values });
const all = async () => (await admin.api.get('/students')).body as { id: string; fullName: string; admissionNo: string; class: { name: string } | null }[];
const one = async (name: string) => (await admin.api.get(`/students/${(await all()).find((s) => s.fullName === name)!.id}`)).body;
const binary = (r: request.Test) => r.buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => done(null, Buffer.concat(parts))); });

describe('understanding what people type', () => {
  it.each([['24/12/2018', '2018-12-24'], ['1-2-2019', '2019-02-01'], ['2018-03-12', '2018-03-12'], ['12 March 2019', '2019-03-12'], ['3rd Sept 2017', '2017-09-03'], ['12-Mar-2019', '2019-03-12'],
    ['31/02/2019', null], ['12/24/2018', null], ['24/12/18', null], ['soon', null]])('date %s', (a, b) => expect(parseDate(a)).toBe(b));
  it.each([['0244 123 456', '+233244123456'], ['244123456', '+233244123456'], ['+233 (0)24-412-3456', '+233244123456'], ['00233244123456', '+233244123456'], ['+44 7700 900123', '+447700900123'], ['2.44E+08', null], ['123', null]])('phone %s', (a, b) => expect(normalisePhone(a)).toBe(b));
  it('knows common headings, and takes "Mother" from the heading', () => {
    const headers = ["Pupil's name", 'GENDER', 'Mother’s Name', 'mothers phone', "Father's Name", 'Colour'];
    const mapping = guessMapping(headers);
    expect(mapping).toEqual(['fullName', 'sex', 'contact1Name', 'contact1Phone', 'contact2Name', null]);
    expect(applyMapping(headers, mapping, [{ row: 2, cells: ['A', '', 'M', '', 'F'] }])[0]!.values).toEqual({ fullName: 'A', contact1Name: 'M', contact1Relationship: 'Mother', contact2Name: 'F', contact2Relationship: 'Father' });
  });
});

describe('reading files', () => {
  it.each(['openpyxl.xlsx', 'libreoffice.xlsx'])('reads %s: title row, real dates, numbers and accents', async (name) => {
    const r = await upload(file(name));
    expect(r.status, r.text).toBe(200);
    expect(r.body.mapping).toEqual(['fullName', 'sex', 'dateOfBirth', 'className', 'contact1Name', 'contact1Phone', null]);
    expect(r.body.rows.map((x: { row: number }) => x.row)).toEqual([4, 5, 6]);
    expect(r.body.rows[0].cells.slice(0, 4)).toEqual(['Akua  Test', 'F', '2018-03-12', 'robins']);
    expect(r.body.rows[0].cells[5]).toBe('0244123456');
    expect(r.body.rows[1].cells[2]).toBe('2019-12-01');
    const saved = await bring(rowsOf(r.body));
    expect(saved).toMatchObject({ created: 3, errors: 0 });
    expect(await one('Akua Test')).toMatchObject({ sex: 'FEMALE', dateOfBirth: '2018-03-12', class: { name: 'Robins' }, office: { contacts: [{ fullName: 'Adjoa Test', relationship: 'Mother', phone: '+233244123456', sharedWith: ['Kwabena Test'] }] } });
    expect((await all()).map((s) => s.fullName)).toContain('José <Ñ> & Co');
  });
  it('reads CSV with semicolons, old Windows letters, quotes and line breaks', async () => {
    const csv = Buffer.from('Name;Class;Home address\r\n"Zo\xeb ""Z"" A";Robins;"Line 1\r\nLine 2"\r\n\r\nB;Hawks;x\r\n', 'latin1');
    const r = await upload(csv);
    expect(r.body.rows.map((x: { cells: string[] }) => x.cells)).toEqual([['Zoë "Z" A', 'Robins', 'Line 1\r\nLine 2'], ['B', 'Hawks', 'x']]);
  });
  it('explains files it cannot use, and survives hostile ones', async () => {
    const say = async (b: Buffer) => { const r = await upload(b); expect(r.status).toBe(400); return r.body.message as string; };
    expect(await say(file('old.xls'))).toMatch(/Save As/);
    expect(await say(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))).toMatch(/not an Excel or CSV/);
    expect(await say(Buffer.from('PK\x03\x04broken'))).toMatch(/could not be read/);
    expect(await say(Buffer.from('Name,Class\r\n'))).toMatch(/no students/);
    const bomb = zipSync({ 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/worksheets/sheet1.xml': new Uint8Array(70_000_000) }, { level: 9 });
    expect(bomb.length).toBeLessThan(200_000);
    expect(await say(Buffer.from(bomb))).toMatch(/too large/);
    expect((await upload(Buffer.alloc(3_200_000, 'a'))).status).toBe(413);
  });
});

describe('importing', () => {
  it('shows problems first and saves nothing until asked', async () => {
    const rows = [row(2, { fullName: 'Good', className: 'hawks', dateOfBirth: '1/2/2019' }), row(3, { className: 'Eagles', dateOfBirth: '12/24/2018', sex: 'maybe' }), row(4, { fullName: 'good', className: 'Hawks', dateOfBirth: '01/02/2019' }), row(5, { fullName: 'Fine', contact1Name: 'Ma', contact1Phone: '12' })];
    const look = await bring(rows, { save: false });
    expect(look).toMatchObject({ saved: false, created: 2, errors: 2 });
    expect(look.rows[1].messages.map((m: { text: string }) => m.text).join()).toMatch(/not clear.*Female or Male.*Eagles.*name is missing/);
    expect(look.rows[2].messages[0].text).toBe('The same student is on row 2');
    expect(look.rows[3].messages.map((m: { text: string }) => m.text)).toEqual(['Phone “12” for Ma is not valid, so it is left out', 'No class given']);
    expect(await all()).toHaveLength(0);
    expect(await bring(rows)).toMatchObject({ saved: true, created: 2, errors: 2 });
    expect((await all()).map((s) => [s.fullName, s.admissionNo])).toEqual([['Fine', '0002'], ['Good', '0001']]);
  });
  it('can be sent twice without making anyone twice, even at the same moment', async () => {
    const rows = [row(2, { fullName: 'Ama One', dateOfBirth: '1/2/2019' }), row(3, { fullName: 'Kofi Two', className: 'Robins' }), row(4, { fullName: 'Esi Three', admissionNo: 'E3' })];
    const both = await Promise.all([bring(rows), bring(rows)]);
    expect(both.map((r) => r.created).sort()).toEqual([0, 3]);
    expect((await bring(rows)).skipped).toBe(3);
    expect(await all()).toHaveLength(3);
  });
  it('updates only what is filled in, and only when told to', async () => {
    await bring([row(2, { admissionNo: 'U1', fullName: 'Up Date', className: 'Robins', address: 'Old', contact1Name: 'Ma', contact1Phone: '0244000001' })]);
    const change = [row(2, { admissionNo: 'u1', className: 'Hawks', sex: 'F', contact1Name: 'Ma', contact1Phone: '0244000009' })];
    expect((await bring(change)).skipped).toBe(1);
    expect((await one('Up Date')).class.name).toBe('Robins');
    expect(await bring(change, { existing: 'update' })).toMatchObject({ updated: 1, created: 0 });
    const s = await one('Up Date');
    expect(s).toMatchObject({ sex: 'FEMALE', class: { name: 'Hawks' }, office: { address: 'Old', contacts: [{ phone: '+233244000009' }] } });
    expect(s.office.history.map((h: { type: string }) => h.type)).toEqual(['CLASS_CHANGED', 'ADMITTED']);
  });
  it('handles a whole school at the limit', async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(i + 2, { fullName: `Child ${i}`, className: i % 2 ? 'Robins' : 'Hawks', dateOfBirth: '1/2/2019', contact1Name: `Parent ${i >> 1}`, contact1Phone: `0244${String(i >> 1).padStart(6, '0')}` }));
    expect(await bring(rows)).toMatchObject({ created: 2000 });
    expect(await w.db.forSchool(schoolId, (tx) => tx.contact.count())).toBe(1000);
    expect((await admin.api.post('/students/import', { rows: [...rows, row(9999, { fullName: 'X' })] })).status).toBe(400);
  });
  it('keeps to one school', async () => {
    await bring([row(2, { fullName: 'Mine', admissionNo: 'S1', contact1Name: 'Ma', contact1Phone: '0244000001' })]);
    const other = (await makeSchool(w.db)).id;
    const them = await makeMember(w, other, 'ADMINISTRATOR');
    const r = await them.api.post('/students/import', { save: true, existing: 'update', rows: [row(2, { fullName: 'Theirs', admissionNo: 'S1', contact1Name: 'Ma', contact1Phone: '0244000001' })] });
    expect(r.body).toMatchObject({ created: 1, updated: 0 });
    expect((await all()).map((s) => s.fullName)).toEqual(['Mine']);
    expect(await w.db.forSchool(other, (tx) => tx.contact.count())).toBe(1);
  });
});

describe('exporting', () => {
  const full = { fullName: 'Round Trip', admissionNo: 'R1', className: 'Robins', sex: 'F', dateOfBirth: '1/2/2019', address: '=HYPERLINK("http://evil")', contact1Name: 'Ma', contact1Relationship: 'Mother', contact1Phone: '+447700900123', allergies: 'Fish' };
  it.each(['xlsx', 'csv'])('gives back everything it was given, as %s, ready to import again', async (format) => {
    await bring([row(2, full)]);
    const r = await binary(admin.api.get(`/students/export?format=${format}&medical=1`));
    expect(r.headers['content-disposition']).toMatch(new RegExp(`students-.*\\.${format}`));
    if (format === 'csv') expect(r.body.toString()).toContain(`"'=HYPERLINK`); // Never runs as a formula.
    const again = await upload(r.body);
    expect(again.body.mapping).not.toContain(null);
    const back = rowsOf(again.body);
    expect(back[0]!.values).toMatchObject({ fullName: 'Round Trip', address: full.address, contact1Phone: full.contact1Phone, allergies: 'Fish', sex: 'Female' });
    expect(await bring(back, { existing: 'update', save: false })).toMatchObject({ updated: 1, created: 0, errors: 0 });
  });
  it('leaves medical details out unless asked, and only for people who may see them', async () => {
    await bring([row(2, full)]);
    expect((await binary(admin.api.get('/students/export?format=csv'))).body.toString()).not.toMatch(/Fish|Allergies/);
    const accounts = await makeMember(w, schoolId, 'ACCOUNTS_OFFICER');
    expect((await accounts.api.get('/students/export')).status).toBe(403);
    const boss = await makeMember(w, schoolId, 'PROPRIETOR');
    const [entry] = (await boss.api.get('/school/audit?action=student.exported')).body;
    expect(entry.detail).toEqual({ students: 1, class: 'all', who: 'current', medical: false });
  });
  it('offers a template that its own import understands', async () => {
    const r = await binary(admin.api.get('/students/import/template'));
    const [head] = readSpreadsheet(r.body);
    expect(guessMapping(head!.cells)).not.toContain(null);
  });
  it('writes text safely', () => {
    const sheet = { name: 'A/B', columns: [{ label: 'X' }], rows: [['a & <b> "c" \u0001 é 😀'], ['  spaced\nline']] };
    expect(readSpreadsheet(writeXlsx([sheet])).map((r) => r.cells[0])).toEqual(['X', 'a & <b> "c"  é 😀', 'spaced\nline']);
    expect(readSpreadsheet(writeCsv(sheet)).map((r) => r.cells[0])).toEqual(['X', 'a & <b> "c" \u0001 é 😀', 'spaced\nline']);
  });
});
