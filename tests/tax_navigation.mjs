import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [features, app, travel, styles] = await Promise.all([
  readFile(new URL('../src/FeatureViews.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);
const nav = features.match(/<nav className="tax-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0];
assert.ok(nav, 'tax navigation is rendered');
const pageConfig = features.match(/const pages = \[([\s\S]*?)\] as const;/)?.[1] ?? '';
const labels = [...pageConfig.matchAll(/\['[^']+', '([^']+)'\]/g)].map(([, label]) => label);
assert.deepEqual(labels, ['Übersicht', 'Prognose', 'Auswertung', 'Steuergruppen & Einzelposten', 'Belegung', 'Fahrten', 'AfA', 'Kredite', 'Grundsteuer', 'Mandant & Steuerberater']);
assert.match(nav, /aria-current=\{page === id \? 'page' : undefined\}/);
assert.match(nav, /type="button"/);
for (const format of ['PDF', 'Excel', 'CSV']) assert.match(features, new RegExp(`${format} exportieren`));
assert.match(features, /aria-label="Steuerjahr"/);
assert.match(features, /page === 'overview' && <section className="metric-grid tax-metrics"/);
assert.doesNotMatch(features.match(/page === 'overview'[\s\S]*?\n    \{page === 'summary'/)?.[0] ?? '', /Unverbindliche Steuerprognose|Fälligkeiten &amp; Zahlungen|AfA-Übersicht/);
assert.match(features, /useState<TaxPage>\('overview'\)/);
assert.match(features, /page === 'overview' && <section className="metric-grid tax-metrics"/);
for (const metric of ['data.income', 'data.deductible_expenses', 'data.afa_total', 'data.taxable_result_after_afa']) assert.ok(features.includes(`taxMoney(${metric})`));
for (const page of ['summary', 'groups', 'occupancy', 'travel', 'afa', 'loans', 'property-tax', 'profile']) assert.ok(features.includes(`page === '${page}'`), `${page} has content`);
assert.match(features, /<div hidden=\{page !== 'forecast'\}>[\s\S]*?<TaxForecast key=\{`\$\{tenantId\}:\$\{yearInput\}:\$\{selectedProperty\}`\}/);
assert.match(features, /<div hidden=\{page !== 'travel'\}>\{travelVisited && validYear && <TravelPanel dataRevision=\{dataRevision\}/);
assert.match(features, /return <TaxView key=\{tenantId\}/);
assert.match(app, /view === 'trip' && tripReturnView === 'tax'\)\) && <div hidden=\{view !== 'tax'\}>/);
assert.match(app, /setView\(tripReturnView\)/);
assert.match(app, /className="page-content" key=\{selectedTenant \?\? 'none'\}/);
assert.match(app, /if \(tripReturnView === 'tax'\) setTaxTripReturnRevision\(\(revision\) => revision \+ 1\)/);
assert.match(app, /taxTripReturnRevision=\{taxTripReturnRevision\}/);
assert.match(features, /returnRevision=\{taxTripReturnRevision\}/);
assert.match(travel, /useLayoutEffect\(\(\) => \{\s*let active = true;\s*setPage\(0\); setTrips\(\[\]\);[\s\S]*?\[onError, propertyId, revision, year, dataRevision, returnRevision\]/);
assert.match(styles, /\.tax-nav \{[^}]*overflow-x: auto/);
assert.match(styles, /\.tax-nav button:focus-visible/);
console.log('Tax navigation source and state wiring checks passed.');
