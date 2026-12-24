/** Turns two brand colours into a full set of interface colours that stay readable, whatever a school picks. */
type Rgb = [number, number, number];
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const format = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export function mix(a: string, b: string, amountOfB: number): string {
  const [x, y] = [parse(a), parse(b)];
  return format(x.map((v, i) => v + (y[i]! - v) * amountOfB) as Rgb);
}
const luminance = (hex: string) => {
  const [r, g, b] = parse(hex).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** The same colour, moved just far enough towards black or white to reach the wanted contrast. */
export function readable(colour: string, on: string, min: number): string {
  const target = contrast('#ffffff', on) > contrast('#000000', on) ? '#ffffff' : '#000000';
  for (let step = 0; step < 1; step += 0.04) {
    const c = mix(colour, target, step);
    if (contrast(c, on) >= min) return c;
  }
  return target;
}

export const DEFAULT_BRAND = { primaryColor: '#1e4a38', accentColor: '#e2a93b' };

export function brandTheme({ primaryColor: brand, accentColor: accent }: { primaryColor: string; accentColor: string }, dark: boolean) {
  const surface = dark ? '#18211d' : '#ffffff';
  const page = dark ? '#0f1613' : mix('#ffffff', brand, 0.07);
  const onBrand = contrast('#ffffff', brand) >= contrast('#000000', brand) ? '#ffffff' : '#000000';
  // Text must work on both backgrounds, so measure against the harder one.
  const hardest = dark ? surface : page;
  return {
    page, surface,
    line: dark ? '#2f3b35' : mix('#ffffff', brand, 0.16),
    ink: dark ? '#eaf0ec' : '#17201c',
    soft: dark ? '#a9b6af' : readable('#5b6761', page, 4.6),
    brand, 'on-brand': onBrand,
    'brand-strong': mix(brand, onBrand === '#ffffff' ? '#000000' : '#ffffff', 0.18),
    // Higher in dark mode: a dark brand colour lifted only to the minimum looks washed out, and badges tint their background.
    'brand-ink': readable(brand, hardest, dark ? 7 : 4.6),
    'accent-on-brand': readable(accent, brand, 4.6),
    focus: readable(accent, surface, 3),
    mark: readable(brand, surface, 3),
    danger: readable(dark ? '#f0a184' : '#a3441f', hardest, 4.6),
  };
}
