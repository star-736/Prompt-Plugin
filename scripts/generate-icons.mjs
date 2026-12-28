import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'icons');
mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writePng(path, size, rgba) {
  const rows = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    rows[y * (1 + size * 4)] = 0;
    rgba.copy(rows, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
}

function insideRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function renderIcon(size) {
  const ss = 4;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0, rSum = 0, gSum = 0, bSum = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          if (!insideRoundRect(u, v, 0.04, 0.04, 0.96, 0.96, 0.22)) continue;
          bg++;
          let r = 24 - v * 15, g = 24 - v * 15, b = 27 - v * 16;
          if (!insideRoundRect(u, v, 0.065, 0.065, 0.935, 0.935, 0.195)) { r += 26; g += 26; b += 30; }
          const front = insideRoundRect(u, v, 0.23, 0.34, 0.67, 0.76, 0.08);
          const back = insideRoundRect(u, v, 0.35, 0.22, 0.78, 0.64, 0.08);
          if (front) {
            const l1 = distSeg(u, v, 0.33, 0.49, 0.57, 0.49) <= 0.028;
            const l2 = distSeg(u, v, 0.33, 0.61, 0.49, 0.61) <= 0.028;
            if (l1 || l2) { r = 15; g = 15; b = 18; }
            else { r = 255; g = 255; b = 255; }
          } else if (back) {
            r = r * 0.45 + 148 * 0.55;
            g = g * 0.45 + 163 * 0.55;
            b = b * 0.45 + 184 * 0.55;
          }
          rSum += r; gSum += g; bSum += b;
        }
      }
      const idx = (y * size + x) * 4;
      if (bg === 0) continue;
      buf[idx] = Math.round(rSum / bg);
      buf[idx + 1] = Math.round(gSum / bg);
      buf[idx + 2] = Math.round(bSum / bg);
      buf[idx + 3] = Math.round((bg / (ss * ss)) * 255);
    }
  }
  return buf;
}

for (const size of [16, 32, 48, 128]) {
  writePng(join(outDir, `${size}.png`), size, renderIcon(size));
}
console.log('Generated icons/16.png, 32.png, 48.png, 128.png');
