import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import PDFDocument from 'pdfkit';

/** DejaVu has the cedi sign and the letters of Ghanaian languages, which the fonts built into PDF readers do not. */
const FONTS = join(dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const INK = '#1c2421', SOFT = '#5c6863', LINE = '#d5dad6';
const MM = 72 / 25.4;
export type Letterhead = { name: string; motto: string | null; address: string | null; phone: string | null; email: string | null; color: string; logo: Buffer | null };
export type Column = { label: string; width: number; right?: boolean };
type Options = { title: string; head: Letterhead; size?: 'A4' | 'A5' | 'ROLL'; landscape?: boolean };
type TextStyle = { size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center'; gap?: number };

/** A sheet of paper that is written from top to bottom and turns the page by itself. */
export class Sheet {
  readonly left: number; readonly width: number; readonly base: number; readonly roll: boolean;
  y: number;
  private readonly bottom: number;
  private constructor(readonly doc: PDFKit.PDFDocument, readonly o: Options, margin: number) {
    this.roll = o.size === 'ROLL';
    this.base = this.roll ? 8 : o.size === 'A5' ? 9 : 9.5;
    this.left = margin; this.y = margin; this.width = doc.page.width - margin * 2;
    this.bottom = doc.page.height - margin - (this.roll ? 0 : 16);
  }

  static async make(o: Options, write: (s: Sheet) => void): Promise<Buffer> {
    // A receipt roll has no fixed length: write it once to measure, then on paper of that length.
    if (o.size === 'ROLL') { const trial = await Sheet.once(o, 3000, write); return (await Sheet.once(o, trial.y + 8 * MM, write)).bytes; }
    return (await Sheet.once(o, 0, write)).bytes;
  }
  private static async once(o: Options, length: number, write: (s: Sheet) => void) {
    const margin = o.size === 'ROLL' ? 4 * MM : o.size === 'A5' ? 12 * MM : 14 * MM;
    // No margins for the library itself: this class decides where a page ends.
    const doc = new PDFDocument({ size: o.size === 'ROLL' ? [80 * MM, length] : (o.size ?? 'A4'), layout: o.landscape ? 'landscape' : 'portrait', margin: 0, bufferPages: true, info: { Title: o.title, Author: o.head.name }, lang: 'en-GB', displayTitle: true });
    const parts: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => { doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); });
    doc.registerFont('plain', join(FONTS, 'DejaVuSansCondensed.ttf')).registerFont('bold', join(FONTS, 'DejaVuSansCondensed-Bold.ttf'));
    const s = new Sheet(doc, o, margin);
    write(s);
    if (!s.roll) s.footers();
    doc.end();
    return { bytes: await done, y: s.y };
  }

  newPage() { this.doc.addPage(); this.y = this.left; }
  /** Turns the page unless this much still fits. */
  room(h: number) { if (!this.roll && this.y + h > this.bottom) { this.newPage(); return true; } return false; }
  private font(t: TextStyle) { return this.doc.font(t.bold ? 'bold' : 'plain').fontSize(t.size ?? this.base).fillColor(t.color ?? INK); }

  text(value: string, t: TextStyle = {}) {
    this.font(t);
    const h = this.doc.heightOfString(value, { width: this.width });
    if (h < this.bottom - this.left) this.room(h);
    this.font(t).text(value, this.left, this.y, { width: this.width, align: t.align ?? 'left' });
    this.y += h + (t.gap ?? 4);
  }
  soft(value: string, t: TextStyle = {}) { this.text(value, { color: SOFT, size: this.base - 1, ...t }); }
  space(h = 8) { this.y += h; }
  rule(color = LINE, weight = 0.7) { this.doc.moveTo(this.left, this.y).lineTo(this.left + this.width, this.y).lineWidth(weight).strokeColor(color).stroke(); this.y += 6; }

  letterhead(right: string, under?: string) {
    const { head } = this.o, contact = [head.address, head.phone, head.email].filter(Boolean).join(' · ');
    let logo = 0;
    if (head.logo) {
      const box = this.roll ? 34 : 46;
      try {
        if (this.roll) { this.doc.image(head.logo, this.left, this.y, { fit: [this.width, box], align: 'center' }); this.y += box + 4; }
        else { this.doc.image(head.logo, this.left, this.y, { fit: [box * 1.6, box], valign: 'center' }); logo = box * 1.6 + 10; }
      } catch { logo = 0; } // A picture the PDF format cannot hold: the name alone will do.
    }
    if (this.roll) {
      this.text(head.name, { bold: true, size: 11, align: 'center', gap: 2 });
      if (contact) this.soft(contact, { align: 'center' });
      this.rule(INK);
      this.text(right, { bold: true, size: 10, align: 'center', gap: 2 });
      if (under) this.text(under, { align: 'center' });
      return;
    }
    const top = this.y, side = Math.min(170, this.width * 0.34), middle = this.width - logo - side - 10;
    this.font({ bold: true, size: this.base + 5.5 }).text(head.name, this.left + logo, top, { width: middle });
    let y = this.doc.y;
    if (head.motto) { this.font({ color: SOFT, size: this.base - 1 }).text(head.motto, this.left + logo, y + 1, { width: middle }); y = this.doc.y; }
    if (contact) { this.font({ color: SOFT, size: this.base - 1 }).text(contact, this.left + logo, y + 1, { width: middle }); y = this.doc.y; }
    this.font({ bold: true, size: this.base + 3.5 }).text(right, this.left + this.width - side, top, { width: side, align: 'right' });
    if (under) this.font({}).text(under, this.left + this.width - side, this.doc.y + 1, { width: side, align: 'right' });
    this.y = Math.max(y, this.doc.y, top + (logo ? 46 : 0)) + 8;
    this.rule(head.color, 2.5);
    this.y += 4;
  }

  /** Names and values, in one column or two. Empty values are left out. */
  facts(rows: [string, string | null | undefined][], columns = this.roll ? 1 : 2) {
    const list = rows.filter((r): r is [string, string] => !!r[1]), gap = 14, w = (this.width - gap * (columns - 1)) / columns, label = Math.min(92, w * 0.38);
    for (let i = 0; i < list.length; i += columns) {
      const row = list.slice(i, i + columns);
      const h = Math.max(...row.map(([k, v]) => Math.max(this.font({}).heightOfString(k, { width: label }), this.font({ bold: true }).heightOfString(v, { width: w - label }))));
      this.room(h + 4);
      row.forEach(([k, v], c) => {
        const x = this.left + c * (w + gap);
        this.font({ color: SOFT }).text(k, x, this.y, { width: label });
        this.font({ bold: true }).text(v, x + label, this.y, { width: w - label });
      });
      this.y += h + 4;
    }
    this.y += 4;
  }

  /** Widths are shares of the page. The headings come back at the top of each new page. */
  table(columns: Column[], rows: { cells: string[]; bold?: boolean; soft?: boolean }[], size = this.base - 0.8) {
    const all = columns.reduce((n, c) => n + c.width, 0), widths = columns.map((c) => (c.width / all) * this.width), pad = 4;
    const height = (cells: string[], bold?: boolean) => Math.max(...cells.map((t, i) => this.font({ bold, size }).heightOfString(t || ' ', { width: widths[i]! - pad * 2 }))) + 7;
    const put = (cells: string[], h: number, t: TextStyle) => {
      let x = this.left;
      cells.forEach((v, i) => { this.font({ size, ...t }).text(v, x + pad, this.y + 3.5, { width: widths[i]! - pad * 2, align: columns[i]!.right ? 'right' : 'left' }); x += widths[i]!; });
      this.y += h;
      this.doc.moveTo(this.left, this.y).lineTo(this.left + this.width, this.y).lineWidth(0.5).strokeColor(LINE).stroke();
    };
    const top = () => {
      const labels = columns.map((c) => c.label), h = height(labels, true);
      this.doc.rect(this.left, this.y, this.width, h).fill('#eef1ee');
      put(labels, h, { bold: true });
    };
    this.room(50);
    top();
    for (const r of rows) {
      const h = height(r.cells, r.bold);
      if (this.room(h)) top();
      put(r.cells, h, { bold: r.bold, color: r.soft ? SOFT : INK });
    }
    this.y += 10;
  }

  /** One figure nobody should miss. */
  figure(label: string, value: string, color = INK) {
    const h = this.base * 2 + 24;
    this.room(h + 8);
    this.doc.roundedRect(this.left, this.y, this.width, h, 5).lineWidth(1).strokeColor(LINE).stroke();
    this.font({ color: SOFT }).text(label, this.left + 12, this.y + 8, { width: this.width - 24 });
    this.font({ bold: true, size: this.base + 6, color }).text(value, this.left + 12, this.y + 8 + this.base + 3, { width: this.width - 24 });
    this.y += h + 10;
  }

  private footers() {
    const { start, count } = this.doc.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      this.doc.switchToPage(i);
      const y = this.doc.page.height - this.left - 4;
      this.font({ color: SOFT, size: 7.5 }).text(`${this.o.head.name} · ${this.o.title}`, this.left, y, { width: this.width * 0.75, height: 10, ellipsis: true });
      this.font({ color: SOFT, size: 7.5 }).text(`Page ${i - start + 1} of ${count}`, this.left + this.width * 0.75, y, { width: this.width * 0.25, align: 'right' });
    }
  }
}
