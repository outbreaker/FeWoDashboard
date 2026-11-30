import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles] = await Promise.all([
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

const transactionTable = await readFile(new URL('../src/TransactionTable.tsx', import.meta.url), 'utf8');
assert.ok(transactionTable);
assert.match(transactionTable, /className="transaction-table"/);
assert.match(transactionTable, /className="transaction-category-label">\{transaction\.category\}/);
assert.match(transactionTable, /className=\{`transaction-kind \$\{transaction\.kind\}`\}[\s\S]*?<button type="button" className="transaction-open transaction-category-open"[\s\S]*?<span className="transaction-category-symbol" role="img" aria-label=\{transaction\.category\}/);
assert.match(transactionTable, /transactionCategorySymbols\[transaction\.category\] \?\? '•'/);
assert.match(transactionTable, /className="transaction-amount-column"/);
assert.match(transactionTable, /transaction\.kind === 'income' \? 'amount-income' : 'amount-expense'/);
assert.match(transactionTable, /transaction\.kind === 'income' \? '\+' : '−'/);
assert.match(transactionTable, /className="transaction-property-column" title=\{transaction\.property_name\}>\{transaction\.property_name\}/);
assert.match(transactionTable, /className="transaction-date-column">\{new Intl\.DateTimeFormat/);
assert.match(transactionTable, /\{transaction\.description && <small>\{transaction\.description\}<\/small>\}/);
assert.match(transactionTable, /\{transaction\.description && <tr className="transaction-description-row" onClick=\{\(\) => onOpen\(transaction\)\}><td colSpan=\{3\}><button type="button" className="transaction-open transaction-mobile-description"[\s\S]*?\{transaction\.description\}<\/button><\/td><td \/>.*<\/tr>\}/);
assert.match(transactionTable, /\{showActions && <td className="transaction-actions-column" \/>\}/);
assert.doesNotMatch(transactionTable, /transaction\.description \|\|/);
assert.match(app, /<dt>Kategorie<\/dt><dd>\{detailTransaction\.category\}<\/dd>/);
assert.match(app, /transaction-detail-actions[\s\S]*?Bearbeiten[\s\S]*?Löschen/);
assert.match(app, /<LabelInput initialLabels=\{editingTransaction\?\.labels \?\? \[\]\} suggestions=\{availableLabels\}/);
assert.match(app, /aria-label="Label filtern"/);
assert.match(app, /finance-actions"><select className="finance-label-filter"[\s\S]*?CSV[\s\S]*?XLSX/);
assert.doesNotMatch(app, />Label filtern<select/);
const labelInput = await readFile(new URL('../src/LabelInput.tsx', import.meta.url), 'utf8');
assert.match(labelInput, /startsWith\(draft\.toLocaleLowerCase/);
assert.match(labelInput, /aria-label=\{`Label \$\{label\} entfernen`\}/);
assert.match(labelInput, /event\.key === 'Enter'/);
assert.match(labelInput, /event\.key === ' '/);
assert.match(labelInput, /value\.split\(\/\\s\+\/u\)/);
assert.match(labelInput, /onCompositionEnd=/);
assert.match(styles, /\.label-editor-control:focus-within \{ border-color: #808080; \}/);
assert.match(styles, /\.modal-form \.label-editor-control input:focus-visible \{ outline: none; \}/);
assert.match(styles, /\.label-suggestions \{[^}]*box-shadow:/);
assert.match(styles, /\.label-suggestions \{[^}]*background: var\(--label-suggestions\)/);
assert.match(styles, /\.dark \{[^}]*--label-suggestions:/);
assert.match(styles, /\.label-suggestions li \{[^}]*font-size: 13px/);
assert.match(styles, /\.label-suggestions li:hover, \.label-suggestions li\[aria-selected="true"\] \{[^}]*font-weight: 700/);
assert.match(app, /labels: form\.getAll\('labels'\)/);
assert.doesNotMatch(app, /LabelTotalsTable|JAHRESSUMMEN NACH LABEL/);
assert.match(app, /selectedLabelTotals\.find\(\(row\) => row\.year === Number\(selectedYear\)\)/);
assert.match(app, /className="finance-totals"[\s\S]*?selectedLabelYear\?\.income \?\? 0 : totals\.income_year[\s\S]*?selectedLabelYear\?\.expense \?\? 0 : totals\.expense_year[\s\S]*?selectedLabel && <span><small>Summe gesamt \(alle Jahre\)<\/small>/);
assert.match(styles, /\.finance-label-filter:focus-visible \{ outline: 2px solid #808080;/);
assert.match(app, /selectedLabel && !labelTotals\.some/);

assert.match(styles, /\.transaction-category-symbol \{[^}]*display: grid;[^}]*flex: 0 0 18px/);
assert.match(styles, /\.amount-income \{ color: #4f805d !important; \}/);
assert.match(styles, /\.amount-expense \{ color: #a73535 !important; \}/);
assert.match(styles, /\.dark \.amount-expense \{ color: #ff9999 !important; \}/);
assert.match(styles, /\.transaction-description-row \{ display: none; \}/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.transaction-table \{ table-layout: fixed; \}/);
assert.match(styles, /\.transaction-table \.transaction-actions-column \{ display: none; \}/);
assert.match(styles, /\.transaction-table \.transaction-description-row \{ display: table-row; cursor: pointer; \}/);
assert.match(styles, /\.transaction-mobile-description \{[^}]*padding-left: 44px;[^}]*text-overflow: ellipsis; white-space: nowrap;/);
assert.match(styles, /\.transaction-copy small \{ display: none; \}/);
assert.doesNotMatch(styles, /\.transaction-table \.transaction-kind\s*\{\s*display:\s*none/);
assert.doesNotMatch(styles, /\.transaction-table \.transaction-(?:property|date)-column[^{}]*\{[^}]*display:\s*none/);
assert.match(styles, /\.transaction-table \.transaction-property-column \{[^}]*text-overflow: ellipsis/);
assert.match(styles, /\.transaction-document \{[^}]*width: 16px; height: 16px; flex: 0 0 16px/);
assert.match(styles, /\.transaction-document svg \{[^}]*width: 100%; height: 100%/);
assert.match(styles, /\.transaction-category-label \{ display: none; \}/);
assert.match(styles, /\.transaction-category-symbol \{ width: 14px; height: 18px; flex-basis: 14px; font-size: 12px;/);

console.log('Mobile finance table symbols, visible amounts and popup actions checks passed.');
