import { crc32, deflateSync } from 'node:zlib';

const SKIN = [[141, 85, 54], [110, 66, 42], [168, 108, 72], [92, 54, 36]], CLOTH = [[30, 74, 56], [226, 169, 59], [58, 98, 150], [160, 70, 70], [98, 84, 140]], BACK = [[232, 238, 228], [246, 234, 208], [222, 232, 242], [240, 226, 226]];

/** A simple drawn portrait, so demo screens have pictures without using anyone's photo. The same number gives the same portrait. */
export function portrait(n: number, longHair: boolean): Buffer {
  const S = 160;
  const [skin, cloth, back, hair] = [SKIN[n % 4]!, CLOTH[n % 5]!, BACK[(n >> 1) % 4]!, [28, 22, 20]];
  const oval = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  const colour = (x: number, y: number) => {
    if (oval(x, y, 66, 74, 4, 5) || oval(x, y, 94, 74, 4, 5)) return hair;
    if (oval(x, y, 80, 90, 13, 9) && y > 92) return [250, 246, 240];
    if (oval(x, y, 80, 76, 31, 37) && y > 54 - 8 * Math.cos((x - 80) / 20)) return skin;
    if (oval(x, y, 80, 118, 13, 16)) return skin;
    if (longHair && y > 112 && oval(x, y, 80, 172, 60, 48)) return cloth; // Hair falls behind the shoulders.
    if (oval(x, y, 80, 60, 37, longHair ? 40 : 34) || (longHair && oval(x, y, 80, 92, 41, 44))) return hair;
    return oval(x, y, 80, 172, 60, 48) ? cloth : back;
  };
  const rows = Buffer.alloc(S * (S * 3 + 1));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) rows.set(colour(x, y), y * (S * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(S); head.writeUInt32BE(S, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** A one-page PDF with a few lines of plain text. */
export function worksheet(lines: string[]): Buffer {
  const text = `BT /F1 20 Tf 60 770 Td 34 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const at = parts.map((p, i) => { const o = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return o; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
