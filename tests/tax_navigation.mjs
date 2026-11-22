import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
let html;
try {
  const { default: FeatureViews } = await server.ssrLoadModule('/src/FeatureViews.tsx');
  html = renderToStaticMarkup(createElement(FeatureViews, {
    tenantId: 1, view: 'tax', properties: [], selectedProperty: 'all', selectedMonth: '1', selectedYear: '2026',
    bookingAction: null, onBookingActionHandled() {}, onPeriodChange() {}, dataRevision: 0,
    onError() {}, onRefresh() {}, onOpenTrip() {},
  }));
} finally {
  await server.close();
}

const nav = html.match(/<nav class="tax-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0];
assert.ok(nav, 'tax navigation is rendered');
const labels = [...nav.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text.replace(/&amp;/g, '&'));
assert.deepEqual(labels, ['Übersicht', 'Prognose', 'Auswertung', 'Steuergruppen & Einzelposten', 'Belegung', 'Fahrten', 'AfA', 'Kredite', 'Grundsteuer', 'Mandant & Steuerberater']);
assert.equal((nav.match(/aria-current="page"/g) ?? []).length, 1);
assert.match(nav, /<button[^>]*type="button"[^>]*aria-current="page"[^>]*>Übersicht<\/button>/);
for (const format of ['PDF', 'Excel', 'CSV']) assert.match(html, new RegExp(`${format} exportieren`));
assert.match(html, /aria-label="Steuerjahr"/);
assert.doesNotMatch(html, /Unverbindliche Steuerprognose|Fälligkeiten &amp; Zahlungen|AfA-Übersicht/);

const [features, app, travel, styles] = await Promise.all([
  readFile(new URL('../src/FeatureViews.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);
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
console.log('Tax navigation SSR and state wiring checks passed.');
