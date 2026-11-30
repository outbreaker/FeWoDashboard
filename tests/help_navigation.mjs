import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { findHelpPages } from '../src/helpSearch.js';

const app = await readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
const featureViews = await readFile(new URL('../src/features/TaxView.tsx', import.meta.url), 'utf8');

assert.equal(findHelpPages('Buchung')[0]?.destination, 'bookings');
assert.equal(findHelpPages('Fahrt zur Wohnung')[0]?.destination, 'tax-travel');
assert.equal(findHelpPages('Rechnung')[0]?.destination, 'documents');
assert.equal(findHelpPages('Rechnungen hochladen')[0]?.destination, 'documents');
assert.equal(findHelpPages('Handwerker')[0]?.destination, 'documents');
assert.equal(findHelpPages('KREDITE')[0]?.destination, 'loans');
assert.equal(findHelpPages('Fahrt erfassen')[0]?.destination, 'tax-travel');
assert.equal(findHelpPages('Reise erfassen')[0]?.destination, 'tax-travel');
assert.equal(findHelpPages('Ausgabe erfassen')[0]?.destination, 'finances');
assert.equal(findHelpPages('Kosten verbuchen')[0]?.destination, 'finances');
assert.equal(findHelpPages('Ferienhaus anlegen')[0]?.destination, 'properties');
assert.equal(findHelpPages('Reservierung verwalten')[0]?.destination, 'bookings');
assert.equal(findHelpPages('Rechnung hochladen')[0]?.destination, 'documents');
assert.equal(findHelpPages('Steuerberater EÜR')[0]?.destination, 'tax');
assert.equal(findHelpPages('Tilgungsplan Restschuld')[0]?.destination, 'loans');
assert.deepEqual(findHelpPages('   '), []);
assert.deepEqual(findHelpPages('unbekannter Suchbegriff'), []);

assert.match(app, /aria-label="Hilfe und Seiten suchen"/);
assert.match(app, /const \[helpSearchOpen, setHelpSearchOpen\] = useState\(false\)/);
assert.match(app, /aria-label="Hilfe und Suche öffnen" aria-expanded=\{helpSearchOpen\}/);
assert.match(app, /\{helpSearchOpen && <div className="help-search-panel"/);
assert.match(app, /helpSearchTriggerRef\.current\?\.focus\(\)/);
assert.match(app, /onClick=\{\(\) => navigateFromHelp\(page\.destination\)\}/);
assert.match(app, /destination === 'tax-travel' \? 'travel' : 'overview'/);
assert.match(featureViews, /if \(pageRequest\.page === 'travel'\) setTravelVisited\(true\)/);

console.log('Help search matches queries and routes to the expected pages.');
