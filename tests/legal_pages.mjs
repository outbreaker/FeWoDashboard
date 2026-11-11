import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [legal, entry, app] = await Promise.all([
  readFile(new URL('../src/LegalPages.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/main.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
]);

assert.match(legal, /page === 'impressum' \|\| page === 'datenschutz'/);
assert.match(legal, /Angaben gemäß § 5 DDG/);
assert.match(legal, /Datenschutzerklärung/);
assert.match(legal, /Vertrag zur Auftragsverarbeitung/);
assert.match(legal, /Google Gemini API/);
assert.match(legal, /OpenRouteService/);
assert.match(legal, /dashboard@salz-und-kiefer\.de/);
assert.match(legal, /https:\/\/www\.1blu\.de\/unternehmen\/unternehmensgeschichte\//);
assert.match(legal, /Erstellt von: Christian Lange/);
assert.match(legal, /Benutzerkonten bleiben dabei bestehen/);
assert.match(legal, /Vor Veröffentlichung ergänzen/);
assert.match(legal, /outbreaker\.org in dieser Umgebung nicht abrufbar/);
assert.match(entry, /legalPageForPath\(window\.location\.pathname\)/);
assert.match(app, /<LegalLinks \/>/);

console.log('Public legal pages and navigation checks passed.');
