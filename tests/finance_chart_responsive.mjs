import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const chart = await readFile(new URL('../src/AnalyticsChart.tsx', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
const transactions = await readFile(new URL('../src/TransactionTable.tsx', import.meta.url), 'utf8');
const loans = await readFile(new URL('../src/features/LoansView.tsx', import.meta.url), 'utf8');

assert.match(styles, /\.analytics-chart \{[^}]*width: 100%;/);
assert.match(chart, /ResizeObserver/, 'Chart measures its container so axis text keeps a fixed readable size');
assert.match(chart, /labelStride/, 'Axis labels are thinned instead of overlapping');
assert.match(styles, /\.chart-axis-text \{[^}]*fill: var\(--muted\);[^}]*font: 400 11\.5px/, 'Axis text uses a normal, fine weight in light and dark mode');
assert.match(styles, /\.analytics-chart \{[^}]*stroke: none;/, 'Chart must not inherit the global icon stroke, which smears axis text');
assert.match(styles, /\.chart-axis-text \{[^}]*stroke: none;/, 'Axis text has no stroke outline');
assert.match(styles, /\.chart-legend \{[^}]*font-size: 12px;/);
assert.doesNotMatch(styles, /\.analytics-chart \{[^}]*min-width:\s*440px/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.analytics-panel \.panel-heading \{[^}]*flex-wrap: wrap;/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.analytics-panel \.chart-head-actions \{[^}]*width: 100%;/);

assert.match(chart, /Fixkosten wie in der KPI vollständig enthalten, Buchungen bis heute/);
assert.match(chart, /Ausgaben enthalten gebuchte Ausgaben sowie geplante Kreditraten und regelmäßige Ausgaben/);
assert.match(chart, /ohne Nullmonate davor/);
assert.match(chart, /Fixkosten von Januar bis zum aktuellen Monat/);
assert.match(workspace, /expense_loans_year[\s\S]*expense_recurring_year/);

assert.match(chart, /KW \$\{week\}/, 'Weekly grouping labels calendar weeks');
assert.match(transactions, /transaction\.labels\.map/, 'Finance list shows labels so label filtering is visible');
assert.match(loans, /euroCents\(loan\.monthly_payment\)/, 'Small monthly loan payments keep cents');

console.log('Finance chart viewport scaling and mobile heading layout checks passed.');
