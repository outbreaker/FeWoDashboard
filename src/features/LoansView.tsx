import { FormEvent, useEffect, useState } from 'react';
import { api, ApiError, euroCents, Property } from '../api';
import CurrencyInput from '../CurrencyInput';
import DecimalInput from '../DecimalInput';
import ScrollableTable from '../ScrollableTable';
import { EmptyFeature, FeatureHeading, LoadingFeature, Modal, errorText, propertyParam, today } from './shared';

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

export default function LoansView({ properties, selectedProperty, onError }: { properties: Property[]; selectedProperty: string; onError: (message: string) => void }) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loansLoaded, setLoansLoaded] = useState(false);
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
  const [savingExtra, setSavingExtra] = useState(false);
  useEffect(() => {
    let active = true;
    setLoansLoaded(false);
    api<{ loans: Loan[] }>(`/loans${propertyParam(selectedProperty)}`).then((data) => { if (active) { setLoans(data.loans); setLoansLoaded(true); } }).catch((error: unknown) => { if (active) { setLoansLoaded(true); onError(errorText(error)); } });
    return () => { active = false; };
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
    // Doppelklick-Schutz (#213): zweiter Submit vor der Antwort darf kein Duplikat erzeugen.
    if (savingExtra) return;
    const loanId = editExtra?.loanId ?? addExtra;
    if (loanId === null) return;
    setSavingExtra(true);
    const form = new FormData(event.currentTarget);
    try {
      await api(`/loans/${loanId}/extra-payments${editExtra ? `/${editExtra.payment.id}` : ''}`, editExtra ? 'PUT' : 'POST', { payment_date: form.get('payment_date'), amount: Number(form.get('amount')) });
      setAddExtra(null); setEditExtra(null); setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); } finally { setSavingExtra(false); }
  };
  const deleteExtra = async (loanId: number, payment: LoanExtraPayment) => {
    if (!window.confirm(`Sondertilgung vom ${payment.payment_date} über ${euroCents(payment.amount)} wirklich löschen?`)) return;
    try {
      await api(`/loans/${loanId}/extra-payments/${payment.id}`, 'DELETE');
      setRefresh((value) => value + 1);
    } catch (error) { onError(errorText(error)); }
  };
  return <section className="feature-stack">
    <FeatureHeading eyebrow="FINANZIERUNG" title="Kredite" description="Tilgungsplan, Zinsanteil und Sondertilgungen je Ferienwohnung." action={editableProperties.length > 0 ? <button className="button button-dark" onClick={() => { setEditLoan(null); setPaymentMode('repayment'); setShowForm(true); }}>＋ Kredit erfassen</button> : undefined} />
    {!loansLoaded ? <LoadingFeature text="Kredite werden geladen …" /> : loans.length === 0 ? <EmptyFeature text="Noch keine Kredite erfasst." /> : loans.map((loan) => <article className="panel feature-card" key={loan.id}>
      <div className="feature-card-heading"><div><span className="eyebrow">{loan.property_name}</span><h2>{loan.bank}</h2>{loan.closed_on && <span className="eyebrow">Beendet am {new Intl.DateTimeFormat('de-DE').format(new Date(`${loan.closed_on}T12:00:00`))} · {loan.close_reason === 'refinancing' ? 'Umschuldung' : 'Sonderkündigung'}</span>}</div><button className="text-button" onClick={() => setExpanded(expanded === loan.id ? null : loan.id)}>{expanded === loan.id ? 'Plan schließen' : 'Tilgungsplan'} ↓</button></div>
      <div className="feature-metrics"><span><small>Kreditbetrag</small><strong>{euroCents(loan.principal)}</strong></span><span><small>Monatsrate</small><strong>{loan.start_date ? euroCents(loan.monthly_payment) : 'Nicht berechnet'}</strong></span><span><small>Restschuld Laufzeitende</small><strong>{loan.start_date ? euroCents(loan.remaining_balance) : 'Nicht berechnet'}</strong></span><span><small>Zinsen laut Plan</small><strong>{loan.start_date ? euroCents(loan.interest_total) : 'Nicht berechnet'}</strong></span></div>
      <p className="feature-note">{percent(loan.interest_rate)} Sollzins · {loan.fixed_payment ? 'Feste Monatsrate' : `${percent(loan.repayment_rate)} anfängliche Tilgung`} · {loan.term_months ? `Laufzeit ${loan.term_months} Monate` : 'Laufzeit nicht festgelegt'} · {loan.start_date ? `Ratenbeginn ${new Intl.DateTimeFormat('de-DE').format(new Date(`${loan.start_date}T12:00:00`))}` : 'Ratenbeginn noch nicht festgelegt · Tilgungsplan nicht berechnet'}</p>
      {properties.some((property) => property.id === loan.property_id && property.can_edit) && <div className="feature-actions">
        {!loan.closed_on && <><button className="text-button" onClick={() => { setEditLoan(loan); setPaymentMode(loan.fixed_payment ? 'fixed' : 'repayment'); setShowForm(true); }}>{loan.start_date ? 'Kredit bearbeiten' : 'Ratenbeginn festlegen'}</button><button className="text-button" onClick={() => setAddExtra(loan.id)}>＋ Sondertilgung erfassen</button><button className="text-button" onClick={() => setCloseLoan(loan)}>Kredit beenden</button></>}
        <button className="text-button" onClick={() => deleteLoan(loan)}>Kredit löschen</button>
      </div>}
      {loan.extra_payments.length > 0 && <div className="loan-extra-list"><strong>Sondertilgungen</strong>{loan.extra_payments.map((payment) => <div className="document-row" key={payment.id}>
        <div className="document-copy"><strong>{new Intl.DateTimeFormat('de-DE').format(new Date(`${payment.payment_date}T12:00:00`))} · {euroCents(payment.amount)}</strong></div>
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
          <ScrollableTable className="feature-table"><table>
            {scheduleView === 'monthly' ? <>
              <thead><tr><th>Monat</th><th>Rate</th><th>Zinsen</th><th>Reguläre Tilgung</th><th>Sondertilgung</th><th>Restschuld</th></tr></thead>
              <tbody>{monthlyRows.map((month) => <tr key={month.date}><td>{new Intl.DateTimeFormat('de-DE', { month: 'short', year: 'numeric' }).format(new Date(`${month.date}T12:00:00`))}</td><td>{euroCents(month.payment)}</td><td>{euroCents(month.interest)}</td><td>{euroCents(month.principal - month.extra_payment)}</td><td>{euroCents(month.extra_payment)}</td><td>{euroCents(month.balance)}</td></tr>)}</tbody>
            </> : <>
              <thead><tr><th>Jahr</th><th>Monate</th><th>Raten gesamt</th><th>Zinsen</th><th>Tilgung gesamt</th><th>davon Sondertilgung</th><th>Restschuld Jahresende</th></tr></thead>
              <tbody>{annualRows.map((summary) => <tr key={summary.year}><td>{summary.year}</td><td>{summary.months}</td><td>{euroCents(summary.payment)}</td><td>{euroCents(summary.interest)}</td><td>{euroCents(summary.principal)}</td><td>{euroCents(summary.extraPayment)}</td><td>{euroCents(summary.balance)}</td></tr>)}</tbody>
            </>}
          </table></ScrollableTable>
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
          <label>Zinssatz p.a. (%)<DecimalInput name="interest_rate" decimals={3} min="0" max="100" required defaultValue={editLoan?.interest_rate} aria-invalid={Boolean(loanError?.fields?.interest_rate)} />{loanError?.fields?.interest_rate && <small className="form-error">{loanError.fields.interest_rate}</small>}</label>
        </div>
        <label>Berechnung<select value={paymentMode} onChange={(event) => { setPaymentMode(event.target.value as typeof paymentMode); setLoanError(null); }}><option value="repayment">Tilgungssatz und Laufzeit vorgeben</option><option value="fixed">Feste monatliche Rate vorgeben</option></select></label>
        {paymentMode === 'fixed'
          ? <div className="form-row">
            <label>Monatliche Rate<CurrencyInput name="monthly_payment" min="0.01" required defaultValue={editLoan?.fixed_payment ? editLoan.monthly_payment : undefined} aria-invalid={Boolean(loanError?.fields?.monthly_payment)} />{loanError?.fields?.monthly_payment && <small className="form-error">{loanError.fields.monthly_payment}</small>}</label>
            <label>Laufzeit in Monaten<input name="term_months" type="number" min="1" max="600" defaultValue={editLoan ? editLoan.term_months || 600 : 120} required aria-invalid={Boolean(loanError?.fields?.term_months)} />{loanError?.fields?.term_months && <small className="form-error">{loanError.fields.term_months}</small>}</label>
          </div>
          : <div className="form-row">
            <label>Laufzeit in Monaten<input name="term_months" type="number" min="1" max="600" defaultValue={editLoan ? editLoan.term_months : 360} required aria-invalid={Boolean(loanError?.fields?.term_months)} />{loanError?.fields?.term_months && <small className="form-error">{loanError.fields.term_months}</small>}</label>
            <label>Anfängliche Tilgung (%)<DecimalInput name="repayment_rate" decimals={3} min="0.001" max="100" required defaultValue={editLoan?.repayment_rate} aria-invalid={Boolean(loanError?.fields?.repayment_rate)} />{loanError?.fields?.repayment_rate && <small className="form-error">{loanError.fields.repayment_rate}</small>}</label>
          </div>}
        <label>Beginn der Ratenzahlung (optional)<input name="start_date" type="date" defaultValue={editLoan?.start_date ?? ''} aria-invalid={Boolean(loanError?.fields?.start_date)} />{loanError?.fields?.start_date && <small className="form-error">{loanError.fields.start_date}</small>}</label>
        <p className="feature-note">Kann nach vollständiger Auszahlung des Kredits festgelegt werden.</p>
        {loanError && <p className="form-error" role="alert">{loanError.message}</p>}
        <button className="button button-dark full-width">Kredit speichern</button>
      </form>
    </Modal>}
    {closeLoan && <Modal title="Kredit beenden" onClose={() => setCloseLoan(null)}><form className="modal-form" onSubmit={terminateLoan}><label>Beendigungsdatum<input name="closed_on" type="date" min={closeLoan.start_date ?? undefined} defaultValue={today()} required /></label><label>Grund<select name="close_reason" required><option value="special_cancellation">Sonderkündigung</option><option value="refinancing">Umschuldung auf neuen Kredit</option></select></label><label>Zusätzliche Ablösezahlung<CurrencyInput name="amount" min="0.01" required /></label><p className="feature-note">Bei einer Umschuldung zuerst den neuen Kredit erfassen. Der Ablösebetrag wird als Sondertilgung verbucht und der Tilgungsplan nach diesem Datum beendet.</p><button className="button button-dark full-width">Kredit beenden</button></form></Modal>}
    {(addExtra !== null || editExtra !== null) && <Modal title={editExtra ? 'Sondertilgung bearbeiten' : 'Sondertilgung erfassen'} onClose={() => { setAddExtra(null); setEditExtra(null); }}><form className="modal-form" onSubmit={saveExtra}><label>Datum<input name="payment_date" type="date" defaultValue={editExtra?.payment.payment_date ?? today()} required /></label><label>Betrag<CurrencyInput name="amount" min="0.01" required defaultValue={editExtra?.payment.amount} /></label><button className="button button-dark full-width" disabled={savingExtra}>{savingExtra ? 'Speichert …' : editExtra ? 'Änderungen speichern' : 'Sondertilgung speichern'}</button></form></Modal>}
  </section>;
}

function percent(value: string | number): string { return `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 }).format(Number(value))} %`; }
