import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [travel, styles] = await Promise.all([
  readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(travel, /editableProperties\.length > 0 && <button className="button button-dark" disabled=\{busy\} onClick=\{startNewTrip\}>＋ Fahrt erfassen<\/button>/);
assert.match(travel, /const startNewTrip = \(\) => \{[\s\S]*?selectedEditableProperty\?\.id \?\? editableProperties\[0\]\?\.id/);
assert.match(travel, /catch \(error\) \{ setRouteError\(message\(error\)\); \}/);
assert.match(travel, /\{routeError && <p className="form-error" role="alert">\{routeError\}<\/p>\}/);
assert.match(travel, /calculatingRoute \? 'Straßenstrecke wird berechnet/);
assert.match(travel, /className="table-scroll travel-table-scroll" role="region" aria-label="Fahrtenliste" tabIndex=\{0\}/);
assert.match(styles, /\.travel-table-scroll \{[^}]*width: 100%;[^}]*min-width: 0;[^}]*max-width: 100%;[^}]*overscroll-behavior-x: contain/);
assert.match(styles, /\.travel-overview-heading \{[^}]*flex-wrap: wrap/);
assert.match(styles, /\.travel-overview-heading > \.button \{ width: 100%; \}/);

console.log('Trip overview creation and mobile width checks passed.');
