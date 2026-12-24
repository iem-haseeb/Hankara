import { BadRequestException } from '@nestjs/common';

/** Decided from the file's own bytes, never from what the browser claims. SVG is refused: it can carry scripts. */
export function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The body of a raw upload, if it really is a picture. */
export function pictureFrom(body: unknown) {
  const contentType = Buffer.isBuffer(body) ? imageType(body) : null;
  if (!contentType) throw new BadRequestException('Choose a PNG, JPEG or WebP image');
  return { bytes: body as Buffer, contentType };
}
