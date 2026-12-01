import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

const source = await readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8');
const built = await readFile(new URL('../public/push-sw.js', import.meta.url), 'utf8');
const badge = await readFile(new URL('../static/push-badge-48.png', import.meta.url));
const builtBadge = await readFile(new URL('../public/push-badge-48.png', import.meta.url));
const badge2x = await readFile(new URL('../static/push-badge-96.png', import.meta.url));
const builtBadge2x = await readFile(new URL('../public/push-badge-96.png', import.meta.url));
assert.equal(built, source, 'Vite build must publish the service worker at the app base path');
assert.deepEqual(builtBadge, badge, 'Vite build must publish the monochrome 48px PNG badge');
assert.deepEqual(builtBadge2x, badge2x, 'Vite build must publish the monochrome 96px PNG badge');
assert.match(source, /badge: new URL\('push-badge-48\.png'/, 'Push notifications must use the monochrome PNG badge separately from the full-color icon');
for (const [image, expectedSize] of [[badge, 48], [badge2x, 96]]) {
  assert.equal(image.toString('hex', 0, 8), '89504e470d0a1a0a', 'Badge must be a PNG');
  assert.equal(image.readUInt32BE(16), expectedSize);
  assert.equal(image.readUInt32BE(20), expectedSize);
  assert.equal(image[25], 6, 'Badge PNG must use RGBA color with alpha transparency');
  const raw = inflateSync(image.subarray(41, image.length - 16));
  const bytesPerRow = expectedSize * 4;
  const alphaValues = new Set();
  for (let y = 0; y < expectedSize; y++) {
    const row = y * (bytesPerRow + 1);
    assert.equal(raw[row], 0, 'Badge PNG must use unfiltered rows for transparent silhouette pixels');
    for (let x = 0; x < expectedSize; x++) {
      const pixel = row + 1 + x * 4;
      const alpha = raw[pixel + 3];
      alphaValues.add(alpha);
      if (alpha > 0) assert.deepEqual([...raw.subarray(pixel, pixel + 3)], [255, 255, 255], 'Badge foreground must be white');
      else assert.deepEqual([...raw.subarray(pixel, pixel + 3)], [0, 0, 0], 'Fully transparent badge pixels must have no color fringe');
    }
  }
  assert.ok(alphaValues.has(0), 'Badge background must be transparent');
  assert.ok(alphaValues.has(255), 'Badge tree must have opaque white pixels');
  const centerStemPixel = (Math.floor(expectedSize * 25 / 64) * (bytesPerRow + 1))
    + 1 + Math.floor(expectedSize * 25 / 64) * 4;
  assert.equal(raw[centerStemPixel + 3], 255, 'Tree trunk center must be opaque to remain legible at its target size');
}
console.log('Built service worker output check passed.');
