import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Zero-dependency 1024x1024 RGBA PNG generator for the SpecLab IR macOS app icon
const SIZE = 1024;
const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Compute crisp FTIR spectrum waveform y(x) across normalized [0, 1]
function irCurveY(nx) {
  const bands = [
    { c: 0.22, h: 0.24, w: 0.045 },
    { c: 0.44, h: 0.52, w: 0.022 },
    { c: 0.56, h: 0.34, w: 0.028 },
    { c: 0.68, h: 0.44, w: 0.026 },
    { c: 0.79, h: 0.48, w: 0.020 },
  ];
  let sum = 0;
  for (const b of bands) {
    const d = (nx - b.c) / b.w;
    sum += b.h / (1 + d * d);
  }
  return 0.72 - sum;
}

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (1 + SIZE * 4);
  raw[rowStart] = 0;
  const ny = y / (SIZE - 1);
  for (let x = 0; x < SIZE; x++) {
    const nx = x / (SIZE - 1);
    const px = rowStart + 1 + x * 4;

    // Rounded macOS squircle mask
    const dx = Math.abs(nx - 0.5) * 2;
    const dy = Math.abs(ny - 0.5) * 2;
    const corner = Math.pow(Math.pow(dx, 5) + Math.pow(dy, 5), 0.2);
    if (corner > 0.94) {
      raw[px] = 0;
      raw[px + 1] = 0;
      raw[px + 2] = 0;
      raw[px + 3] = 0;
      continue;
    }

    // Deep laboratory slate-indigo gradient background
    let r = Math.round(15 + (1 - ny) * 18 + nx * 10);
    let g = Math.round(23 + (1 - ny) * 28 + nx * 12);
    let b = Math.round(42 + (1 - ny) * 44 + nx * 24);

    // Subtle spectral grid lines
    const gx = Math.abs((nx * 8) % 1 - 0.5);
    const gy = Math.abs((ny * 8) % 1 - 0.5);
    if (gx > 0.485 || gy > 0.485) {
      r = Math.min(255, r + 14);
      g = Math.min(255, g + 18);
      b = Math.min(255, b + 28);
    }

    // Luminous IR trace + subtle under-glow
    if (nx >= 0.1 && nx <= 0.9) {
      const cy = irCurveY(nx);
      const dist = Math.abs(ny - cy);
      if (dist < 0.014) {
        r = 56;
        g = 189;
        b = 248;
      } else if (dist < 0.032) {
        const t = 1 - (dist - 0.014) / 0.018;
        r = Math.round(r * (1 - t * 0.65) + 56 * t * 0.65);
        g = Math.round(g * (1 - t * 0.65) + 189 * t * 0.65);
        b = Math.round(b * (1 - t * 0.65) + 248 * t * 0.65);
      }

      // Highlight anchor peak dot at 1715 cm^-1 peak (c = 0.44)
      const peakDist = Math.hypot(nx - 0.44, ny - irCurveY(0.44));
      if (peakDist < 0.032) {
        r = 245;
        g = 158;
        b = 11;
      }
    }

    raw[px] = r;
    raw[px + 1] = g;
    raw[px + 2] = b;
    raw[px + 3] = 255;
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  makeChunk('IHDR', ihdr),
  makeChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  makeChunk('IEND', Buffer.alloc(0)),
]);

const outDir = path.resolve('src-tauri/icons');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'app-icon.png');
fs.writeFileSync(outFile, png);
console.log(`Generated ${outFile} (${png.length} bytes)`);
