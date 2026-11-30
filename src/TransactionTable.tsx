import { Fragment } from 'react';
import { euro, Transaction } from './api';
import Icon from './Icon';

const transactionCategorySymbols: Record<string, string> = {
  Mieteinnahmen: '🏠',
  Reinigungspauschale: '✨',
  Airbnb: '🏡',
  'Booking.com': '🛏️',
  Direktbuchung: '📩',
  'Sonstige Einnahmen': '💶',
  Kreditrate: '🏦',
  Zinsen: '📈',
  Tilgung: '📉',
  Strom: '⚡',
  Wasser: '💧',
  Internet: '🌐',
  Versicherungen: '🛡️',
  Hausgeld: '🏠',
  Grundsteuer: '🧾',
  Reparaturen: '🔧',
  Renovierungen: '🛠️',
  Anschaffungen: '🛒',
  Reinigung: '🧹',
  Marketing: '📣',
  Provisionen: '🤝',
  Plattformgebühren: '💳',
  'Sonstige Kosten': '⋯',
};

export default function TransactionTable({ transactions, onOpen, canEdit, onEdit, onDelete }: { transactions: Transaction[]; onOpen: (transaction: Transaction) => void; canEdit?: (transaction: Transaction) => boolean; onEdit?: (transaction: Transaction) => void; onDelete?: (transaction: Transaction) => void }) {
  if (transactions.length === 0) return <div className="empty-table"><span className="empty-icon">↗</span><strong>Noch keine Einträge</strong><p>Deine Einnahmen und Ausgaben erscheinen hier.</p></div>;
  const showActions = !!canEdit && !!onEdit && !!onDelete && transactions.some(canEdit);
  return <div className="table-scroll"><table className="transaction-table"><thead><tr><th>Eintrag</th><th className="transaction-property-column">Ferienwohnung</th><th className="transaction-date-column">Datum</th><th className="transaction-amount-column">Betrag</th>{showActions && <th className="transaction-actions-column">Aktionen</th>}</tr></thead><tbody>{transactions.map((transaction, index) => <Fragment key={transaction.id}>
    <tr className={`transaction-row${transaction.description ? ' transaction-has-description' : ''}${index === transactions.length - 1 ? ' transaction-last' : ''}`} onClick={() => onOpen(transaction)}><td><span className={`transaction-kind ${transaction.kind}`}>{transaction.kind === 'income' ? '↗' : '↘'}</span><button type="button" className="transaction-open transaction-category-open" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}><span className="transaction-category-symbol" role="img" aria-label={transaction.category} title={transaction.category}>{transactionCategorySymbols[transaction.category] ?? '•'}</span><span className="transaction-copy"><strong className="transaction-category-label">{transaction.category}</strong>{transaction.description && <small>{transaction.description}</small>}</span></button>{transaction.document_id && <span className="transaction-document" role="img" aria-label="Dokument hinterlegt" title="Dokument hinterlegt"><Icon name="document" /></span>}</td><td className="transaction-property-column" title={transaction.property_name}>{transaction.property_name}</td><td className="transaction-date-column">{new Intl.DateTimeFormat('de-DE').format(new Date(`${transaction.transaction_date}T12:00:00`))}</td><td className={`transaction-amount-column ${transaction.kind === 'income' ? 'amount-income' : 'amount-expense'}`}>{transaction.kind === 'income' ? '+' : '−'}{euro(transaction.amount)}</td>{showActions && <td className="transaction-actions-column"><div className="transaction-actions" onClick={(event) => event.stopPropagation()}>{canEdit(transaction) && <><button type="button" className="icon-button" aria-label="Eintrag bearbeiten" title="Bearbeiten" onClick={() => onEdit(transaction)}><Icon name="edit" /></button><button type="button" className="icon-button transaction-delete" aria-label="Eintrag löschen" title="Löschen" onClick={() => onDelete(transaction)}><Icon name="trash" /></button></>}</div></td>}</tr>
    {transaction.description && <tr className="transaction-description-row" onClick={() => onOpen(transaction)}><td colSpan={3}><button type="button" className="transaction-open transaction-mobile-description" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}>{transaction.description}</button></td><td />{showActions && <td className="transaction-actions-column" />}</tr>}
  </Fragment>)}</tbody></table></div>;
}
