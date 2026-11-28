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

console.log('Trip overview creation and mobile width checks passed.');
