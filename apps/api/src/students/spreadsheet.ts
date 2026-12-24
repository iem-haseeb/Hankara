import { BadRequestException } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { SaxesParser, type SaxesTagPlain } from 'saxes';

/** Reads and writes the small part of Excel's format that lists of people need. */
export type Sheet = { row: number; cells: string[] }[];
const MAX_ROWS = 5000, MAX_COLUMNS = 80, MAX_UNPACKED = 60_000_000;
const bad = (message: string) => new BadRequestException(message);

export function readSpreadsheet(file: Buffer): Sheet {
  let rows: Sheet;
  if (file.subarray(0, 4).equals(Buffer.from('PK\x03\x04', 'latin1'))) rows = readXlsx(file);
  // The old .xls format, and also any workbook with a password.
  else if (file.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) throw bad('This is an old Excel file, or it has a password. Open it, choose Save As, pick "Excel Workbook (.xlsx)" without a password, and try again.');
  else rows = readCsv(file);
  rows = rows.map((r) => ({ ...r, cells: r.cells.map((c) => c.trim()) })).filter((r) => r.cells.some(Boolean));
  if (!rows.length) throw bad('This file is empty');
  if (rows.length > MAX_ROWS) throw bad(`This file has more than ${MAX_ROWS} rows. Split it into smaller files.`);
  return rows;
}

// ---- CSV ----

function readCsv(file: Buffer): Sheet {
  let text: string;
  if (file[0] === 0xff && file[1] === 0xfe) text = new TextDecoder('utf-16le').decode(file); // Excel's "Unicode text"
  else {
    // Excel on Windows still saves plain CSV in the old Windows alphabet.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(file); } catch { text = new TextDecoder('windows-1252').decode(file); }
  }
  if (/[\0]/.test(text)) throw bad('This is not an Excel or CSV file');
  const firstLines = text.split(/\r?\n/, 10).join('\n');
  const count = (c: string) => firstLines.split(c).length;
  const delimiter = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0]!;
  try {
    const rows = parse(text, { bom: true, delimiter, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, info: true, to: MAX_ROWS + 1 }) as unknown as { info: { lines: number }; record: string[] }[];
    // Our own exports put ' before anything Excel could run as a formula.
    return rows.map((r) => ({ row: r.info.lines, cells: r.record.slice(0, MAX_COLUMNS).map((c) => c.replace(/^'(?=[=+\-@])/, '')) }));
  } catch {
    throw bad('This CSV file could not be read. Save it again from Excel and retry.');
  }
}

// ---- Reading .xlsx: a zip of XML files ----

function walk(xml: Uint8Array | undefined, on: { open?: (t: SaxesTagPlain) => void; text?: (s: string) => void; close?: (name: string) => void }) {
  if (!xml) return;
  const p = new SaxesParser();
  const local = (n: string) => n.slice(n.indexOf(':') + 1);
  p.on('error', (e) => { throw e; });
  p.on('opentag', (t) => on.open?.({ ...t, name: local(t.name) }));
  p.on('text', (s) => on.text?.(s));
  p.on('closetag', (t) => on.close?.(local(t.name)));
  p.write(new TextDecoder().decode(xml)).close();
}

function readXlsx(file: Buffer): Sheet {
  try {
    let total = 0;
    inText = false;
    const files = unzipSync(file, { filter: (f) => {
      if (!/^\/?xl\/(workbook\.xml|_rels\/|sharedStrings|styles|worksheets\/[^/]+\.xml)/i.test(f.name)) return false;
      total += f.originalSize; // A tiny file can unpack into gigabytes.
      if (total > MAX_UNPACKED) throw bad('This file is too large');
      return true;
    } });
    const byName = new Map(Object.entries(files).map(([k, v]) => [k.replace(/^\//, '').toLowerCase(), v]));

    let relation = '', date1904 = false;
    walk(byName.get('xl/workbook.xml'), { open: ({ name, attributes: a }) => {
      if (name === 'workbookPr') date1904 = ['1', 'true'].includes(a.date1904 ?? '');
      if (name === 'sheet' && !relation && !/hidden/i.test(a.state ?? '')) relation = Object.entries(a).find(([k]) => /(^|:)id$/.test(k))?.[1] ?? '';
    } });
    let target = '';
    walk(byName.get('xl/_rels/workbook.xml.rels'), { open: ({ name, attributes: a }) => { if (name === 'Relationship' && a.Id === relation) target = a.Target ?? ''; } });
    const sheet = byName.get((target.startsWith('/') ? target.slice(1) : `xl/${target}`).toLowerCase());
    if (!sheet) throw new Error('no sheet');

    const strings: string[] = [];
    let text = '', phonetic = false;
    walk(byName.get('xl/sharedstrings.xml'), {
      open: ({ name }) => { if (name === 'si') text = ''; if (name === 'rPh') phonetic = true; if (name === 't') inText = true; },
      text: (s) => { if (inText && !phonetic) text += s; },
      close: (name) => { if (name === 't') inText = false; if (name === 'rPh') phonetic = false; if (name === 'si') strings.push(text); },
    });
    const formats = readFormats(byName.get('xl/styles.xml'));

    const rows: Sheet = [];
    let cells: string[] = [], at = 0, column = -1, type = '', style = 0, value = '', row = 0;
    walk(sheet, {
      open: ({ name, attributes: a }) => {
        if (name === 'row') { row = Number(a.r) || row + 1; cells = []; column = -1; }
        if (name === 'c') {
          column = a.r ? [...a.r.replace(/\d/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : column + 1;
          at = column; type = a.t ?? 'n'; style = Number(a.s) || 0; value = '';
        }
        if (name === 'v' || name === 't') inText = true;
      },
      text: (s) => { if (inText) value += s; },
      close: (name) => {
        if (name === 'v' || name === 't') inText = false;
        if (name === 'c' && at < MAX_COLUMNS) cells[at] = type === 's' ? (strings[Number(value)] ?? '') : type === 'n' ? showNumber(value, formats[style], date1904) : type === 'e' ? '' : type === 'b' ? (value === '1' ? 'Yes' : 'No') : value;
        if (name === 'row' && cells.length) {
          rows.push({ row, cells: Array.from(cells, (c) => c ?? '') });
          if (rows.length > MAX_ROWS * 4) throw bad(`This file has more than ${MAX_ROWS} rows. Split it into smaller files.`);
        }
      },
    });
    return rows;
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw bad('This Excel file could not be read. Open it, save it again as .xlsx, and retry.');
  }
}
let inText = false; // Reading is synchronous, so one flag is enough.

type Format = 'date' | number | undefined;
/** Excel stores a date as a plain number. Only the cell's format says it is one. A format of zeros shows leading zeros. */
function readFormats(xml: Uint8Array | undefined): Format[] {
  const custom = new Map<string, string>(), out: Format[] = [];
  let inCells = false;
  walk(xml, {
    open: ({ name, attributes: a }) => {
      if (name === 'numFmt') custom.set(a.numFmtId!, a.formatCode ?? '');
      if (name === 'cellXfs') inCells = true;
      if (name === 'xf' && inCells) {
        const id = Number(a.numFmtId) || 0;
        const code = (custom.get(String(id)) ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
        out.push((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) || /[dy]/i.test(code) ? 'date' : /^0+$/.test(code) ? code.length : undefined);
      }
    },
    close: (name) => { if (name === 'cellXfs') inCells = false; },
  });
  return out;
}
function showNumber(v: string, format: Format, date1904: boolean): string {
  if (v === '') return '';
  const n = Number(v);
  if (format === 'date' && n > 0 && n < 2_958_466) return new Date(Math.floor(n + (date1904 ? 1462 : 0) - 25_569) * 86_400_000).toISOString().slice(0, 10);
  const text = Number.isInteger(n) && Math.abs(n) < 1e15 ? n.toFixed(0) : String(n);
  return typeof format === 'number' ? text.padStart(format, '0') : text;
}

// ---- Writing ----

export type Column = { label: string; width?: number; /** Numbers typed here keep their leading zeros. */ keepAsText?: boolean };
export type OutSheet = { name: string; columns: Column[]; rows: (string | number)[][] };

export function writeCsv({ columns, rows }: OutSheet): Buffer {
  // A cell starting with one of these is run as a formula when the file is opened.
  const cell = (x: string | number) => { const v = String(x), safe = typeof x === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  return Buffer.from('\ufeff' + [columns.map((c) => c.label), ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');
}

const xml = (s: string) => s.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006';

/** Every cell is text, except numbers and ISO dates, which Excel can then add up and sort. Text cells are never run as formulas. */
export function writeXlsx(sheets: OutSheet[]): Buffer {
  const cell = (v: string | number, r: number, c: number, style: number) => {
    if (typeof v === 'number') return `<c r="${letter(c)}${r}"><v>${v}</v></c>`;
    if (!v) return '';
    if (style !== 1 && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `<c r="${letter(c)}${r}" s="2"><v>${Date.parse(v) / 86_400_000 + 25_569}</v></c>`;
    return `<c r="${letter(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  };
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${DOC}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${DOC}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${DOC}/styles" Target="styles.xml"/></Relationships>`,
    // Cell styles: 0 plain, 1 heading, 2 date, 3 text
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.columns.map((c, n) => `<col min="${n + 1}" max="${n + 1}" width="${c.width ?? 20}" customWidth="1" style="${c.keepAsText ? 3 : 0}"/>`).join('')}</cols><sheetData>${[s.columns.map((c) => c.label), ...s.rows].map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, y + 1, x, y === 0 ? 1 : s.columns[x]?.keepAsText ? 3 : 0)).join('')}</row>`).join('')}</sheetData>${s.rows.length ? `<autoFilter ref="A1:${letter(s.columns.length - 1)}${s.rows.length + 1}"/>` : ''}</worksheet>`;
  });
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(HEAD + v)]))));
}
