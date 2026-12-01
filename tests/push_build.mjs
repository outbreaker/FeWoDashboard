import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8');
const built = await readFile(new URL('../public/push-sw.js', import.meta.url), 'utf8');
const badge = await readFile(new URL('../static/push-badge.svg', import.meta.url), 'utf8');
const builtBadge = await readFile(new URL('../public/push-badge.svg', import.meta.url), 'utf8');
assert.equal(built, source, 'Vite build must publish the service worker at the app base path');
assert.equal(builtBadge, badge, 'Vite build must publish the monochrome push badge');
assert.match(source, /badge: new URL\('push-badge\.svg'/, 'Push notifications must use the monochrome badge separately from the full-color icon');
assert.match(badge, /width="24" height="24"/);
assert.match(badge, /stroke="#fff"/);
assert.match(badge, /M 12 2 L 12 22 M 12 2 L 5 10 H 9 L 3 16 H 21 L 15 10 H 19 Z/);
assert.doesNotMatch(badge, /<rect|fill="#fff"/, 'The badge must remain a transparent line-art mark, not a solid block');
console.log('Built service worker output check passed.');
