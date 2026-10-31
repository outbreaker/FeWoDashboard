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
}

export const taxMoney = (value: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
export const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat('de-DE', { month: 'short' }).format(new Date(2026, index, 1)));
export const taxReportNotes = [
  'Alle Beträge in EUR. Nur erfasste Einnahmen, Ausgaben und Grundsteuerzahlungen; regelmäßige Kosten und Kreditpläne sind keine bezahlten Buchungen.',
  'Tilgung und unaufgeteilte Kreditraten sind nicht abziehbar. Tatsächlich gezahlte Kreditzinsen als Ausgabe der Kategorie Zinsen erfassen.',
  'Grundsteuerzahlungen mit identischer Wohnung, Datum und Betrag einer Grundsteuer-Transaktion werden nicht erneut gezählt.',
  'Die vereinfachte AfA aus den Objektdaten wird ab dem Kaufmonat auf aktive Monate verteilt. Monatswerte ergeben centgenau die Jahres-AfA.',
  'Kreditplanwerte einschließlich Sondertilgungen sind separat ausgewiesen und nicht in Steuer- oder Zahlungssummen enthalten.',
  'Vereinfachte Auswertung, keine Steuerberatung. Abziehbarkeit und AfA (insbesondere Inventar, Eigennutzung und Kaufnebenkosten) fachlich prüfen lassen.',
];

export function taxSummaryRows(data: TaxData): WorkbookValue[][] {
  const metric = (label: string, key: keyof Omit<TaxMonth, 'month'>) => [label, ...data.monthly.map((month) => month[key]), Math.round(data.monthly.reduce((sum, month) => sum + Math.round(month[key] * 100), 0)) / 100];
  return [
    ...data.categories.map((row) => [`${row.kind === 'income' ? 'Einnahmen' : 'Ausgaben'}: ${row.category}`, ...row.months, row.total]),
    ...data.afa.map((row) => [`Abschreibung: ${row.property_name}`, ...row.months, row.year_afa]),
    metric('Summe Einnahmen', 'income'),
    metric('Summe bezahlte Ausgaben (inkl. Kreditbuchungen)', 'expenses'),
    metric('Davon abziehbare Ausgaben (ohne AfA)', 'deductible_expenses'),
    metric('Summe Abschreibung (AfA)', 'afa'),
    ['Summe abziehbare Ausgaben inkl. AfA', ...data.monthly.map((month) => Math.round((month.deductible_expenses + month.afa) * 100) / 100), Math.round((data.deductible_expenses + data.afa_total) * 100) / 100],
    metric('Zahlungsüberschuss (ohne Planwerte / AfA)', 'cash_result'),
    metric('Steuerliches Ergebnis nach AfA', 'taxable_result_after_afa'),
  ];
}

export function taxReportSheets(data: TaxData): WorkbookSheet[] {
  const loanRows = [
    ['Raten gesamt', 'payment'], ['Zinsen laut Plan', 'interest'], ['Tilgung gesamt', 'principal'], ['Davon Sondertilgung', 'extra_payment'],
  ] as const;
  const sheets: WorkbookSheet[] = [
    { name: 'Jahresübersicht', rows: [['Posten (EUR)', ...monthNames, `Jahr ${data.year}`], ...taxSummaryRows(data)] },
    { name: 'Einzelposten', rows: [['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag (EUR)', 'Abziehbar (ohne AfA)', 'Beschreibung'], ...data.entries.map((row) => [row.date, row.property_name, row.kind === 'income' ? 'Einnahme' : 'Ausgabe', row.category, row.amount, row.deductible ? 'Ja (vereinfacht)' : 'Nein', row.description])] },
    { name: 'AfA', rows: [['Ferienwohnung', ...monthNames, `AfA ${data.year} (EUR)`, 'Kumuliert (EUR)', 'Verbleibend (EUR)'], ...data.afa.map((row) => [row.property_name, ...row.months, row.year_afa, row.cumulative_afa, row.remaining_depreciable])] },
    { name: 'Kreditplan (nicht gebucht)', rows: [['Planwerte (EUR)', ...monthNames, `Jahr ${data.year}`], ...loanRows.map(([label, key]) => [label, ...data.loan_monthly.map((row) => row[key]), Math.round(data.loan_monthly.reduce((sum, row) => sum + Math.round(row[key] * 100), 0)) / 100])] },
    { name: 'Kreditplan Einzelposten', rows: [['Datum laut Plan', 'Ferienwohnung', 'Bank', 'Rate inkl. Sondertilgung (EUR)', 'Zinsen (EUR)', 'Tilgung gesamt (EUR)', 'Davon Sondertilgung (EUR)', 'Restschuld laut Plan (EUR)'], ...data.loan_entries.map((row) => [row.date, row.property_name, row.bank, row.payment, row.interest, row.principal, row.extra_payment, row.balance])] },
    { name: 'Hinweise', rows: [['Steuerübersicht', String(data.year)], ['Ferienwohnungen', data.properties.map((property) => property.name).join(', ') || 'Keine Ferienwohnungen'], ...taxReportNotes.map((note) => ['Hinweis', note])] },
  ];
  return sheets.map((sheet, index) => ({
    ...sheet,
    numericFormat: 'money',
    columnWidths: index === 0 || index === 3 ? [55, ...Array(13).fill(14)]
      : index === 1 ? [14, 36, 14, 24, 18, 24, 72]
      : index === 2 ? [36, ...Array(15).fill(18)]
      : index === 4 ? [14, 36, 24, ...Array(5).fill(28)]
      : [24, 125],
  }));
}

export async function exportTaxReport(data: TaxData, format: 'xlsx' | 'pdf'): Promise<void> {
  const fileName = `steueruebersicht-${data.year}${data.properties.length === 1 ? `-wohnung-${data.properties[0].id}` : '-alle'}`;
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
      body: sheet.rows.slice(1).map((row) => row.map((value) => typeof value === 'number' ? taxMoney(value) : String(value ?? ''))),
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
