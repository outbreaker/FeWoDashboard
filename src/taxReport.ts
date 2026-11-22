import { downloadWorkbook, WorkbookSheet, WorkbookValue } from './xlsx';

export interface TaxMonth {
  month: string; income: number; expenses: number; deductible_expenses: number; afa: number;
  cash_result: number; taxable_result_after_afa: number;
}
export interface TaxData {
  year: number; properties: Array<{
    id: number; name: string; address?: string; description?: string; purchase_price?: number;
    building_price?: number | null; inventory_price?: number; purchase_date?: string | null;
    living_area?: number | null; building_share?: number; land_share?: number; depreciation_rate?: number;
  }>;
  tax_profile?: TaxAdvisorProfile;
  categories: Array<{ kind: 'income' | 'expense'; category: string; months: number[]; total: number }>;
  entries: Array<{ transaction_id?: number | null; document_id?: number | null; property_id: number; property_name: string; date: string; kind: 'income' | 'expense'; category: string; amount: number; description: string; deductible: boolean }>;
  bookings: Array<{ property_id: number; property_name: string; booking_number: string; platform: string; arrival: string; departure: string; amount: number; fees: number; payout: number }>;
  monthly: TaxMonth[];
  income: number; expenses: number; deductible_expenses: number;
  afa: Array<{ property_id: number; property_name: string; annual_afa: number; year_afa: number; cumulative_afa: number; remaining_depreciable: number; months: number[] }>;
  afa_total: number; interest_expenses: number; taxable_result_before_afa: number; taxable_result_after_afa: number; cash_result: number;
  loan_monthly: Array<{ month: string; payment: number; interest: number; principal: number; extra_payment: number }>;
  loan_entries: Array<{ loan_id: number; property_name: string; bank: string; date: string; payment: number; interest: number; principal: number; extra_payment: number; balance: number }>;
  groups: Array<{ kind: 'income' | 'expense'; group: string; months: number[]; total: number }>;
  occupancy: {
    monthly: OccupancyMonth[]; annual: OccupancyTotals;
    properties: Array<{ property_id: number; property_name: string; monthly: OccupancyMonth[]; annual: OccupancyTotals }>;
  };
  trips: {
    entries: Array<{ id: number; property_id: number; property_name: string; date: string; return_date: string | null; purpose: string; outbound_km: number; return_km: number; km: number; reported_outbound_km: number; reported_return_km: number; reported_km: number; distance_source: string; route_provider?: string | null; distance_note: string; evidence: TaxTripEvidence[] }>;
    evidence: TaxTripEvidence[];
    monthly: Array<{ month: string; count: number; km: number }>; annual: { count: number; km: number };
  };
}
export interface TaxAdvisorProfile {
  client_name: string; client_address: string; tax_number: string; tax_id: string;
  advisor_name: string; advisor_email: string; advisor_phone: string;
}
export interface TaxReportAttachment {
  id?: number;
  name: string;
  mimeType: string;
  data: ArrayBuffer;
}
export interface TaxReportExportOptions {
  includedSheets?: string[];
  attachments?: TaxReportAttachment[];
}
export interface TaxPdfPreferences {
  excludedSheets: string[];
  includeDocuments: boolean;
}
const taxPdfPreferencesKey = 'fewo-tax-pdf-preferences';
export function loadTaxPdfPreferences(): TaxPdfPreferences {
  const defaults = { excludedSheets: [], includeDocuments: false };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(taxPdfPreferencesKey) ?? 'null');
    if (!saved || typeof saved !== 'object') return defaults;
    const value = saved as Partial<TaxPdfPreferences>;
    if (!Array.isArray(value.excludedSheets) || !value.excludedSheets.every((name) => typeof name === 'string') || typeof value.includeDocuments !== 'boolean') return defaults;
    return { excludedSheets: value.excludedSheets, includeDocuments: value.includeDocuments };
  } catch {
    return defaults;
  }
}
export function saveTaxPdfPreferences(preferences: TaxPdfPreferences): boolean {
  try {
    localStorage.setItem(taxPdfPreferencesKey, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}
function embedPdfAttachments(doc: { internal: { events: { subscribe: (topic: string, callback: () => void) => void; }; newObject: () => number; out: (value: string) => void; putStream: (options: { data: string; filters: string[] }) => void; pdfEscape: (value: string) => string } }, attachments: TaxReportAttachment[]): void {
  const files = attachments.filter((attachment) => !['image/jpeg', 'image/png'].includes(attachment.mimeType));
  if (!files.length) return;
  const references: Array<{ name: string; object: number }> = [];
  for (const attachment of files) {
    const fileObject = doc.internal.newObject();
    doc.internal.out(`<< /Type /EmbeddedFile /Subtype /${attachment.mimeType.replace('/', '#2F')} >>`);
    const bytes = new Uint8Array(attachment.data);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    doc.internal.putStream({ data: binary, filters: [] });
    doc.internal.out('endobj');
    const specification = doc.internal.newObject();
    const escapedName = doc.internal.pdfEscape(attachment.name);
    doc.internal.out(`<< /Type /Filespec /F (${escapedName}) /UF (${escapedName}) /EF << /F ${fileObject} 0 R >> >>`);
    doc.internal.out('endobj');
    references.push({ name: attachment.name, object: specification });
  }
  const names = doc.internal.newObject();
  doc.internal.out(`<< /Names [${references.map(({ name, object }) => `(${doc.internal.pdfEscape(name)}) ${object} 0 R`).join(' ')}] >>`);
  doc.internal.out('endobj');
  doc.internal.events.subscribe('putCatalog', () => {
    doc.internal.out(`/Names << /EmbeddedFiles ${names} 0 R >>`);
  });
}
export const emptyTaxAdvisorProfile: TaxAdvisorProfile = {
  client_name: '', client_address: '', tax_number: '', tax_id: '',
  advisor_name: '', advisor_email: '', advisor_phone: '',
};
export interface GermanIncomeTaxEstimate {
  taxWithoutRental: number; taxWithRental: number; rentalTaxEffect: number; estimatedRefund: number | null;
}
interface GermanIncomeTaxEstimateInput {
  year: number; taxableIncome: number; spouseTaxableIncome?: number;
  rentalResult: number; incomeTaxPaid?: number | null; jointAssessment: boolean;
}

function incomeTaxAtTariff(income: number, year: number): number {
  const tariff = year === 2025
    ? { basic: 12096, second: 17443, third: 68480, firstRate: 932.30, secondRate: 176.64, secondOffset: 1015.13, thirdOffset: 10911.92, topOffset: 19246.67 }
    : { basic: 12348, second: 17799, third: 69878, firstRate: 914.51, secondRate: 173.10, secondOffset: 1034.87, thirdOffset: 11135.63, topOffset: 19470.34 };
  const x = Math.max(0, Math.floor(income));
  if (x <= tariff.basic) return 0;
  if (x <= tariff.second) {
    const y = (x - tariff.basic) / 10000;
    return Math.round((tariff.firstRate * y + 1400) * y);
  }
  if (x <= tariff.third) {
    const z = (x - tariff.second) / 10000;
    return Math.round((tariff.secondRate * z + 2397) * z + tariff.secondOffset);
  }
  if (x <= 277825) return Math.round(0.42 * x - tariff.thirdOffset);
  return Math.round(0.45 * x - tariff.topOffset);
}

export function estimateGermanIncomeTax(input: GermanIncomeTaxEstimateInput): GermanIncomeTaxEstimate {
  const values = [input.taxableIncome, input.spouseTaxableIncome ?? 0, input.rentalResult];
  if (![2025, 2026].includes(input.year) || values.some((value) => !Number.isFinite(value))
    || input.taxableIncome < 0 || (input.spouseTaxableIncome ?? 0) < 0
    || (input.incomeTaxPaid != null && (!Number.isFinite(input.incomeTaxPaid) || input.incomeTaxPaid < 0))) {
    throw new RangeError('Bitte prüfen Sie Steuerjahr und Einkommensangaben.');
  }
  const householdIncome = input.taxableIncome + (input.jointAssessment ? input.spouseTaxableIncome ?? 0 : 0);
  const calculate = (income: number) => input.jointAssessment
    ? incomeTaxAtTariff(income / 2, input.year) * 2
    : incomeTaxAtTariff(income, input.year);
  const taxWithoutRental = calculate(householdIncome);
  const taxWithRental = calculate(Math.max(0, householdIncome + input.rentalResult));
  return {
    taxWithoutRental, taxWithRental, rentalTaxEffect: taxWithRental - taxWithoutRental,
    estimatedRefund: input.incomeTaxPaid == null ? null : input.incomeTaxPaid - taxWithRental,
  };
}
export interface TaxTripEvidence {
  id: number; trip_id: number; document_id: number | null; document_name: string | null;
  evidence_type: 'receipt' | 'proof'; evidence_date: string; description: string;
  amount: number | null; trip_date: string; return_date: string | null; purpose: string; property_name: string;
}
export interface OccupancyTotals {
  rented_days: number; vacant_days: number; own_use_days: number; unavailable_days: number; conflict_days: number; calendar_days: number;
}
export interface OccupancyMonth extends OccupancyTotals { month: string }

export const taxMoney = (value: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
function routeSourceLabel(source: string, provider?: string | null): string {
  if (source !== 'route') return 'Manuell';
  return provider === 'openrouteservice' ? 'OpenRouteService (© OpenStreetMap contributors)' : 'Google Maps Routes';
}
export const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat('de-DE', { month: 'short' }).format(new Date(2026, index, 1)));
export const taxReportNotes = [
  'Alle Beträge in EUR. Nur erfasste Einnahmen, Ausgaben und Grundsteuerzahlungen; regelmäßige Kosten und Kreditpläne sind keine bezahlten Buchungen.',
  'Tilgung, unaufgeteilte Kreditraten und Anschaffungen werden nicht sofort abgezogen. Tatsächlich gezahlte Kreditzinsen als Zinsen erfassen; Anschaffungen vom Steuerberater auf Sofortabzug/Aktivierung prüfen lassen.',
  'Grundsteuerzahlungen mit identischer Wohnung, Datum und Betrag einer Grundsteuer-Transaktion werden nicht erneut gezählt.',
  'Die vereinfachte AfA wird nur auf den Gebäudewert berechnet und ab dem Kaufmonat auf aktive Monate verteilt. Inventar ist nicht enthalten; Monatswerte ergeben centgenau die Jahres-AfA.',
  'Kreditplanwerte einschließlich Sondertilgungen sind separat ausgewiesen und nicht in Steuer- oder Zahlungssummen enthalten.',
  'Vereinfachte Auswertung, keine Steuerberatung. Abziehbarkeit und AfA (insbesondere Inventar, Eigennutzung und Kaufnebenkosten) fachlich prüfen lassen.',
  'Mieteinnahmen und Reinigungspauschalen getrennt buchen. Alte Airbnb-/Booking.com-/Direktbuchungsbeträge bleiben unaufgeteilt. Buchungsimporte erzeugen keine Zahlung; Provisionen und Bruttoerlöse zusätzlich korrekt buchen, Nettoauszahlungen nicht doppelt zählen.',
  'Belegung zählt Kalendertage/Nächte: Anreise inklusive, Abreise exklusiv, überlappende Buchungen pro Wohnung nur einmal. Leap Years und Jahresgrenzen werden berücksichtigt. Summen über mehrere Wohnungen sind Wohnungstage.',
  'Eigennutzung muss im Kalender ausdrücklich erfasst werden. Alte/sonstige Sperrungen werden als ungeklärt ausgewiesen, nicht als Eigennutzung geraten. Leerstand sind freie Tage. Kalender umfasst das ganze Jahr; Erwerbs-/Verkaufs- und Vermietungsbereitschaft fachlich prüfen.',
  'Konflikttage weisen Überschneidungen von Vermietung, Eigennutzung oder Sperrung aus. Für die Tagespartition hat Vermietung Vorrang. Bei Konflikten oder unvollständigen Kalenderdaten keine steuerliche Aufteilung ableiten.',
  'Fahrten enthalten Hin- und Rückfahrtdatum, Zweck, Kilometer und zugeordnete Belege/Nachweise. Die Belegbeträge werden nicht automatisch als bezahlte Ausgaben oder Kilometerpauschale gebucht.',
  'Ausgaben und Ergebnis sind vor individueller steuerlicher Prüfung und Eigennutzungsaufteilung. Reparaturen/Renovierungen können ebenfalls aktivierungspflichtig sein. Keine automatische Kürzung anhand der Belegung.',
  'Buchungen zeigen Vermietungszeiträume und Plattformwerte; sie sind keine bezahlten Transaktionen und fließen nicht in die EÜR-Summen ein.',
];

export function taxSummaryRows(data: TaxData): WorkbookValue[][] {
  const metric = (label: string, key: keyof Omit<TaxMonth, 'month'>) => [label, ...data.monthly.map((month) => month[key]), Math.round(data.monthly.reduce((sum, month) => sum + Math.round(month[key] * 100), 0)) / 100];
  return [
    ...data.categories.map((row) => [`${row.kind === 'income' ? 'Einnahmen' : 'Ausgaben'}: ${row.category}`, ...row.months, row.total]),
    ...data.afa.map((row) => [`Abschreibung: ${row.property_name}`, ...row.months, row.year_afa]),
    metric('Summe Einnahmen', 'income'),
    metric('Summe bezahlte Ausgaben (inkl. Kreditbuchungen)', 'expenses'),
    metric('Vorläufig ansetzbare Ausgaben (ohne AfA/Anschaffungen)', 'deductible_expenses'),
    metric('Summe Abschreibung (AfA)', 'afa'),
    ['Summe abziehbare Ausgaben inkl. AfA', ...data.monthly.map((month) => Math.round((month.deductible_expenses + month.afa) * 100) / 100), Math.round((data.deductible_expenses + data.afa_total) * 100) / 100],
    metric('Zahlungsüberschuss (ohne Planwerte / AfA)', 'cash_result'),
    metric('Vorläufiges Ergebnis nach AfA, vor Eigennutzungsaufteilung', 'taxable_result_after_afa'),
  ];
}

export function taxReportSheets(data: TaxData): WorkbookSheet[] {
  const loanRows = [
    ['Raten gesamt', 'payment'], ['Zinsen laut Plan', 'interest'], ['Tilgung gesamt', 'principal'], ['Davon Sondertilgung', 'extra_payment'],
  ] as const;
  const occupancyRows = [
    ['Vermietete Tage', 'rented_days'], ['Leerstand (freie Tage)', 'vacant_days'], ['Eigennutzung', 'own_use_days'],
    ['Sonstige Sperrung / ungeklärt', 'unavailable_days'], ['Konflikttage (prüfen)', 'conflict_days'], ['Kalendertage gesamt', 'calendar_days'],
  ] as const;
  const sheets: WorkbookSheet[] = [
    { name: 'Jahresübersicht', rows: [['Posten (EUR)', ...monthNames, `Jahr ${data.year}`], ...taxSummaryRows(data)] },
    { name: 'Einzelposten', rows: [['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag (EUR)', 'Vorläufig ansetzbar (ohne Aufteilung)', 'Beschreibung'], ...data.entries.map((row) => [row.date, row.property_name, row.kind === 'income' ? 'Einnahme' : 'Ausgabe', row.category, row.amount, row.deductible ? 'Prüfen (vorläufig)' : 'Kein Sofortabzug', row.description])] },
    { name: 'AfA', rows: [['Ferienwohnung', ...monthNames, `AfA ${data.year} (EUR)`, 'Kumuliert (EUR)', 'Verbleibend (EUR)'], ...data.afa.map((row) => [row.property_name, ...row.months, row.year_afa, row.cumulative_afa, row.remaining_depreciable])] },
    { name: 'Kreditplan (nicht gebucht)', rows: [['Planwerte (EUR)', ...monthNames, `Jahr ${data.year}`], ...loanRows.map(([label, key]) => [label, ...data.loan_monthly.map((row) => row[key]), Math.round(data.loan_monthly.reduce((sum, row) => sum + Math.round(row[key] * 100), 0)) / 100])] },
    { name: 'Kreditplan Einzelposten', rows: [['Datum laut Plan', 'Ferienwohnung', 'Bank', 'Rate inkl. Sondertilgung (EUR)', 'Zinsen (EUR)', 'Tilgung gesamt (EUR)', 'Davon Sondertilgung (EUR)', 'Restschuld laut Plan (EUR)'], ...data.loan_entries.map((row) => [row.date, row.property_name, row.bank, row.payment, row.interest, row.principal, row.extra_payment, row.balance])] },
    { name: 'Einnahmen-Ausgabengruppen', rows: [['Gruppe (EUR)', ...monthNames, `Jahr ${data.year}`], ...data.groups.map((row) => [`${row.kind === 'income' ? 'Einnahmen' : 'Ausgaben'}: ${row.group}`, ...row.months, row.total])] },
    { name: 'Fahrten Monatswerte', rows: [['Fahrten', ...monthNames, `Jahr ${data.year}`], ['Anzahl Fahrten', ...data.trips.monthly.map((row) => row.count), data.trips.annual.count], ['Kilometer gesamt (km)', ...data.trips.monthly.map((row) => row.km), data.trips.annual.km]] },
    { name: 'Fahrten Einzelposten', rows: [['Hinfahrt', 'Rückfahrt', 'Ferienwohnung', 'Zweck', 'Hin (km im Steuerjahr)', 'Zurück (km im Steuerjahr)', 'Gesamt (km im Steuerjahr)', 'Streckenquelle', 'Nachweis / Anmerkung', 'Belege / Nachweise'], ...data.trips.entries.map((row) => [row.date, row.return_date ?? '', row.property_name, row.purpose, row.reported_outbound_km, row.reported_return_km, row.reported_km, routeSourceLabel(row.distance_source, row.route_provider), row.distance_note, row.evidence.map((item) => `${item.evidence_type === 'receipt' ? 'Rechnung' : 'Nachweis'}: ${item.description}${item.document_name ? ` (${item.document_name})` : ''}`).join('; ')])] },
    { name: 'Fahrtbelege', rows: [['Datum', 'Ferienwohnung', 'Hinfahrt', 'Rückfahrt', 'Reisegrund', 'Art', 'Beschreibung', 'Betrag (EUR)', 'Datei'], ...data.trips.evidence.map((item) => [item.evidence_date, item.property_name, item.trip_date, item.return_date ?? '', item.purpose, item.evidence_type === 'receipt' ? 'Rechnung' : 'Nachweis', item.description, item.amount, item.document_name ?? ''])] },
    { name: 'Belegung', rows: [['Wohnung / Belegung (Tage)', ...monthNames, `Jahr ${data.year}`], ...occupancyRows.map(([label, key]) => [`Alle Wohnungen: ${label}`, ...data.occupancy.monthly.map((row) => row[key]), data.occupancy.annual[key]]), ...data.occupancy.properties.flatMap((property) => occupancyRows.map(([label, key]) => [`${property.property_name}: ${label}`, ...property.monthly.map((row) => row[key]), property.annual[key]]))] },
    { name: 'Jahressummen', rows: [
      ['Dimension', 'Posten', 'Wohnung', `Jahr ${data.year}`, 'Einheit'],
      ...taxSummaryRows(data).map((row) => ['Finanzen', row[0], 'Auswahl gesamt', row[row.length - 1], 'EUR']),
      ...data.groups.map((row) => [row.kind === 'income' ? 'Einnahmengruppen' : 'Ausgabengruppen', row.group, 'Auswahl gesamt', row.total, 'EUR']),
      ['Fahrten', 'Anzahl', 'Auswahl gesamt', data.trips.annual.count, 'Fahrten'],
      ['Fahrten', 'Strecke', 'Auswahl gesamt', data.trips.annual.km, 'km'],
      ...occupancyRows.map(([label, key]) => ['Belegung', label, 'Auswahl gesamt', data.occupancy.annual[key], 'Wohnungstage']),
      ...data.occupancy.properties.flatMap((property) => occupancyRows.map(([label, key]) => ['Belegung', label, property.property_name, property.annual[key], 'Tage'])),
      ...loanRows.map(([label, key]) => ['Kreditplan (nicht gebucht)', label, 'Auswahl gesamt', Math.round(data.loan_monthly.reduce((sum, row) => sum + Math.round(row[key] * 100), 0)) / 100, 'EUR']),
    ] },
    { name: 'Vermietungen', rows: [
      ['Ferienwohnung', 'Buchungsnummer', 'Plattform', 'Anreise', 'Abreise', 'Betrag (EUR)', 'Gebühren (EUR)', 'Auszahlung (EUR)', 'Hinweis'],
      ...data.bookings.map((booking) => [
        booking.property_name, booking.booking_number, booking.platform, booking.arrival, booking.departure,
        booking.amount, booking.fees, booking.payout, 'Buchungsdaten, nicht als Zahlung gebucht',
      ]),
    ] },
    { name: 'Objektdaten', rows: [
      ['Ferienwohnung', 'Adresse', 'Kaufdatum', 'Kaufpreis (EUR)', 'Gebäudewert (EUR)', 'Inventar (EUR)', 'Wohnfläche (m²)', 'Gebäudeanteil (%)', 'Grundanteil (%)', 'AfA-Satz (%)', 'Beschreibung'],
      ...data.properties.map((property) => [
        property.name, property.address ?? '', property.purchase_date ?? '', property.purchase_price ?? 0,
        property.building_price ?? 0, property.inventory_price ?? 0, property.living_area ?? '',
        property.building_share ?? 0, property.land_share ?? 0, property.depreciation_rate ?? 0, property.description ?? '',
      ]),
    ] },
    { name: 'Mandant & Steuerberater', rows: [
      ['Angabe', 'Wert'],
      ['Mandant', data.tax_profile?.client_name ?? ''],
      ['Anschrift', data.tax_profile?.client_address ?? ''],
      ['Steuernummer', data.tax_profile?.tax_number ?? ''],
      ['Steuer-ID', data.tax_profile?.tax_id ?? ''],
      ['Steuerberater', data.tax_profile?.advisor_name ?? ''],
      ['E-Mail Steuerberater', data.tax_profile?.advisor_email ?? ''],
      ['Telefon Steuerberater', data.tax_profile?.advisor_phone ?? ''],
    ] },
    { name: 'Hinweise', rows: [['Steuerübersicht', String(data.year)], ['Ferienwohnungen', data.properties.map((property) => property.name).join(', ') || 'Keine Ferienwohnungen'], ...taxReportNotes.map((note) => ['Hinweis', note])] },
  ];
  return sheets.map((sheet, index) => ({
    ...sheet,
    numericFormat: [9, 12, 13].includes(index) ? undefined : 'money',
    columnWidths: [0, 3, 5, 6, 9].includes(index) ? [55, ...Array(13).fill(14)]
      : index === 1 ? [14, 36, 14, 24, 18, 24, 72]
      : index === 2 ? [36, ...Array(15).fill(18)]
      : index === 4 ? [14, 36, 24, ...Array(5).fill(28)]
      : index === 7 ? [14, 14, 36, 55, 18, 18, 18, 24, 55, 80]
      : index === 8 ? [14, 36, 14, 14, 55, 18, 80, 18, 55]
      : index === 10 ? [28, 64, 36, 20, 18]
        : index === 11 ? [36, 28, 22, 14, 14, 18, 18, 18, 48]
          : index === 12 ? [36, 40, 16, 20, 20, 18, 18, 18, 18, 18, 72]
            : index === 13 ? [36, 80] : [24, 125],
  }));
}

export function taxReportCsv(data: TaxData): string {
  const rows: WorkbookValue[][] = [['Steuerjahr', 'Bereich', 'Wohnung', 'Zeitraum/Datum', 'Posten', 'Wert', 'Einheit', 'Hin (km)', 'Zurück (km)', 'Beschreibung/Quelle']];
  const append = (area: string, property: string, period: string, label: WorkbookValue, value: WorkbookValue, unit: string, description = '', outbound: WorkbookValue = null, inbound: WorkbookValue = null) => {
    rows.push([String(data.year), area, property, period, label, value, unit, outbound, inbound, description]);
  };
  const sheets = taxReportSheets(data);
  for (const index of [0, 3, 5, 6]) {
    const sheet = sheets[index];
    for (const row of sheet.rows.slice(1)) {
      const unit = index === 6 ? row[0] === 'Anzahl Fahrten' ? 'Fahrten' : 'km' : 'EUR';
      for (let month = 0; month < 12; month++) append(sheet.name, 'Auswahl gesamt (siehe Posten)', `${data.year}-${String(month + 1).padStart(2, '0')}`, row[0], row[month + 1], unit);
      append(sheet.name, 'Auswahl gesamt (siehe Posten)', String(data.year), row[0], row[13], unit);
    }
    for (const property of [{ property_name: 'Auswahl gesamt', ...data.occupancy }, ...data.occupancy.properties]) {
      for (const key of ['rented_days', 'vacant_days', 'own_use_days', 'unavailable_days', 'conflict_days', 'calendar_days'] as const) {
        for (const month of property.monthly) append('Belegung', property.property_name, month.month, key, month[key], property.property_name === 'Auswahl gesamt' ? 'Wohnungstage' : 'Tage');
        append('Belegung', property.property_name, String(data.year), key, property.annual[key], property.property_name === 'Auswahl gesamt' ? 'Wohnungstage' : 'Tage');
      }
    }
  }
  for (const entry of data.entries) append('Zahlungen', entry.property_name, entry.date, `${entry.kind}: ${entry.category}`, entry.amount, 'EUR', entry.description);
  for (const booking of data.bookings) {
    for (const [label, value, unit] of [
      ['Buchungsnummer', booking.booking_number, ''], ['Plattform', booking.platform, ''],
      ['Anreise', booking.arrival, ''], ['Abreise', booking.departure, ''],
      ['Betrag', booking.amount, 'EUR'], ['Gebühren', booking.fees, 'EUR'], ['Auszahlung', booking.payout, 'EUR'],
    ] as const) append('Vermietungen (keine Zahlungen)', booking.property_name, `${booking.arrival} – ${booking.departure}`, label, value, unit);
  }
  for (const property of data.properties) {
    for (const [label, value, unit] of [
      ['Adresse', property.address ?? '', ''], ['Kaufdatum', property.purchase_date ?? '', ''],
      ['Kaufpreis', property.purchase_price ?? 0, 'EUR'], ['Gebäudewert', property.building_price ?? 0, 'EUR'],
      ['Inventar', property.inventory_price ?? 0, 'EUR'], ['Wohnfläche', property.living_area ?? '', 'm²'],
      ['Gebäudeanteil', property.building_share ?? 0, '%'], ['Grundanteil', property.land_share ?? 0, '%'],
      ['AfA-Satz', property.depreciation_rate ?? 0, '%'], ['Beschreibung', property.description ?? '', ''],
    ] as const) append('Objektdaten', property.name, String(data.year), label, value, unit);
  }
  const profile = data.tax_profile ?? emptyTaxAdvisorProfile;
  for (const [label, value] of Object.entries(profile)) {
    append('Mandant & Steuerberater', profile.client_name || 'Mandant', String(data.year), label, value, '');
  }
  for (const property of data.afa) {
    property.months.forEach((value, index) => append('AfA', property.property_name, `${data.year}-${String(index + 1).padStart(2, '0')}`, 'Abschreibung', value, 'EUR'));
    append('AfA', property.property_name, String(data.year), 'Abschreibung', property.year_afa, 'EUR');
    append('AfA', property.property_name, String(data.year), 'Kumuliert', property.cumulative_afa, 'EUR');
    append('AfA', property.property_name, String(data.year), 'Verbleibend', property.remaining_depreciable, 'EUR');
  }
  for (const trip of data.trips.entries) append('Fahrten Einzelposten', trip.property_name, trip.date, trip.purpose, trip.reported_km, 'km', `${routeSourceLabel(trip.distance_source, trip.route_provider)}: ${trip.distance_note}; Rückfahrt: ${trip.return_date ?? 'keine'}`, trip.reported_outbound_km, trip.reported_return_km);
  for (const item of data.trips.evidence) append('Fahrtbelege', item.property_name, item.evidence_date, `${item.evidence_type === 'receipt' ? 'Rechnung' : 'Nachweis'}: ${item.description}`, item.amount, item.amount === null ? '' : 'EUR', `${item.document_name ? `Datei: ${item.document_name}; ` : ''}Fahrt: ${item.purpose} (${item.trip_date} – ${item.return_date ?? 'keine Rückfahrt'})`);
  for (const loan of data.loan_entries) {
    for (const [label, key] of [['Rate', 'payment'], ['Zinsen', 'interest'], ['Tilgung gesamt', 'principal'], ['Davon Sondertilgung', 'extra_payment'], ['Restschuld', 'balance']] as const) {
      append('Kreditplan Einzelposten (nicht gebucht)', loan.property_name, loan.date, label, loan[key], 'EUR', loan.bank);
    }
  }
  for (const note of taxReportNotes) append('Hinweise', data.properties.map((p) => p.name).join(', '), String(data.year), 'Hinweis', null, '', note);
  const quote = (value: WorkbookValue) => {
    let text = typeof value === 'number' ? String(value).replace('.', ',') : String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(value)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return '\uFEFF' + rows.map((row) => row.map(quote).join(';')).join('\r\n');
}

export async function exportTaxReport(data: TaxData, format: 'xlsx' | 'pdf' | 'csv', options: TaxReportExportOptions = {}): Promise<void> {
  const fileName = `steueruebersicht-${data.year}${data.properties.length === 1 ? `-wohnung-${data.properties[0].id}` : '-alle'}`;
  if (format === 'csv') {
    const url = URL.createObjectURL(new Blob([taxReportCsv(data)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `${fileName}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (format === 'xlsx') {
    const sheets = taxReportSheets(data);
    if (sheets.some((sheet) => sheet.rows.length > 100001)) throw new Error('Der Excel-Export überschreitet 100.000 Einzelposten. Bitte eine einzelne Ferienwohnung auswählen.');
    await downloadWorkbook(`${fileName}.xlsx`, sheets);
    return;
  }
  const doc = await createTaxReportPdf(data, options);
  await doc.save(`${fileName}.pdf`, { returnPromise: true });
}

export async function createTaxReportPdf(data: TaxData, options: TaxReportExportOptions = {}) {
  const selected = options.includedSheets ? new Set(options.includedSheets) : null;
  const sheets = taxReportSheets(data).filter((sheet) => selected === null || selected.has(sheet.name));
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', format: 'a3' });
  doc.setProperties({ title: `Steuerübersicht ${data.year}`, subject: data.properties.map((property) => property.name).join(', ') });
  if (!sheets.length) throw new Error('Bitte mindestens eine Tabelle für den PDF-Export auswählen.');
  const scope = sheets.find((sheet) => sheet.name === 'Hinweise');
  const reportSheets = sheets.filter((sheet) => sheet !== scope);
  [...(scope ? [scope] : []), ...reportSheets].forEach((sheet, index) => {
    if (index > 0) doc.addPage();
    const rows = sheet.name === 'Einzelposten'
      ? [['Position', ...sheet.rows[0]], ...sheet.rows.slice(1).map((row, i) => [data.entries[i].transaction_id ? `Buchung #${data.entries[i].transaction_id}` : '', ...row])]
      : sheet.name === 'Fahrtbelege'
        ? [['Position', ...sheet.rows[0]], ...sheet.rows.slice(1).map((row, i) => [`Fahrtbeleg #${data.trips.evidence[i].id}`, ...row])]
        : sheet.rows;
    autoTable(doc, {
      head: [rows[0].map((value) => String(value ?? ''))],
      body: rows.slice(1).map((row, rowIndex) => row.map((value) => {
        if (typeof value !== 'number') return String(value ?? '');
        const integer = sheet.name === 'Belegung' || (sheet.name === 'Fahrten Monatswerte' && rowIndex === 0)
          || (sheet.name === 'Jahressummen' && !['EUR', 'km'].includes(String(row[4])));
        return integer ? String(value) : taxMoney(value);
      })),
      margin: { top: 26, bottom: 16, left: 12, right: 12 },
      styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [49, 93, 73] },
      rowPageBreak: 'avoid',
      didDrawPage: () => {
        doc.setFontSize(14);
        doc.text(`Steuerübersicht ${data.year} - ${sheet.name}`, 12, 12);
        doc.setFontSize(9);
        doc.text('Alle Beträge in EUR. Kreditplanwerte sind keine bezahlten Steuerkosten.', 12, 19);
      },
    });
  });
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.text(`Steuerjahr ${data.year} | Seite ${page} / ${pages}`, 12, doc.internal.pageSize.getHeight() - 7);
  }
  for (const attachment of options.attachments ?? []) {
    doc.addPage('a3', 'portrait');
    doc.setFontSize(14);
    const title = doc.splitTextToSize(`Anlage: ${attachment.name}`, doc.internal.pageSize.getWidth() - 24) as string[];
    const titleBottom = 18 + title.length * 6;
    const drawAttachmentTitle = () => { doc.setFontSize(14); doc.text(title, 12, 14); };
    const references = [
      ...data.entries.filter((entry) => attachment.id != null && entry.document_id === attachment.id).map((entry) =>
        `Buchung #${entry.transaction_id}: ${entry.date} | ${entry.property_name} | ${entry.kind === 'income' ? 'Einnahme' : 'Ausgabe'} | ${entry.category} | ${taxMoney(entry.amount)} EUR | ${entry.description}`),
      ...data.trips.evidence.filter((evidence) => attachment.id != null && evidence.document_id === attachment.id).map((evidence) =>
        `Fahrtbeleg #${evidence.id}: ${evidence.evidence_date} | ${evidence.property_name} | Fahrt ${evidence.trip_date} | ${evidence.purpose} | ${evidence.description}${evidence.amount === null ? '' : ` | ${taxMoney(evidence.amount)} EUR`}`),
    ];
    autoTable(doc, {
      head: [['Zuordnung im Steuerjahr ' + data.year]],
      body: (references.length ? references : ['Keine zugeordnete Buchung oder Fahrtbeleg im ausgewählten Steuerjahr.']).map((reference) => [reference]),
      startY: titleBottom,
      margin: { left: 12, right: 12, top: titleBottom, bottom: 14 },
      styles: { fontSize: 9, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [49, 93, 73] },
      didDrawPage: drawAttachmentTitle,
    });
    let imageTop = (doc as typeof doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    if (doc.internal.pageSize.getHeight() - imageTop < 50) {
      doc.addPage('a3', 'portrait');
      drawAttachmentTitle();
      imageTop = titleBottom;
    }
    if (['image/jpeg', 'image/png'].includes(attachment.mimeType)) {
      const imageData = new Uint8Array(attachment.data);
      const image = doc.getImageProperties(imageData);
      const maxWidth = doc.internal.pageSize.getWidth() - 24;
      const maxHeight = doc.internal.pageSize.getHeight() - imageTop - 14;
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      const x = (doc.internal.pageSize.getWidth() - width) / 2;
      doc.addImage(imageData, attachment.mimeType === 'image/png' ? 'PNG' : 'JPEG', x, imageTop, width, height, undefined, 'FAST');
    } else {
      doc.setFontSize(10);
      doc.text(doc.splitTextToSize('Die Originaldatei ist als Anlage beigefügt und kann mit einem PDF-Programm geöffnet werden.', doc.internal.pageSize.getWidth() - 24), 12, imageTop);
    }
  }
  embedPdfAttachments(doc as unknown as Parameters<typeof embedPdfAttachments>[0], options.attachments ?? []);
  return doc;
}
