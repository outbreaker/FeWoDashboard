import { FormEvent, useEffect, useState } from 'react';
import { api, euro, Property } from './api';
import { categorySymbol } from './categoryIcons';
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

const categories = ['Telefon', 'Strom', 'Gas', 'Strom & Gas', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Reinigung', 'Marketing', 'Sonstige Kosten'];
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
  const [editingExpense, setEditingExpense] = useState<RecurringExpense | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [customCategory, setCustomCategory] = useState('');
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
    const category = [...selectedCategories, customCategory.trim()].filter(Boolean).join(' & ');
    if (!category || category.length > 80) {
      onError('Bitte wählen Sie mindestens eine Kategorie und prüfen Sie, dass sie höchstens 80 Zeichen lang ist.');
      return;
    }
    try {
      await api(editingExpense ? `/recurring-expenses/${editingExpense.id}` : '/recurring-expenses', editingExpense ? 'PUT' : 'POST', {
        property_id: Number(form.get('property_id')),
        category,
        amount: Number(form.get('amount')),
        description: form.get('description'),
        interval_type: weekly ? 'weekly' : 'monthly',
        interval_months: Number(interval),
        weekday: weekly ? Number(form.get('weekday')) : null,
        start_date: form.get('start_date'),
        end_date: form.get('end_date') || null,
      });
      setShowForm(false);
      setEditingExpense(null);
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

  const edit = (expense: RecurringExpense) => {
    setEditingExpense(expense);
    const categoryParts = expense.category.split(' & ');
    const knownCategories = categoryParts.filter((category) => categories.includes(category));
    setSelectedCategories(knownCategories);
    setCustomCategory(categoryParts.filter((category) => !categories.includes(category)).join(' & '));
    setIntervalPreset(expense.interval_type === 'weekly'
      ? 'weekly'
      : Object.hasOwn(intervals, expense.interval_months) ? String(expense.interval_months) : 'custom');
    setShowForm(true);
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingExpense(null);
  };

  return <article className="panel recurring-expenses">
    <div className="panel-heading">
      <div><span className="eyebrow">LAUFENDE KOSTEN</span><h2>Regelmäßige Ausgaben</h2></div>
      {editableProperties.length > 0 && <button className="button button-dark" onClick={() => {
        if (showForm) {
          cancelForm();
        } else {
          setEditingExpense(null);
          setSelectedCategories([]);
          setCustomCategory('');
          setIntervalPreset('1');
          setShowForm(true);
        }
      }}>{showForm ? 'Abbrechen' : '＋ Ausgabe einrichten'}</button>}
    </div>
    <p className="feature-note">Telefon, Strom, Hausgeld und weitere laufende Kosten fließen in die Prognose ein. Sie werden nicht automatisch als gebuchte Zahlung verbucht.</p>
    {showForm && <form key={editingExpense?.id ?? 'new'} className="recurring-expense-form" onSubmit={save}>
      <label>Ferienwohnung<select name="property_id" required defaultValue={editingExpense ? String(editingExpense.property_id) : editableProperties.some((property) => String(property.id) === selectedProperty) ? selectedProperty : ''}><option value="" disabled>Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
      <div className="recurring-category-field"><span>Kategorie</span><details className="recurring-category-picker"><summary>{selectedCategories.length > 0 ? selectedCategories.map((category, index) => <span key={category}>{index > 0 ? ', ' : ''}<span aria-hidden="true">{categorySymbol(category)}</span> {category}</span>) : 'Kategorien wählen'}</summary><div className="recurring-category-options">{categories.map((category) => <label key={category}><input type="checkbox" checked={selectedCategories.includes(category)} onChange={(event) => setSelectedCategories((current) => event.target.checked ? [...current, category] : current.filter((value) => value !== category))} /><span aria-hidden="true">{categorySymbol(category)}</span> {category}</label>)}</div></details><input aria-label="Freie Kategorie" maxLength={80} onChange={(event) => setCustomCategory(event.target.value)} placeholder="Weitere Kategorie (Freitext)" value={customCategory} /></div>
      <label>Betrag pro Zahlung<CurrencyInput key={editingExpense?.id ?? 'new'} name="amount" min="0.01" required defaultValue={editingExpense?.amount} /></label>
      <label>Intervall<select name="interval_preset" value={intervalPreset} onChange={(event) => setIntervalPreset(event.target.value)}>{Object.entries(intervals).map(([months, label]) => <option key={months} value={months}>{label}</option>)}<option value="custom">Individuell in Monaten</option><option value="weekly">Wöchentlich</option></select></label>
      {intervalPreset === 'custom' && <label>Intervall in Monaten<input name="interval_months" type="number" min="1" max="65535" step="1" defaultValue={editingExpense && editingExpense.interval_type === 'monthly' ? editingExpense.interval_months : 2} required /></label>}
      {intervalPreset === 'weekly' && <label>Wochentag<select name="weekday" required defaultValue={editingExpense?.weekday ?? 1}>{Object.entries(weekdays).map(([day, label]) => <option key={day} value={day}>{label}</option>)}</select></label>}
      <label>{intervalPreset === 'weekly' ? 'Start ab (nächster gewählter Wochentag)' : 'Erste Zahlung'}<input name="start_date" type="date" defaultValue={editingExpense?.start_date ?? new Date().toISOString().slice(0, 10)} required /></label>
      <label>Letzte Zahlung (optional)<input name="end_date" type="date" defaultValue={editingExpense?.end_date ?? ''} /></label>
      <label className="recurring-description">Beschreibung<input name="description" maxLength={500} placeholder="z. B. Stadtwerke" defaultValue={editingExpense?.description ?? ''} /></label>
      <button className="button button-dark">{editingExpense ? 'Änderungen speichern' : 'Speichern'}</button>
    </form>}
    {expenses.length === 0 ? <div className="empty-table"><strong>Noch keine regelmäßigen Ausgaben eingerichtet.</strong></div> : <div className="recurring-expense-list">{expenses.map((expense) => <div className="document-row" key={expense.id}>
      <div className="document-copy"><strong>{expense.property_name} · <span aria-hidden="true">{categorySymbol(expense.category)}</span> {expense.category} · {euro(expense.amount)}</strong><small>{expense.interval_type === 'weekly' ? `Wöchentlich am ${weekdays[expense.weekday ?? 1]}` : intervals[expense.interval_months] ?? `Alle ${expense.interval_months} Monate`} · ab {new Intl.DateTimeFormat('de-DE').format(new Date(`${expense.start_date}T12:00:00`))}{expense.end_date ? ` · bis ${new Intl.DateTimeFormat('de-DE').format(new Date(`${expense.end_date}T12:00:00`))}` : ''}{expense.description ? ` · ${expense.description}` : ''}</small></div>
      {properties.some((property) => property.id === expense.property_id && property.can_edit) && <div className="feature-actions"><button className="text-button" onClick={() => edit(expense)}>Bearbeiten</button><button className="text-button" onClick={() => void stop(expense.id)}>Beenden</button></div>}
    </div>)}</div>}
  </article>;
}
