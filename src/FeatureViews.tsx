import { ChangeEvent, FormEvent, PointerEvent as ReactPointerEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiUrl, ApiError, euro, incomeCategories, Property } from './api';
import { parseFirstWorksheet, WorkbookValue } from './xlsx';
import { emptyTaxAdvisorProfile, exportTaxReport, loadTaxPdfPreferences, saveTaxPdfPreferences, TaxAdvisorProfile, TaxData, TaxPdfPreferences, TaxReportAttachment, taxMoney, taxReportSheets, taxReportNotes } from './taxReport';
import TravelPanel from './TravelPanel';
import CurrencyInput from './CurrencyInput';
import TaxForecast from './TaxForecast';

type View = 'loans' | 'bookings' | 'documents' | 'tax';
interface LoanExtraPayment { id: number; payment_date: string; amount: string; }
interface Loan {
  id: number; property_id: number; property_name: string; bank: string; principal: string;
  interest_rate: string; repayment_rate: string; term_months: number; start_date: string | null; fixed_payment: boolean;
  closed_on: string | null; close_reason: 'special_cancellation' | 'refinancing' | null;
  monthly_payment: number; remaining_balance: number; interest_total: number;
  extra_payments: LoanExtraPayment[];
  schedule: Array<{ date: string; payment: number; interest: number; principal: number; extra_payment: number; balance: number }>;
}
type LoanScheduleRow = Loan['schedule'][number];

function summarizeLoanSchedule(schedule: LoanScheduleRow[]) {
  const years = new Map<number, { months: number; payment: number; interest: number; principal: number; extraPayment: number; balance: number }>();
  for (const month of schedule) {
    const year = Number(month.date.slice(0, 4));
    const summary = years.get(year) ?? { months: 0, payment: 0, interest: 0, principal: 0, extraPayment: 0, balance: 0 };
    summary.months += 1;
    summary.payment += month.payment;
    summary.interest += month.interest;
    summary.principal += month.principal;
    summary.extraPayment += month.extra_payment;
    summary.balance = month.balance;
    years.set(year, summary);
  }
  return [...years.entries()].map(([year, summary]) => ({ year, ...summary }));
}
interface Booking {
  id: number; property_id: number; property_name: string; booking_number: string; guest_name: string;
  platform: string; arrival: string; departure: string; amount: string; fees: string; payout: string;
}
interface DocumentRecord {
  id: number; property_id: number; document_type: string; description: string;
  document_date: string | null; original_name: string; mime_type: string; created_at: string;
  transaction_kind: 'income' | 'expense' | null;
  transaction_category: string | null; transaction_amount: string | null;
  created_by_name: string; created_by_avatar_key: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Die Anfrage ist fehlgeschlagen.';
const propertyParam = (propertyId: string) => propertyId === 'all' ? '' : `?property_id=${encodeURIComponent(propertyId)}`;

function FeatureViews({ tenantId, view, properties, selectedProperty, selectedMonth, selectedYear, bookingAction, onBookingActionHandled, onPeriodChange, dataRevision, taxTripReturnRevision, taxPageRequest, onError, onRefresh, onOpenTrip, notificationDocumentId, onNotificationDocumentOpened }: {
  tenantId: number | null;
  view: View; properties: Property[]; selectedProperty: string; selectedMonth: string; selectedYear: string;
  bookingAction: { type: 'booking' | 'trip'; id: number } | null; onBookingActionHandled: () => void;
  onPeriodChange: (month: string, year: string) => void; dataRevision: number; taxTripReturnRevision?: number; taxPageRequest?: { page: 'overview' | 'travel'; revision: number }; onError: (message: string) => void; onRefresh: () => void;
  onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void;
  notificationDocumentId: number | null;
  onNotificationDocumentOpened: () => void;
}) {
  if (view === 'loans') return <LoansView properties={properties} selectedProperty={selectedProperty} onError={onError} />;
  if (view === 'bookings') return <BookingsView properties={properties} selectedProperty={selectedProperty} month={selectedMonth} year={selectedYear} bookingAction={bookingAction} onBookingActionHandled={onBookingActionHandled} onPeriodChange={onPeriodChange} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />;
  if (view === 'documents') return <DocumentsView properties={properties} selectedProperty={selectedProperty} onError={onError} onRefresh={onRefresh} notificationDocumentId={notificationDocumentId} onNotificationDocumentOpened={onNotificationDocumentOpened} />;
  return <TaxView key={tenantId} tenantId={tenantId} properties={properties} selectedProperty={selectedProperty} dataRevision={dataRevision} taxTripReturnRevision={taxTripReturnRevision} pageRequest={taxPageRequest} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />;
}

function LoansView({ properties, selectedProperty, onError }: { properties: Property[]; selectedProperty: string; onError: (message: string) => void }) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [addExtra, setAddExtra] = useState<number | null>(null);
  const [editExtra, setEditExtra] = useState<{ loanId: number; payment: LoanExtraPayment } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editLoan, setEditLoan] = useState<Loan | null>(null);
  const [loanError, setLoanError] = useState<ApiError | null>(null);
  const [closeLoan, setCloseLoan] = useState<Loan | null>(null);
  const [paymentMode, setPaymentMode] = useState<'repayment' | 'fixed'>('repayment');
  const [scheduleView, setScheduleView] = useState<'monthly' | 'yearly'>('monthly');
  const [scheduleYears, setScheduleYears] = useState<Record<number, string>>({});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    api<{ loans: Loan[] }>(`/loans${propertyParam(selectedProperty)}`).then((data) => setLoans(data.loans)).catch((error: unknown) => onError(errorText(error)));
  }, [onError, refresh, selectedProperty]);
  const saveLoan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoanError(null);
    const form = new FormData(event.currentTarget);
    try {
      await api(editLoan ? `/loans/${editLoan.id}` : '/loans', editLoan ? 'PUT' : 'POST', {
        ...(!editLoan ? { property_id: Number(form.get('property_id')) } : {}),
        bank: form.get('bank'), principal: Number(form.get('principal')),
        interest_rate: Number(form.get('interest_rate')),
        ...(paymentMode === 'fixed'
          ? { monthly_payment: Number(form.get('monthly_payment')) }
          : { repayment_rate: Number(form.get('repayment_rate')) }),
        term_months: Number(form.get('term_months')),
        start_date: form.get('start_date'),
      });
      setShowForm(false); setEditLoan(null); setRefresh((value) => value + 1);
    } catch (error) {
      setLoanError(error instanceof Error ? error as ApiError : new Error(errorText(error)));
    }
  };
  const deleteLoan = async (loan: Loan) => {
    if (!window.confirm(`Kredit bei ${loan.bank} wirklich löschen?`)) return;
    try {
      await api(`/loans/${loan.id}`, 'DELETE');
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  const terminateLoan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (closeLoan === null) return;
    const form = new FormData(event.currentTarget);
    try {
      await api(`/loans/${closeLoan.id}/close`, 'POST', {
        closed_on: form.get('closed_on'), close_reason: form.get('close_reason'), amount: Number(form.get('amount')),
      });
      setCloseLoan(null); setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  const saveExtra = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const loanId = editExtra?.loanId ?? addExtra;
    if (loanId === null) return;
    const form = new FormData(event.currentTarget);
    try {
      await api(`/loans/${loanId}/extra-payments${editExtra ? `/${editExtra.payment.id}` : ''}`, editExtra ? 'PUT' : 'POST', { payment_date: form.get('payment_date'), amount: Number(form.get('amount')) });
      setAddExtra(null); setEditExtra(null); setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  const deleteExtra = async (loanId: number, payment: LoanExtraPayment) => {
    if (!window.confirm(`Sondertilgung vom ${payment.payment_date} über ${euro(payment.amount)} wirklich löschen?`)) return;
    try {
      await api(`/loans/${loanId}/extra-payments/${payment.id}`, 'DELETE');
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  return <section className="feature-stack">
    <FeatureHeading eyebrow="FINANZIERUNG" title="Kredite" description="Tilgungsplan, Zinsanteil und Sondertilgungen je Ferienwohnung." action={editableProperties.length > 0 ? <button className="button button-dark" onClick={() => { setEditLoan(null); setPaymentMode('repayment'); setShowForm(true); }}>＋ Kredit erfassen</button> : undefined} />
    {loans.length === 0 ? <EmptyFeature text="Noch keine Kredite erfasst." /> : loans.map((loan) => <article className="panel feature-card" key={loan.id}>
      <div className="feature-card-heading"><div><span className="eyebrow">{loan.property_name}</span><h2>{loan.bank}</h2>{loan.closed_on && <span className="eyebrow">Beendet am {new Intl.DateTimeFormat('de-DE').format(new Date(`${loan.closed_on}T12:00:00`))} · {loan.close_reason === 'refinancing' ? 'Umschuldung' : 'Sonderkündigung'}</span>}</div><button className="text-button" onClick={() => setExpanded(expanded === loan.id ? null : loan.id)}>{expanded === loan.id ? 'Plan schließen' : 'Tilgungsplan'} ↓</button></div>
      <div className="feature-metrics"><span><small>Kreditbetrag</small><strong>{euro(loan.principal)}</strong></span><span><small>Monatsrate</small><strong>{euro(loan.monthly_payment)}</strong></span><span><small>Restschuld Laufzeitende</small><strong>{euro(loan.remaining_balance)}</strong></span><span><small>Zinsen laut Plan</small><strong>{euro(loan.interest_total)}</strong></span></div>
      <p className="feature-note">{loan.interest_rate} % Sollzins · {loan.fixed_payment ? 'Feste Monatsrate' : `${loan.repayment_rate} % anfängliche Tilgung`} · {loan.term_months ? `Laufzeit ${loan.term_months} Monate` : 'Laufzeit nicht festgelegt'} · {loan.start_date ? `Ratenbeginn ${new Intl.DateTimeFormat('de-DE').format(new Date(`${loan.start_date}T12:00:00`))}` : 'Ratenbeginn noch nicht festgelegt'}</p>
      {properties.some((property) => property.id === loan.property_id && property.can_edit) && <div className="feature-actions">
        {!loan.closed_on && <><button className="text-button" onClick={() => { setEditLoan(loan); setPaymentMode(loan.fixed_payment ? 'fixed' : 'repayment'); setShowForm(true); }}>{loan.start_date ? 'Kredit bearbeiten' : 'Ratenbeginn festlegen'}</button><button className="text-button" onClick={() => setAddExtra(loan.id)}>＋ Sondertilgung erfassen</button><button className="text-button" onClick={() => setCloseLoan(loan)}>Kredit beenden</button></>}
        <button className="text-button" onClick={() => deleteLoan(loan)}>Kredit löschen</button>
      </div>}
      {loan.extra_payments.length > 0 && <div className="loan-extra-list"><strong>Sondertilgungen</strong>{loan.extra_payments.map((payment) => <div className="document-row" key={payment.id}>
        <div className="document-copy"><strong>{new Intl.DateTimeFormat('de-DE').format(new Date(`${payment.payment_date}T12:00:00`))} · {euro(payment.amount)}</strong></div>
        {properties.some((property) => property.id === loan.property_id && property.can_edit) && <div className="feature-actions"><button className="text-button" onClick={() => setEditExtra({ loanId: loan.id, payment })}>Bearbeiten</button><button className="text-button" onClick={() => void deleteExtra(loan.id, payment)}>Löschen</button></div>}
      </div>)}</div>}
      {expanded === loan.id && (() => {
        const years = [...new Set(loan.schedule.map((month) => month.date.slice(0, 4)))];
        const year = scheduleYears[loan.id] ?? (years.includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : years[0] ?? '');
        const monthlyRows = loan.schedule.filter((month) => month.date.startsWith(year));
        const annualRows = summarizeLoanSchedule(loan.schedule);
        return <div className="feature-table-wrap">
          {!loan.start_date ? <p className="feature-note">Der Tilgungsplan wird erstellt, sobald der Ratenbeginn festgelegt wurde.</p> : <><div className="loan-schedule-controls">
            <label>Ansicht<select value={scheduleView} onChange={(event) => setScheduleView(event.target.value as typeof scheduleView)}><option value="monthly">Monatsverlauf</option><option value="yearly">Jahresübersicht</option></select></label>
            {scheduleView === 'monthly' && <label>Jahr<select value={year} onChange={(event) => setScheduleYears((current) => ({ ...current, [loan.id]: event.target.value }))}>{years.map((scheduleYear) => <option key={scheduleYear} value={scheduleYear}>{scheduleYear}</option>)}</select></label>}
          </div>
          <div className="table-scroll feature-table"><table>
            {scheduleView === 'monthly' ? <>
              <thead><tr><th>Monat</th><th>Rate</th><th>Zinsen</th><th>Reguläre Tilgung</th><th>Sondertilgung</th><th>Restschuld</th></tr></thead>
              <tbody>{monthlyRows.map((month) => <tr key={month.date}><td>{new Intl.DateTimeFormat('de-DE', { month: 'short', year: 'numeric' }).format(new Date(`${month.date}T12:00:00`))}</td><td>{euro(month.payment)}</td><td>{euro(month.interest)}</td><td>{euro(month.principal - month.extra_payment)}</td><td>{euro(month.extra_payment)}</td><td>{euro(month.balance)}</td></tr>)}</tbody>
            </> : <>
              <thead><tr><th>Jahr</th><th>Monate</th><th>Raten gesamt</th><th>Zinsen</th><th>Tilgung gesamt</th><th>davon Sondertilgung</th><th>Restschuld Jahresende</th></tr></thead>
              <tbody>{annualRows.map((summary) => <tr key={summary.year}><td>{summary.year}</td><td>{summary.months}</td><td>{euro(summary.payment)}</td><td>{euro(summary.interest)}</td><td>{euro(summary.principal)}</td><td>{euro(summary.extraPayment)}</td><td>{euro(summary.balance)}</td></tr>)}</tbody>
            </>}
          </table></div>
          <p className="feature-note">Prognose aus Zinssatz und Monatsrate. Erfasste Sondertilgungen sind im Tilgungsplan berücksichtigt.</p></>}
        </div>;
      })()}
    </article>)}
    {showForm && <Modal title={editLoan ? (editLoan.start_date ? 'Kredit bearbeiten' : 'Ratenbeginn festlegen') : 'Kredit erfassen'} onClose={() => { setShowForm(false); setEditLoan(null); setLoanError(null); }}>
      <form className="modal-form" onSubmit={saveLoan} onChange={() => setLoanError(null)}>
        {!editLoan && <label>Ferienwohnung<select name="property_id" required aria-invalid={Boolean(loanError?.fields?.property_id)} defaultValue={editableProperties.some((property) => String(property.id) === selectedProperty) ? selectedProperty : ''}><option value="" disabled>Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select>{loanError?.fields?.property_id && <small className="form-error">{loanError.fields.property_id}</small>}</label>}
        <label>Bank<input name="bank" required maxLength={160} defaultValue={editLoan?.bank} aria-invalid={Boolean(loanError?.fields?.bank)} />{loanError?.fields?.bank && <small className="form-error">{loanError.fields.bank}</small>}</label>
        <div className="form-row">
          <label>Kreditbetrag<CurrencyInput name="principal" min="0.01" required defaultValue={editLoan?.principal} aria-invalid={Boolean(loanError?.fields?.principal)} />{loanError?.fields?.principal && <small className="form-error">{loanError.fields.principal}</small>}</label>
          <label>Zinssatz p.a. (%)<input name="interest_rate" type="number" min="0" max="100" step="0.001" required defaultValue={editLoan?.interest_rate} aria-invalid={Boolean(loanError?.fields?.interest_rate)} />{loanError?.fields?.interest_rate && <small className="form-error">{loanError.fields.interest_rate}</small>}</label>
        </div>
        <label>Berechnung<select value={paymentMode} onChange={(event) => { setPaymentMode(event.target.value as typeof paymentMode); setLoanError(null); }}><option value="repayment">Tilgungssatz und Laufzeit vorgeben</option><option value="fixed">Feste monatliche Rate vorgeben</option></select></label>
        {paymentMode === 'fixed'
          ? <div className="form-row">
            <label>Monatliche Rate<CurrencyInput name="monthly_payment" min="0.01" required defaultValue={editLoan?.fixed_payment ? editLoan.monthly_payment : undefined} aria-invalid={Boolean(loanError?.fields?.monthly_payment)} />{loanError?.fields?.monthly_payment && <small className="form-error">{loanError.fields.monthly_payment}</small>}</label>
            <label>Laufzeit in Monaten<input name="term_months" type="number" min="1" max="600" defaultValue={editLoan ? editLoan.term_months || 600 : 120} required aria-invalid={Boolean(loanError?.fields?.term_months)} />{loanError?.fields?.term_months && <small className="form-error">{loanError.fields.term_months}</small>}</label>
          </div>
          : <div className="form-row">
            <label>Laufzeit in Monaten<input name="term_months" type="number" min="1" max="600" defaultValue={editLoan ? editLoan.term_months : 360} required aria-invalid={Boolean(loanError?.fields?.term_months)} />{loanError?.fields?.term_months && <small className="form-error">{loanError.fields.term_months}</small>}</label>
            <label>Anfängliche Tilgung (%)<input name="repayment_rate" type="number" min="0.001" max="100" step="0.001" required defaultValue={editLoan?.repayment_rate} aria-invalid={Boolean(loanError?.fields?.repayment_rate)} />{loanError?.fields?.repayment_rate && <small className="form-error">{loanError.fields.repayment_rate}</small>}</label>
          </div>}
        <label>Beginn der Ratenzahlung (optional)<input name="start_date" type="date" defaultValue={editLoan?.start_date ?? ''} aria-invalid={Boolean(loanError?.fields?.start_date)} />{loanError?.fields?.start_date && <small className="form-error">{loanError.fields.start_date}</small>}</label>
        <p className="feature-note">Kann nach vollständiger Auszahlung des Kredits festgelegt werden.</p>
        {loanError && <p className="form-error" role="alert">{loanError.message}</p>}
        <button className="button button-dark full-width">Kredit speichern</button>
      </form>
    </Modal>}
    {closeLoan && <Modal title="Kredit beenden" onClose={() => setCloseLoan(null)}><form className="modal-form" onSubmit={terminateLoan}><label>Beendigungsdatum<input name="closed_on" type="date" min={closeLoan.start_date ?? undefined} defaultValue={today()} required /></label><label>Grund<select name="close_reason" required><option value="special_cancellation">Sonderkündigung</option><option value="refinancing">Umschuldung auf neuen Kredit</option></select></label><label>Zusätzliche Ablösezahlung<CurrencyInput name="amount" min="0.01" required /></label><p className="feature-note">Bei einer Umschuldung zuerst den neuen Kredit erfassen. Der Ablösebetrag wird als Sondertilgung verbucht und der Tilgungsplan nach diesem Datum beendet.</p><button className="button button-dark full-width">Kredit beenden</button></form></Modal>}
    {(addExtra !== null || editExtra !== null) && <Modal title={editExtra ? 'Sondertilgung bearbeiten' : 'Sondertilgung erfassen'} onClose={() => { setAddExtra(null); setEditExtra(null); }}><form className="modal-form" onSubmit={saveExtra}><label>Datum<input name="payment_date" type="date" defaultValue={editExtra?.payment.payment_date ?? today()} required /></label><label>Betrag<CurrencyInput name="amount" min="0.01" required defaultValue={editExtra?.payment.amount} /></label><button className="button button-dark full-width">{editExtra ? 'Änderungen speichern' : 'Sondertilgung speichern'}</button></form></Modal>}
  </section>;
}

function BookingsView({ properties, selectedProperty, month, year, bookingAction, onBookingActionHandled, onPeriodChange, onError, onRefresh, onOpenTrip }: {
  properties: Property[]; selectedProperty: string; month: string; year: string;
  bookingAction: { type: 'booking' | 'trip'; id: number } | null; onBookingActionHandled: () => void;
  onPeriodChange: (month: string, year: string) => void; onError: (message: string) => void; onRefresh: () => void;
  onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void;
}) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  const canImportToSelectedProperty = editableProperties.some((property) => String(property.id) === propertyId);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [tripFormRequest, setTripFormRequest] = useState<number | null>(null);
  useEffect(() => {
    if (!bookingAction) return;
    if (bookingAction.type === 'booking') setShowForm(true);
    else setTripFormRequest(bookingAction.id);
    onBookingActionHandled();
  }, [bookingAction, onBookingActionHandled]);
  useEffect(() => {
    setPropertyId(selectedProperty === 'all' ? '' : selectedProperty);
  }, [selectedProperty]);
  useEffect(() => {
    api<{ bookings: Booking[] }>(`/bookings${propertyParam(propertyId || 'all')}`).then((data) => setBookings(data.bookings)).catch((error: unknown) => onError(errorText(error)));
  }, [onError, propertyId, refresh]);
  const deleteBooking = async (booking: Booking) => {
    if (!window.confirm(`Buchung ${booking.booking_number} wirklich entfernen?`)) return;
    try {
      await api(`/bookings/${booking.id}`, 'DELETE');
      setMessage(`Buchung ${booking.booking_number} wurde entfernt.`);
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  const saveBooking = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLoading(true); setMessage('');
    try {
      const amount = Number(form.get('amount'));
      const fees = Number(form.get('fees') || 0);
      const payout = form.get('payout') === '' ? amount - fees : Number(form.get('payout'));
      const result = await api<{ inserted: number; duplicates: number }>('/bookings/import', 'POST', {
        bookings: [{
          property_id: Number(form.get('property_id')), booking_number: form.get('booking_number'),
          arrival: form.get('arrival'), departure: form.get('departure'), guest_name: form.get('guest_name'),
          platform: form.get('platform'), amount, fees, payout,
        }],
      });
      setMessage(result.inserted ? 'Buchung wurde gespeichert.' : 'Diese Buchungsnummer ist bereits vorhanden.');
      setPropertyId(String(form.get('property_id')));
      if (result.inserted) {
        setShowForm(false);
        setRefresh((value) => value + 1);
      }
    } catch (error) { onError(errorText(error)); }
    finally { setLoading(false); }
  };
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!canImportToSelectedProperty) { onError('Bitte zuerst eine bearbeitbare Ferienwohnung für den Import auswählen.'); return; }
    if (!/\.(csv|xlsx)$/i.test(file.name)) { onError('Bitte eine CSV- oder XLSX-Datei auswählen.'); return; }
    setLoading(true); setMessage('');
    try {
      const rows = file.name.toLowerCase().endsWith('.xlsx') ? await parseFirstWorksheet(file) : parseCsv(await file.text());
      if (rows.length < 2) throw new Error('Die CSV-Datei enthält keine Buchungszeilen.');
      const header = rows[0].map((cell) => normalizeHeader(cell));
      const find = (names: string[]) => header.findIndex((column) => names.includes(column));
      const columns = {
        number: find(['buchungsnummer', 'bookingnumber', 'bookingid', 'reservationcode', 'reservierungsnummer']),
        arrival: find(['anreise', 'arrival', 'checkin']),
        departure: find(['abreise', 'departure', 'checkout']),
        guest: find(['gastname', 'guestname', 'guest']),
        platform: find(['plattform', 'platform', 'channel']),
        amount: find(['betrag', 'amount', 'total']),
        fees: find(['gebuehren', 'fees', 'servicegebuehr']),
        payout: find(['auszahlung', 'payout', 'netto']),
      };
      if (columns.number < 0 || columns.arrival < 0 || columns.departure < 0) throw new Error('Erforderliche CSV-Spalten: Buchungsnummer, Anreise, Abreise.');
      const bookingsToImport = rows.slice(1).filter((row) => row.some((value) => value.trim() !== '')).map((row) => {
        const get = (index: number) => index < 0 ? '' : (row[index] ?? '').trim();
        return {
          property_id: Number(propertyId), booking_number: get(columns.number), arrival: normalizeDate(get(columns.arrival)),
          departure: normalizeDate(get(columns.departure)), guest_name: get(columns.guest), platform: get(columns.platform),
          amount: parseMoney(get(columns.amount)), fees: parseMoney(get(columns.fees)), payout: parseMoney(get(columns.payout)),
        };
      });
      let inserted = 0; let duplicates = 0;
      for (let index = 0; index < bookingsToImport.length; index += 500) {
        const result = await api<{ inserted: number; duplicates: number }>('/bookings/import', 'POST', { bookings: bookingsToImport.slice(index, index + 500) });
        inserted += result.inserted; duplicates += result.duplicates;
      }
      setMessage(`${inserted} Buchungen importiert, ${duplicates} Dubletten übersprungen.`);
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
    finally { setLoading(false); event.target.value = ''; }
  };
  return <>
    <div className="bookings-layout">
      <CalendarView properties={properties} selectedProperty={selectedProperty} month={month} year={year} onPeriodChange={onPeriodChange} onError={onError} />
      <section className="feature-stack bookings-column">
    <FeatureHeading eyebrow="RESERVIERUNGEN" title="Buchungsliste" description="Reservierungen manuell erfassen oder per CSV/XLSX importieren." />
    <article className="panel feature-card"><div className="booking-import"><label>Ferienwohnung (Liste / Import)<select value={propertyId} onChange={(event) => setPropertyId(event.target.value)}><option value="">Alle anzeigen / Importziel wählen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>{canImportToSelectedProperty && <label className="upload-field">CSV / XLSX importieren<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importFile} disabled={loading} /><span className="button button-dark">{loading ? 'Import läuft …' : 'Datei auswählen'}</span></label>}</div><p className="feature-note">Spalten: Buchungsnummer, Anreise, Abreise, optional Gastname, Plattform, Betrag, Gebühren und Auszahlung. Datum: JJJJ-MM-TT oder TT.MM.JJJJ. Die Auswahl filtert auch die Reservierungsliste.</p>{message && <p className="success-message" role="status">{message}</p>}</article>
    <p className="feature-note">Hinweis: Diese Liste erfasst Reservierungen und Belegung. Bezahlte Mieteinnahmen bitte zusätzlich unter „Einnahmen &amp; Ausgaben“ als Finanzbuchung erfassen.</p>
    <article className="panel feature-card"><div className="panel-heading"><div><span className="eyebrow">RESERVIERUNGSÜBERSICHT</span><h2>{bookings.length} Buchungen</h2></div></div><BookingTable bookings={bookings} canDelete={(booking) => editableProperties.some((property) => property.id === booking.property_id)} onDelete={deleteBooking} /></article>
    {showForm && <Modal title="Buchung erfassen" onClose={() => setShowForm(false)}><form className="modal-form" onSubmit={saveBooking}><label>Ferienwohnung<select name="property_id" required defaultValue={editableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''}><option value="" disabled>Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><label>Buchungsnummer / Referenz<input name="booking_number" required maxLength={160} /></label><div className="form-row"><label>Anreise<input name="arrival" type="date" required /></label><label>Abreise<input name="departure" type="date" required /></label></div><div className="form-row"><label>Gastname<input name="guest_name" maxLength={160} /></label><label>Plattform<input name="platform" defaultValue="Direktbuchung" maxLength={80} /></label></div><div className="form-row"><label>Gesamtbetrag (€)<CurrencyInput name="amount" min="0.01" required /></label><label>Gebühren (€)<CurrencyInput name="fees" min="0" defaultValue="0" /></label></div><label>Auszahlung (€), optional<CurrencyInput name="payout" min="0" /></label><p className="feature-note">Die Buchung wird in der Reservierungsliste erfasst. Eine bezahlte Einnahme muss separat unter „Einnahmen &amp; Ausgaben“ gebucht werden.</p><button className="button button-dark full-width" disabled={loading}>{loading ? 'Speichern …' : 'Buchung speichern'}</button></form></Modal>}
      </section>
    </div>
    <TravelPanel openTripRequest={tripFormRequest} properties={properties} selectedProperty={selectedProperty} year={Number(year)} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />
  </>;
}

type CalendarBlock = { id: number; start_date: string; end_date: string; description: string; usage_type: 'own_use' | 'unavailable' };
type PropertyCalendarData = { property: Property; bookings: Booking[]; blocks: CalendarBlock[]; occupied_nights: number; days_in_month: number; occupancy_rate: number };

function CalendarView({ properties, selectedProperty, month: selectedMonth, year: selectedYear, onPeriodChange, onError }: {
  properties: Property[]; selectedProperty: string; month: string; year: string;
  onPeriodChange: (month: string, year: string) => void; onError: (message: string) => void;
}) {
  const month = Number(selectedMonth);
  const year = Number(selectedYear);
  const [calendarData, setCalendarData] = useState<PropertyCalendarData[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setCalendarData(null);
    const selectedProperties = selectedProperty === 'all'
      ? properties
      : properties.filter((property) => String(property.id) === selectedProperty);
    Promise.all(selectedProperties.map(async (property) => ({
      property,
      ...await api<Omit<PropertyCalendarData, 'property'>>(`/calendar?property_id=${property.id}&year=${year}&month=${month}`),
    })))
      .then((result) => { if (active) setCalendarData(result); })
      .catch((error: unknown) => { if (active) onError(errorText(error)); });
    return () => { active = false; };
  }, [month, onError, properties, refresh, selectedProperty, year]);
  const firstDay = new Date(year, month - 1, 1);
  const selectedData = calendarData?.[0];
  const canEditSelected = selectedProperty !== 'all' && !!selectedData?.property.can_edit;
  const cells = useMemo(() => {
    const offset = (firstDay.getDay() + 6) % 7;
    return [...Array(offset).fill(null), ...Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => index + 1)];
  }, [month, year]);
  const changeMonth = (delta: number) => {
    const date = new Date(year, month - 1 + delta, 1);
    onPeriodChange(String(date.getMonth() + 1), String(date.getFullYear()));
  };
  const dateAt = (day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const bookingAt = (data: PropertyCalendarData, day: number) => data.bookings.find((booking) => booking.arrival <= dateAt(day) && booking.departure > dateAt(day));
  const blockAt = (data: PropertyCalendarData, day: number) => data.blocks.find((block) => block.start_date <= dateAt(day) && block.end_date > dateAt(day));
  const saveBlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api('/calendar/blocks', 'POST', { property_id: Number(selectedProperty), start_date: form.get('start_date'), end_date: form.get('end_date'), description: form.get('description'), usage_type: form.get('usage_type') });
      formElement.reset();
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  const occupiedNights = selectedData?.occupied_nights ?? 0;
  const changeBlock = async (id: number, method: 'PUT' | 'DELETE', usageType?: string) => {
    try { await api(`/calendar/blocks/${id}`, method, method === 'PUT' ? { usage_type: usageType } : undefined); setRefresh((value) => value + 1); }
    catch (error) { onError(errorText(error)); }
  };
  const avgNightlyRate = occupiedNights ? selectedData!.bookings.reduce((sum, booking) => sum + Number(booking.payout || booking.amount), 0) / occupiedNights : 0;
  return <section className="feature-stack bookings-calendar-column">
    <FeatureHeading eyebrow="BELEGUNG" title="Belegungskalender" description="Anreise und Abreise aus importierten Reservierungen auf einen Blick." />
    <article className="panel feature-card"><div className="calendar-toolbar"><div className="calendar-month"><button className="icon-button" aria-label="Vorheriger Monat" onClick={() => changeMonth(-1)}>‹</button><strong>{new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(firstDay)}</strong><button className="icon-button" aria-label="Nächster Monat" onClick={() => changeMonth(1)}>›</button></div></div>
      {calendarData === null ? <EmptyFeature text="Kalender wird geladen …" /> : calendarData.length === 0 ? <EmptyFeature text="Für diese Auswahl sind keine Ferienwohnungen vorhanden." /> : <>
        {selectedProperty !== 'all' && selectedData && <div className="calendar-kpis"><span><small>Belegte Nächte</small><strong>{occupiedNights} / {selectedData.days_in_month}</strong></span><span><small>Auslastung</small><strong>{selectedData.occupancy_rate.toLocaleString('de-DE')} %</strong></span><span><small>Ø Erlös pro belegter Nacht</small><strong>{euro(avgNightlyRate)}</strong></span></div>}
        <div className="calendar-grid">{['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}{cells.map((day, index) => {
          const events = day ? calendarData.flatMap((entry, propertyIndex) => {
            const booking = bookingAt(entry, day); const block = blockAt(entry, day);
            return booking || block ? [{ entry, propertyIndex, booking, block }] : [];
          }) : [];
          const booking = selectedProperty !== 'all' ? events[0]?.booking : undefined;
          const block = selectedProperty !== 'all' ? events[0]?.block : undefined;
          const title = events.map(({ entry, booking: eventBooking, block: eventBlock }) =>
            `${entry.property.name}: ${eventBooking ? `${eventBooking.guest_name || eventBooking.booking_number} · ${eventBooking.platform}` : `${eventBlock?.usage_type === 'own_use' ? 'Eigennutzung' : 'Sonstige Sperrung'} · ${eventBlock?.description ?? ''}`}`,
          ).join('\n') || 'Frei';
          return <div key={`${day ?? 'blank'}-${index}`} className={`calendar-day${booking ? ' occupied' : block ? ' blocked' : ''}`} title={title}><span>{day}</span>
            {selectedProperty === 'all' ? <div className="calendar-property-markers">{events.map(({ entry, propertyIndex, booking: eventBooking, block: eventBlock }) => <span key={entry.property.id} className={`calendar-property-marker property-color-${propertyIndex % 6}${eventBlock ? ' blocked' : ''}`} aria-label={`${entry.property.name}: ${eventBooking ? 'Gebucht' : eventBlock?.usage_type === 'own_use' ? 'Eigennutzung' : 'Gesperrt'}`}>{propertyIndex + 1}</span>)}</div>
              : booking && day && booking.arrival === dateAt(day) ? <small>{booking.guest_name || booking.platform}</small>
                : block && day && block.start_date === dateAt(day) ? <small>{block.usage_type === 'own_use' ? 'Eigennutzung' : block.description || 'Gesperrt'}</small> : null}
          </div>;
        })}</div>
        {selectedProperty === 'all' ? <div className="calendar-legend">{calendarData.map(({ property }, index) => <span key={property.id}><i className={`calendar-property-key property-color-${index % 6}`}>{index + 1}</i>{property.name}</span>)}</div>
          : <div className="calendar-legend"><span><i className="legend-dot income-dot" /> Gebucht</span><span><i className="calendar-blocked-dot" /> Gesperrt / Eigennutzung</span><span><i className="calendar-free-dot" /> Frei</span></div>}
        {canEditSelected && <form className="calendar-block-form" onSubmit={saveBlock}><label>Von<input name="start_date" type="date" required /></label><label>Bis (exklusiv)<input name="end_date" type="date" required /></label><label>Nutzungsart<select name="usage_type" required><option value="own_use">Eigennutzung</option><option value="unavailable">Sonstige Sperrung / ungeklärt</option></select></label><label>Grund<input name="description" maxLength={255} placeholder="z. B. privater Aufenthalt" /></label><button className="button button-light">Zeitraum speichern</button></form>}
        <p className="feature-note">Bestehende Sperrungen sind nicht automatisch Eigennutzung. Bitte für den Steuerreport zuordnen. Anreise zählt, Abreise nicht; sich überschneidende Vermietungen werden pro Kalendertag nur einmal gezählt.</p>
        {calendarData.flatMap(({ property, blocks }) => blocks.map((block) => <div className="document-row" key={block.id}><div className="document-copy"><strong>{property.name} · {block.start_date} bis {block.end_date} (exklusiv)</strong><small>{block.description} · {block.usage_type === 'own_use' ? 'Eigennutzung' : 'Sonstige Sperrung / ungeklärt'}</small></div>{property.can_edit && <><button className="text-button" onClick={() => void changeBlock(block.id, 'PUT', block.usage_type === 'own_use' ? 'unavailable' : 'own_use')}>{block.usage_type === 'own_use' ? 'Als sonstige Sperrung' : 'Als Eigennutzung'}</button><button className="text-button" onClick={() => void changeBlock(block.id, 'DELETE')}>Löschen</button></>}</div>))}
      </>}
    </article>
  </section>;
}

const invoiceCategories = ['Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Sonstige Kosten'];
interface InvoiceSuggestion { amount: number; date: string | null; description: string | null; source: string }

function DocumentsView({ properties, selectedProperty, onError, onRefresh, notificationDocumentId, onNotificationDocumentOpened }: { properties: Property[]; selectedProperty: string; onError: (message: string) => void; onRefresh: () => void; notificationDocumentId: number | null; onNotificationDocumentOpened: () => void }) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<number | null>(null);
  const actionInFlight = useRef(false);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('expense');
  const [pending, setPending] = useState<{ document: DocumentRecord; suggestion: InvoiceSuggestion } | null>(null);
  const [detailDocument, setDetailDocument] = useState<DocumentRecord | null>(null);
  const [saved, setSaved] = useState('');
  useEffect(() => {
    let active = true;
    api<{ documents: DocumentRecord[] }>(`/documents${propertyParam(selectedProperty)}`)
      .then((result) => {
        if (!active) return;
        setDocuments(result.documents);
        if (notificationDocumentId !== null) {
          const target = result.documents.find((document) => document.id === notificationDocumentId);
          if (target) setDetailDocument(target);
          onNotificationDocumentOpened();
        }
      })
      .catch((error: unknown) => { if (active) onError(errorText(error)); });
    return () => { active = false; };
  }, [notificationDocumentId, onError, onNotificationDocumentOpened, refresh, selectedProperty]);
  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (actionInFlight.current) return;
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get('file');
    if (file instanceof File && file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return;
    }
    actionInFlight.current = true;
    setBusy(true);
    try {
      const result = await api<{ duplicate: boolean }>('/documents', 'POST', form);
      element.reset(); setRefresh((value) => value + 1);
      setSaved(result.duplicate ? 'Diese Datei ist für die Ferienwohnung bereits vorhanden. Es wurde kein Duplikat angelegt.' : 'Dokument wurde hochgeladen.');
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const readInvoice = async (document: DocumentRecord) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setReading(document.id); setSaved('');
    try {
      const result = await api<{ suggestion: InvoiceSuggestion }>(`/documents/${document.id}/extract`, 'POST');
      setTransactionKind('expense');
      setPending({ document, suggestion: result.suggestion });
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setReading(null); }
  };
  const confirmExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending || actionInFlight.current) return;
    const form = new FormData(event.currentTarget);
    actionInFlight.current = true;
    setBusy(true);
    try {
      const result = await api<{ duplicate?: boolean }>('/transactions', 'POST', {
        property_id: pending.document.property_id, document_id: pending.document.id, kind: transactionKind, category: form.get('category'),
        amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setSaved(result.duplicate ? 'Für dieses Dokument wurde bereits eine Buchung erzeugt. Es wurde keine weitere angelegt.' : `${transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} über ${euro(Number(form.get('amount')))} wurde übernommen.`);
      setPending(null); setRefresh((value) => value + 1); onRefresh();
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const deleteDocument = async (document: DocumentRecord) => {
    if (actionInFlight.current || !window.confirm(`„${document.original_name}“ endgültig löschen? Bereits erzeugte Einnahmen und Ausgaben bleiben erhalten.`)) return;
    actionInFlight.current = true;
    setBusy(true);
    try {
      await api(`/documents/${document.id}`, 'DELETE');
      if (pending?.document.id === document.id) setPending(null);
      setDocuments((current) => current.filter((item) => item.id !== document.id));
      setSaved('Dokument wurde gelöscht. Bereits erzeugte Buchungen bleiben erhalten.');
    } catch (error) { onError(errorText(error)); setRefresh((value) => value + 1); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const canEdit = (document: DocumentRecord) => properties.some((property) => property.id === document.property_id && property.can_edit);
  const canRead = (document: DocumentRecord) => !document.transaction_kind && /\.(pdf|jpe?g|png)$/i.test(document.original_name) && canEdit(document);
  return <section className="feature-stack">
    <FeatureHeading eyebrow="ARCHIV" title="Dokumente" description="Belege und Unterlagen privat je Ferienwohnung ablegen." />
    <article className="panel feature-card">{editableProperties.length > 0 ? <form className="document-upload-form" onSubmit={upload}><label>Ferienwohnung<select name="property_id" required value={editableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><label>Dokumenttyp<select name="document_type"><option>Rechnung</option><option>Kreditvertrag</option><option>Versicherung</option><option>Nebenkosten</option><option>Kaufvertrag</option><option>Steuerunterlage</option><option>Sonstiges</option></select></label><label>Datum<input name="document_date" type="date" /></label><label>Beschreibung<input name="description" maxLength={500} placeholder="Optional" /></label><label>Datei (PDF, JPG, PNG, XLSX, DOCX)<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" required /></label><button className="button button-dark" disabled={busy}>{busy ? 'Lädt hoch …' : 'Dokument hochladen'}</button></form> : <p className="feature-note">Zum Hochladen benötigst du Bearbeitungsrechte für eine Ferienwohnung.</p>}<p className="feature-note">Maximale Dateigröße: 10 MB. Dateien werden geschützt gespeichert und können nur mit entsprechender Berechtigung geladen werden.</p></article>
    <article className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">DEIN ARCHIV</span><h2>{documents.length} Dokumente</h2></div></div>
      {documents.length === 0 ? <EmptyFeature text="Noch keine Dokumente hochgeladen." /> : <div className="document-list">{documents.map((document) => <div className="document-row" key={document.id}>
        <button type="button" className="document-open" onClick={() => setDetailDocument(document)}>
          <span className="document-icon">{document.original_name.split('.').pop()?.toUpperCase().slice(0, 4)}</span>
          <span className="document-copy"><strong>{document.original_name}</strong><small>{document.document_type} · {document.description || 'Keine Beschreibung'} · {document.document_date || 'ohne Datum'}</small>{document.transaction_kind && <small>{document.transaction_kind === 'income' ? 'Einnahme' : 'Ausgabe'} · {document.transaction_category} · {new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(document.transaction_amount))}</small>}</span>
          {document.transaction_kind && <span className="document-booked" role="img" title={document.transaction_kind === 'income' ? 'Einnahme erzeugt' : 'Ausgabe erzeugt'} aria-label={document.transaction_kind === 'income' ? 'Einnahme erzeugt' : 'Ausgabe erzeugt'}>✓ €</span>}
        </button>
        {canRead(document) && <button className="text-button" disabled={busy || reading !== null} onClick={() => void readInvoice(document)}>{reading === document.id ? 'Liest …' : 'Betrag erkennen'}</button>}
        <a className="text-button" href={apiUrl(`/documents/${document.id}/download`)}>Download ↓</a>
        {canEdit(document) && <button className="text-button" disabled={busy || reading !== null} onClick={() => void deleteDocument(document)}>Löschen</button>}
      </div>)}</div>}
      {saved && <p className="success-message" role="status">{saved}</p>}
      {detailDocument && <Modal title="Dokumentdetails" onClose={() => setDetailDocument(null)}><dl className="transaction-details"><dt>Ferienwohnung</dt><dd>{properties.find((property) => property.id === detailDocument.property_id)?.name ?? 'Unbekannt'}</dd><dt>Dokument</dt><dd>{detailDocument.original_name}</dd><dt>Dokumenttyp</dt><dd>{detailDocument.document_type}</dd><dt>Datum</dt><dd>{detailDocument.document_date ? new Intl.DateTimeFormat('de-DE').format(new Date(`${detailDocument.document_date}T12:00:00`)) : 'Kein Datum hinterlegt'}</dd><dt>Beschreibung</dt><dd>{detailDocument.description || 'Keine Beschreibung'}</dd><dt>Angelegt von</dt><dd><span className="audit-user">{detailDocument.created_by_avatar_key ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(detailDocument.created_by_avatar_key)}`)} alt="" /> : <span className="avatar avatar-small">{detailDocument.created_by_name.slice(0, 1).toUpperCase()}</span>}{detailDocument.created_by_name}</span></dd>{detailDocument.transaction_kind && <><dt>Buchung</dt><dd>{detailDocument.transaction_kind === 'income' ? 'Einnahme' : 'Ausgabe'} · {detailDocument.transaction_category} · {new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(detailDocument.transaction_amount))}</dd></>}</dl><div className="feature-actions transaction-detail-actions"><a className="button button-dark" href={apiUrl(`/documents/${detailDocument.id}/download`)}>Download</a><button type="button" className="button button-light" onClick={() => setDetailDocument(null)}>Schließen</button></div></Modal>}
      {pending && <form key={pending.document.id} className="document-upload-form" onSubmit={confirmExpense}>
        <strong>Erkannten Betrag prüfen: {pending.document.original_name}</strong>
        <label>Buchungsart<select value={transactionKind} onChange={(event) => setTransactionKind(event.target.value === 'income' ? 'income' : 'expense')}><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></label>
        <label>Kategorie<select key={transactionKind} name="category" defaultValue={transactionKind === 'income' ? 'Sonstige Einnahmen' : 'Sonstige Kosten'}>{(transactionKind === 'income' ? incomeCategories : invoiceCategories).map((category) => <option key={category}>{category}</option>)}</select></label>
        <label>Betrag in €<CurrencyInput name="amount" min="0.01" defaultValue={pending.suggestion.amount} required /></label>
        <label>Datum<input name="transaction_date" type="date" defaultValue={pending.suggestion.date ?? pending.document.document_date ?? today()} required /></label>
        <label>Beschreibung<input name="description" maxLength={500} defaultValue={pending.suggestion.description ?? pending.document.description} /></label>
        <div className="feature-actions"><button className="button button-dark" disabled={busy || reading !== null}>Bestätigen &amp; als {transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} speichern</button><button type="button" className="button button-light" disabled={busy} onClick={() => setPending(null)}>Verwerfen</button></div>
        <p className="feature-note">Automatisch erkannt ({pending.suggestion.source === 'gemini' ? 'KI' : 'Texterkennung'}) – bitte Werte prüfen. Es wird erst nach Bestätigung eine Buchung angelegt.</p>
      </form>}
    </article>
  </section>;
}

export function FinanceDocumentDrop({ properties, selectedProperty, onError, onRefresh }: {
  properties: Property[]; selectedProperty: string; onError: (message: string) => void; onRefresh: () => void;
}) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [propertyId, setPropertyId] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyPhase, setBusyPhase] = useState<'uploading' | 'analyzing' | 'saving' | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('expense');
  const [pending, setPending] = useState<{ document: { id: number; property_id: number; original_name: string }; suggestion: InvoiceSuggestion } | null>(null);
  const [saved, setSaved] = useState('');
  const actionInFlight = useRef(false);
  useEffect(() => {
    const selected = properties.find((property) => property.can_edit && String(property.id) === selectedProperty);
    setPropertyId(String(selected?.id ?? properties.find((property) => property.can_edit)?.id ?? ''));
  }, [properties, selectedProperty]);
  const validateFile = (file: File) => {
    if (!editableProperties.some((property) => String(property.id) === propertyId)) {
      onError('Bitte zuerst eine Ferienwohnung mit Bearbeitungsrechten auswählen.');
      return false;
    }
    if (file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return false;
    }
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) {
      onError('Für die automatische Belegerkennung sind PDF, JPG oder PNG erforderlich.');
      return false;
    }
    return true;
  };
  const processFile = async (file: File | undefined) => {
    if (!file || actionInFlight.current || !validateFile(file)) return;
    actionInFlight.current = true;
    setBusy(true);
    setBusyPhase('uploading');
    setSaved('');
    let uploaded = false;
    try {
      const upload = new FormData();
      upload.set('property_id', propertyId);
      upload.set('document_type', 'Rechnung');
      upload.set('file', file);
      const document = await api<{ id: number }>('/documents', 'POST', upload);
      uploaded = true;
      setBusyPhase('analyzing');
      const result = await api<{ suggestion: InvoiceSuggestion }>(`/documents/${document.id}/extract`, 'POST');
      setTransactionKind('expense');
      setPending({ document: { id: document.id, property_id: Number(propertyId), original_name: file.name }, suggestion: result.suggestion });
    } catch (error) {
      if (uploaded) setSaved('Das Dokument wurde im Archiv gespeichert, konnte aber nicht automatisch erkannt werden.');
      onError(errorText(error));
    } finally {
      actionInFlight.current = false;
      setBusy(false);
      setBusyPhase(null);
    }
  };
  const selectFile = (file: File | undefined) => {
    if (!file || actionInFlight.current || !validateFile(file)) return;
    if (/\.(jpe?g|png)$/i.test(file.name)) setCropFile(file);
    else void processFile(file);
  };
  const confirmTransaction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending || actionInFlight.current) return;
    const form = new FormData(event.currentTarget);
    actionInFlight.current = true;
    setBusy(true);
    setBusyPhase('saving');
    try {
      const result = await api<{ duplicate?: boolean }>('/transactions', 'POST', {
        property_id: pending.document.property_id, document_id: pending.document.id, kind: transactionKind, category: form.get('category'),
        amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setPending(null);
      setSaved(result.duplicate ? 'Für dieses Dokument wurde bereits eine Buchung erzeugt.' : `${transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} wurde gespeichert.`);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
    finally {
      actionInFlight.current = false;
      setBusy(false);
      setBusyPhase(null);
    }
  };
  return <>
    <article className="panel feature-card">
      <div className="finance-document-drop-controls"><label>Ferienwohnung<select value={propertyId} onChange={(event) => setPropertyId(event.target.value)} disabled={busy || editableProperties.length === 0}><option value="">Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label></div>
      <div className={`finance-document-dropzone${dragging ? ' is-dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0]); }}>
        <strong>{dragging ? 'Beleg hier ablegen' : 'Beleg hochladen oder fotografieren'}</strong>
        <span>PDF, JPG oder PNG · max. 10 MB · Werte werden automatisch erkannt und können anschließend geprüft werden.</span>
        <label className="finance-document-upload button button-dark">
          <span aria-hidden="true">↑</span>Dokument hochladen &amp; analysieren
          <input aria-label="Belegdatei auswählen" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" capture="environment" disabled={busy || editableProperties.length === 0} onChange={(event) => { selectFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        </label>
      </div>
      {saved && <p className="success-message" role="status">{saved}</p>}
    </article>
    {cropFile && <DocumentCropDialog file={cropFile} onCancel={() => setCropFile(null)} onUseOriginal={() => { setCropFile(null); void processFile(cropFile); }} onCrop={(file) => { setCropFile(null); void processFile(file); }} />}
    {busy && <div className="finance-analysis-backdrop" role="status" aria-live="polite">
      <div className="finance-analysis-dialog">
        <span className="finance-analysis-spinner" aria-hidden="true" />
        <strong>{busyPhase === 'analyzing' ? 'Beleg wird analysiert' : busyPhase === 'saving' ? 'Buchung wird gespeichert' : 'Beleg wird hochgeladen'}</strong>
        <span>Bitte warte einen Moment.</span>
      </div>
    </div>}
    {pending && <Modal title="Erkannten Beleg prüfen" onClose={() => { if (!busy) setPending(null); }}>
      <p className="muted">{pending.document.original_name} · {properties.find((property) => property.id === pending.document.property_id)?.name}</p>
      <form className="modal-form" onSubmit={confirmTransaction}>
        <div className="segmented-control"><button type="button" className={transactionKind === 'income' ? 'selected' : ''} onClick={() => setTransactionKind('income')}>Einnahme</button><button type="button" className={transactionKind === 'expense' ? 'selected' : ''} onClick={() => setTransactionKind('expense')}>Ausgabe</button></div>
        <label>Kategorie<select key={transactionKind} name="category" defaultValue={transactionKind === 'income' ? 'Sonstige Einnahmen' : 'Sonstige Kosten'}>{(transactionKind === 'income' ? incomeCategories : invoiceCategories).map((category) => <option key={category}>{category}</option>)}</select></label>
        <label>Betrag in €<CurrencyInput name="amount" min="0.01" defaultValue={pending.suggestion.amount} required /></label>
        <label>Datum<input name="transaction_date" type="date" defaultValue={pending.suggestion.date ?? today()} required /></label>
        <label>Beschreibung<input name="description" maxLength={500} defaultValue={pending.suggestion.description ?? ''} /></label>
        <button className="button button-dark full-width" disabled={busy}>Bestätigen &amp; als {transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} speichern</button>
        <p className="feature-note">Automatisch erkannt ({pending.suggestion.source === 'gemini' ? 'KI' : 'Texterkennung'}) – bitte Werte prüfen. Erst nach Bestätigung wird eine Buchung angelegt.</p>
      </form>
    </Modal>}
  </>;
}

function DocumentCropDialog({ file, onCancel, onUseOriginal, onCrop }: {
  file: File; onCancel: () => void; onUseOriginal: () => void; onCrop: (file: File) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);
  const dragStart = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [selection, setSelection] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [error, setError] = useState('');
  const [cropping, setCropping] = useState(false);

  useEffect(() => {
    let active = true;
    createImageBitmap(file).then((image) => {
      if (!active) {
        image.close();
        return;
      }
      const scale = Math.min(1, 1000 / image.width, 700 / image.height);
      bitmapRef.current = image;
      setBitmap(image);
      setPreviewSize({ width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
    }).catch(() => setError('Das Bild konnte nicht zum Zuschneiden geöffnet werden.'));
    return () => {
      active = false;
      bitmapRef.current?.close();
      bitmapRef.current = null;
    };
  }, [file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !bitmap || !previewSize) return;
    canvas.width = previewSize.width;
    canvas.height = previewSize.height;
    context.drawImage(bitmap, 0, 0, previewSize.width, previewSize.height);
    if (!selection) return;
    context.fillStyle = 'rgba(20, 32, 25, .48)';
    context.fillRect(0, 0, canvas.width, selection.y);
    context.fillRect(0, selection.y + selection.height, canvas.width, canvas.height - selection.y - selection.height);
    context.fillRect(0, selection.y, selection.x, selection.height);
    context.fillRect(selection.x + selection.width, selection.y, canvas.width - selection.x - selection.width, selection.height);
    context.strokeStyle = '#fff';
    context.lineWidth = Math.max(2, previewSize.width / 350);
    context.strokeRect(selection.x, selection.y, selection.width, selection.height);
  }, [bitmap, previewSize, selection]);

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - bounds.left) * canvas.width / bounds.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - bounds.top) * canvas.height / bounds.height)),
    };
  };
  const updateSelection = (point: { x: number; y: number }) => {
    const start = dragStart.current;
    if (!start || !previewSize) return;
    const x = Math.min(start.x, point.x);
    const y = Math.min(start.y, point.y);
    setSelection({ x, y, width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) });
  };
  const beginSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!bitmap || !previewSize) return;
    const point = canvasPoint(event);
    dragStart.current = { pointerId: event.pointerId, ...point };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 });
  };
  const moveSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragStart.current?.pointerId === event.pointerId) updateSelection(canvasPoint(event));
  };
  const endSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragStart.current?.pointerId !== event.pointerId) return;
    updateSelection(canvasPoint(event));
    dragStart.current = null;
  };
  const cropImage = async () => {
    const image = bitmapRef.current;
    if (!image || !previewSize || !selection) return;
    setCropping(true);
    setError('');
    try {
      const factorX = image.width / previewSize.width;
      const factorY = image.height / previewSize.height;
      const sourceX = Math.max(0, Math.floor(selection.x * factorX));
      const sourceY = Math.max(0, Math.floor(selection.y * factorY));
      const sourceWidth = Math.min(image.width - sourceX, Math.max(1, Math.ceil(selection.width * factorX)));
      const sourceHeight = Math.min(image.height - sourceY, Math.max(1, Math.ceil(selection.height * factorY)));
      const scale = Math.min(1, 2500 / Math.max(sourceWidth, sourceHeight));
      const output = document.createElement('canvas');
      output.width = Math.max(1, Math.round(sourceWidth * scale));
      output.height = Math.max(1, Math.round(sourceHeight * scale));
      const context = output.getContext('2d');
      if (!context) throw new Error('Das Bild konnte nicht zugeschnitten werden.');
      context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, output.width, output.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        output.toBlob((result) => result ? resolve(result) : reject(new Error('Das Bild konnte nicht zugeschnitten werden.')), 'image/jpeg', 0.9);
      });
      const filename = `${file.name.replace(/\.[^.]+$/, '')}.jpg`;
      onCrop(new File([blob], filename, { type: 'image/jpeg', lastModified: file.lastModified }));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Das Bild konnte nicht zugeschnitten werden.');
      setCropping(false);
    }
  };

  return <Modal title="Belegfoto zuschneiden" onClose={onCancel}>
    <p className="feature-note">Ziehe mit dem Finger oder der Maus einen Rahmen um den Beleg. Anschließend wird nur der ausgewählte Ausschnitt hochgeladen und analysiert.</p>
    {previewSize ? <canvas ref={canvasRef} className="finance-document-crop-canvas" onPointerDown={beginSelection} onPointerMove={moveSelection} onPointerUp={endSelection} onPointerCancel={endSelection} aria-label="Belegfoto; durch Ziehen den zuzuschneidenden Bereich auswählen" /> : <p role="status">Bild wird vorbereitet …</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="finance-document-crop-actions">
      <button type="button" className="button button-light" onClick={onCancel} disabled={cropping}>Abbrechen</button>
      <button type="button" className="button button-light" onClick={onUseOriginal} disabled={cropping}>Original verwenden</button>
      <button type="button" className="button button-dark" onClick={() => void cropImage()} disabled={!bitmap || !selection || selection.width < 5 || selection.height < 5 || cropping}>{cropping ? 'Wird zugeschnitten …' : 'Zuschneiden & analysieren'}</button>
    </div>
  </Modal>;
}

function TaxView({ tenantId, properties, selectedProperty, dataRevision, taxTripReturnRevision, pageRequest, onError, onRefresh, onOpenTrip }: { tenantId: number | null; properties: Property[]; selectedProperty: string; dataRevision: number; taxTripReturnRevision?: number; pageRequest?: { page: 'overview' | 'travel'; revision: number }; onError: (message: string) => void; onRefresh: () => void; onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void }) {
  const pages = [
    ['overview', 'Nur Übersicht'], ['forecast', 'Prognose'], ['summary', 'Auswertung'],
    ['groups', 'Steuergruppen & Einzelposten'], ['occupancy', 'Belegung'], ['travel', 'Fahrten'],
    ['afa', 'AfA'], ['loans', 'Kredite'], ['property-tax', 'Grundsteuer'], ['profile', 'Mandant & Steuerberater'],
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
  const [yearInput, setYearInput] = useState(String(new Date().getFullYear()));
  const year = Number(yearInput);
  const validYear = /^\d{4}$/.test(yearInput) && year >= 2000 && year <= 2100;
  const [loadedData, setLoadedData] = useState<TaxData | null>(null);
  const [loadedScope, setLoadedScope] = useState('');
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
  const [pdfPreferences, setPdfPreferences] = useState(loadTaxPdfPreferences);
  const [preferencesSaved, setPreferencesSaved] = useState(true);
  const [showPdfOptions, setShowPdfOptions] = useState(false);
  const [pdfExportError, setPdfExportError] = useState('');
  const [canEditTaxProfile, setCanEditTaxProfile] = useState(false);
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  const [showSettings, setShowSettings] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  useEffect(() => { setShowPdfOptions(false); }, [scope]);
  useEffect(() => {
    let active = true;
    setLoadedData(null);
    setLoadedScope('');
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
      .catch((error: unknown) => { if (active) onError(errorText(error)); });
    return () => { active = false; };
  }, [dataRevision, onError, refresh, selectedProperty, tenantId, validYear, year]);
  const saveTaxSetting = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try { await api('/property-tax', 'POST', { property_id: Number(form.get('property_id')), annual_amount: Number(form.get('annual_amount')), interval_months: Number(form.get('interval_months')), next_due: form.get('next_due') }); setShowSettings(false); setRefresh((value) => value + 1); onRefresh(); }
    catch (error) { onError(errorText(error)); }
  };
  const saveTaxProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const response = await api<{ profile: TaxAdvisorProfile }>('/tax/profile', 'PUT', taxProfile);
      setTaxProfile(response.profile);
      setLoadedData((current) => current ? { ...current, tax_profile: response.profile } : current);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
  };
  const addTaxPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try { await api('/property-tax/payments', 'POST', { property_id: Number(form.get('property_id')), payment_date: form.get('payment_date'), amount: Number(form.get('amount')), description: form.get('description') }); setShowPayment(false); setRefresh((value) => value + 1); onRefresh(); }
    catch (error) { onError(errorText(error)); }
  };
  const visibleSettings = selectedProperty === 'all' ? taxSettings : taxSettings.filter((setting) => String(setting.property_id) === selectedProperty);
  const visiblePayments = taxPayments.filter((payment) => (selectedProperty === 'all' || String(payment.property_id) === selectedProperty) && payment.payment_date.startsWith(String(year)));
  const sheets = data ? taxReportSheets(data) : [];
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
    }
    catch (error) { if (format === 'pdf') setPdfExportError(errorText(error)); else onError(errorText(error)); }
    finally { setExporting(false); }
  };
  return <section className="feature-stack">
    <FeatureHeading eyebrow="STEUERÜBERSICHT" title="Steuern &amp; EÜR" description="Grundlage für den Steuerberater: Zahlungen, Kostenarten, Fahrten und Belegung im Monat und Jahr." action={<div className="feature-actions"><button className="button button-light" disabled={!data || exporting} onClick={() => { setPdfExportError(''); setShowPdfOptions(true); }}>PDF exportieren ↓</button><button className="button button-dark" disabled={!data || exporting} onClick={() => void downloadReport('xlsx')}>Excel exportieren ↓</button><button className="button button-light" disabled={!data || exporting} onClick={() => void downloadReport('csv')}>CSV exportieren ↓</button></div>} />
    <div className="tax-toolbar"><label>Steuerjahr<input aria-label="Steuerjahr" aria-invalid={!validYear} type="number" min="2000" max="2100" value={yearInput} onChange={(event) => setYearInput(event.target.value)} /></label></div>
    {!validYear && <p className="form-error" role="alert">Bitte ein Steuerjahr zwischen 2000 und 2100 eingeben.</p>}
    <p className="feature-note">{data ? `${data.properties.map((property) => property.name).join(', ') || 'Keine Ferienwohnungen'} · Januar bis Dezember ${data.year} · alle Beträge in EUR` : validYear ? 'Steuerübersicht noch nicht verfügbar.' : 'Bitte ein gültiges Steuerjahr wählen.'}</p>
    {showPdfOptions && data && <Modal title="PDF-Export konfigurieren" onClose={() => { if (!exporting) setShowPdfOptions(false); }}><div className="tax-export-options"><fieldset><legend>Tabellen</legend><div className="form-row">{availableSheets.map((name) => <label key={name}><input type="checkbox" disabled={exporting} checked={includedSheets.includes(name)} onChange={(event) => updatePdfPreferences({ ...pdfPreferences, excludedSheets: event.target.checked ? pdfPreferences.excludedSheets.filter((item) => item !== name) : [...pdfPreferences.excludedSheets, name] })} /> {name}</label>)}</div></fieldset><label><input type="checkbox" disabled={exporting} checked={pdfPreferences.includeDocuments} onChange={(event) => updatePdfPreferences({ ...pdfPreferences, includeDocuments: event.target.checked })} /> Hinterlegte Dokumente als Anlagen anhängen ({taxDocuments.length})</label><p className="feature-note">Die Auswahl wird für spätere PDF-Exporte in diesem Browser gespeichert. Dokumente werden nur aus den aktuell sichtbaren Ferienwohnungen geladen.</p>{!preferencesSaved && <p className="form-error" role="alert">Die Auswahl konnte nicht im Browser gespeichert werden.</p>}{pdfExportError && <p className="form-error" role="alert">{pdfExportError}</p>}{includedSheets.length === 0 && <p className="form-error">Bitte mindestens eine Tabelle auswählen.</p>}<div className="feature-actions"><button type="button" className="button button-light" disabled={exporting} onClick={() => setShowPdfOptions(false)}>Abbrechen</button><button type="button" className="button button-dark" disabled={exporting || includedSheets.length === 0} onClick={() => void downloadReport('pdf')}>{exporting ? 'PDF wird erstellt …' : 'PDF herunterladen ↓'}</button></div></div></Modal>}
    {data && <section className="metric-grid tax-metrics"><article className="metric-card"><div className="metric-top">Einnahmen</div><strong>{taxMoney(data.income)} €</strong><small>Steuerjahr {data.year}</small></article><article className="metric-card"><div className="metric-top">Vorläufige Ausgaben</div><strong>{taxMoney(data.deductible_expenses)} €</strong><small>Vor Prüfung und Eigennutzungsaufteilung</small></article><article className="metric-card"><div className="metric-top">AfA im Jahr</div><strong>{taxMoney(data.afa_total)} €</strong><small>Absetzung für Abnutzung</small></article><article className="metric-card metric-highlight"><div className="metric-top">Vorläufiges Ergebnis nach AfA</div><strong>{taxMoney(data.taxable_result_after_afa)} €</strong><small>Vor individueller Aufteilung</small></article></section>}
    <label className="tax-detail-selector">Detailansicht<select value={page} onChange={(event) => { const id = event.target.value as TaxPage; setPage(id); if (id === 'travel') setTravelVisited(true); }}>{pages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {['summary', 'groups', 'occupancy', 'travel', 'loans'].includes(page) && <div className="tax-toolbar"><label>Ansicht<select value={summaryView} onChange={(event) => setSummaryView(event.target.value as 'monthly' | 'annual')}><option value="monthly">Monatsdetails</option><option value="annual">Jahressummen</option></select></label></div>}
    {page === 'profile' && <article className="panel feature-card"><h2>Mandant &amp; Steuerberater</h2><form className="modal-form" onSubmit={saveTaxProfile}>
      <div className="form-row"><label>Mandantenname<input value={taxProfile.client_name} maxLength={160} onChange={(event) => setTaxProfile({ ...taxProfile, client_name: event.target.value })} /></label><label>Steuernummer<input value={taxProfile.tax_number} maxLength={80} onChange={(event) => setTaxProfile({ ...taxProfile, tax_number: event.target.value })} /></label></div>
      <label>Anschrift<textarea value={taxProfile.client_address} maxLength={500} onChange={(event) => setTaxProfile({ ...taxProfile, client_address: event.target.value })} rows={2} /></label>
      <div className="form-row"><label>Steuer-ID<input value={taxProfile.tax_id} maxLength={32} onChange={(event) => setTaxProfile({ ...taxProfile, tax_id: event.target.value })} /></label><label>Steuerberater<input value={taxProfile.advisor_name} maxLength={160} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_name: event.target.value })} /></label></div>
      <div className="form-row"><label>E-Mail Steuerberater<input type="email" value={taxProfile.advisor_email} maxLength={254} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_email: event.target.value })} /></label><label>Telefon Steuerberater<input type="tel" value={taxProfile.advisor_phone} maxLength={80} onChange={(event) => setTaxProfile({ ...taxProfile, advisor_phone: event.target.value })} /></label></div>
      <button className="button button-dark" type="submit" disabled={!canEditTaxProfile}>Angaben speichern</button>
    </form><p className="feature-note">Diese Mandantenangaben werden im Steuerberaterexport mit ausgegeben. Steuer-ID und Steuernummer nur hinterlegen, wenn Sie sie im Export benötigen.</p></article>}
    <div hidden={page !== 'forecast'}>
      {data && [2025, 2026].includes(data.year) && <TaxForecast key={`${tenantId}:${yearInput}:${selectedProperty}`} year={data.year} rentalResult={data.taxable_result_after_afa} />}
      {data && ![2025, 2026].includes(data.year) && <p className="feature-note">Die vereinfachte Steuerprognose ist nur für die Steuerjahre 2025 und 2026 verfügbar.</p>}
    </div>
    {data && <>
    {page === 'summary' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><div className="panel-heading"><div><span className="eyebrow">MONATS- UND JAHRESSUMMEN</span><h2>{summaryView === 'monthly' ? 'Monatsdetails' : 'Jahressummen'} {data.year}</h2></div></div><TaxReportTable rows={summaryRows(sheets[0].rows)} /><p className="feature-note">{taxReportNotes[0]} {taxReportNotes[1]}</p></article>}
    {page === 'groups' && <><article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Einnahmen &amp; Ausgaben nach Steuergruppen</h2><TaxReportTable rows={summaryRows(sheets[5].rows)} /><p className="feature-note">{taxReportNotes[6]} Gruppen sind Zwischensummen, keine zusätzlichen Einnahmen/Ausgaben.</p></article>
    <article className="panel feature-card"><div className="panel-heading"><div><span className="eyebrow">ERFASSTE ZAHLUNGEN</span><h2>{data.entries.length} Einzelposten {data.year}</h2></div></div><TaxReportTable rows={[sheets[1].rows[0], ...sheets[1].rows.slice(detailPage * 50 + 1, detailPage * 50 + 51)]} /><div className="feature-actions"><button className="button button-light" disabled={detailPage === 0} onClick={() => setDetailPage((page) => page - 1)}>Zurück</button><span>Seite {detailPage + 1} / {Math.max(1, Math.ceil(data.entries.length / 50))}</span><button className="button button-light" disabled={(detailPage + 1) * 50 >= data.entries.length} onClick={() => setDetailPage((page) => page + 1)}>Weiter</button></div><p className="feature-note">Excel und PDF enthalten alle Einzelposten des Jahres, unabhängig von dieser Seitenauswahl. {taxReportNotes[2]}</p></article></>}
    {page === 'occupancy' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Belegung nach Monat und Jahr</h2><TaxReportTable rows={summaryRows(sheets[8].rows)} /><p className="feature-note">{taxReportNotes[7]} {taxReportNotes[8]} {taxReportNotes[9]}</p>{data.occupancy.annual.conflict_days > 0 && <p className="form-error" role="alert">Kalenderkonflikte vorhanden: {data.occupancy.annual.conflict_days} Wohnungstage. Bitte vor Übergabe an den Steuerberater korrigieren.</p>}</article>}
    {page === 'travel' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><h2>Fahrten nach Monat und Jahr</h2><TaxReportTable rows={summaryRows(sheets[6].rows)} /><p className="feature-note">{taxReportNotes[10]}</p></article>}
    {page === 'loans' && <article className={`panel feature-card${summaryView === 'monthly' ? ' tax-report' : ''}`}><div className="panel-heading"><div><span className="eyebrow">KREDITE · NUR PLANWERTE</span><h2>Kreditübersicht {data.year}</h2></div></div><TaxReportTable rows={summaryRows(sheets[3].rows)} /><p className="feature-note">{taxReportNotes[4]} Excel, PDF und CSV enthalten immer beide Ansichten und zusätzlich die Einzelposten.</p></article>}
    </>}
    <div hidden={page !== 'travel'}>{travelVisited && validYear && <TravelPanel dataRevision={dataRevision} returnRevision={taxTripReturnRevision} properties={properties} selectedProperty={selectedProperty} year={year} onError={onError} onRefresh={() => { setRefresh((value) => value + 1); onRefresh(); }} onOpenTrip={onOpenTrip} />}</div>
    {page === 'afa' && <article className="panel feature-card"><h2>AfA-Übersicht</h2><div className="table-scroll"><table><thead><tr><th>Ferienwohnung</th><th>AfA Jahr (EUR)</th><th>Kumuliert (EUR)</th><th>Verbleibend (EUR)</th></tr></thead><tbody>{data?.afa.map((item) => <tr key={item.property_id}><td>{item.property_name}</td><td>{taxMoney(item.year_afa)}</td><td>{taxMoney(item.cumulative_afa)}</td><td>{taxMoney(item.remaining_depreciable)}</td></tr>)}{data?.afa.length === 0 && <tr><td colSpan={4}>Kaufdaten und Gebäudeanteil in den Objektdaten ergänzen.</td></tr>}</tbody></table></div><p className="feature-note">{taxReportNotes[3]} {taxReportNotes[5]} {taxReportNotes[11]}</p></article>}
    {page === 'property-tax' && <article className="panel feature-card"><div className="panel-heading property-tax-heading"><div><span className="eyebrow">GRUNDSTEUER</span><h2>Fälligkeiten &amp; Zahlungen</h2></div>{writableProperties.length > 0 && <div className="feature-actions property-tax-actions"><button className="button button-light" onClick={() => setShowPayment(true)}>＋ Zahlung</button><button className="button button-dark" onClick={() => setShowSettings(true)}>Fälligkeit einrichten</button></div>}</div>{visibleSettings.map((setting) => <div className="document-row" key={setting.id}><div className="document-copy"><strong>{setting.property_name} · {euro(setting.annual_amount)} / Jahr</strong><small>Alle {setting.interval_months} Monate · nächste Fälligkeit {new Intl.DateTimeFormat('de-DE').format(new Date(`${setting.next_due}T12:00:00`))}</small></div></div>)}{visiblePayments.slice(0, 6).map((payment) => <div className="document-row" key={payment.id}><div className="document-copy"><strong>{payment.description} · {euro(payment.amount)}</strong><small>{payment.payment_date}</small></div></div>)}</article>}
    {showSettings && <Modal title="Grundsteuer einrichten" onClose={() => setShowSettings(false)}><form className="modal-form" onSubmit={saveTaxSetting}><label>Ferienwohnung<select name="property_id" required value={writableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{writableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><label>Grundsteuer pro Jahr<CurrencyInput name="annual_amount" min="0.01" required /></label><div className="form-row"><label>Zahlungsintervall<select name="interval_months"><option value="1">Monatlich</option><option value="3">Vierteljährlich</option><option value="6">Halbjährlich</option><option value="12">Jährlich</option></select></label><label>Nächste Fälligkeit<input name="next_due" type="date" required /></label></div><button className="button button-dark full-width">Speichern</button></form></Modal>}
    {showPayment && <Modal title="Grundsteuerzahlung erfassen" onClose={() => setShowPayment(false)}><form className="modal-form" onSubmit={addTaxPayment}><label>Ferienwohnung<select name="property_id" required value={writableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{writableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><div className="form-row"><label>Datum<input name="payment_date" type="date" defaultValue={today()} required /></label><label>Betrag<CurrencyInput name="amount" min="0.01" required /></label></div><label>Beschreibung<input name="description" defaultValue="Grundsteuer" maxLength={255} /></label><button className="button button-dark full-width">Zahlung speichern</button></form></Modal>}
  </section>;
}

function TaxReportTable({ rows }: { rows: WorkbookValue[][] }) {
  return <div className="table-scroll tax-report-table"><table><thead><tr>{rows[0].map((cell, index) => <th key={index}>{cell}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{typeof cell === 'number' ? taxMoney(cell) : cell}</td>)}</tr>)}{rows.length === 1 && <tr><td colSpan={rows[0].length}>Keine Einzelposten für dieses Steuerjahr.</td></tr>}</tbody></table></div>;
}

function BookingTable({ bookings, canDelete, onDelete }: { bookings: Booking[]; canDelete: (booking: Booking) => boolean; onDelete: (booking: Booking) => void }) {
  if (bookings.length === 0) return <EmptyFeature text="Noch keine Buchungen erfasst." />;
  const showActions = bookings.some(canDelete);
  return <div className="table-scroll"><table><thead><tr><th>Buchung</th><th>Ferienwohnung</th><th>Anreise</th><th>Abreise</th><th>Auszahlung</th>{showActions && <th>Aktion</th>}</tr></thead><tbody>{bookings.map((booking) => <tr key={booking.id}><td><span className="transaction-copy"><strong>{booking.guest_name || booking.booking_number}</strong><small>{booking.platform} · {booking.booking_number}</small></span></td><td>{booking.property_name}</td><td>{booking.arrival}</td><td>{booking.departure}</td><td>{euro(booking.payout || booking.amount)}</td>{showActions && <td>{canDelete(booking) && <button className="text-button" onClick={() => onDelete(booking)}>Entfernen</button>}</td>}</tr>)}</tbody></table></div>;
}

function FeatureHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="feature-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

function EmptyFeature({ text }: { text: string }) { return <div className="empty-table"><strong>{text}</strong></div>; }

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="feature-modal-title"><button type="button" className="modal-close" onClick={onClose} aria-label="Schließen">×</button><span className="eyebrow">SALZ &amp; KIEFER</span><h2 id="feature-modal-title">{title}</h2>{children}</section></div>;
}

function normalizeHeader(value: string) {
  return value.trim().toLocaleLowerCase('de-DE').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

function normalizeDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(value);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return value;
}

function parseMoney(value: string) {
  if (!value) return 0;
  const normalized = value.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const result = Number(normalized);
  return Number.isFinite(result) ? result : Number.NaN;
}

function parseCsv(input: string): string[][] {
  const delimiter = (input.split(/\r?\n/, 1)[0].match(/;/g) ?? []).length > (input.split(/\r?\n/, 1)[0].match(/,/g) ?? []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') { field += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && input[index + 1] === '\n') index++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.');
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length && rows[0][0]?.startsWith('\uFEFF')) rows[0][0] = rows[0][0].slice(1);
  return rows;
}

export default FeatureViews;
