// Hand-written PNG icon generator for pi mobile. No external assets.
// Draws pi's mark (three pieces on a 4x4 grid) on a near-black tile, with 4x4 supersampling.

import { mkdirSync, writeFileSync } from "node:fs";

const OUT = import.meta.dir;
mkdirSync(OUT, { recursive: true });

type Rgb = [number, number, number];
const TILE: Rgb = [0x11, 0x11, 0x11];
const CORAL: Rgb = [0xf0, 0x8f, 0x88];
const BLUE: Rgb = [0x4d, 0x9a, 0xbf];
const YELLOW: Rgb = [0xf1, 0xbe, 0x58];

// The mark, one cell per grid square, exactly as on pi.dev.
const MARK: (Rgb | null)[][] = [
  [CORAL, CORAL, CORAL, null],
  [BLUE, null, CORAL, null],
  [BLUE, BLUE, null, YELLOW],
  [BLUE, null, null, YELLOW],
];

type Kind = "any" | "maskable" | "monochrome";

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

function render(size: number, kind: Kind): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const samples = 4;
  const radius = size * 0.225;
  // Android crops maskable icons to a circle; the smaller mark stays inside it. Whole-pixel cells
  // keep the edges sharp.
  const cell = Math.round((size * (kind === "any" ? 0.54 : 0.46)) / 4);
  const origin = Math.round((size - cell * 4) / 2);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const row = Math.floor((y - origin) / cell);
      const column = Math.floor((x - origin) / cell);
      const piece = MARK[row]?.[column] ?? null;
      const index = (y * size + x) * 4;
      if (kind === "monochrome") {
        if (piece) rgba.set([255, 255, 255, 255], index);
        continue;
      }
      let hits = 0;
      if (kind === "any") {
        for (let sy = 0; sy < samples; sy++) {
          for (let sx = 0; sx < samples; sx++) {
            if (roundedInside(x + (sx + 0.5) / samples, y + (sy + 0.5) / samples, size, radius)) hits++;
          }
        }
      } else hits = samples * samples;
      if (hits) rgba.set([...(piece ?? TILE), Math.round((hits / (samples * samples)) * 255)], index);
    }
  }
  return rgba;
}

const targets: [number, Kind][] = [
  [192, "any"],
  [512, "any"],
  [180, "any"],
  [192, "maskable"],
  [512, "maskable"],
  [512, "monochrome"],
];

for (const [size, kind] of targets) {
  const png = encodePng(size, size, render(size, kind));
  const name = kind === "any" ? `icon-${size}.png` : `icon-${size}-${kind}.png`;
  writeFileSync(`${OUT}/${name}`, png);
  console.log(`${name} · ${png.length} bytes`);
}

const hex = (color: Rgb) => `#${color.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="pi mobile">
  <rect width="512" height="512" rx="115" fill="${hex(TILE)}"/>
  <g transform="translate(118 118) scale(.492857)">
    <path fill="${hex(CORAL)}" d="M420 280H280V140H0V0H420Z"/>
    <path fill="${hex(BLUE)}" d="M140 560H0V140H140V280H280V420H140Z"/>
    <path fill="${hex(YELLOW)}" d="M560 560H420V280H560Z"/>
  </g>
</svg>
`;
writeFileSync(`${OUT}/icon.svg`, svg);
console.log("icon.svg written");
