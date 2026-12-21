import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
try {
  const featureModule = await server.ssrLoadModule('/src/FeatureViews.tsx');
  const loans = await server.ssrLoadModule('/src/features/LoansView.tsx');
  const bookings = await server.ssrLoadModule('/src/features/BookingsView.tsx');
  const documents = await server.ssrLoadModule('/src/features/DocumentsView.tsx');
  const tax = await server.ssrLoadModule('/src/features/TaxView.tsx');

  assert.deepEqual(Object.keys(featureModule).sort(), ['FinanceDocumentDrop', 'default']);
  assert.equal(featureModule.FinanceDocumentDrop, documents.FinanceDocumentDrop);

  const callback = () => {};
  const props = {
    tenantId: 7, properties: [], selectedProperty: 'all', selectedMonth: '2', selectedYear: '2026',
    bookingAction: { type: 'trip', id: 12 }, onBookingActionHandled: callback, onPeriodChange: callback,
    dataRevision: 3, taxTripReturnRevision: 4, taxPageRequest: { page: 'travel', revision: 5 },
    onError: callback, onRefresh: callback, onOpenTrip: callback, notificationDocumentId: 9,
    onNotificationDocumentOpened: callback,
  };
  const render = (view) => featureModule.default({ ...props, view });

  const loanElement = render('loans');
  assert.equal(loanElement.type, loans.default);
  assert.deepEqual(loanElement.props, { properties: props.properties, selectedProperty: 'all', onError: callback });

  const bookingElement = render('bookings');
  assert.equal(bookingElement.type, bookings.default);
  assert.deepEqual(bookingElement.props, {
    properties: props.properties, selectedProperty: 'all', month: '2', year: '2026',
    bookingAction: props.bookingAction, onBookingActionHandled: callback, onPeriodChange: callback,
    onError: callback, onRefresh: callback, onOpenTrip: callback,
  });

  const documentElement = render('documents');
  assert.equal(documentElement.type, documents.default);
  assert.deepEqual(documentElement.props, {
    properties: props.properties, selectedProperty: 'all', onError: callback, onRefresh: callback,
    notificationDocumentId: 9, onNotificationDocumentOpened: callback,
  });

  const taxElement = render('tax');
  assert.equal(taxElement.type, tax.default);
  assert.equal(taxElement.key, '7');
  assert.deepEqual(taxElement.props, {
    tenantId: 7, properties: props.properties, selectedProperty: 'all', selectedYear: '2026', selectedMonth: '2', onPeriodChange: callback, dataRevision: 3,
    taxTripReturnRevision: 4, pageRequest: props.taxPageRequest, onError: callback,
    onRefresh: callback, onOpenTrip: callback,
  });
  assert.notEqual(featureModule.default({ ...props, tenantId: 8, view: 'tax' }).key, taxElement.key);

  for (const [view, heading] of [['loans', 'Kredite'], ['bookings', 'Belegungskalender'], ['documents', 'Dokumente'], ['tax', 'Steuern &amp; EÜR']]) {
    const html = renderToStaticMarkup(React.createElement(featureModule.default, { ...props, view }));
    assert.ok(html.includes(`<h1>${heading}</h1>`), `${view} renders its heading`);
  }
  const readonlyLoans = renderToStaticMarkup(React.createElement(featureModule.default, { ...props, view: 'loans' }));
  const writableLoans = renderToStaticMarkup(React.createElement(featureModule.default, {
    ...props, view: 'loans', properties: [{ id: 1, name: 'Test', can_edit: true }],
  }));
  assert.doesNotMatch(readonlyLoans, /Kredit erfassen/);
  assert.match(writableLoans, /Kredit erfassen/);
  // Issue #159: Erfolge in der Buchungsansicht melden ans Workspace zurück,
  // damit loadData ein veraltetes globales Fehlerbanner löscht.
  const bookingsSource = await readFile(new URL('../src/features/BookingsView.tsx', import.meta.url), 'utf8');
  for (const [path, pattern] of [
    ['booking delete', /wurde entfernt\.[\s\S]{0,200}?onRefresh\(\);/],
    ['booking save', /if \(result\.inserted\) \{[\s\S]{0,200}?onRefresh\(\);/],
    ['booking import', /Dubletten übersprungen\.[\s\S]{0,200}?onRefresh\(\);/],
    ['calendar block create', /formElement\.reset\(\);[\s\S]{0,200}?onRefresh\(\);/],
    ['calendar block change', /calendar\/blocks\/[\s\S]{0,200}?onRefresh\(\);/],
  ]) assert.match(bookingsSource, pattern, `${path} refreshes the workspace and clears stale errors`);
  // Issue #165: Buchung bearbeiten (Dialog vorbefüllt, eigene Nächte frei).
  assert.match(bookingsSource, /Buchung bearbeiten/, 'booking edit dialog exists');
  assert.match(bookingsSource, /api<\{ booking: Booking \}>\(`\/bookings\/\$\{editingBooking\.id\}`, 'PUT', values\)/, 'booking edit uses PUT endpoint');
  assert.match(bookingsSource, /booking\.id !== initialBooking\?\.id/, 'picker excludes the booking being edited');
  assert.match(bookingsSource, /wurde aktualisiert\.[\s\S]{0,200}?onRefresh\(\);/, 'booking edit refreshes the workspace');
  const workspaceSource = await readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
  assert.match(workspaceSource, /const loadData = useCallback\(async \(\) => \{[\s\S]{0,300}?setError\(''\);/, 'workspace refresh clears the global error banner');
  // Issue #160 Sammel-Fixes
  const loansSource = await readFile(new URL('../src/features/LoansView.tsx', import.meta.url), 'utf8');
  assert.match(loansSource, /percent\(loan\.interest_rate\)/, 'loan percent is formatted de-DE');
  const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(stylesSource, /\.modal-backdrop \{ position: fixed; z-index: 20;/, 'modal above sticky header');
  const travelSource = await readFile(new URL('../src/TravelPanel.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(travelSource, /disabled=\{busy \|\| \(!tripTemplate && !ready\)/, 'manual km does not require addresses');
  const documentsSource = await readFile(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8');
  assert.match(documentsSource, /Dokumente durchsuchen/, 'document search exists');
  // Issue #166: Ladezustände, Escape, Suche, Scroll, Texte, mobile Tabellen.
  assert.match(documentsSource, /documentsLoaded \?/, 'documents show loading instead of empty');
  assert.match(loansSource, /loansLoaded \?/, 'loans show loading instead of empty');
  assert.match(bookingsSource, /bookingsLoaded \?/, 'bookings show loading instead of empty');
  assert.match(bookingsSource, /syncPayout/, 'payout follows amount minus fees');
  assert.match(bookingsSource, /scrollToOverview/, 'booking save scrolls to overview');
  const sharedSource = await readFile(new URL('../src/features/shared.tsx', import.meta.url), 'utf8');
  assert.match(sharedSource, /event\.key === 'Escape'/, 'modal closes on Escape');
  assert.match(travelSource, /tripFormValid/, 'trip save disabled until valid');
  assert.match(travelSource, /bei manuellen Kilometern optional/, 'origin optional for manual km');
  assert.match(workspaceSource, /contentSearching/, 'search shows searching state');
  assert.match(workspaceSource, /window\.scrollTo\(\{ top: 0 \}\)/, 'view change scrolls to top');
  assert.match(stylesSource, /tenant-label-modal table \{ min-width: 0/, 'label dialog fits mobile');
  // Issue #194: sticky Aktionsspalte, Nav ohne Wortumbruch, Sperrungsformular.
  assert.match(bookingsSource, /className="booking-table"/, 'booking table has its own class');
  assert.match(bookingsSource, /className="booking-actions"/, 'booking action column is marked');
  assert.match(stylesSource, /\.booking-table \.booking-actions \{ position: sticky; right: 0;/, 'booking actions stay visible on the right');
  assert.match(stylesSource, /\.main-nav button \{ overflow-wrap: normal;/, 'mobile nav does not break words');
  assert.match(stylesSource, /\.calendar-block-form label:nth-child\(3\)/, 'block form fields do not overlap on mobile');
  assert.match(stylesSource, /\.panel-heading h2 \{ white-space: normal; overflow-wrap: anywhere; \}/, 'long panel headings wrap instead of overflowing (#208)');
  assert.match(stylesSource, /\.bookings-layout \{ grid-template: "bookings" "calendar" \/ minmax\(0, 1fr\);/, 'booking table full width, calendar below on desktop');
  assert.match(bookingsSource, /<Icon name="edit" \/>/, 'booking edit is an icon');
  assert.match(bookingsSource, /booking\.status === 'cancelled' \? 'reactivate' : 'ban'/, 'booking cancel/reactivate are icons');
  assert.match(bookingsSource, /<Icon name="trash" \/>/, 'booking delete is an icon');
  assert.match(bookingsSource, /title="Bearbeiten"/, 'booking edit icon has tooltip');
  assert.match(bookingsSource, /title="Entfernen"/, 'booking delete icon has tooltip');
  // Issue #195: Lade- statt Leerzustand, Filter-Treffer unterscheiden.
  assert.match(bookingsSource, /Keine Treffer für diesen Filter\./, 'booking filter empty is not "none recorded"');
  assert.match(bookingsSource, /calendarLoading/, 'calendar shows updating state on filter change');
  assert.match(bookingsSource, /<LoadingFeature text="Kalender wird geladen/, 'calendar initial loading');
  const chartSource = await readFile(new URL('../src/AnalyticsChart.tsx', import.meta.url), 'utf8');
  assert.match(chartSource, /Diagrammdaten werden geladen/, 'chart loading instead of false empty');
  assert.match(chartSource, /Keine Treffer für diesen Zeitraum\./, 'chart empty distinguishes filter');
  const transactionSource = await readFile(new URL('../src/TransactionTable.tsx', import.meta.url), 'utf8');
  assert.match(transactionSource, /Einträge werden geladen/, 'transactions loading instead of empty');
  // Issue #208: Scroll-Hinweis statt Karten, Grundsteuer alle+bearbeiten,
  // Speicher-Rückmeldungen, Prognose-Ladeanzeige, Fahrt-Meldung.
  const scrollableSource = await readFile(new URL('../src/ScrollableTable.tsx', import.meta.url), 'utf8');
  assert.match(scrollableSource, /Tabelle seitlich scrollen/, 'table scroll hint when columns are hidden');
  assert.match(scrollableSource, /scrollWidth - element\.clientWidth/, 'hint only when actually overflowing');
  assert.match(scrollableSource, /tabIndex=\{scrollable \? 0 : undefined\}/, 'every scrollable table is keyboard reachable, not only labelled ones');
  assert.match(scrollableSource, /className="table-scroll-hint" role="status"/, 'scroll hint is exposed to screen readers');
  assert.doesNotMatch(scrollableSource, /aria-hidden/, 'scroll hint is not hidden from the accessibility tree');
  const taxSource = await readFile(new URL('../src/features/TaxView.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(taxSource, /visiblePayments\.slice\(0, 6\)/, 'all property tax payments are shown');
  assert.match(taxSource, /alle werden angezeigt/, 'payment count names completeness');
  assert.match(taxSource, /Grundsteuerzahlung bearbeiten/, 'property tax payment can be edited');
  assert.match(taxSource, /Mandanten- und Steuerberaterangaben gespeichert\./, 'tax profile save feedback');
  assert.match(workspaceSource, /Ferienwohnung gespeichert\./, 'property save feedback');
  assert.match(chartSource, /forecastLoading/, 'forecast has its own loading state');
  assert.match(chartSource, /KI-Prognose wird geladen/, 'AI forecast loading is announced');
  assert.match(travelSource, /Die Startadresse wurde geändert/, 'trip message names the actual missing step');
  assert.match(workspaceSource, /Ferienwohnungen werden geladen/, 'properties loading instead of empty');
  // Copilot-Funde PR #206: keine veralteten Fehler-/Leerzustaende beim Neuladen.
  assert.match(chartSource, /setLoading\(true\);\s+setError\(''\);/, 'chart clears stale error on new request');
  assert.match(workspaceSource, /setDashboard\(null\);\s+setLoading\(true\);/, 'workspace reset keeps loading until replacement data');
  assert.match(bookingsSource, /setCalendarLoading\(true\);\s+setCalendarFailed\(false\);/, 'calendar clears stale error on retry');
  assert.match(bookingsSource, /setCalendarData\(null\); setCalendarFailed\(true\);/, 'calendar drops stale data on failed refresh');
  assert.match(bookingsSource, /calendarData\.length === 0 \? \(calendarLoading \? <LoadingFeature/, 'calendar empty state gated on loading');
  // Copilot-Fund PR #206 Runde 2: Finanzliste ist immer monats-/jahresgefiltert,
  // ein leerer Zeitraum darf nicht wie ein leerer Mandant aussehen.
  assert.match(workspaceSource, /month: selectedMonth, year: selectedYear/, 'finance list is period-filtered');
  assert.doesNotMatch(workspaceSource, /Noch keine Einträge/, 'period-filtered finance list never claims tenant is empty');
  assert.equal((workspaceSource.match(/Keine Einträge für diese Auswahl/g) ?? []).length, 2, 'overview and finances both use selection-empty text');
  // Copilot-Fund PR #205: kein verirrtes Anfuehrungszeichen im Selektor.
  assert.match(stylesSource, /^\.booking-table \{ border-collapse: separate;/m, 'booking table selector is valid CSS');
  assert.doesNotMatch(stylesSource, /^"\.booking-table/m, 'no stray quote before booking table selector');
  // Issue #207: Storno/Löschen als In-App-Bestätigung, Dezimalkomma, Dokumente-Filter.
  assert.doesNotMatch(bookingsSource, /window\.confirm/, 'booking actions do not rely on native confirm');
  assert.match(bookingsSource, /pendingAction/, 'booking confirm modal state');
  assert.match(bookingsSource, /Buchung stornieren/, 'cancel confirm modal title');
  const decimalSource = await readFile(new URL('../src/DecimalInput.tsx', import.meta.url), 'utf8');
  assert.match(decimalSource, /inputMode="decimal"/, 'decimal field uses decimal keyboard');
  assert.match(decimalSource, /type="hidden" name=\{name\}/, 'decimal field submits dot value');
  assert.doesNotMatch(travelSource, /name="(?:outbound|return)_km" type="number"/, 'trip km is not a native number field');
  assert.match(travelSource, /<DecimalInput name="outbound_km"/, 'trip km uses DecimalInput');
  assert.match(loansSource, /<DecimalInput name="interest_rate" decimals=\{3\}/, 'interest rate uses DecimalInput with 3 decimals');
  // Regression: API-Werte "1.200"/"10.000" (Punkt = Dezimaltrenner) duerfen
  // beim Bearbeiten nicht als Tausenderzahl 1200/10000 vorbefuellt werden.
  const currency = await server.ssrLoadModule('/src/currency.ts');
  assert.equal(currency.formatStoredDecimalInput('1.200', 3), '1,200', 'stored interest rate stays 1.2');
  assert.equal(currency.formatStoredDecimalInput('10.000', 3), '10,000', 'stored repayment rate stays 10');
  assert.equal(currency.parseDecimalInput('1,2', 3), 1.2, 'german comma input still parses');
  const decimalInput = (await server.ssrLoadModule('/src/DecimalInput.tsx')).default;
  const rateHtml = renderToStaticMarkup(React.createElement(decimalInput, { name: 'interest_rate', decimals: 3, defaultValue: '1.200' }));
  assert.match(rateHtml, /value="1,200"/, 'edit form prefills 1,200 not 1200');
  assert.match(rateHtml, /type="hidden" name="interest_rate" value="1\.200"/, 'hidden value submits 1.200');
  assert.match(documentsSource, /propertyDocuments = selectedProperty === 'all'/, 'documents filtered client-side by property');
  assert.match(documentsSource, /Keine Dokumente für diese Ferienwohnung/, 'documents property-empty text');
  // Issue #213 + PR-214-Funde.
  assert.match(loansSource, /savingExtra/, 'extra payment double-submit guard');
  assert.doesNotMatch(travelSource, /editableProperties\[0\]/, 'trip form does not preselect first property');
  assert.match(travelSource, /Bitte zuerst eine Ferienwohnung wählen/, 'trip form asks for property');
  assert.doesNotMatch(documentsSource, /properties\.find\(\(property\) => property\.can_edit\)\?\.id/, 'receipt upload does not preselect first property');
  assert.match(documentsSource, /Bitte eine Datei auswählen\./, 'german file validation');
  const taxSource213 = await readFile(new URL('../src/features/TaxView.tsx', import.meta.url), 'utf8');
  assert.match(taxSource213, /property-tax-amount/, 'property tax amount separate element');
  assert.match(taxSource213, /existingSetting\?\.annual_amount/, 'property tax settings prefilled');
  assert.match(taxSource213, /existingSetting\?\.interval_months \?\? 12/, 'property tax interval prefilled, yearly default');
  assert.match(workspaceSource, /aria-busy=\{loading\}/, 'KPI loading state');
  assert.match(workspaceSource, /'\/loans'/, 'search covers loans');
  assert.match(workspaceSource, /recurring-expenses/, 'search covers recurring expenses');
  assert.match(workspaceSource, /'\/property-tax'/, 'search covers property tax payments');
  console.log('Feature module exports and routing contracts passed.');
} finally {
  await server.close();
}
