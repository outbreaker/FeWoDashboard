import { FormEvent, useEffect, useState } from 'react';
import { api, euro, Property } from './api';
import CurrencyInput from './CurrencyInput';

interface RecurringExpense {
  id: number;
  property_id: number;
  property_name: string;
  category: string;
  amount: string;
  description: string;
  interval_months: number;
  interval_type: 'monthly' | 'weekly';
  weekday: number | null;
  start_date: string;
  end_date: string | null;
}

const categories = ['Telefon', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Reinigung', 'Marketing', 'Sonstige Kosten'];
const intervals: Record<number, string> = { 1: 'Monatlich', 3: 'Vierteljährlich', 6: 'Halbjährlich', 12: 'Jährlich' };
const weekdays: Record<number, string> = { 1: 'Montag', 2: 'Dienstag', 3: 'Mittwoch', 4: 'Donnerstag', 5: 'Freitag', 6: 'Samstag', 7: 'Sonntag' };

export default function RecurringExpenses({ properties, selectedProperty, onError }: {
  properties: Property[];
  selectedProperty: string;
  onError: (message: string) => void;
}) {
  const [expenses, setExpenses] = useState<RecurringExpense[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [intervalPreset, setIntervalPreset] = useState('1');
  const editableProperties = properties.filter((property) => property.can_edit);
  const propertyQuery = selectedProperty === 'all' ? '' : `?property_id=${encodeURIComponent(selectedProperty)}`;

  useEffect(() => {
    api<{ recurring_expenses: RecurringExpense[] }>(`/recurring-expenses${propertyQuery}`)
      .then((result) => setExpenses(result.recurring_expenses))
      .catch((error: unknown) => onError(error instanceof Error ? error.message : 'Regelmäßige Ausgaben konnten nicht geladen werden.'));
  }, [onError, propertyQuery, refresh]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const intervalPreset = form.get('interval_preset');
    const weekly = intervalPreset === 'weekly';
    const interval = intervalPreset === 'custom' ? form.get('interval_months') : weekly ? 1 : intervalPreset;
    try {
      await api('/recurring-expenses', 'POST', {
        property_id: Number(form.get('property_id')),
        category: form.get('category'),
        amount: Number(form.get('amount')),
        description: form.get('description'),
        interval_type: weekly ? 'weekly' : 'monthly',
        interval_months: Number(interval),
        weekday: weekly ? Number(form.get('weekday')) : null,
        start_date: form.get('start_date'),
        end_date: form.get('end_date') || null,
      });
      setShowForm(false);
      setRefresh((value) => value + 1);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Regelmäßige Ausgabe konnte nicht gespeichert werden.');
    }
  };

  const stop = async (id: number) => {
    try {
      await api(`/recurring-expenses/${id}`, 'DELETE');
      setRefresh((value) => value + 1);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Regelmäßige Ausgabe konnte nicht beendet werden.');
    }
  };

  return <article className="panel recurring-expenses">
    <div className="panel-heading">
      <div><span className="eyebrow">LAUFENDE KOSTEN</span><h2>Regelmäßige Ausgaben</h2></div>
      {editableProperties.length > 0 && <button className="button button-dark" onClick={() => setShowForm((value) => !value)}>{showForm ? 'Abbrechen' : '＋ Ausgabe einrichten'}</button>}
    </div>
    <p className="feature-note">Telefon, Strom, Hausgeld und weitere laufende Kosten fließen in die Prognose ein. Sie werden nicht automatisch als gebuchte Zahlung verbucht.</p>
    {showForm && <form className="recurring-expense-form" onSubmit={save}>
      <label>Ferienwohnung<select name="property_id" required defaultValue={editableProperties.some((property) => String(property.id) === selectedProperty) ? selectedProperty : ''}><option value="" disabled>Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
      <label>Kategorie<select name="category">{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label>Betrag pro Zahlung<CurrencyInput name="amount" min="0.01" required /></label>
      <label>Intervall<select name="interval_preset" value={intervalPreset} onChange={(event) => setIntervalPreset(event.target.value)}>{Object.entries(intervals).map(([months, label]) => <option key={months} value={months}>{label}</option>)}<option value="custom">Individuell in Monaten</option><option value="weekly">Wöchentlich</option></select></label>
      {intervalPreset === 'custom' && <label>Intervall in Monaten<input name="interval_months" type="number" min="1" max="65535" step="1" defaultValue="2" required /></label>}
      {intervalPreset === 'weekly' && <label>Wochentag<select name="weekday" required defaultValue="1">{Object.entries(weekdays).map(([day, label]) => <option key={day} value={day}>{label}</option>)}</select></label>}
      <label>{intervalPreset === 'weekly' ? 'Start ab (nächster gewählter Wochentag)' : 'Erste Zahlung'}<input name="start_date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label>
      <label>Letzte Zahlung (optional)<input name="end_date" type="date" /></label>
      <label className="recurring-description">Beschreibung<input name="description" maxLength={500} placeholder="z. B. Stadtwerke" /></label>
      <button className="button button-dark">Speichern</button>
    </form>}
    {expenses.length === 0 ? <div className="empty-table"><strong>Noch keine regelmäßigen Ausgaben eingerichtet.</strong></div> : <div className="recurring-expense-list">{expenses.map((expense) => <div className="document-row" key={expense.id}>
      <div className="document-copy"><strong>{expense.property_name} · {expense.category} · {euro(expense.amount)}</strong><small>{expense.interval_type === 'weekly' ? `Wöchentlich am ${weekdays[expense.weekday ?? 1]}` : intervals[expense.interval_months] ?? `Alle ${expense.interval_months} Monate`} · ab {expense.start_date}{expense.end_date ? ` · bis ${expense.end_date}` : ''}{expense.description ? ` · ${expense.description}` : ''}</small></div>
      {properties.some((property) => property.id === expense.property_id && property.can_edit) && <button className="text-button" onClick={() => void stop(expense.id)}>Beenden</button>}
    </div>)}</div>}
  </article>;
}
