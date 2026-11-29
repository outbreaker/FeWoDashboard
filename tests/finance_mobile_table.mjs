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
assert.match(transactionTable, /className="transaction-category-symbol" role="img" aria-label=\{transaction\.category\}/);
assert.match(transactionTable, /transactionCategorySymbols\[transaction\.category\] \?\? '•'/);
assert.match(transactionTable, /className="transaction-amount-column"/);
assert.match(app, /<dt>Kategorie<\/dt><dd>\{detailTransaction\.category\}<\/dd>/);
assert.match(app, /transaction-detail-actions[\s\S]*?Bearbeiten[\s\S]*?Löschen/);

assert.match(styles, /\.transaction-category-symbol \{ display: none; \}/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.transaction-table \{ table-layout: fixed; \}/);
assert.match(styles, /\.transaction-table \.transaction-property-column, \.transaction-table \.transaction-date-column, \.transaction-table \.transaction-actions-column \{ display: none; \}/);
assert.match(styles, /\.transaction-category-label \{ display: none; \}/);
assert.match(styles, /\.transaction-category-symbol \{ display: block;/);

console.log('Mobile finance table symbols, visible amounts and popup actions checks passed.');
