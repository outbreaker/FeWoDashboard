import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles] = await Promise.all([
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

const mainNavigation = app.match(/<nav className="main-nav"[\s\S]*?<\/nav>/)?.[0];
assert.ok(mainNavigation);
assert.doesNotMatch(mainNavigation, /Mandanten &amp; Mitglieder|Nutzerverwaltung|Einstellungen/);
assert.match(app, /aria-label="Konto und Einstellungen öffnen" aria-expanded=\{accountMenuOpen\}/);
assert.match(app, /aria-label="Konto"/);
assert.match(app, /Mandanten &amp; Mitglieder/);
assert.match(app, /user\.role === 'admin' && <button type="button" onClick=\{\(\) => \{ setView\('admin'\)/);
assert.match(app, /Abmelden/);
assert.match(app, /document\.addEventListener\('pointerdown', closeOnOutsideClick\)/);
assert.match(app, /document\.addEventListener\('keydown', closeOnEscape\)/);
assert.match(styles, /\.account-menu-panel \{ position: absolute/);
assert.match(styles, /\.account-menu-panel \{ background: var\(--surface\); \}/);
console.log('Account menu checks passed.');
