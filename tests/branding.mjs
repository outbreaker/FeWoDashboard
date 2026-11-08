import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, html, readme] = await Promise.all([
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../README.md', import.meta.url), 'utf8'),
]);

assert.match(app, /<small>FEWO MANAGEMENT<\/small>/);
assert.match(app, /<div className="auth-landscape"><span>FEWO MANAGEMENT<\/span><\/div>/);
assert.doesNotMatch(app, /GRAAL-MÜRITZ|OSTSEE/);
assert.match(html, /<title>Salz &amp; Kiefer · FeWo Management<\/title>/);
assert.match(html, /name="description" content="Salz &amp; Kiefer FeWo Management für Ferienwohnungen"/);
assert.match(readme, /^# Salz & Kiefer – FeWo Management$/m);
console.log('Branding checks passed.');
