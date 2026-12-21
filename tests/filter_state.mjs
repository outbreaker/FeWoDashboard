import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { currentPeriod, preferredPropertyId, filterStorageKey, nextPeriod, parseFilterParams, sanitizeFilter } from '../src/filterState.js';

assert.equal(parseFilterParams('?view=bookings&tenant_id=1'), null, 'no filter params -> stored/default wins');
assert.deepEqual(parseFilterParams('?property=3&month=1&year=2027&label=Bo-Test'),
  { property: '3', month: '1', year: '2027', label: 'Bo-Test' });
assert.deepEqual(parseFilterParams('?month=13&year=1999&property=-2'),
  { property: 'all', month: null, year: null, label: '' }, 'invalid values are dropped');
assert.equal(sanitizeFilter('nope'), null);
assert.equal(filterStorageKey(7), 'fewo-filters-7', 'storage is tenant-scoped');
assert.deepEqual(currentPeriod(new Date(2026, 11, 19)), { month: '12', year: '2026' });
assert.deepEqual(nextPeriod(new Date(2026, 11, 19)), { month: '1', year: '2027' }, 'next month rolls the year');

const workspace = await readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
assert.match(workspace, /parseFilterParams\(window\.location\.search\)/, 'URL filter wins on load');
assert.match(workspace, /loadStoredFilter\(tenantId\)/, 'stored filter per tenant');
assert.match(workspace, /storeFilter\(selectedTenant/, 'filter persisted');
assert.match(workspace, /Aktueller Monat/);
assert.match(workspace, /Nächster Monat/);
assert.match(workspace, /Filter zurücksetzen/);
assert.match(workspace, /active-filter-bar/, 'active filter visible');

assert.match(workspace, /if \(selectedLabel && !transactionData\.label_totals\.some/, 'label only dropped against freshly loaded totals (reload keeps label)');
assert.doesNotMatch(workspace, /if \(selectedLabel && !labelTotals\.some/, 'no label drop against initially empty totals');

// Copilot-Review #212: Popstate ohne Filter-Parameter setzt den Standard,
// statt die neuere Auswahl stehen zu lassen.
assert.match(workspace, /setSelectedProperty\(filter\?\.property \?\? 'all'\)/, 'popstate without params resets property');
assert.match(workspace, /setSelectedMonth\(filter\?\.month \?\? period\.month\)/, 'popstate without params resets month');
assert.match(workspace, /setSelectedLabel\(filter\?\.label \?\? ''\)/, 'popstate without params resets label');

// Copilot-Review #212: Wohnung wird vor den gefilterten Requests validiert,
// damit eine gelöschte persistierte Wohnung auf „Alle“ zurückfällt statt
// /transactions und /dashboard fehlschlagen zu lassen.
const propertiesFetch = workspace.indexOf("api<{ properties: Property[] }>('/properties')");
const transactionsFetch = workspace.indexOf('`/transactions${filterQuery}`');
assert.ok(propertiesFetch !== -1 && transactionsFetch !== -1 && propertiesFetch < transactionsFetch, 'properties validated before filtered requests');
assert.match(workspace, /const effectiveProperty = propertyKnown \? selectedProperty : 'all'/, 'unknown property falls back to all for this load');
assert.match(workspace, /if \(effectiveProperty !== 'all'\) filters\.set\('property_id', effectiveProperty\)/, 'filtered requests use the validated property');

const tax = await readFile(new URL('../src/features/TaxView.tsx', import.meta.url), 'utf8');
assert.match(tax, /useEffect\(\(\) => \{ setYearInput\(selectedYear\); \}, \[selectedYear\]\)/, 'tax year syncs from global filter');
assert.match(tax, /onPeriodChange\(selectedMonth, event\.target\.value\)/, 'tax year syncs back');

const documents = await readFile(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8');
assert.match(documents, /useEffect\(\(\) => \{ setPropertyId\(selectedProperty === 'all' \? '' : selectedProperty\); \}, \[selectedProperty\]\)/, 'upload property syncs');

const bookings = await readFile(new URL('../src/features/BookingsView.tsx', import.meta.url), 'utf8');
assert.match(bookings, /sort\(\(a, b\) => a\.arrival\.localeCompare\(b\.arrival\)/, 'bookings sorted by arrival');

// Ungültige Wohnung (URL/localStorage/Popstate/Mandantenwechsel) wird in
// allen Bereichen konsistent auf „Alle“ normalisiert: Buchungen/Steuer
// mounten erst nach der Wohnungs-Validierung und bekommen nur die
// normalisierte Wohnung, statt mit der ungültigen zu fetchen und einen
// Fehlerbanner stehen zu lassen (#212).
assert.match(workspace, /const normalizedSelectedProperty = propertiesReady && selectedProperty !== 'all' && !properties\.some/, 'unknown property normalized to all once properties are known');
assert.equal((workspace.match(/selectedProperty=\{normalizedSelectedProperty\}/g) ?? []).length, 4, 'feature views, document drop and recurring expenses get the normalized property');
assert.doesNotMatch(workspace, /selectedProperty=\{selectedProperty\}/, 'no child view receives the unvalidated property');
assert.match(workspace, /propertiesReady \? <FeatureViews tenantId=\{selectedTenant\} view=\{view/, 'loans/bookings/documents wait for property validation');
assert.match(workspace, /propertiesReady \? <FeatureViews tenantId=\{selectedTenant\} view="tax"/, 'tax waits for property validation');
assert.match(workspace, /setPropertiesReady\(false\);\n    setTransactions\(\[\]\);/, 'tenant switch re-gates feature views');
const publishProperties = workspace.indexOf('setPropertiesReady(true)');
assert.ok(publishProperties !== -1 && publishProperties < transactionsFetch, 'properties published before filtered requests complete');

assert.match(workspace, /: loading \? <p role="status">Daten werden geladen/, 'no stuck loading placeholder when properties request fails');


// #213 Punkt 2 (Kommentar outbreaker): eine Wohnung -> diese, sonst letzte Auswahl.
assert.equal(preferredPropertyId([5], 'all', ''), '5', 'single property preselected');
assert.equal(preferredPropertyId([5, 6], 'all', '6'), '6', 'last selection from storage');
assert.equal(preferredPropertyId([5, 6], 'all', '99'), '', 'stored property no longer editable');
assert.equal(preferredPropertyId([5, 6], '5', '6'), '5', 'global filter wins over last selection');
assert.equal(preferredPropertyId([], 'all', '6'), '', 'no editable property');

console.log('filter_state ok');
