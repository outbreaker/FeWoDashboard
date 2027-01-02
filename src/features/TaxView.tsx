import { FormEvent, useEffect, useState } from 'react';
import { api, apiUrl, euro, Property } from '../api';
import { WorkbookValue } from '../xlsx';
import { emptyTaxAdvisorProfile, exportTaxReport, loadTaxPdfPreferences, saveTaxPdfPreferences, TaxAdvisorProfile, TaxData, TaxPdfPreferences, TaxReportAttachment, taxMoney, taxReportSheets, taxReportNotes } from '../taxReport';
import TravelPanel from '../TravelPanel';
import CurrencyInput from '../CurrencyInput';
import ScrollableTable from '../ScrollableTable';
import Icon from '../Icon';
import TaxForecast from '../TaxForecast';
import { DocumentRecord } from './documentTypes';
import { FeatureHeading, Modal, errorText, today } from './shared';

function formatAfaStartDate(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'nicht gesetzt – AfA 0';
  const date = new Date(`${value}T00:00:00`);
  const [year, month, day] = value.split('-').map(Number);
  if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day) return 'nicht gesetzt – AfA 0';
  return date.toLocaleDateString('de-DE');
}

export default function TaxView({ tenantId, properties, selectedProperty, selectedYear, selectedMonth, onPeriodChange, dataRevision, taxTripReturnRevision, pageRequest, onError, onRefresh, onOpenTrip }: { tenantId: number | null; properties: Property[]; selectedProperty: string; selectedYear: string; selectedMonth: string; onPeriodChange: (month: string, year: string) => void; dataRevision: number; taxTripReturnRevision?: number; pageRequest?: { page: 'overview' | 'travel'; revision: number }; onError: (message: string) => void; onRefresh: () => void; onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void }) {
  const pages = [
    ['overview', 'Nur Übersicht'], ['forecast', 'Prognose'], ['summary', 'Auswertung'],
    ['groups', 'Steuergruppen & Einzelposten'], ['occupancy', 'Belegung'], ['travel', 'Fahrten'],
    ['afa', 'AfA'], ['loans', 'Kredite'], ['property-tax', 'Grundsteuer'], ['profile', 'Mandant & Steuerberater'], ['export-history', 'Export-Historie'],
  ] as const;
  type TaxPage = typeof pages[number][0];
  const [page, setPage] = useState<TaxPage>('overview');
  const [travelVisited, setTravelVisited] = useState(false);
  useEffect(() => {
    if (!pageRequest) return;
    setPage(pageRequest.page);
    if (pageRequest.page === 'travel') setTravelVisited(true);
  }, [pageRequest?.page, pageRequest?.revision]);
  const writableProperties = properties.filter((property) => property.can_edit && (selectedProperty === 'all' || String(property.id) === selectedProperty));
  const [yearInput, setYearInput] = useState(selectedYear);
  // Steuerjahr folgt dem globalen Jahrfilter und meldet Änderungen zurück (#199).
  useEffect(() => { setYearInput(selectedYear); }, [selectedYear]);
  const year = Number(yearInput);
  const validYear = /^\d{4}$/.test(yearInput) && year >= 2000 && year <= 2100;
  const [loadedData, setLoadedData] = useState<TaxData | null>(null);
  const [loadedScope, setLoadedScope] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [detailPage, setDetailPage] = useState(0);
  const [summaryView, setSummaryView] = useState<'monthly' | 'annual'>('monthly');
  const [refresh, setRefresh] = useState(0);
  const scope = `${tenantId}:${yearInput}:${selectedProperty}:${dataRevision}:${refresh}`;
  const data = validYear && loadedData?.year === year && loadedScope === scope ? loadedData : null;
  const [taxSettings, setTaxSettings] = useState<Array<{ id: number; property_id: number; property_name: string; annual_amount: string; interval_months: number; next_due: string }>>([]);
  const [taxPayments, setTaxPayments] = useState<Array<{ id: number; property_id: number; payment_date: string; amount: string; description: string }>>([]);
  const [taxProfile, setTaxProfile] = useState<TaxAdvisorProfile>(emptyTaxAdvisorProfile);
  const [taxDocuments, setTaxDocuments] = useState<DocumentRecord[]>([]);
  const [exportHistory, setExportHistory] = useState<Array<{ id: number; export_format: 'pdf' | 'xlsx' | 'csv'; tax_year: number; property_name: string; created_at: string; tenant_name: string; created_by_name: string }>>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [pdfPreferences, setPdfPreferences] = useState(loadTaxPdfPreferences);
  const [preferencesSaved, setPreferencesSaved] = useState(true);
  const [showPdfOptions, setShowPdfOptions] = useState(false);
  const [pdfExportError, setPdfExportError] = useState('');
  const [canEditTaxProfile, setCanEditTaxProfile] = useState(false);
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  useEffect(() => { setPropertyId(selectedProperty === 'all' ? '' : selectedProperty); }, [selectedProperty]);
  const [showSettings, setShowSettings] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [editingPayment, setEditingPayment] = useState<{ id: number; property_id: number; payment_date: string; amount: string; description: string } | null>(null);
  const [taxNotice, setTaxNotice] = useState('');
  useEffect(() => { setShowPdfOptions(false); }, [scope]);
  useEffect(() => {
    let active = true;
    setLoadedData(null);
    setLoadedScope('');
    setLoadFailed(false);
    setDetailPage(0);
    setTaxProfile(emptyTaxAdvisorProfile);
    setTaxDocuments([]);
    setCanEditTaxProfile(false);
    setTaxSettings([]);
    setTaxPayments([]);
    if (!validYear) return;
    const query = new URLSearchParams({ year: String(year) });
    if (selectedProperty !== 'all') query.set('property_id', selectedProperty);
    Promise.all([
      api<TaxData>(`/tax/euer?${query}`),
      api<{ settings: typeof taxSettings; payments: typeof taxPayments }>('/property-tax'),
      api<{ profile: TaxAdvisorProfile; can_edit: boolean }>('/tax/profile'),
      api<{ documents: DocumentRecord[] }>(`/documents${selectedProperty === 'all' ? '' : `?property_id=${encodeURIComponent(selectedProperty)}`}`),
    ])
      .then(([euer, taxes, profile, documents]) => { if (active) {
        setTaxProfile(profile.profile); setCanEditTaxProfile(profile.can_edit);
        setLoadedData({ ...euer, tax_profile: profile.profile }); setLoadedScope(scope);
        setTaxSettings(taxes.settings); setTaxPayments(taxes.payments);
        setTaxDocuments(documents.documents);
      } })
      .catch((error: unknown) => { if (active) { setLoadFailed(true); onError(errorText(error)); } });
    return () => { active = false; };
  }, [dataRevision, onError, refresh, selectedProperty, tenantId, validYear, year]);
  useEffect(() => {
    let active = true;
    setExportHistory([]);
    setHistoryLoaded(false);
    setHistoryError(false);
    if (tenantId === null) {
      setHistoryLoaded(true);
      return () => { active = false; };
    }
    api<{ history: typeof exportHistory }>('/tax/export-history')
      .then((response) => { if (active) { setExportHistory(response.history); setHistoryLoaded(true); } })
      .catch(() => { if (active) { setHistoryError(true); setHistoryLoaded(true); } });
    return () => { active = false; };
  }, [refresh, tenantId]);
  const saveTaxSetting = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try { await api('/property-tax', 'POST', { property_id: Number(form.get('property_id')), annual_amount: Number(form.get('annual_amount')), interval_months: Number(form.get('interval_months')), next_due: form.get('next_due') }); setShowSettings(false); setTaxNotice('Grundsteuer-Fälligkeit gespeichert.'); setRefresh((value) => value + 1); onRefresh(); }
    catch (error) { onError(errorText(error)); }
  };
  const saveTaxProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const response = await api<{ profile: TaxAdvisorProfile }>('/tax/profile', 'PUT', taxProfile);
      setTaxProfile(response.profile);
      setLoadedData((current) => current ? { ...current, tax_profile: response.profile } : current);
      setTaxNotice(Object.values(response.profile).every((value) => !value) ? 'Angaben gespeichert (alle Felder leer).' : 'Mandanten- und Steuerberaterangaben gespeichert.');
      onRefresh();
    } catch (error) { onError(errorText(error)); }
  };
  const addTaxPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try { const payload = { property_id: Number(form.get('property_id')), payment_date: form.get('payment_date'), amount: Number(form.get('amount')), description: form.get('description') }; if (editingPayment) await api(`/property-tax/payments/${editingPayment.id}`, 'PUT', payload); else await api('/property-tax/payments', 'POST', payload); setShowPayment(false); setEditingPayment(null); setTaxNotice(editingPayment ? 'Grundsteuerzahlung gespeichert.' : 'Grundsteuerzahlung erfasst.'); setRefresh((value) => value + 1); onRefresh(); }
    catch (error) { onError(errorText(error)); }
  };
  const existingSetting = taxSettings.find((setting) => String(setting.property_id) === propertyId);
  const visibleSettings = selectedProperty === 'all' ? taxSettings : taxSettings.filter((setting) => String(setting.property_id) === selectedProperty);
  const visiblePayments = taxPayments.filter((payment) => (selectedProperty === 'all' || String(payment.property_id) === selectedProperty) && payment.payment_date.startsWith(String(year)));
  const sheets = data ? taxReportSheets(data) : [];
  // Per Name statt Index: Die Reihenfolge in taxReportSheets darf sich ändern,
  // ohne dass Detailansichten still das falsche Blatt zeigen (Issue #157).
  const sheetRows = (name: string) => sheets.find((sheet) => sheet.name === name)?.rows ?? [[]];
  const availableSheets = sheets.map((sheet) => sheet.name);
  const includedSheets = availableSheets.filter((name) => !pdfPreferences.excludedSheets.includes(name));
  const updatePdfPreferences = (preferences: TaxPdfPreferences) => {
    setPdfPreferences(preferences);
    setPreferencesSaved(saveTaxPdfPreferences(preferences));
  };
  const summaryRows = (rows: WorkbookValue[][]) => summaryView === 'annual' ? rows.map((row) => [row[0], row[row.length - 1]]) : rows;
  const downloadReport = async (format: 'xlsx' | 'pdf' | 'csv') => {
    if (!data) return;
    setExporting(true);
    if (format === 'pdf') setPdfExportError('');
    try {
      const attachments: TaxReportAttachment[] = format === 'pdf' && pdfPreferences.includeDocuments
        ? await Promise.all(taxDocuments.map(async (document) => {
          const response = await fetch(apiUrl(`/documents/${document.id}/download`), { credentials: 'same-origin' });
          if (!response.ok) throw new Error(`Dokument ${document.original_name} konnte nicht geladen werden.`);
          return { id: document.id, name: document.original_name, mimeType: document.mime_type, data: await response.arrayBuffer() };
        }))
        : [];
      await exportTaxReport(data, format, format === 'pdf' ? { includedSheets, attachments } : {});
      if (format === 'pdf') setShowPdfOptions(false);
      try {
        const response = await api<{ entry: (typeof exportHistory)[number] }>('/tax/export-history', 'POST', {
          tenant_id: tenantId,
          format,
          year: data.year,
          property_id: selectedProperty === 'all' ? null : Number(selectedProperty),
        });
        setExportHistory((history) => [response.entry, ...history].slice(0, 100));
        setHistoryLoaded(true);
        setHistoryError(false);
      } catch {
        setHistoryError(true);
        onError('Der Export wurde erstellt, konnte aber nicht in der Export-Historie gespeichert werden.');
      }
    }
    catch (error) { if (format === 'pdf') setPdfExportError(errorText(error)); else onError(errorText(error)); }
    finally { setExporting(false); }
  };
  return <section className="feature-stack">
    <FeatureHeading eyebrow="STEUERÜBERSICHT" title="Steuern &amp; EÜR" description="Grundlage für den Steuerberater: Zahlungen, Kostenarten, Fahrten und Belegung. Die Steueransicht zeigt immer das ganze gewählte Jahr, der Monatsfilter oben gilt hier nicht." action={<div className="feature-actions"><button className="button button-light" disabled={!data || exporting} onClick={() => { setPdfExportError(''); setShowPdfOptions(true); }}>PDF exportieren ↓</button><button className="button button-dark" disabled={!data || exporting} onClick={() => void downloadReport('xlsx')}>Excel exportieren ↓</button><button className="button button-light" disabled={!data || exporting} onClick={() => void downloadReport('csv')}>CSV exportieren ↓</button></div>} />
    <div className="tax-toolbar"><label>Steuerjahr<input aria-label="Steuerjahr" aria-invalid={!validYear} type="number" min="2000" max="2100" value={yearInput} onChange={(event) => { setYearInput(event.target.value); if (/^\d{4}$/.test(event.target.value) && Number(event.target.value) >= 2000 && Number(event.target.value) <= 2100) onPeriodChange(selectedMonth, event.target.value); }} /></label></div>
    {!validYear && <p className="form-error" role="alert">Bitte ein Steuerjahr zwischen 2000 und 2100 eingeben.</p>}
    <p className="feature-note">{data ? `${data.properties.map((property) => property.name).join(', ') || 'Keine Ferienwohnungen'} · Januar bis Dezember ${data.year} · alle Beträge in EUR` : validYear ? (loadFailed ? 'Steuerübersicht konnte nicht geladen werden.' : 'Steuerübersicht wird geladen …') : 'Bitte ein gültiges Steuerjahr wählen.'}</p>
    {taxNotice && <p className="success-message" role="status">{taxNotice}</p>}
    {showPdfOptions && data && <Modal title="PDF-Export konfigurieren" onClose={() => { if (!exporting) setShowPdfOptions(false); }}><div className="tax-export-options"><fieldset><legend>Tabellen</legend><div className="form-row">{availableSheets.map((name) => <label key={name}><input type="checkbox" disabled={exporting} checked={includedSheets.includes(name)} onChange={(event) => updatePdfPreferences({ ...pdfPreferences, excludedSheets: event.target.checked ? pdfPreferences.excludedSheets.filter((item) => item !== name) : [...pdfPreferences.excludedSheets, name] })} /> {name}</label>)}</div></fieldset><label><input type="checkbox" disabled={exporting} checked={pdfPreferences.includeDocuments} onChange={(event) => updatePdfPreferences({ ...pdfPreferences, includeDocuments: event.target.checked })} /> Hinterlegte Dokumente als Anlagen anhängen ({taxDocuments.length})</label><p className="feature-note">Die Auswahl wird für spätere PDF-Exporte in diesem Browser gespeichert. Dokumente werden nur aus den aktuell sichtbaren Ferienwohnungen geladen.</p>{!preferencesSaved && <p className="form-error" role="alert">Die Auswahl konnte nicht im Browser gespeichert werden.</p>}{pdfExportError && <p className="form-error" role="alert">{pdfExportError}</p>}{includedSheets.length === 0 && <p className="form-error">Bitte mindestens eine Tabelle auswählen.</p>}<div className="feature-actions"><button type="button" className="button button-light" disabled={exporting} onClick={() => setShowPdfOptions(false)}>Abbrechen</button><button type="button" className="button button-dark" disabled={exporting || includedSheets.length === 0} onClick={() => void downloadReport('pdf')}>{exporting ? 'PDF wird erstellt …' : 'PDF herunterladen ↓'}</button></div></div></Modal>}
    {data && <section className="metric-grid tax-metrics"><article className="metric-card"><div className="metric-top">Einnahmen</div><strong>{taxMoney(data.income)} €</strong><small>Steuerjahr {data.year}</small></article><article className="metric-card"><div className="metric-top">Vorläufige Ausgaben</div><strong>{taxMoney(data.deductible_expenses)} €</strong><small>Vor Prüfung und Eigennutzungsaufteilung</small></article><article className="metric-card"><div className="metric-top">AfA im Jahr</div><strong>{taxMoney(data.afa_total)} €</strong><small>Absetzung für Abnutzung</small></article><article className="metric-card metric-highlight"><div className="metric-top">Vorläufiges Ergebnis nach AfA</div><strong>{taxMoney(data.taxable_result_after_afa)} €</strong><small>Vor individueller Aufteilung</small></article></section>}
    <label className="tax-detail-selector">Detailansicht<select value={page} onChange={(event) => { const id = event.target.value as TaxPage; setTaxNotice(''); setPage(id); if (id === 'travel') setTravelVisited(true); }}>{pages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {['summary', 'groups', 'occupancy', 'travel', 'loans'].includes(page) && <div className="tax-toolbar"><label>Ansicht<select value={summaryView} onChange={(event) => setSummaryView(event.target.value as 'monthly' | 'annual')}><option value="monthly">Monatsdetails</option><option value="annual">Jahressummen</option></select></label></div>}
    {page === 'profile' && <article className="panel feature-card"><h2>Mandant &amp; Steuerberater</h2><form className="modal-form" onSubmit={saveTaxProfile}>
      <div className="form-row"><label>Mandantenname<input value={taxProfile.client_name} maxLength={160} onChange={(event) => setTaxProfile({ ...taxProfile, client_name: event.target.value })} /></label><label>Steuernummer<input value={taxProfile.tax_number} maxLength={80} onChange={(event) => setTaxProfile({ ...taxProfile, tax_number: event.target.value })} /></label></div>
      <label>Anschrift<textarea value={taxProfile.client_address} maxLength={500} onChange={(event) => setTaxProfile({ ...taxProfile, client_address: event.target.value })} rows={2} /></label>
      <div className="form-row"><label>Steuer-ID<input value={taxProfile.tax_id} maxLength={32} onChange={(event) => setTaxProfile({ ...taxProfile, tax_id: event.target.value })} /></label><label>Steuerberater<input value={taxProfile.advisor_name} maxLength={160} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_name: event.target.value })} /></label></div>
      <div className="form-row"><label>E-Mail Steuerberater<input type="email" value={taxProfile.advisor_email} maxLength={254} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_email: event.target.value })} /></label><label>Telefon Steuerberater<input type="tel" value={taxProfile.advisor_phone} maxLength={80} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_phone: event.target.value })} /></label></div>
      <button className="button button-dark" type="submit" disabled={!canEditTaxProfile}>Angaben speichern</button>
    </form><p className="feature-note">Diese Mandantenangaben werden im Steuerberaterexport mit ausgegeben. Steuer-ID und Steuernummer nur hinterlegen, wenn Sie sie im Export benötigen.</p></article>}
    {page === 'export-history' && <article className="panel feature-card"><h2>Erstellte Steuerexporte</h2><p className="feature-note">Dokumentiert werden erfolgreich erstellte Exporte dieses Mandanten. Exportdateien und Inhalte werden nicht gespeichert.</p>{!historyLoaded ? <p className="feature-note">Export-Historie wird geladen …</p> : historyError && exportHistory.length === 0 ? <p className="form-error" role="alert">Export-Historie konnte nicht geladen werden.</p> : exportHistory.length === 0 ? <p className="feature-note">Noch keine Steuerexporte erstellt.</p> : exportHistory.map((entry) => <div className="document-row" key={entry.id}><div className="document-copy"><strong>{entry.export_format.toUpperCase()} · Steuerjahr {entry.tax_year}</strong><small>{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.created_at.replace(' ', 'T')))} · {entry.tenant_name} · {entry.property_name} · {entry.created_by_name}</small></div></div>)}</article>}
    <div hidden={page !== 'forecast'}>
      {data && [2025, 2026].includes(data.year) && <TaxForecast key={`${tenantId}:${yearInput}:${selectedProperty}`} year={data.year} rentalResult={data.taxable_result_after_afa} />}
      {data && ![2025, 2026].includes(data.year) && <p className="feature-note">Die vereinfachte Steuerprognose ist nur für die Steuerjahre 2025 und 2026 verfügbar.</p>}
    </div>
    {data && <>
    {page === 'summary' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><div className="panel-heading"><div><span className="eyebrow">MONATS- UND JAHRESSUMMEN</span><h2>{summaryView === 'monthly' ? 'Monatsdetails' : 'Jahressummen'} {data.year}</h2></div></div><TaxReportTable rows={summaryRows(sheetRows('Jahresübersicht'))} /><p className="feature-note">{taxReportNotes[0]} {taxReportNotes[1]}</p></article>}
    {page === 'groups' && <><article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Einnahmen &amp; Ausgaben nach Steuergruppen</h2><TaxReportTable rows={summaryRows(sheetRows('Einnahmen-Ausgabengruppen'))} /><p className="feature-note">{taxReportNotes[6]} Gruppen sind Zwischensummen, keine zusätzlichen Einnahmen/Ausgaben.</p></article>
    <article className="panel feature-card"><div className="panel-heading"><div><span className="eyebrow">ERFASSTE ZAHLUNGEN</span><h2>{data.entries.length} Einzelposten {data.year}</h2></div></div><TaxReportTable rows={[sheetRows('Einzelposten')[0], ...sheetRows('Einzelposten').slice(detailPage * 50 + 1, detailPage * 50 + 51)]} /><div className="feature-actions"><button className="button button-light" disabled={detailPage === 0} onClick={() => setDetailPage((page) => page - 1)}>Zurück</button><span>Seite {detailPage + 1} / {Math.max(1, Math.ceil(data.entries.length / 50))}</span><button className="button button-light" disabled={(detailPage + 1) * 50 >= data.entries.length} onClick={() => setDetailPage((page) => page + 1)}>Weiter</button></div><p className="feature-note">Excel und PDF enthalten alle Einzelposten des Jahres, unabhängig von dieser Seitenauswahl. {taxReportNotes[2]}</p></article></>}
    {page === 'occupancy' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Belegung nach Monat und Jahr</h2><TaxReportTable rows={summaryRows(sheetRows('Belegung'))} /><p className="feature-note">{taxReportNotes[7]} {taxReportNotes[8]} {taxReportNotes[9]}</p>{data.occupancy.annual.conflict_days > 0 && <p className="form-error" role="alert">Kalenderkonflikte vorhanden: {data.occupancy.annual.conflict_days} Wohnungstage. Bitte vor Übergabe an den Steuerberater korrigieren.</p>}</article>}
    {page === 'travel' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Fahrten nach Monat und Jahr</h2><TaxReportTable rows={summaryRows(sheetRows('Fahrten Monatswerte'))} /><p className="feature-note">{taxReportNotes[10]}</p></article>}
    {page === 'loans' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><div className="panel-heading"><div><span className="eyebrow">KREDITE · NUR PLANWERTE</span><h2>Kreditübersicht {data.year}</h2></div></div><TaxReportTable rows={summaryRows(sheetRows('Kreditplan (nicht gebucht)'))} /><p className="feature-note">{taxReportNotes[4]} Excel, PDF und CSV enthalten immer beide Ansichten und zusätzlich die Einzelposten.</p></article>}
    </>}
    <div hidden={page !== 'travel'}>{travelVisited && validYear && <TravelPanel dataRevision={dataRevision} returnRevision={taxTripReturnRevision} properties={properties} selectedProperty={selectedProperty} year={year} onError={onError} onRefresh={() => { setRefresh((value) => value + 1); onRefresh(); }} onOpenTrip={onOpenTrip} />}</div>
    {page === 'afa' && <article className="panel feature-card"><h2>AfA-Übersicht</h2><ScrollableTable><table><thead><tr><th>Ferienwohnung</th><th>AfA-Beginn</th><th>AfA Jahr (EUR)</th><th>Kumuliert (EUR)</th><th>Verbleibend (EUR)</th></tr></thead><tbody>{data?.afa.map((item) => <tr key={item.property_id}><td>{item.property_name}</td><td>{formatAfaStartDate(item.afa_start_date)}</td><td>{taxMoney(item.year_afa)}</td><td>{taxMoney(item.cumulative_afa)}</td><td>{taxMoney(item.remaining_depreciable)}</td></tr>)}{data?.afa.length === 0 && <tr><td colSpan={5}>Keine Ferienwohnung vorhanden.</td></tr>}</tbody></table></ScrollableTable><p className="feature-note">{taxReportNotes[3]} {taxReportNotes[5]} {taxReportNotes[11]}</p></article>}
    {page === 'property-tax' && <article className="panel feature-card"><div className="panel-heading property-tax-heading"><div><span className="eyebrow">GRUNDSTEUER</span><h2>Fälligkeiten &amp; Zahlungen</h2></div>{writableProperties.length > 0 && <div className="feature-actions property-tax-actions"><button className="button button-light" onClick={() => { setEditingPayment(null); setShowPayment(true); }}>＋ Zahlung</button><button className="button button-dark" onClick={() => setShowSettings(true)}>Fälligkeit einrichten</button></div>}</div>{visibleSettings.map((setting) => <div className="document-row" key={setting.id}><div className="document-copy"><strong>{setting.property_name} · {euro(setting.annual_amount)} / Jahr</strong><small>Alle {setting.interval_months} Monate · nächste Fälligkeit {new Intl.DateTimeFormat('de-DE').format(new Date(`${setting.next_due}T12:00:00`))}</small></div></div>)}{visiblePayments.length > 0 && <p className="feature-note">{visiblePayments.length} {visiblePayments.length === 1 ? 'Zahlung' : 'Zahlungen'} in {year} – alle werden angezeigt.</p>}{visiblePayments.map((payment) => <div className="document-row" key={payment.id}><div className="document-copy"><strong>{payment.description}</strong><small>{new Intl.DateTimeFormat('de-DE').format(new Date(`${payment.payment_date}T12:00:00`))}</small></div><span className="property-tax-amount">{euro(payment.amount)}</span>{writableProperties.some((property) => property.id === payment.property_id) && <button type="button" className="icon-button" aria-label={`Grundsteuerzahlung ${payment.description} bearbeiten`} title="Bearbeiten" onClick={() => { setEditingPayment(payment); setPropertyId(String(payment.property_id)); setShowPayment(true); }}><Icon name="edit" /></button>}</div>)}{visiblePayments.length === 0 && <p className="feature-note">Keine Grundsteuerzahlungen in {year} für diese Auswahl.</p>}</article>}
    {showSettings && <Modal title="Grundsteuer-Fälligkeit einrichten" onClose={() => setShowSettings(false)}><form className="modal-form" onSubmit={saveTaxSetting}><label>Ferienwohnung<select name="property_id" required value={writableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{writableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><label>Grundsteuer pro Jahr<CurrencyInput key={propertyId} name="annual_amount" min="0.01" required defaultValue={existingSetting?.annual_amount ?? ''} /></label><div className="form-row"><label>Zahlungsintervall<select key={propertyId} name="interval_months" defaultValue={existingSetting?.interval_months ?? 12}><option value="1">Monatlich</option><option value="3">Vierteljährlich</option><option value="6">Halbjährlich</option><option value="12">Jährlich</option></select></label><label>Nächste Fälligkeit<input key={propertyId} name="next_due" type="date" required defaultValue={existingSetting?.next_due ?? ''} /></label></div><button className="button button-dark full-width">Speichern</button></form></Modal>}
    {showPayment && <Modal title={editingPayment ? 'Grundsteuerzahlung bearbeiten' : 'Grundsteuerzahlung erfassen'} onClose={() => { setShowPayment(false); setEditingPayment(null); }}><form key={editingPayment?.id ?? 'new'} className="modal-form" onSubmit={addTaxPayment}><label>Ferienwohnung<select name="property_id" required value={writableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{writableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><div className="form-row"><label>Datum<input name="payment_date" type="date" defaultValue={editingPayment?.payment_date ?? today()} required /></label><label>Betrag<CurrencyInput name="amount" min="0.01" required defaultValue={editingPayment?.amount ?? ''} /></label></div><label>Beschreibung<input name="description" defaultValue={editingPayment?.description ?? 'Grundsteuer'} maxLength={255} /></label><button className="button button-dark full-width">{editingPayment ? 'Änderungen speichern' : 'Zahlung speichern'}</button></form></Modal>}
  </section>;
}

function TaxReportTable({ rows }: { rows: WorkbookValue[][] }) {
  return <ScrollableTable className="tax-report-table"><table><thead><tr>{rows[0].map((cell, index) => <th key={index}>{cell}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{typeof cell === 'number' ? taxMoney(cell) : cell}</td>)}</tr>)}{rows.length === 1 && <tr><td colSpan={rows[0].length}>Keine Einzelposten für dieses Steuerjahr.</td></tr>}</tbody></table></ScrollableTable>;
}
