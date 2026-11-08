import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles] = await Promise.all([
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

const mainNavigation = app.match(/<nav className="main-nav"[\s\S]*?<\/nav>/)?.[0];
assert.ok(mainNavigation);

const labels = [...mainNavigation.matchAll(/<Icon name="[^"]+" \/> ([^<]+)/g)]
  .map(([, label]) => label.replace(/&amp;/g, '&').trim());
assert.deepEqual(labels, ['Überblick', 'Einnahmen & Ausgaben', 'Buchungen', 'Dokumente', 'Kredite', 'Steuerübersicht']);

assert.match(app, /<button className="text-button" onClick=\{\(\) => setView\('properties'\)\}>Alle ansehen/);
assert.match(styles, /\.main-nav \{[^}]*overflow-x: auto/);
assert.match(styles, /@media \(max-width: 468px\) \{\s*\.sidebar::after \{[^}]*content: '›'/);

console.log('Navigation order and mobile overflow cue checks passed.');
