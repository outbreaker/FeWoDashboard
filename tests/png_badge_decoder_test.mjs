import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { crc32, decodePng } from './png_badge_decoder.mjs';

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
function chunk(type, data) {
  const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}
function paeth(a, b, c) {
  const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}
function fixture({ color = 6, interlace = 0, filter = 0, invalidFilter = false, compressedData, transparentKey = false } = {}) {
  const width = 11, height = 11, channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  const pixels = Buffer.alloc(width * height * channels), expectedRgb = [], expectedAlpha = [];
  for (let i = 0; i < width * height; i++) {
    const value = (i * 37 + 13) % 256, alpha = (i * 17 + 3) % 256;
    const samples = { 0: [value], 2: [value, 255 - value, 42], 3: [i % 2],
      4: [value, alpha], 6: [value, 255 - value, 42, alpha] }[color];
    pixels.set(samples, i * channels);
    expectedRgb.push(...(color === 3 ? (i % 2 ? [255, 255, 255] : [0, 0, 0])
      : color === 0 || color === 4 ? [value, value, value] : samples.slice(0, 3)));
    expectedAlpha.push(color === 3 ? (i % 2 ? 255 : 0)
      : color === 4 || color === 6 ? alpha : transparentKey && value === 13 ? 0 : 255);
  }
  const raw = [];
  for (const [x0, y0, dx, dy] of interlace ? passes : [[0, 0, 1, 1]]) {
    let previous;
    for (let y = y0; y < height; y += dy) {
      const row = [];
      for (let x = x0; x < width; x += dx) row.push(...pixels.subarray((y * width + x) * channels, (y * width + x + 1) * channels));
      if (!row.length) continue;
      raw.push(invalidFilter ? 5 : filter);
      for (let i = 0; i < row.length; i++) {
        const left = i >= channels ? row[i - channels] : 0;
        const above = previous ? previous[i] : 0;
        const upperLeft = previous && i >= channels ? previous[i - channels] : 0;
        const predictor = [0, left, above, Math.floor((left + above) / 2), paeth(left, above, upperLeft)][filter];
        raw.push((row[i] - predictor + 256) % 256);
      }
      previous = row;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = color; ihdr[12] = interlace;
  const compressed = compressedData ?? deflateSync(Buffer.from(raw)), split = Math.floor(compressed.length / 2);
  const palette = color === 3 ? [chunk('PLTE', Buffer.from([0, 0, 0, 255, 255, 255])),
    chunk('tRNS', Buffer.from([0, 255]))] : [];
  if (transparentKey && color === 0) palette.push(chunk('tRNS', Buffer.from([0, 13])));
  if (transparentKey && color === 2) palette.push(chunk('tRNS', Buffer.from([0, 13, 0, 242, 0, 42])));
  const png = Buffer.concat([signature, chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Comment\0fixture')),
    ...palette, chunk('IDAT', compressed.subarray(0, split)), chunk('IDAT', compressed.subarray(split)),
    chunk('IEND', Buffer.alloc(0))]);
  return { png, expectedRgb: Buffer.from(expectedRgb), expectedAlpha: Buffer.from(expectedAlpha) };
}

for (const interlace of [0, 1]) {
  for (const filter of [0, 1, 2, 3, 4]) {
    for (const color of [0, 2, 3, 4, 6]) {
      const { png, expectedRgb, expectedAlpha } = fixture({ color, interlace, filter });
      const decoded = await decodePng(png);
      assert.deepEqual(decoded.rgb, expectedRgb, `RGB: color ${color}, interlace ${interlace}, filter ${filter}`);
      assert.deepEqual(decoded.alpha, expectedAlpha, `alpha: color ${color}, interlace ${interlace}, filter ${filter}`);
    }
  }
}
for (const color of [0, 2]) {
  const { png, expectedRgb, expectedAlpha } = fixture({ color, transparentKey: true });
  const decoded = await decodePng(png);
  assert.deepEqual(decoded.rgb, expectedRgb);
  assert.deepEqual(decoded.alpha, expectedAlpha);
}
const sample = fixture().png;
await assert.rejects(decodePng(sample.subarray(0, -1)), /Truncated PNG chunk/);
const badCrc = Buffer.from(sample); badCrc[29] ^= 1;
await assert.rejects(decodePng(badCrc), /CRC/);
await assert.rejects(decodePng(fixture({ invalidFilter: true }).png), /scanline filter/);
const badSignature = Buffer.from(sample); badSignature[0] = 0;
await assert.rejects(decodePng(badSignature), /signature/);
const missingIdat = Buffer.concat([signature, sample.subarray(8, 33), chunk('IEND', Buffer.alloc(0))]);
await assert.rejects(decodePng(missingIdat), /IEND/);
await assert.rejects(decodePng(fixture({ compressedData: Buffer.from([1, 2, 3]) }).png), /compressed data/);
await assert.rejects(decodePng(fixture({ compressedData: deflateSync(Buffer.alloc(10)) }).png), /scanline length/);
const nonConsecutive = Buffer.concat([signature, sample.subarray(8, 33), chunk('IDAT', Buffer.alloc(0)),
  chunk('tEXt', Buffer.from('a\0b')), chunk('IDAT', Buffer.alloc(0)), chunk('IEND', Buffer.alloc(0))]);
await assert.rejects(decodePng(nonConsecutive), /consecutive/);
const unknownCritical = Buffer.concat([signature, sample.subarray(8, 33), chunk('ABCD', Buffer.alloc(0)),
  sample.subarray(33)]);
await assert.rejects(decodePng(unknownCritical), /Unsupported critical/);
