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
    tenantId: 7, properties: props.properties, selectedProperty: 'all', dataRevision: 3,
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
  assert.ok((bookingsSource.match(/onRefresh\(\);/g) ?? []).length >= 5, 'booking successes refresh the workspace and clear stale errors');
  console.log('Feature module exports and routing contracts passed.');
} finally {
  await server.close();
}
