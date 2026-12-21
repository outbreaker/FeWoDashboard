import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [features, app, travel, styles] = await Promise.all([
  readFile(new URL('../src/features/TaxView.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);
const featureRouter = await readFile(new URL('../src/FeatureViews.tsx', import.meta.url), 'utf8');
const taxView = features.slice(features.indexOf('function TaxView('), features.indexOf('function TaxReportTable('));
const header = taxView.match(/<FeatureHeading[\s\S]*? \/>/)?.[0] ?? '';
const selector = taxView.match(/<label className="tax-detail-selector">[\s\S]*?<\/label>/)?.[0] ?? '';
assert.ok(selector, 'tax detail selector is rendered');
const pageConfig = features.match(/const pages = \[([\s\S]*?)\] as const;/)?.[1] ?? '';
const labels = [...pageConfig.matchAll(/\['[^']+', '([^']+)'\]/g)].map(([, label]) => label);
assert.deepEqual(labels, ['Nur Übersicht', 'Prognose', 'Auswertung', 'Steuergruppen & Einzelposten', 'Belegung', 'Fahrten', 'AfA', 'Kredite', 'Grundsteuer', 'Mandant & Steuerberater', 'Export-Historie']);
assert.match(selector, />Detailansicht<select value=\{page\} onChange=/);
assert.match(selector, /const id = event\.target\.value as TaxPage; setTaxNotice\(''\); setPage\(id\); if \(id === 'travel'\) setTravelVisited\(true\);/);
assert.match(selector, /pages\.map\(\(\[id, label\]\) => <option key=\{id\} value=\{id\}>\{label\}<\/option>\)/);
assert.match(header, /action=\{<div className="feature-actions">/);
assert.doesNotMatch(header, /\bpage\b/);
for (const format of ['PDF', 'Excel', 'CSV']) assert.match(header, new RegExp(`${format} exportieren`));
assert.equal((header.match(/disabled=\{[^}]+\}/g) ?? []).length, 3);
assert.match(header, /onClick=\{\(\) => \{ setPdfExportError\(''\); setShowPdfOptions\(true\); \}\}>PDF exportieren/);
assert.match(taxView, /showPdfOptions && data && <Modal title="PDF-Export konfigurieren"/);
assert.match(taxView, /pdfExportError && <p className="form-error" role="alert">\{pdfExportError\}<\/p>/);
assert.match(taxView, /disabled=\{exporting \|\| includedSheets\.length === 0\} onClick=\{\(\) => void downloadReport\('pdf'\)\}/);
assert.match(taxView, /format === 'pdf' && pdfPreferences\.includeDocuments/);
assert.doesNotMatch(taxView, /setIncludedSheets/);
assert.match(taxView, /aria-label="Steuerjahr"/);
const metrics = taxView.match(/\{data && <section className="metric-grid tax-metrics">[\s\S]*?<\/section>\}/)?.[0] ?? '';
assert.ok(metrics, 'metrics depend only on available report data');
assert.doesNotMatch(metrics, /\bpage\b/);
assert.equal((metrics.match(/<article className="metric-card/g) ?? []).length, 4);
const positions = [
  taxView.indexOf(header),
  taxView.indexOf('aria-label="Steuerjahr"'),
  taxView.indexOf(metrics),
  taxView.indexOf(selector),
  taxView.indexOf("{['summary', 'groups', 'occupancy', 'travel', 'loans'].includes(page)"),
  taxView.indexOf("{page === 'profile'"),
];
assert.ok(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])), 'header, shared year, metrics, selector, detail controls and content appear in order');
assert.doesNotMatch(taxView.slice(taxView.indexOf(header), taxView.indexOf(selector)), /\bpage\b|TaxForecast|TravelPanel/);
assert.match(taxView, /\['summary', 'groups', 'occupancy', 'travel', 'loans'\]\.includes\(page\) && <div className="tax-toolbar"><label>Ansicht<select value=\{summaryView\}/);
for (const label of ['Monatsdetails', 'Jahressummen']) assert.ok(taxView.includes(`>${label}</option>`));
assert.match(features, /useState<TaxPage>\('overview'\)/);
for (const metric of ['data.income', 'data.deductible_expenses', 'data.afa_total', 'data.taxable_result_after_afa']) assert.ok(metrics.includes(`taxMoney(${metric})`));
for (const page of ['summary', 'groups', 'occupancy', 'travel', 'afa', 'loans', 'property-tax', 'profile', 'export-history']) assert.ok(features.includes(`page === '${page}'`), `${page} has content`);
assert.match(taxView, /Erstellte Steuerexporte[\s\S]*?entry\.export_format\.toUpperCase\(\)[\s\S]*?Steuerjahr \{entry\.tax_year\}[\s\S]*?entry\.tenant_name[\s\S]*?entry\.property_name/);
assert.match(taxView, /api<\{ entry: \(typeof exportHistory\)\[number\] \}>[\s\S]*?tenant_id: tenantId,[\s\S]*?format,[\s\S]*?year: data\.year/);
assert.match(taxView, /await exportTaxReport\(data, format,[\s\S]*?api<\{ entry:/);
assert.match(features, /<div hidden=\{page !== 'forecast'\}>[\s\S]*?<TaxForecast key=\{`\$\{tenantId\}:\$\{yearInput\}:\$\{selectedProperty\}`\}/);
assert.match(features, /<div hidden=\{page !== 'travel'\}>\{travelVisited && validYear && <TravelPanel dataRevision=\{dataRevision\}/);
assert.match(featureRouter, /return <TaxView key=\{tenantId\}/);
assert.match(app, /view === 'trip' && tripReturnView === 'tax'\)\) && <div hidden=\{view !== 'tax'\}>/);
assert.match(app, /setView\(tripReturnView\)/);
assert.match(app, /className="page-content" key=\{selectedTenant \?\? 'none'\}/);
assert.match(app, /if \(tripReturnView === 'tax'\) setTaxTripReturnRevision\(\(revision\) => revision \+ 1\)/);
assert.match(app, /taxTripReturnRevision=\{taxTripReturnRevision\}/);
assert.match(features, /returnRevision=\{taxTripReturnRevision\}/);
assert.match(travel, /useLayoutEffect\(\(\) => \{\s*let active = true;\s*setPage\(0\); setTrips\(\[\]\);[\s\S]*?\[onError, propertyId, revision, year, dataRevision, returnRevision\]/);
assert.match(taxView, /className="panel-heading property-tax-heading"[\s\S]*?className="feature-actions property-tax-actions"[\s\S]*?＋ Zahlung[\s\S]*?Fälligkeit einrichten/);
assert.doesNotMatch(features, /tax-nav/);
assert.doesNotMatch(styles, /tax-nav/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.property-tax-heading \{[^}]*flex-direction: column/);
assert.match(styles, /\.feature-actions\.property-tax-actions \{[^}]*width: 100%; flex-wrap: nowrap/);
assert.match(styles, /\.property-tax-actions \.button \{[^}]*flex: 1 1 0; min-width: 0/);
assert.match(styles, /\.tax-detail-selector \{[^}]*width: 100%;[^}]*max-width: 420px;[^}]*min-width: 0;/);
assert.match(styles, /\.tax-detail-selector select \{[^}]*width: 100%;[^}]*min-width: 0;/);
assert.match(styles, /\.tax-detail-selector select:focus-visible \{[^}]*outline:/);
assert.match(styles, /\.tax-export-options input\[type='checkbox'\] \{[^}]*width: 16px; height: 16px; flex: 0 0 16px/);
assert.match(styles, /\.tax-export-options label \{[^}]*display: flex; align-items: center/);
assert.match(styles, /\.tax-export-options \.form-row \{[^}]*display: grid; grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 200px\), 1fr\)\)/);
assert.match(styles, /\.tax-export-options label \{[^}]*overflow-wrap: anywhere/);
assert.match(styles, /\.feature-stack \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
console.log('Tax navigation source and state wiring checks passed.');

// Issue #157: Detailansichten wählen ihre Blätter per Name, nicht per Index,
// damit eine geänderte Reihenfolge in taxReportSheets nichts vertauscht.
assert.doesNotMatch(taxView, /sheets\[/, 'tax detail views must not select sheets by index');
assert.match(taxView, /page === 'occupancy'[\s\S]*?sheetRows\('Belegung'\)/, 'occupancy view shows the Belegung sheet');
assert.doesNotMatch(taxView, /sheetRows\('Fahrtbelege'\)/, 'trip receipts are export-only, not a detail view');
