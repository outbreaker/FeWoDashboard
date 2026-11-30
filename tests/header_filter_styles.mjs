import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const tenantSelector = styles.match(/\.tenant-selector select \{([^}]*)\}/)?.[1];
const headerFilters = styles.match(/\.header-filters select \{([^}]*)\}/)?.[1];

assert.ok(tenantSelector, 'tenant selector styles exist');
assert.ok(headerFilters, 'header filter styles exist');
assert.match(tenantSelector, /border:\s*1px solid var\(--line\)/);
assert.match(headerFilters, /border:\s*1px solid var\(--line\)/);

console.log('Header filter borders match the tenant selector.');
