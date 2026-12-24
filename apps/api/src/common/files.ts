import { BadRequestException, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { imageType } from './image.js';

const OFFICE = [['docx', 'word/document.xml', 'wordprocessingml.document'], ['pptx', 'ppt/presentation.xml', 'presentationml.presentation'], ['xlsx', 'xl/workbook.xml', 'spreadsheetml.sheet']] as const;
const IMAGES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** What a file is, from its own bytes. Web pages, SVG, programs and Office files with macros are refused. */
export function fileKind(b: Buffer): { contentType: string; extension: string } | null {
  const image = imageType(b);
  if (image) return { contentType: image, extension: IMAGES[image]! };
  if (b.toString('latin1', 0, 5) === '%PDF-') return { contentType: 'application/pdf', extension: 'pdf' };
  if (b.toString('latin1', 0, 4) !== 'PK\x03\x04' || !b.includes('[Content_Types].xml') || b.includes('vbaProject.bin')) return null;
  const office = OFFICE.find(([, part]) => b.includes(part));
  return office ? { contentType: `application/vnd.openxmlformats-officedocument.${office[2]}`, extension: office[0] } : null;
}

/** Checks a raw upload, and gives it a safe name that matches what it really is. */
export function fileFrom(body: unknown, wanted: unknown) {
  const kind = Buffer.isBuffer(body) ? fileKind(body) : null;
  if (!kind) throw new BadRequestException('Choose a photo, a PDF, or a Word, PowerPoint or Excel file (.docx, .pptx or .xlsx, without macros)');
  // eslint-disable-next-line no-control-regex
  const base = (typeof wanted === 'string' ? wanted : '').replace(/[\x00-\x1f\x7f"\\/:*?<>|\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim();
  return { bytes: body as Buffer, contentType: kind.contentType, name: `${[...base].slice(0, 100).join('') || 'file'}.${kind.extension}` };
}

/** Pictures may show in the page. Everything else is only ever downloaded, never opened as part of the site. */
function describe(res: Response, f: { name: string; contentType: string }) {
  const plain = f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
  return res.set({
    'Content-Type': f.contentType, 'Cache-Control': 'private, no-cache',
    'Content-Disposition': `${f.contentType.startsWith('image/') ? 'inline' : 'attachment'}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  });
}
export function sendFile(res: Response, f: { name: string; contentType: string }, bytes: Buffer) {
  describe(res, f).send(bytes);
}
/** For a route that answers with JSON or a spreadsheet, and so lets Nest do the sending. */
export function xlsxFile(res: Response, name: string, bytes: Buffer) {
  describe(res, { name, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  return new StreamableFile(bytes);
}
/** A PDF this app wrote itself, so it is safe to open in the browser, which can then print it on the right paper. */
export function pdfFile(res: Response, name: string, bytes: Buffer, show: boolean) {
  describe(res, { name, contentType: 'application/pdf' });
  if (show) { res.set('Content-Disposition', `inline; filename="${name}"`); res.removeHeader('Content-Security-Policy'); }
  return new StreamableFile(bytes);
}
