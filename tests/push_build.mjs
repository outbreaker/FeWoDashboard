import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8');
const built = await readFile(new URL('../public/push-sw.js', import.meta.url), 'utf8');
assert.equal(built, source, 'Vite build must publish the service worker at the app base path');
console.log('Built service worker output check passed.');
