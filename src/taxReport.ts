import { downloadWorkbook, WorkbookSheet, WorkbookValue } from './xlsx';

export interface TaxMonth {
  month: string; income: number; expenses: number; deductible_expenses: number; afa: number;
  cash_result: number; taxable_result_after_afa: number;
}
export interface TaxData {
  year: number; properties: Array<{ id: number; name: string }>;
  categories: Array<{ kind: 'income' | 'expense'; category: string; months: number[]; total: number }>;
  entries: Array<{ property_id: number; property_name: string; date: string; kind: 'income' | 'expense'; category: string; amount: number; description: string; deductible: boolean }>;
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
    { name: 'Hinweise', rows: [['Steuerübersicht', String(data.year)], ['Ferienwohnungen', data.properties.map((property) => property.name).join(', ') || 'Keine Ferienwohnungen'], ...taxReportNotes.map((note) => ['Hinweis', note])] },
  ];
  return sheets.map((sheet, index) => ({
    ...sheet,
    numericFormat: index === 9 ? undefined : 'money',
    columnWidths: [0, 3, 5, 6, 9].includes(index) ? [55, ...Array(13).fill(14)]
      : index === 1 ? [14, 36, 14, 24, 18, 24, 72]
      : index === 2 ? [36, ...Array(15).fill(18)]
      : index === 4 ? [14, 36, 24, ...Array(5).fill(28)]
      : index === 7 ? [14, 14, 36, 55, 18, 18, 18, 24, 55, 80]
      : index === 8 ? [14, 36, 14, 14, 55, 18, 80, 18, 55]
      : index === 10 ? [28, 64, 36, 20, 18] : [24, 125],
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

export async function exportTaxReport(data: TaxData, format: 'xlsx' | 'pdf' | 'csv'): Promise<void> {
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
  const doc = await createTaxReportPdf(data);
  await doc.save(`${fileName}.pdf`, { returnPromise: true });
}

export async function createTaxReportPdf(data: TaxData) {
  const sheets = taxReportSheets(data);
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', format: 'a3' });
  doc.setProperties({ title: `Steuerübersicht ${data.year}`, subject: data.properties.map((property) => property.name).join(', ') });
  const scope = sheets.pop();
  if (!scope) throw new Error('Die Steuerübersicht enthält keine Exporthinweise.');
  [scope, ...sheets].forEach((sheet, index) => {
    if (index > 0) doc.addPage();
    autoTable(doc, {
      head: [sheet.rows[0].map((value) => String(value ?? ''))],
      body: sheet.rows.slice(1).map((row, rowIndex) => row.map((value) => {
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
  return doc;
}
