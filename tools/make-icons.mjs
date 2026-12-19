// Draws the app icons as PNGs with no dependencies: node tools/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // supersampling
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let acc = [0, 0, 0, 0];
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const p = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        acc = acc.map((v, i) => v + p[i]);
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      acc.forEach((v, i) => { raw[o + i] = Math.round(v / (S * S)); });
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const onMark = (x, y, w) => {
  const ring = Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.27) < w;
  const check = segDist(x, y, 0.40, 0.50, 0.47, 0.575) < w || segDist(x, y, 0.47, 0.575, 0.61, 0.42) < w;
  return { ring, check };
};
const BG = [15, 17, 21, 255], BLUE = [122, 162, 247, 255], TEXT = [228, 230, 234, 255];
const icon = (x, y) => { const m = onMark(x, y, 0.025); return m.check ? TEXT : m.ring ? BLUE : BG; };
const badge = (x, y) => { const m = onMark(x, y, 0.045); return m.check || m.ring ? [255, 255, 255, 255] : [0, 0, 0, 0]; };

mkdirSync('icons', { recursive: true });
writeFileSync('icons/icon-192.png', png(192, icon));
writeFileSync('icons/icon-512.png', png(512, icon));
writeFileSync('icons/badge.png', png(96, badge));
console.log('icons written');
