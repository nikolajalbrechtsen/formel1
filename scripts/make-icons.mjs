// Renders the PWA icons (PNG) from the same shapes as public/icons/icon.svg.
// No dependencies: a tiny rasteriser with 4x4 supersampling and a PNG encoder.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

const BG = [11, 13, 18];
const RED = [225, 6, 0];
const WHITE = [255, 255, 255];
const SHAPES = [
  { poly: [[8, 46], [28, 18], [44, 18], [24, 46]], color: RED },
  { poly: [[26, 46], [46, 18], [52, 18], [32, 46]], color: WHITE },
  ...[[38, 38], [46, 38], [42, 42], [50, 42]].map(([x, y]) => ({ poly: [[x, y], [x + 4, y], [x + 4, y + 4], [x, y + 4]], color: WHITE })),
];

function inConvex(poly, x, y) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross !== 0) {
      const s = Math.sign(cross);
      if (sign && s !== sign) return false;
      sign = s;
    }
  }
  return true;
}

function inRoundRect(x, y, size, r) {
  if (x < 0 || y < 0 || x > size || y > size) return false;
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(px, { maskable }) {
  const data = Buffer.alloc(px * px * 4);
  const S = 4;
  const scale = maskable ? 0.74 : 1;
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sj = 0; sj < S; sj++) {
        for (let si = 0; si < S; si++) {
          const u = ((i + (si + 0.5) / S) / px) * 64;
          const v = ((j + (sj + 0.5) / S) / px) * 64;
          const inside = maskable || inRoundRect(u, v, 64, 14);
          if (!inside) continue;
          // Content is drawn in a centred, scaled coordinate space.
          const x = 32 + (u - 32) / scale;
          const y = 32 + (v - 32) / scale;
          let c = BG;
          for (const s of SHAPES) if (inConvex(s.poly, x, y)) c = s.color;
          r += c[0];
          g += c[1];
          b += c[2];
          a += 255;
        }
      }
      const n = S * S;
      const k = (j * px + i) * 4;
      const cov = a / n;
      data[k] = cov ? Math.round((r / n) * (255 / cov)) : 0;
      data[k + 1] = cov ? Math.round((g / n) * (255 / cov)) : 0;
      data[k + 2] = cov ? Math.round((b / n) * (255 / cov)) : 0;
      data[k + 3] = Math.round(cov);
    }
  }
  return data;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(px, rgba) {
  const raw = Buffer.alloc((px * 4 + 1) * px);
  for (let y = 0; y < px; y++) rgba.copy(raw, y * (px * 4 + 1) + 1, y * px * 4, (y + 1) * px * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(px, 0);
  ihdr.writeUInt32BE(px, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(out, { recursive: true });
for (const [name, px, maskable] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['maskable-512.png', 512, true],
]) {
  fs.writeFileSync(path.join(out, name), png(px, render(px, { maskable })));
  console.log('wrote', name);
}
