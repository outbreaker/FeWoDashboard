import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodePng } from './png_badge_decoder.mjs';
import './png_badge_decoder_test.mjs';

const source = await readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8');
const built = await readFile(new URL('../public/push-sw.js', import.meta.url), 'utf8');
const badge = await readFile(new URL('../static/push-badge-48.png', import.meta.url));
const builtBadge = await readFile(new URL('../public/push-badge-48.png', import.meta.url));
const badge2x = await readFile(new URL('../static/push-badge-96.png', import.meta.url));
const builtBadge2x = await readFile(new URL('../public/push-badge-96.png', import.meta.url));
const treeBadge = await readFile(new URL('../static/push-badge-tree-v2.png', import.meta.url));
const builtTreeBadge = await readFile(new URL('../public/push-badge-tree-v2.png', import.meta.url));
assert.equal(built, source, 'Vite build must publish the service worker at the app base path');
assert.deepEqual(builtBadge, badge, 'Vite build must publish the monochrome 48px PNG badge');
assert.deepEqual(builtBadge2x, badge2x, 'Vite build must publish the monochrome 96px PNG badge');
assert.deepEqual(builtTreeBadge, treeBadge, 'Vite build must publish the new tree badge');
assert.match(source, /badge: new URL\('push-badge-tree-v2\.png'/, 'Push notifications must use the new monochrome PNG badge');
for (const [image, expectedSize] of [[badge, 48], [badge2x, 96], [treeBadge, 96]]) {
  const { width, height, rgb, alpha } = await decodePng(image);
  assert.equal(width, expectedSize);
  assert.equal(height, expectedSize);
  const alphaValues = new Set();
  let opaqueCount = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < expectedSize; y++) {
    for (let x = 0; x < expectedSize; x++) {
      const pixel = y * width + x;
      const opacity = alpha[pixel];
      alphaValues.add(opacity);
      if (opacity > 0) {
        assert.deepEqual([...rgb.subarray(pixel * 3, pixel * 3 + 3)], [255, 255, 255], 'Badge foreground must be white');
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      if (opacity === 255) opaqueCount++;
    }
  }
  assert.ok(alphaValues.has(0), 'Badge background must be transparent');
  assert.ok(opaqueCount >= width * height / 100, 'Badge must have a substantial opaque white foreground');
  assert.ok(maxX - minX + 1 >= width / 4 && maxY - minY + 1 >= height / 4, 'Badge silhouette must span a meaningful area');
  if (image === treeBadge) {
    assert.ok(minX >= 4 && minY >= 4 && maxX < width - 4 && maxY < height - 4, 'Tree badge must have a transparent margin');
    assert.ok(opaqueCount >= width * height / 10 && opaqueCount < width * height * 2 / 3, 'Tree badge must be a clear silhouette, not a filled square');
  }
}
console.log('Built service worker output check passed.');
