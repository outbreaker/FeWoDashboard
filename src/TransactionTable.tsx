import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { euro, expenseCategories, incomeCategories, Transaction } from './api';
import { categorySymbol } from './categoryIcons';
import Icon from './Icon';
import ScrollableTable from './ScrollableTable';

export type TransactionBulkChanges = { category?: string; add_labels?: string[] };

type Props = {
  transactions: Transaction[];
  loading?: boolean;
  emptyText?: string;
  onOpen: (transaction: Transaction) => void;
  canEdit?: (transaction: Transaction) => boolean;
  onEdit?: (transaction: Transaction) => void;
  onDelete?: (transaction: Transaction) => void;
  availableLabels?: string[];
  onBulkUpdate?: (ids: number[], changes: TransactionBulkChanges) => Promise<void>;
};

const categoriesFor = (transaction: Transaction) => {
  const categories = transaction.kind === 'income' ? incomeCategories : expenseCategories;
  return categories.includes(transaction.category) ? categories : [transaction.category, ...categories];
};

export default function TransactionTable({ transactions, loading = false, emptyText = 'Noch keine Einträge', onOpen, canEdit, onEdit, onDelete, availableLabels = [], onBulkUpdate }: Props) {
  const labelListId = useId();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [savingIds, setSavingIds] = useState<ReadonlySet<number>>(new Set());
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkLabel, setBulkLabel] = useState('');
  const editable = (transaction: Transaction) => !!canEdit && canEdit(transaction);
  const bulkEnabled = !!onBulkUpdate && !!canEdit && transactions.some(editable);
  const editableTransactions = transactions.filter(editable);
  const selectedTransactions = editableTransactions.filter((transaction) => selectedIds.includes(transaction.id));
  const selectedKinds = new Set(selectedTransactions.map((transaction) => transaction.kind));
  const mixedSelection = selectedKinds.size > 1;
  const bulkCategories = mixedSelection || selectedTransactions.length === 0
    ? []
    : selectedTransactions[0].kind === 'income' ? incomeCategories : expenseCategories;
  const busy = bulkBusy || savingIds.size > 0;
  const allSelected = editableTransactions.length > 0 && selectedTransactions.length === editableTransactions.length;
  // Bestehendes Label (auch mit Leerzeichen) nur bei exakter
  // Übereinstimmung mit availableLabels; neue Labels ohne Leerzeichen.
  const bulkLabelValue = availableLabels.includes(bulkLabel) ? bulkLabel : bulkLabel.trim();
  const bulkLabelValid = bulkLabelValue !== '' && (availableLabels.includes(bulkLabelValue) || !/\s/u.test(bulkLabelValue));

  // Auswahl nur auf sichtbare, bearbeitbare Einträge bereinigen, wenn sich
  // Liste, Filter oder Mandant ändern (neue Transaktionsliste).
  useEffect(() => {
    setBulkCategory('');
    setSelectedIds((current) => current.filter((id) => transactions.some((transaction) => transaction.id === id && editable(transaction))));
    // editable hängt an den Properties und ändert sich mit der Liste.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions]);

  if (loading && transactions.length === 0) return <div className="empty-table" role="status" aria-busy="true"><strong>Einträge werden geladen …</strong></div>;
  if (transactions.length === 0) return <div className="empty-table"><span className="empty-icon">↗</span><strong>{emptyText}</strong><p>Deine Einnahmen und Ausgaben erscheinen hier.</p></div>;
  const showActions = !!canEdit && !!onEdit && !!onDelete && transactions.some(canEdit);
  const columnCount = 4 + (bulkEnabled ? 1 : 0) + (showActions ? 1 : 0);

  const changeCategory = async (transaction: Transaction, category: string, select: HTMLSelectElement) => {
    if (!onBulkUpdate || category === transaction.category) return;
    setSavingIds((current) => new Set(current).add(transaction.id));
    try {
      await onBulkUpdate([transaction.id], { category });
    } catch {
      // Fehler meldet die übergeordnete Ansicht; das kontrollierte
      // Dropdown fällt auf den unveränderten Wert zurück.
    } finally {
      setSavingIds((current) => { const next = new Set(current); next.delete(transaction.id); return next; });
      // Fokus zurück aufs Select, sobald es wieder aktiviert ist
      // (disabled hätte den Fokus sonst auf den Body fallen lassen).
      window.setTimeout(() => { if (document.contains(select)) select.focus(); }, 0);
    }
  };

  const applyBulk = async (changes: TransactionBulkChanges, button: HTMLButtonElement) => {
    if (!onBulkUpdate || selectedTransactions.length === 0) return;
    setBulkBusy(true);
    try {
      await onBulkUpdate(selectedTransactions.map((transaction) => transaction.id), changes);
      setSelectedIds([]);
      setBulkCategory('');
      setBulkLabel('');
    } catch {
      // Auswahl stehen lassen, damit der Versuch wiederholbar ist.
    } finally {
      setBulkBusy(false);
      // Nach Erfolg unmountet die Bulk-Leiste (Auswahl leer): Fokus auf die
      // Select-all-Checkbox statt auf den Body. Nach Fehler bleibt die
      // Leiste stehen, Fokus zurück auf den Button.
      window.setTimeout(() => {
        if (document.contains(button) && !button.disabled) button.focus();
        else selectAllRef.current?.focus();
      }, 0);
    }
  };

  // Jede Auswahländerung setzt die Bulk-Kategorie zurück, damit eine für
  // eine Art gewählte Kategorie nie auf Einträge der anderen Art wirkt.
  const updateSelection = (ids: number[]) => {
    setBulkCategory('');
    setSelectedIds(ids);
  };

  const toggleSelected = (transaction: Transaction, checked: boolean) => {
    updateSelection(checked ? [...selectedIds, transaction.id] : selectedIds.filter((id) => id !== transaction.id));
  };

  return <>
    <span className="transaction-save-status" role="status" aria-live="polite">{busy ? 'Speichern …' : ''}</span>
    {bulkEnabled && selectedTransactions.length > 0 && <div className="transaction-bulk-bar" role="region" aria-label="Mehrfachauswahl bearbeiten">
      <strong>{selectedTransactions.length} {selectedTransactions.length === 1 ? 'Eintrag' : 'Einträge'} ausgewählt</strong>
      <label className="transaction-bulk-field">Kategorie
        <select aria-label="Bulk-Kategorie wählen" value={bulkCategory} disabled={mixedSelection || busy} onChange={(event) => setBulkCategory(event.target.value)}>
          <option value="">Kategorie wählen</option>
          {bulkCategories.map((category) => <option key={category} value={category}>{categorySymbol(category)} {category}</option>)}
        </select>
      </label>
      <button type="button" className="button button-dark" disabled={!bulkCategories.includes(bulkCategory) || mixedSelection || busy} onClick={(event) => void applyBulk({ category: bulkCategory }, event.currentTarget)}>Kategorie anwenden</button>
      {mixedSelection && <span className="transaction-bulk-hint">Kategorie nur bei gleicher Art (Einnahme/Ausgabe) möglich.</span>}
      <label className="transaction-bulk-field">Label hinzufügen
        <input aria-label="Bulk-Label eingeben" value={bulkLabel} maxLength={100} list={labelListId} placeholder="Label" autoComplete="off" disabled={busy} onChange={(event) => setBulkLabel(event.target.value)} />
      </label>
      <datalist id={labelListId}>{availableLabels.map((label) => <option key={label} value={label} />)}</datalist>
      <button type="button" className="button button-light" disabled={!bulkLabelValid || busy} onClick={(event) => void applyBulk({ add_labels: [bulkLabelValue] }, event.currentTarget)}>Label hinzufügen</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => { updateSelection([]); window.setTimeout(() => selectAllRef.current?.focus(), 0); }}>Auswahl aufheben</button>
    </div>}
    <ScrollableTable><table className={`transaction-table${bulkEnabled ? ' transaction-table-editable' : ''}`}><thead><tr>
      {bulkEnabled && <th className="transaction-select-column"><label className="transaction-checkbox-label"><input type="checkbox" className="transaction-checkbox" aria-label="Alle sichtbaren bearbeitbaren Einträge auswählen" checked={allSelected} ref={(input) => { selectAllRef.current = input; if (input) input.indeterminate = selectedTransactions.length > 0 && !allSelected; }} onChange={(event) => updateSelection(event.target.checked ? editableTransactions.map((transaction) => transaction.id) : [])} /></label></th>}
      <th>Eintrag</th><th className="transaction-property-column">Ferienwohnung</th><th className="transaction-date-column">Datum</th><th className="transaction-amount-column">Betrag</th>{showActions && <th className="transaction-actions-column">Aktionen</th>}
    </tr></thead><tbody>{transactions.map((transaction, index) => {
      const canEditTransaction = editable(transaction);
      const rowLabel = `${transaction.category} vom ${new Intl.DateTimeFormat('de-DE').format(new Date(`${transaction.transaction_date}T12:00:00`))}, ${transaction.property_name}`;
      return <Fragment key={transaction.id}>
        <tr className={`transaction-row${transaction.description ? ' transaction-has-description' : ''}${index === transactions.length - 1 ? ' transaction-last' : ''}`} onClick={() => onOpen(transaction)}>
          {bulkEnabled && <td className="transaction-select-column" onClick={(event) => event.stopPropagation()}>{canEditTransaction && <label className="transaction-checkbox-label"><input type="checkbox" className="transaction-checkbox" aria-label={`Eintrag auswählen: ${rowLabel}`} checked={selectedIds.includes(transaction.id)} onChange={(event) => toggleSelected(transaction, event.target.checked)} /></label>}</td>}
          <td><span className={`transaction-kind ${transaction.kind}`}>{transaction.kind === 'income' ? '↗' : '↘'}</span>
            {bulkEnabled && canEditTransaction
              ? <span className="transaction-copy transaction-inline-copy" onClick={(event) => event.stopPropagation()}>
                  <select className="transaction-category-select" aria-label={`Kategorie ändern: ${rowLabel}`} value={transaction.category} disabled={savingIds.has(transaction.id) || bulkBusy} onChange={(event) => void changeCategory(transaction, event.target.value, event.currentTarget)}>
                    {categoriesFor(transaction).map((category) => <option key={category} value={category}>{categorySymbol(category)} {category}</option>)}
                  </select>
                  {transaction.description && <small>{transaction.description}</small>}
                  {transaction.labels.length > 0 && <small className="transaction-labels">{transaction.labels.map((label) => <span className="label-chip" key={label}>{label}</span>)}</small>}
                </span>
              : <button type="button" className="transaction-open transaction-category-open" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}><span className="transaction-category-symbol" role="img" aria-label={transaction.category} title={transaction.category}>{categorySymbol(transaction.category)}</span><span className="transaction-copy"><strong className="transaction-category-label">{transaction.category}</strong>{transaction.description && <small>{transaction.description}</small>}{transaction.labels.length > 0 && <small className="transaction-labels">{transaction.labels.map((label) => <span className="label-chip" key={label}>{label}</span>)}</small>}</span></button>}
            {transaction.document_id && <span className="transaction-document" role="img" aria-label="Dokument hinterlegt" title="Dokument hinterlegt"><Icon name="document" /></span>}
          </td>
          <td className="transaction-property-column" title={transaction.property_name}>{transaction.property_name}</td>
          <td className="transaction-date-column">{new Intl.DateTimeFormat('de-DE').format(new Date(`${transaction.transaction_date}T12:00:00`))}</td>
          <td className={`transaction-amount-column ${transaction.kind === 'income' ? 'amount-income' : 'amount-expense'}`}>{transaction.kind === 'income' ? '+' : '−'}{euro(transaction.amount)}</td>
          {showActions && <td className="transaction-actions-column"><div className="transaction-actions" onClick={(event) => event.stopPropagation()}>{canEditTransaction && <><button type="button" className="icon-button" aria-label="Eintrag bearbeiten" title="Bearbeiten" onClick={() => onEdit?.(transaction)}><Icon name="edit" /></button><button type="button" className="icon-button transaction-delete" aria-label="Eintrag löschen" title="Löschen" onClick={() => onDelete?.(transaction)}><Icon name="trash" /></button></>}</div></td>}
        </tr>
        {transaction.description && <tr className="transaction-description-row" onClick={() => onOpen(transaction)}><td colSpan={columnCount - 1}><button type="button" className="transaction-open transaction-mobile-description" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}>{transaction.description}</button></td><td /></tr>}
      </Fragment>;
    })}</tbody></table></ScrollableTable>
  </>;
}
