import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

assert.match(styles, /\.analytics-chart \{[^}]*width: 100%;[^}]*aspect-ratio: 760 \/ 235;/);
assert.doesNotMatch(styles, /\.analytics-chart \{[^}]*min-width:\s*440px/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.analytics-panel \.panel-heading \{[^}]*flex-wrap: wrap;/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.analytics-panel \.chart-head-actions \{[^}]*width: 100%;/);

console.log('Finance chart viewport scaling and mobile heading layout checks passed.');
