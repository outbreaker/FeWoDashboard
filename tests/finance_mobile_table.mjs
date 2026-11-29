import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles] = await Promise.all([
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

const transactionTable = app.match(/function TransactionTable\([\s\S]*?(?=\nfunction Modal)/)?.[0];
assert.ok(transactionTable);
assert.match(transactionTable, /className="transaction-table"/);
assert.match(transactionTable, /className="transaction-category-label">\{transaction\.category\}/);
assert.match(transactionTable, /className=\{`transaction-kind \$\{transaction\.kind\}`\}[\s\S]*?<span className="transaction-category-symbol" role="img" aria-label=\{transaction\.category\}/);
assert.match(transactionTable, /transactionCategorySymbols\[transaction\.category\] \?\? '•'/);
assert.match(transactionTable, /className="transaction-amount-column"/);
assert.match(transactionTable, /className="transaction-property-column" title=\{transaction\.property_name\}>\{transaction\.property_name\}/);
assert.match(transactionTable, /className="transaction-date-column">\{new Intl\.DateTimeFormat/);
assert.match(transactionTable, /\{transaction\.description && <small>\{transaction\.description\}<\/small>\}/);
assert.doesNotMatch(transactionTable, /transaction\.description \|\|/);
assert.match(app, /<dt>Kategorie<\/dt><dd>\{detailTransaction\.category\}<\/dd>/);
assert.match(app, /transaction-detail-actions[\s\S]*?Bearbeiten[\s\S]*?Löschen/);

assert.match(styles, /\.transaction-category-symbol \{[^}]*display: grid;[^}]*flex: 0 0 18px/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.transaction-table \{ table-layout: fixed; \}/);
assert.match(styles, /\.transaction-table \.transaction-actions-column \{ display: none; \}/);
assert.doesNotMatch(styles, /\.transaction-table \.transaction-kind\s*\{\s*display:\s*none/);
assert.doesNotMatch(styles, /\.transaction-table \.transaction-(?:property|date)-column[^{}]*\{[^}]*display:\s*none/);
assert.match(styles, /\.transaction-table \.transaction-property-column \{[^}]*text-overflow: ellipsis/);
assert.match(styles, /\.transaction-document \{[^}]*width: 16px; height: 16px; flex: 0 0 16px/);
assert.match(styles, /\.transaction-document svg \{[^}]*width: 100%; height: 100%/);
assert.match(styles, /\.transaction-category-label \{ display: none; \}/);
assert.match(styles, /\.transaction-category-symbol \{ width: 14px; height: 18px; flex-basis: 14px; font-size: 12px;/);

console.log('Mobile finance table symbols, visible amounts and popup actions checks passed.');
