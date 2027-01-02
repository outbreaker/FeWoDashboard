import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { strFromU8, unzipSync } from 'fflate';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = await mkdtemp(resolve(root, '.tax-export-test-'));
const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});
const pngChunk = (name, data) => {
  const type = Buffer.from(name);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([type, data])) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  type.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
};
const makePng = (width, height) => Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', Buffer.from([width >>> 24, width >>> 16, width >>> 8, width, height >>> 24, height >>> 16, height >>> 8, height, 8, 0, 0, 0, 0])),
  pngChunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => Buffer.from([0, ...Array(width).fill(127)]))))),
  pngChunk('IEND', Buffer.alloc(0)),
]);
try {
  await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    esbuild: { jsx: 'automatic' },
    build: {
      ssr: true,
      outDir: directory,
      emptyOutDir: false,
      rollupOptions: {
        input: { report: resolve(root, 'src/taxReport.ts'), certificate: resolve(root, 'src/wageCertificate.ts'), forecast: resolve(root, 'src/TaxForecast.tsx') },
        output: { entryFileNames: '[name].mjs' },
      },
    },
  });
  const { taxReportSheets, taxSummaryRows, createTaxReportPdf, estimateGermanIncomeTax, exportTaxReport, taxReportCsv, loadTaxPdfPreferences, saveTaxPdfPreferences } = await import(pathToFileURL(resolve(directory, 'report.mjs')));
  let stored = null;
  globalThis.localStorage = { getItem: () => stored, setItem: (_key, value) => { stored = value; } };
  try {
    assert.deepEqual(loadTaxPdfPreferences(), { excludedSheets: [], includeDocuments: false });
    const preferences = { excludedSheets: ['Einzelposten', 'AfA'], includeDocuments: true };
    assert.equal(saveTaxPdfPreferences(preferences), true);
    assert.deepEqual(loadTaxPdfPreferences(), preferences);
    assert.ok(!stored.includes('Erika Muster'), 'Only export preferences should be stored');
    stored = '{"excludedSheets":[],"includeDocuments":false}';
    assert.deepEqual(loadTaxPdfPreferences(), { excludedSheets: [], includeDocuments: false });
    for (const invalid of ['{', '{"excludedSheets":[1],"includeDocuments":true}', '{"excludedSheets":[],"includeDocuments":"true"}']) {
      stored = invalid;
      assert.deepEqual(loadTaxPdfPreferences(), { excludedSheets: [], includeDocuments: false });
    }
    globalThis.localStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    assert.deepEqual(loadTaxPdfPreferences(), { excludedSheets: [], includeDocuments: false });
    assert.equal(saveTaxPdfPreferences(preferences), false);
  } finally { delete globalThis.localStorage; }
  const { certificateDeductions, estimateCertificateRentalTax, parseCertificateAmount } = await import(pathToFileURL(resolve(directory, 'certificate.mjs')));
  const { default: TaxForecast } = await import(pathToFileURL(resolve(directory, 'forecast.mjs')));
  const employee = { grossWages: 60000.50, pensionContributions: 5580, healthContributions: 5100.25, careContributions: 1200.10, sicknessBenefit: true };
  const noWages = { grossWages: 0, pensionContributions: 0, healthContributions: 0, careContributions: 0, sicknessBenefit: true };
  assert.equal(parseCertificateAmount('60.000,50'), 60000.50);
  assert.equal(parseCertificateAmount('60000.50'), 60000.50);
  assert.equal(parseCertificateAmount('0,01'), 0.01);
  for (const invalid of ['', '-1', 'NaN', 'Infinity', '1,234', '12.34,56', '1e6']) assert.throws(() => parseCertificateAmount(invalid), /Einkommensangaben/);
  assert.deepEqual(certificateDeductions(employee, 2026), {
    employeeExpenses: 1230, pension: 5580, health: 4896.24, care: 1200.10, total: 12906.34,
  });
  assert.equal(certificateDeductions({ ...employee, sicknessBenefit: false }, 2026).health, 5100.25);
  assert.equal(certificateDeductions({ ...noWages, grossWages: 100 }, 2026).employeeExpenses, 100);
  assert.equal(certificateDeductions(noWages, 2026).employeeExpenses, 0);
  assert.equal(certificateDeductions({ ...employee, pensionContributions: 8983.80 }, 2025).pension, 8983.80);
  assert.equal(certificateDeductions({ ...employee, pensionContributions: 9430.20 }, 2026).pension, 9430.20);
  assert.throws(() => certificateDeductions({ ...employee, pensionContributions: 8983.81 }, 2025), /Jahreshöchstbeitrag/);
  assert.throws(() => certificateDeductions({ ...employee, pensionContributions: 9430.21 }, 2026), /Jahreshöchstbeitrag/);
  assert.throws(() => certificateDeductions({ ...employee, grossWages: 100 }, 2026), /Bruttoarbeitslohn/);
  const certificateInput = { year: 2026, self: employee, jointAssessment: false, rentalResult: -10000 };
  const certificateLoss = estimateCertificateRentalTax(certificateInput);
  assert.equal(certificateLoss.specialExpenses, 36);
  assert.equal(certificateLoss.deductions, 12942.34);
  assert.equal(certificateLoss.taxableIncomeWithoutRental, 47058.16);
  assert.equal(certificateLoss.taxableIncomeWithRental, 37058.16);
  assert.ok(certificateLoss.rentalTaxEffect < 0);
  assert.equal(certificateLoss.estimatedRefund, null);
  assert.deepEqual(certificateLoss, estimateCertificateRentalTax({ ...certificateInput, spouse: { ...employee, grossWages: NaN } }), 'Hidden spouse must not be validated or included in single assessment');
  assert.equal(estimateCertificateRentalTax({ ...certificateInput, rentalResult: 0 }).rentalTaxEffect, 0);
  assert.ok(estimateCertificateRentalTax({ ...certificateInput, rentalResult: 10000 }).rentalTaxEffect > 0);
  assert.equal(estimateCertificateRentalTax({ ...certificateInput, self: noWages }).rentalTaxEffect, 0);
  const floor = estimateCertificateRentalTax({ ...certificateInput, rentalResult: -1000000 });
  assert.equal(floor.taxWithRental, 0);
  assert.equal(floor.rentalTaxEffect, -floor.taxWithoutRental);
  const twoEmployees = estimateCertificateRentalTax({ ...certificateInput, spouse: employee, jointAssessment: true, rentalResult: 0 });
  assert.equal(twoEmployees.specialExpenses, 72);
  assert.equal(twoEmployees.deductions, certificateLoss.deductions * 2);
  assert.equal(twoEmployees.taxWithoutRental, certificateLoss.taxWithoutRental * 2);
  const oneEmployeeJoint = estimateCertificateRentalTax({ ...certificateInput, spouse: noWages, jointAssessment: true });
  assert.equal(oneEmployeeJoint.deductions, 12978.34, 'No employee allowance for non-working partner; household special allowance is 72');
  assert.equal(estimateCertificateRentalTax({ ...certificateInput, self: noWages, rentalResult: 20000 }).taxableIncomeWithRental, 19964, 'Apply unused deductions before flooring rental profit');
  for (const field of ['grossWages', 'pensionContributions', 'healthContributions', 'careContributions']) {
    for (const value of [-1, NaN, Infinity]) assert.throws(() => certificateDeductions({ ...employee, [field]: value }, 2026), /Einkommensangaben/);
  }
  assert.throws(() => estimateCertificateRentalTax({ ...certificateInput, rentalResult: NaN }), /Vermietungsergebnis/);
  assert.throws(() => estimateCertificateRentalTax({ ...certificateInput, year: 2024 }), /Steuerjahr/);
  const markup = renderToStaticMarkup(createElement(TaxForecast, { year: 2026, rentalResult: -10000 }));
  for (const number of ['3', '23a', '25', '26']) assert.ok(markup.includes(`Nr. ${number}`));
  assert.ok(markup.includes('Bekanntes zu versteuerndes Einkommen'));
  assert.ok(markup.includes('value="2025"'), 'Reference year defaults to prior year');
  assert.ok(markup.includes('<fieldset') && markup.includes('<legend'));
  assert.ok(!markup.includes('Ehe-/Lebenspartner · Lohnsteuerbescheinigung'), 'Spouse form hidden by default');
  const forecastSource = await readFile(resolve(root, 'src/TaxForecast.tsx'), 'utf8');
  assert.ok(!/\b(?:api|fetch|localStorage|sessionStorage|tax_profile|TaxData|exportTaxReport)\b/.test(forecastSource), 'Salary component must have no persistence/API/export access');
  assert.ok(forecastSource.includes('onChange={invalidate}'), 'Edits invalidate calculated results');
  assert.ok(forecastSource.includes('setSpouse(emptyCertificate())'), 'Changing assessment clears spouse');
  const featureSource = await readFile(resolve(root, 'src/features/TaxView.tsx'), 'utf8');
  assert.ok(featureSource.includes('key={`${tenantId}:${yearInput}:${selectedProperty}`}'), 'Forecast remounts for each scope');
  assert.ok(featureSource.includes('loadedScope === scope'), 'Old results immediately hidden during scoped reload');
  const monthly = Array.from({ length: 12 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, '0')}`,
    income: index === 0 ? 1000.11 : 0, expenses: index === 0 ? 30.01 : 0,
    deductible_expenses: index === 0 ? 30.01 : 0, afa: 1.01,
    cash_result: index === 0 ? 970.10 : 0,
    taxable_result_after_afa: index === 0 ? 969.09 : -1.01,
  }));
  const data = {
    year: 2026, properties: [{
      id: 4, name: 'Dünenblick & Meer', address: 'Deichstraße 1, 12345 Küstenort',
      description: 'Ferienwohnung', purchase_price: 150000, building_price: 110000, inventory_price: 12000,
      purchase_date: '2021-06-15', afa_start_date: '2021-07-01', living_area: 65, building_share: 73.33, land_share: 26.67, depreciation_rate: 2,
    }],
    tax_profile: {
      client_name: 'Erika Muster', client_address: 'Musterstraße 1, 12345 Musterstadt',
      tax_number: '12/345/67890', tax_id: '12345678901', advisor_name: 'Steuerberatung Muster',
      advisor_email: 'steuer@example.test', advisor_phone: '+49 123 456',
    },
    categories: [{ kind: 'income', category: 'Rent', months: [1000.11, ...Array(11).fill(0)], total: 1000.11 }],
    entries: Array.from({ length: 609 }, (_, index) => ({
      property_id: 4, property_name: 'Dünenblick & Meer', date: '2026-01-01', kind: 'expense',
      category: 'Reinigung', amount: 0.01, deductible: true,
      description: index === 608 ? 'LAST-ANNUAL-ITEM <&> =1+1' : `Item ${index}`,
    })),
    bookings: [{ property_id: 4, property_name: 'Dünenblick & Meer', booking_number: 'BOOK-123', platform: 'Airbnb', arrival: '2026-02-01', departure: '2026-02-04', amount: 300, fees: 30, payout: 270 }],
    monthly, income: 1000.11, expenses: 30.01, deductible_expenses: 30.01, cash_result: 970.10,
    afa_total: 12.12, interest_expenses: 0, taxable_result_before_afa: 970.10, taxable_result_after_afa: 957.98,
    afa: [{ property_id: 4, property_name: 'Dünenblick & Meer', months: Array(12).fill(1.01), annual_afa: 12.12, year_afa: 12.12, cumulative_afa: 12.12, remaining_depreciable: 100 }],
    loan_monthly: monthly.map(({ month }) => ({ month, payment: 100, interest: 10, principal: 90, extra_payment: 0 })),
    loan_entries: [{ loan_id: 4, property_name: 'Dünenblick & Meer', bank: 'Fixture bank', date: '2026-01-31', payment: 100, interest: 10, principal: 90, extra_payment: 0, balance: 1000 }],
    groups: [{ kind: 'income', group: 'Mieteinnahmen', months: [1000.11, ...Array(11).fill(0)], total: 1000.11 }, { kind: 'income', group: 'Reinigungspauschalen', months: Array(12).fill(0), total: 0 }],
    trips: {
      monthly: monthly.map(({ month }, index) => ({ month, count: index === 0 ? 1 : 0, km: index === 0 ? 120.25 : index === 1 ? 115.5 : 0 })),
      annual: { count: 1, km: 235.75 },
      entries: [{ id: 1, property_id: 4, property_name: 'Dünenblick & Meer', date: '2026-01-30', return_date: '2026-02-01', purpose: 'TRIP-PURPOSE', outbound_km: 120.25, return_km: 115.5, km: 235.75, reported_outbound_km: 120.25, reported_return_km: 115.5, reported_km: 235.75, distance_source: 'route', route_provider: 'openrouteservice', distance_note: '', evidence: [{ id: 2, trip_id: 1, document_id: 3, document_name: 'receipt.pdf', evidence_type: 'receipt', evidence_date: '2026-01-31', description: 'Trip purchase', amount: 12.34, trip_date: '2026-01-30', return_date: '2026-02-01', purpose: 'TRIP-PURPOSE', property_name: 'Dünenblick & Meer' }] }],
      evidence: [{ id: 2, trip_id: 1, document_id: 3, document_name: 'receipt.pdf', evidence_type: 'receipt', evidence_date: '2026-01-31', description: 'Trip purchase', amount: 12.34, trip_date: '2026-01-30', return_date: '2026-02-01', purpose: 'TRIP-PURPOSE', property_name: 'Dünenblick & Meer' }],
    },
    occupancy: {
      monthly: monthly.map(({ month }, index) => ({ month, rented_days: index === 0 ? 4 : 0, vacant_days: 20, own_use_days: 2, unavailable_days: 5, conflict_days: 0, calendar_days: index === 0 ? 31 : 27 })),
      annual: { rented_days: 4, vacant_days: 240, own_use_days: 24, unavailable_days: 60, conflict_days: 0, calendar_days: 328 },
      properties: [],
    },
  };
  data.entries[0].transaction_id = 123;
  data.entries[0].document_id = 3;
  const sheets = taxReportSheets(data);
  assert.deepEqual(taxReportSheets({ ...data, wage_certificate: employee, certificate_estimate: certificateLoss }), sheets, 'Salary data and certificate results cannot enter report sheets');
  assert.equal(taxReportCsv({ ...data, wage_certificate: employee, certificate_estimate: certificateLoss }), taxReportCsv(data), 'Salary data and results cannot enter CSV');
  assert.equal(sheets.length, 15);
  assert.deepEqual(sheets[1].rows[0], ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag (EUR)', 'Beschreibung']);
  assert.ok(sheets[1].rows.every((row) => row.length === 6));
  assert.equal(sheets[0].rows[0].length, 14);
  assert.equal(sheets[1].rows.length, 610);
  assert.equal(sheets[1].rows.at(-1).at(-1), data.entries.at(-1).description);
  const summaries = taxSummaryRows(data);
  for (const row of summaries) {
    assert.equal(Math.round(row.slice(1, 13).reduce((sum, value) => sum + Math.round(value * 100), 0)) / 100, row[13]);
  }
  assert.equal(estimateGermanIncomeTax({ year: 2026, taxableIncome: 12348, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false }).taxWithRental, 0);
  assert.equal(estimateGermanIncomeTax({ year: 2025, taxableIncome: 12096, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false }).taxWithRental, 0);
  assert.equal(estimateGermanIncomeTax({ year: 2026, taxableIncome: 17799, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false }).taxWithRental, 1035);
  assert.equal(estimateGermanIncomeTax({ year: 2026, taxableIncome: 69878, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false }).taxWithRental, 18213);
  const rentalLoss = estimateGermanIncomeTax({ year: 2026, taxableIncome: 50000, rentalResult: -10000, incomeTaxPaid: 8000, jointAssessment: false });
  assert.ok(rentalLoss.rentalTaxEffect < 0);
  assert.equal(rentalLoss.estimatedRefund, 8000 - rentalLoss.taxWithRental);
  const withoutPayments = estimateGermanIncomeTax({ year: 2026, taxableIncome: 50000, rentalResult: -10000, jointAssessment: false });
  assert.equal(withoutPayments.taxWithRental, rentalLoss.taxWithRental);
  assert.ok(withoutPayments.rentalTaxEffect < 0);
  assert.equal(withoutPayments.estimatedRefund, null);
  assert.throws(() => estimateGermanIncomeTax({ year: 2026, taxableIncome: 50000, rentalResult: 0, incomeTaxPaid: -1, jointAssessment: false }), /Einkommensangaben/);
  const joint = estimateGermanIncomeTax({ year: 2026, taxableIncome: 40000, spouseTaxableIncome: 40000, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: true });
  const single = estimateGermanIncomeTax({ year: 2026, taxableIncome: 40000, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false });
  assert.equal(joint.taxWithRental, single.taxWithRental * 2);
  assert.throws(() => estimateGermanIncomeTax({ year: 2024, taxableIncome: 0, rentalResult: 0, incomeTaxPaid: 0, jointAssessment: false }), /Steuerjahr/);
  assert.equal(summaries.find((row) => row[0] === 'Summe bezahlte Ausgaben (inkl. Kreditbuchungen)')[13], 30.01);
  assert.equal(sheets[3].rows[1][13], 1200);
  assert.equal(sheets[11].rows[1][1], 'BOOK-123');
  assert.equal(sheets[11].rows[1][7], 270);
  assert.equal(sheets[12].rows[1][0], 'Dünenblick & Meer');
  assert.equal(sheets[12].rows[1][3], '2021-07-01');
  assert.equal(sheets[12].rows[1][5], 110000);
  assert.equal(sheets[13].rows[1][1], 'Erika Muster');
  assert.equal(sheets[5].rows[1][13], 1000.11);
  assert.equal(sheets[6].rows[2][13], 235.75);
  assert.equal(sheets[9].rows[1][13], 4);
  assert.ok(sheets[7].rows[1].includes('2026-02-01'));
  assert.equal(sheets[8].rows[1][7], 12.34);

  const pdf = await createTaxReportPdf(data);
  const pdfBytes = await pdf.save({ useObjectStreams: false });
  assert.ok(pdf.getPageCount() > 6, 'Long item list must paginate');
  assert.ok(pdf.getPage(0).getWidth() > pdf.getPage(0).getHeight(), 'Report pages stay landscape');
  const content = Buffer.from(pdfBytes).toString('latin1');
  assert.ok(content.startsWith('%PDF-'));
  assert.ok(content.includes('LAST-ANNUAL-ITEM'));
  assert.ok(content.includes('Kreditplan'));
  assert.ok(content.includes('TRIP-PURPOSE'));
  assert.ok(content.includes('receipt.pdf'));
  assert.ok(content.includes('Trip purchase'));
  assert.ok(content.includes('Belegung'));
  assert.ok(content.includes('Reinigungspauschalen'));
  assert.ok(content.includes('Jahressummen'));
  assert.ok(content.includes('Deichstraße 1'));
  assert.ok(content.includes('Steuerberatung Muster'));
  assert.ok(content.includes('BOOK-123'));
  const csv = taxReportCsv(data);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"Steuerjahr";"Bereich";"Wohnung";"Zeitraum/Datum"'));
  assert.ok(csv.includes('"2026";"Fahrten Einzelposten";"Dünenblick & Meer";"2026-01-30";"TRIP-PURPOSE";"235,75";"km";"120,25";"115,5"'));
  assert.ok(csv.includes('OpenRouteService'));
  assert.ok(csv.includes('"2026";"Vermietungen (keine Zahlungen)";"Dünenblick & Meer";"2026-02-01 – 2026-02-04";"Buchungsnummer";"BOOK-123"'));
  assert.ok(csv.includes('"2026";"Objektdaten";"Dünenblick & Meer";"2026";"Gebäudewert";"110000";"EUR"'));
  assert.ok(csv.includes('"2026";"Objektdaten";"Dünenblick & Meer";"2026";"Übergabedatum (AfA-Beginn)";"2021-07-01";""'));
  assert.ok(csv.includes('"2026";"Mandant & Steuerberater";"Erika Muster";"2026";"tax_id";"12345678901"'));
  assert.ok(csv.includes('"2026";"Fahrtbelege";"Dünenblick & Meer";"2026-01-31";"Rechnung: Trip purchase";"12,34";"EUR"'));
  for (const expected of ['TRIP-PURPOSE', 'Belegung', 'Mieteinnahmen', 'Reinigungspauschalen', '235,75', 'LAST-ANNUAL-ITEM', 'receipt.pdf']) assert.ok(csv.includes(expected));
  assert.ok(taxReportCsv({ ...data, trips: { ...data.trips, entries: [{ ...data.trips.entries[0], purpose: '=DANGEROUS()' }] } }).includes("'=DANGEROUS()"));
  assert.ok(content.includes('1.000,11'));
  assert.ok(content.includes(`Seite ${pdf.getPageCount()} / ${pdf.getPageCount()}`));
  assert.ok((content.match(/Datum/g) ?? []).length > 1, 'Item headers must repeat across pages');
  const selectedPdf = await createTaxReportPdf(data, { includedSheets: ['Jahresübersicht', 'Hinweise'] });
  assert.equal(selectedPdf.getPageCount(), 2, 'PDF export must contain only selected tables');
  const selectedContent = Buffer.from(await selectedPdf.save({ useObjectStreams: false })).toString('latin1');
  assert.ok(selectedContent.includes('Jahresübersicht'));
  assert.ok(!selectedContent.includes('Kreditplan Einzelposten'));
  const invoice = await PDFDocument.create();
  invoice.addPage([300, 400]);
  invoice.addPage([600, 400]);
  const invoiceBytes = await invoice.save();
  const attachmentPdf = await createTaxReportPdf(data, {
    includedSheets: ['Jahresübersicht'],
    attachments: [{ name: 'rechnung.pdf', mimeType: 'application/pdf', data: invoiceBytes.buffer.slice(invoiceBytes.byteOffset, invoiceBytes.byteOffset + invoiceBytes.byteLength) }],
  });
  const attachmentContent = Buffer.from(await attachmentPdf.save({ useObjectStreams: false })).toString('latin1');
  assert.equal(attachmentPdf.getPageCount(), 4, 'Every source PDF page is included in the report');
  assert.ok(attachmentPdf.getPage(0).getWidth() > attachmentPdf.getPage(0).getHeight(), 'Report pages stay landscape');
  assert.ok(attachmentPdf.getPage(1).getWidth() < attachmentPdf.getPage(1).getHeight(), 'Attachment reference pages are portrait');
  assert.equal(attachmentPdf.getPage(2).getWidth(), 300, 'The first original PDF page follows its reference');
  assert.equal(attachmentPdf.getPage(2).getHeight(), 400);
  assert.equal(attachmentPdf.getPage(3).getWidth(), 600, 'All original PDF pages retain their dimensions');
  assert.equal(attachmentPdf.getPage(3).getHeight(), 400);
  assert.ok(attachmentContent.includes('Keine zugeordnete Buchung oder Fahrtbeleg'), 'Unlinked files must be labeled honestly');
  assert.ok(attachmentContent.includes('/F (rechnung.pdf)'));
  assert.ok(attachmentContent.includes('/EmbeddedFiles'), 'PDF attachments must be embedded files');
  assert.ok(attachmentContent.includes('/Type /EmbeddedFile'), 'PDF attachment bytes are included in the exported document');
  const rootReference = attachmentContent.match(/\/Root (\d+) 0 R/);
  assert.ok(rootReference, 'PDF must contain a catalog root');
  assert.match(attachmentContent, new RegExp(`${rootReference[1]} 0 obj[\\s\\S]*?/Type /Catalog`), 'PDF root must reference its catalog');
  for (const [name, encoded] of [
    ['wide.png', 'iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAYAAADDhn8LAAABYUlEQVR4nO3OoQHAIAAEMUbv5jBB9b2IiM85373AjzwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDsCwPwLI8AMvyACzLA7AsD8CyPADL8gAsywOwLA/AsjwAy/IALMsDMOwBUOW/H29SrakAAAAASUVORK5CYII=', 2],
    ['portrait.png', 'iVBORw0KGgoAAAANSUhEUgAAAGQAAADICAYAAAAePETBAAAB1ElEQVR4nO3RoQ0AMQDEsI7+m7f4J8gBA/NIOee7lyF5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gAMmZYHYMi0PABDpuUBGDItD8CQaXkAhkzLAzBkWh6AIdPyAAyZlgdgyLQ8AEOm5QEYMi0PwJBpeQCGTMsDMGRaHoAh0/IADJmWB2DItDwAQ6blARgyLQ/AkGl5AIZMywMwZFoegCHT8gB+HqdQvx+jEgRuAAAAAElFTkSuQmCC', 0.5],
  ]) {
    const header = Buffer.from(encoded, 'base64');
    const png = makePng(header.readUInt32BE(16), header.readUInt32BE(20));
    const imagePdf = await createTaxReportPdf(data, {
      includedSheets: ['Jahresübersicht'],
      attachments: [{ id: 3, name, mimeType: 'image/png', data: Uint8Array.from(png).buffer }],
    });
    const imageBytes = Buffer.from(await imagePdf.save({ useObjectStreams: false }));
    assert.equal(imagePdf.getPageCount(), 2, 'Images must be rendered as report pages');
    const page = imagePdf.getPage(1);
    assert.ok(page.getWidth() < page.getHeight(), 'Image page must be portrait');
    assert.ok(imageBytes.toString('latin1').includes('/Subtype /Image'), 'Image is rendered on the report page');
    const pageContent = imageBytes.toString('latin1');
    assert.ok(pageContent.includes('Buchung #123'), 'Attachment references the linked transaction');
    assert.ok(pageContent.includes('Fahrtbeleg #2'), 'Attachment includes linked trip evidence');
    assert.ok(pageContent.includes('Item 0'), 'Attachment includes transaction details');
    assert.ok(imageBytes.toString('latin1').includes(' cm'), `${name} placement must preserve image dimensions`);
  }
  const detailPdf = await createTaxReportPdf(data, { includedSheets: ['Einzelposten'] });
  assert.ok(Buffer.from(await detailPdf.save({ useObjectStreams: false })).toString('latin1').includes('Buchung #123'), 'Payment table includes matching transaction reference');
  const tripPdf = await createTaxReportPdf(data, { includedSheets: ['Fahrtbelege'] });
  assert.ok(Buffer.from(await tripPdf.save({ useObjectStreams: false })).toString('latin1').includes('Fahrtbeleg #2'), 'Trip evidence table includes matching reference');
  const manyEvidence = Array.from({ length: 60 }, (_, i) => ({ ...data.trips.evidence[0], id: i + 1, description: `Beleg ${i} `.repeat(8) }));
  const paginatedPdf = await createTaxReportPdf({ ...data, trips: { ...data.trips, evidence: manyEvidence } }, {
    includedSheets: ['Jahresübersicht'],
    attachments: [{ id: 3, name: 'beleg-viele.png', mimeType: 'image/png', data: Uint8Array.from(makePng(100, 200)).buffer }],
  });
  assert.ok(paginatedPdf.getPageCount() > 2);
  const paginatedContent = Buffer.from(await paginatedPdf.save({ useObjectStreams: false })).toString('latin1');
  assert.ok(paginatedContent.includes('beleg-viele.png'), 'The attachment remains identified after its reference table paginates');

  let downloaded;
  let name;
  let clicked = false;
  const originalCreateUrl = URL.createObjectURL;
  const originalRevokeUrl = URL.revokeObjectURL;
  URL.createObjectURL = (blob) => { downloaded = blob; return 'blob:fixture'; };
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement: () => ({ set download(value) { name = value; }, click: () => { clicked = true; } }),
  };
  globalThis.window = { setTimeout: (callback) => callback() };
  try {
    await exportTaxReport(data, 'xlsx');
    assert.ok(clicked);
    assert.equal(name, 'steueruebersicht-2026-wohnung-4.xlsx');
    assert.equal(downloaded.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const archive = unzipSync(new Uint8Array(await downloaded.arrayBuffer()));
    const xml = strFromU8(archive['xl/worksheets/sheet2.xml']);
    assert.equal((xml.match(/<row /g) ?? []).length, 610);
    assert.ok(xml.includes('LAST-ANNUAL-ITEM &lt;&amp;&gt; =1+1'));
    assert.ok(xml.includes('<v>0.01</v>'));
    assert.ok(xml.includes('s="2"><v>0.01</v>'), 'Tax money cells must use two decimal places');
    assert.ok(xml.includes('<cols>'), 'Excel columns should fit report data');
    assert.ok(!xml.includes('Vorläufig ansetzbar (ohne Aufteilung)'), 'The removed Einzelposten column is absent from Excel');
    assert.ok(strFromU8(archive['xl/styles.xml']).includes('numFmtId="4"'), 'Use locale-aware monetary number formatting');
    assert.ok(!xml.includes('<f>'), 'Descriptions must be strings, not Excel formulas');
    assert.ok(strFromU8(archive['xl/workbook.xml']).includes('Kreditplan (nicht gebucht)'));
    assert.equal(Object.keys(archive).filter((path) => path.startsWith('xl/worksheets/')).length, 15);
    assert.ok(strFromU8(archive['xl/worksheets/sheet8.xml']).includes('TRIP-PURPOSE'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet9.xml']).includes('receipt.pdf'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet11.xml']).includes('Wohnungstage'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet12.xml']).includes('BOOK-123'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet13.xml']).includes('Deichstraße 1'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet14.xml']).includes('12345678901'));
    assert.ok(strFromU8(archive['xl/worksheets/sheet9.xml']).includes('s="2"><v>12.34</v>'));
    await exportTaxReport(data, 'pdf');
    assert.equal(name, 'steueruebersicht-2026-wohnung-4.pdf');
    assert.equal(downloaded.type, 'application/pdf');
    assert.ok((await downloaded.arrayBuffer()).byteLength > 0);
    await exportTaxReport(data, 'csv');
    assert.equal(name, 'steueruebersicht-2026-wohnung-4.csv');
    assert.equal(downloaded.type, 'text/csv;charset=utf-8');
    assert.ok((await downloaded.text()).includes('TRIP-PURPOSE'));
    await assert.rejects(exportTaxReport({ ...data, entries: Array(100001).fill(data.entries[0]) }, 'xlsx'), /100.000/);
  } finally {
    URL.createObjectURL = originalCreateUrl;
    URL.revokeObjectURL = originalRevokeUrl;
    delete globalThis.window;
    delete globalThis.document;
  }
  console.log('Tax export checks passed: wage-certificate deductions, rental-only effects and privacy guards, numeric XLSX cells, complete items, monthly/year sums, multi-page PDF, separated loan forecasts.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
