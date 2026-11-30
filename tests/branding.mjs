import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, html, readme, manifest, icon192, icon512] = await Promise.all([
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../README.md', import.meta.url), 'utf8'),
  readFile(new URL('../public/site.webmanifest', import.meta.url), 'utf8'),
  readFile(new URL('../public/android-chrome-192x192.png', import.meta.url)),
  readFile(new URL('../public/android-chrome-512x512.png', import.meta.url)),
]);

assert.match(app, /<small>FEWO MANAGEMENT<\/small>/);
const auth = await readFile(new URL('../src/AuthScreen.tsx', import.meta.url), 'utf8');
assert.match(auth, /<div className="auth-landscape"><span>FEWO MANAGEMENT<\/span><\/div>/);
assert.doesNotMatch(app, /GRAAL-MÜRITZ|OSTSEE/);
assert.doesNotMatch(auth, /GRAAL-MÜRITZ|OSTSEE/);
assert.match(html, /<title>Salz &amp; Kiefer · FeWo Management<\/title>/);
assert.match(html, /name="description" content="Salz &amp; Kiefer FeWo Management für Ferienwohnungen"/);
assert.match(html, /rel="icon" type="image\/svg\+xml" href="\.\/favicon\.svg"/);
assert.match(html, /rel="manifest" href="\.\/site\.webmanifest"/);
assert.equal(JSON.parse(manifest).icons[0].src, './android-chrome-192x192.png');
assert.equal(JSON.parse(manifest).icons[1].src, './android-chrome-512x512.png');
for (const [icon, size] of [[icon192, 192], [icon512, 512]]) {
  assert.equal(icon.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(icon.readUInt32BE(16), size);
  assert.equal(icon.readUInt32BE(20), size);
}
assert.match(readme, /^# Salz & Kiefer – FeWo Management$/m);
console.log('Branding checks passed.');
