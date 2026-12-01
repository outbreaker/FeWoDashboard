import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function decodePng(data) {
  assert.ok(data.subarray(0, 8).equals(signature), 'Invalid PNG signature');
  let offset = 8, header, palette, transparency, seenIdat = false, endedIdat = false, ended = false;
  const idats = [];
  while (offset < data.length) {
    assert.ok(offset + 12 <= data.length, 'Truncated PNG chunk');
    const length = data.readUInt32BE(offset);
    assert.ok(length <= data.length - offset - 12, 'Truncated PNG chunk data');
    const type = data.toString('ascii', offset + 4, offset + 8);
    assert.match(type, /^[A-Za-z]{4}$/, 'Invalid PNG chunk type');
    const body = data.subarray(offset + 8, offset + 8 + length);
    assert.equal(crc32(data.subarray(offset + 4, offset + 8 + length)), data.readUInt32BE(offset + 8 + length), `Invalid ${type} CRC`);
    if (!header) {
      assert.equal(type, 'IHDR', 'IHDR must be the first PNG chunk');
      assert.equal(length, 13, 'Invalid IHDR length');
      const width = body.readUInt32BE(0), height = body.readUInt32BE(4);
      const depth = body[8], color = body[9], interlace = body[12];
      assert.ok(width > 0 && height > 0 && width <= 1024 && height <= 1024, 'Invalid PNG dimensions');
      assert.equal(depth, 8, 'Only 8-bit PNG badges are supported');
      assert.ok([0, 2, 3, 4, 6].includes(color), 'Unsupported PNG color type');
      assert.ok(body[10] === 0 && body[11] === 0 && interlace <= 1, 'Unsupported PNG encoding');
      header = { width, height, color, interlace };
    } else if (type === 'IHDR') {
      assert.fail('Duplicate IHDR');
    } else if (type === 'IDAT') {
      assert.ok(!endedIdat, 'PNG IDAT chunks must be consecutive');
      seenIdat = true;
      idats.push(body);
    } else {
      if (seenIdat) endedIdat = true;
      assert.ok(type === 'PLTE' || type === 'IEND' || (type.charCodeAt(0) & 32), `Unsupported critical PNG chunk ${type}`);
      if (type === 'PLTE') {
        assert.ok(!seenIdat && !palette && length > 0 && length <= 768 && length % 3 === 0, 'Invalid PNG palette');
        palette = body;
      }
      if (type === 'tRNS') {
        assert.ok(!seenIdat && !transparency, 'Invalid PNG transparency chunk');
        transparency = body;
      }
      if (type === 'IEND') {
        assert.ok(seenIdat && length === 0, 'Invalid PNG IEND');
        ended = true;
      }
    }
    offset += length + 12;
    if (ended) break;
  }
  assert.ok(ended && offset === data.length, 'PNG must end with IEND');
  if (header.color === 3) assert.ok(palette, 'Indexed PNG requires a palette');
  if (transparency) {
    assert.ok((header.color === 0 && transparency.length === 2)
      || (header.color === 2 && transparency.length === 6)
      || (header.color === 3 && palette && transparency.length <= palette.length / 3), 'Invalid PNG transparency');
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.color];
  const layouts = header.interlace ? passes : [[0, 0, 1, 1]];
  const rows = [];
  for (const [x, y, dx, dy] of layouts) {
    const width = Math.max(0, Math.ceil((header.width - x) / dx));
    const height = Math.max(0, Math.ceil((header.height - y) / dy));
    if (width && height) for (let row = 0; row < height; row++) rows.push(width * channels);
  }
  const expectedLength = rows.reduce((sum, length) => sum + length + 1, 0);
  let raw;
  try {
    raw = inflateSync(Buffer.concat(idats), { maxOutputLength: expectedLength + 1 });
  } catch (error) {
    throw new Error(`Invalid PNG compressed data: ${error.message}`);
  }
  assert.equal(raw.length, expectedLength, 'Invalid PNG scanline length');
  const rgb = Buffer.alloc(header.width * header.height * 3);
  const alpha = Buffer.alloc(header.width * header.height, 255);
  let position = 0;
  for (const [x0, y0, dx, dy] of layouts) {
    const passWidth = Math.max(0, Math.ceil((header.width - x0) / dx));
    if (!passWidth) continue;
    let previous = Buffer.alloc(passWidth * channels);
    for (let y = y0; y < header.height; y += dy) {
      const filter = raw[position++];
      assert.ok(filter <= 4, 'Invalid PNG scanline filter');
      const row = Buffer.alloc(passWidth * channels);
      for (let i = 0; i < row.length; i++) {
        const left = i >= channels ? row[i - channels] : 0;
        const above = previous[i], upperLeft = i >= channels ? previous[i - channels] : 0;
        const p = left + above - upperLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - upperLeft);
        const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? above : upperLeft;
        row[i] = (raw[position++] + [0, left, above, Math.floor((left + above) / 2), paeth][filter]) & 255;
      }
      for (let px = 0; px < passWidth; px++) {
        const sample = px * channels, pixel = y * header.width + x0 + px * dx;
        if (header.color === 3) {
          const index = row[sample];
          assert.ok(index * 3 + 2 < palette.length, 'PNG palette index out of range');
          palette.copy(rgb, pixel * 3, index * 3, index * 3 + 3);
          if (transparency && index < transparency.length) alpha[pixel] = transparency[index];
        } else if (header.color === 0 || header.color === 4) {
          rgb.fill(row[sample], pixel * 3, pixel * 3 + 3);
          if (header.color === 4) alpha[pixel] = row[sample + 1];
          else if (transparency && transparency.readUInt16BE() === row[sample]) alpha[pixel] = 0;
        } else {
          row.copy(rgb, pixel * 3, sample, sample + 3);
          if (header.color === 6) alpha[pixel] = row[sample + 3];
          else if (transparency && [0, 1, 2].every(i => transparency.readUInt16BE(i * 2) === row[sample + i])) alpha[pixel] = 0;
        }
      }
      previous = row;
    }
  }
  return { ...header, rgb, alpha };
}
