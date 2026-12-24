// Hand-written PNG icon generator for pi mobile. No external assets.
// Rasterizes a rounded tile + white prompt glyph with 4x4 supersampling.

import { mkdirSync, writeFileSync } from "node:fs";

const OUT = import.meta.dir;
mkdirSync(OUT, { recursive: true });

const BG_TOP = [0x2f, 0x5b, 0xff];
const BG_BOTTOM = [0x2f, 0x5b, 0xff];
const GLYPH = [0xff, 0xff, 0xff];

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibWrap(raw: Uint8Array): Uint8Array {
  const deflated = new Uint8Array(Bun.deflateSync(raw));
  const out = new Uint8Array(2 + deflated.length + 4);
  out[0] = 0x78;
  out[1] = 0x9c;
  out.set(deflated, 2);
  const sum = adler32(raw);
  const at = 2 + deflated.length;
  out[at] = (sum >>> 24) & 0xff;
  out[at + 1] = (sum >>> 16) & 0xff;
  out[at + 2] = (sum >>> 8) & 0xff;
  out[at + 3] = sum & 0xff;
  return out;
}

function be32(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const name = new TextEncoder().encode(type);
  const body = new Uint8Array(name.length + data.length);
  body.set(name, 0);
  body.set(data, name.length);
  const out = new Uint8Array(4 + body.length + 4);
  out.set(be32(data.length), 0);
  out.set(body, 4);
  out.set(be32(crc32(body)), 4 + body.length);
  return out;
}

function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(be32(width), 0);
  ihdr.set(be32(height), 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibWrap(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function roundedInside(x: number, y: number, size: number, radius: number): boolean {
  const left = radius;
  const right = size - radius;
  if (x >= left && x <= right) return y >= 0 && y <= size;
  if (y >= left && y <= right) return x >= 0 && x <= size;
  const cx = x < left ? left : right;
  const cy = y < left ? left : right;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return Math.hypot(dx, dy);
}

function render(size: number, maskable: boolean): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const samples = 4;
  const radius = size * 0.225;
  const scale = maskable ? 0.94 : 1;
  const centerShift = (1 - scale) / 2;
  const gx = (v: number) => (v * scale + centerShift) * size;

  const chevron = [
    [gx(0.345), gx(0.305), gx(0.525), gx(0.5)],
    [gx(0.525), gx(0.5), gx(0.345), gx(0.695)],
  ];
  const bar = [gx(0.585), gx(0.695), gx(0.765), gx(0.695)];
  const stroke = size * 0.086 * scale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bgHits = 0;
      let glyphHits = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          const inBg = maskable || roundedInside(px, py, size, radius);
          if (!inBg) continue;
          bgHits++;
          let onGlyph = false;
          for (const [ax, ay, bx, by] of chevron) {
            if (segmentDistance(px, py, ax, ay, bx, by) <= stroke / 2) onGlyph = true;
          }
          if (segmentDistance(px, py, bar[0], bar[1], bar[2], bar[3]) <= stroke * 0.95 / 2) onGlyph = true;
          if (onGlyph) glyphHits++;
        }
      }
      const total = samples * samples;
      const alpha = bgHits / total;
      const index = (y * size + x) * 4;
      if (alpha === 0) {
        rgba[index + 3] = 0;
        continue;
      }
      const mix = y / size * 0.55 + x / size * 0.45;
      const bg = [
        Math.round(BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * mix),
        Math.round(BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * mix),
        Math.round(BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * mix),
      ];
      const glyph = bgHits ? glyphHits / bgHits : 0;
      rgba[index] = Math.round(bg[0] + (GLYPH[0] - bg[0]) * glyph);
      rgba[index + 1] = Math.round(bg[1] + (GLYPH[1] - bg[1]) * glyph);
      rgba[index + 2] = Math.round(bg[2] + (GLYPH[2] - bg[2]) * glyph);
      rgba[index + 3] = Math.round(alpha * 255);
    }
  }
  return rgba;
}

const targets = [
  [192, false],
  [512, false],
  [180, false],
  [192, true],
  [512, true],
];

for (const [size, maskable] of targets) {
  const png = encodePng(size, size, render(size, maskable));
  const name = maskable ? `icon-${size}-maskable.png` : `icon-${size}.png`;
  writeFileSync(`${OUT}/${name}`, png);
  console.log(`${name} · ${png.length} bytes`);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="pi mobile">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#2f5bff"/>
      <stop offset="1" stop-color="#2f5bff"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="115" fill="url(#tile)"/>
  <path d="M177 156 269 256 177 356" fill="none" stroke="#ffffff" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M300 356h92" stroke="#ffffff" stroke-width="42" stroke-linecap="round"/>
</svg>
`;
writeFileSync(`${OUT}/icon.svg`, svg);
console.log("icon.svg written");
