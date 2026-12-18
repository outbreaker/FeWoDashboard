import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [travel, styles] = await Promise.all([
  readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(travel, /editableProperties\.length > 0 && <button className="button button-dark" disabled=\{busy\} onClick=\{startNewTrip\}>＋ Fahrt erfassen<\/button>/);
assert.match(travel, /const startNewTrip = \(\) => \{[\s\S]*?selectedEditableProperty\?\.id \?\? editableProperties\[0\]\?\.id/);
assert.match(travel, /const source = sourceMode === 'auto' \? \(routeProviders\.openrouteservice \? 'route' : 'manual'\) : sourceMode/);
assert.match(travel, /const routeProvider = sourceMode === 'auto' \? 'openrouteservice' : selectedRouteProvider/);
assert.match(travel, /const startNewTrip = \(\) => \{[\s\S]*?setTripTemplate\(null\);\s*setSource\('auto'\)/);
assert.match(travel, /if \(openTripRequest == null\) return;[\s\S]*?setTripTemplate\(null\); setSource\('auto'\)/);
assert.match(travel, /const createTripFrom = \(trip: Trip\) => \{[\s\S]*?setSource\(trip\.distance_source === 'route' \? 'route' : 'manual'\);[\s\S]*?setRouteProvider\(trip\.route_provider === 'openrouteservice' \? 'openrouteservice' : 'google'\)/);
assert.match(travel, /!providersReady \? <p className="feature-note" role="status">Routenanbieter werden geladen/);
assert.match(travel, /catch\(\(error: unknown\) => \{ if \(active\) \{ setProvidersReady\(true\); onError\(message\(error\)\); \} \}\)/);
assert.match(travel, /catch \(error\) \{ setRouteError\(message\(error\)\); \}/);
assert.match(travel, /\{routeError && <p className="form-error" role="alert">\{routeError\}<\/p>\}/);
assert.match(travel, /calculatingRoute \? 'Straßenstrecke wird berechnet/);
assert.match(travel, /className="route-loading" role="status" aria-busy="true"[\s\S]*?className="route-spinner" aria-hidden="true"/);
assert.match(travel, /className="route-result" role="status" aria-label="Ergebnis der Routenberechnung"[\s\S]*?Berechnete Straßenstrecke[\s\S]*?route-result-distances[\s\S]*?Hinfahrt[\s\S]*?Rückfahrt[\s\S]*?Gesamt/);
assert.match(styles, /\.route-loading \{[^}]*background: var\(--soft-green\)/);
assert.match(styles, /\.route-spinner \{[^}]*animation: finance-analysis-spin/);
assert.match(styles, /\.route-result-distances \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
assert.match(travel, /className="table-scroll travel-table-scroll" role="region" aria-label="Fahrtenliste" tabIndex=\{0\}/);
assert.match(styles, /\.travel-table-scroll \{[^}]*width: 100%;[^}]*min-width: 0;[^}]*max-width: 100%;[^}]*overscroll-behavior-x: contain/);
assert.match(styles, /\.travel-overview-heading \{[^}]*flex-wrap: wrap/);
assert.match(styles, /\.travel-overview-heading > \.button \{ width: 100%; \}/);

// Focused assertions for PR #175 (issue #172), requested by Copilot review
// 2026-12-17: list actions only in the action cell, no list-level
// "Fahrt löschen", compact route-provider labels in the table.
const travelListRow = travel.match(/<tbody>\{trips\.slice[\s\S]*?<\/tbody>/)?.[0] ?? '';
assert.ok(travelListRow, 'travel list body not found');
assert.match(travelListRow, /className="travel-actions"[\s\S]*?aria-label=\{`Fahrt \$\{germanDate\(trip\.trip_date\)\} verwalten`\} title="Verwalten"[\s\S]*?<Icon name="settings" \/>[\s\S]*?aria-label=\{`Fahrt \$\{germanDate\(trip\.trip_date\)\} duplizieren`\} title="Duplizieren"[\s\S]*?<Icon name="copy" \/>/);
assert.doesNotMatch(travelListRow, />Verwalten<\/button>|>Duplizieren<\/button>|>Bearbeiten<\/button>|>Löschen<\/button>|>\+ Beleg\/Nachweis<\/button>/);
assert.match(travelListRow, /title="Beleg\/Nachweis hinzufügen"[\s\S]*?<Icon name="plus" \/>/);
assert.match(styles, /\.travel-action-buttons \.icon-button/);
assert.doesNotMatch(travelListRow, /Fahrt löschen/);
assert.doesNotMatch(travelListRow, /routeProviderName\(trip\.route_provider\)/);
assert.match(travelListRow, /trip\.distance_source === 'route' \? \(trip\.route_provider === 'openrouteservice' \? 'OpenRouteService' : 'Google Maps'\) : trip\.distance_note/);


assert.match(travel, /className="travel-evidence-actions"[\s\S]*?title="Bearbeiten"[\s\S]*?title="Löschen"/);
assert.match(styles, /\.travel-evidence-actions \{ display: flex; gap: 4px; margin-top: 4px; \}/);

console.log('Trip overview creation and mobile width checks passed.');
