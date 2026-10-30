import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, DashboardData, euro, initializeSession, Property, Transaction, User } from './api';

type View = 'overview' | 'properties' | 'finances';

const incomeCategories = ['Airbnb', 'Booking.com', 'Direktbuchung', 'Sonstige Einnahmen'];
const expenseCategories = ['Kreditrate', 'Zinsen', 'Tilgung', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Sonstige Kosten'];

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: 'M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z',
    home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
    receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
    plus: 'M12 5v14 M5 12h14',
    arrow: 'M5 12h14 M13 6l6 6-6 6',
    sun: 'M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6 7 7 M17 17l1.4 1.4 M18.4 5.6 17 7 M7 17l-1.4 1.4 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    moon: 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13z',
    logout: 'M10 17l5-5-5-5 M15 12H3 M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] ?? paths.grid} /></svg>;
}

function AuthScreen({ onLogin }: { onLogin: (user: User) => void }) {
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<{ user: User }>(register ? '/register' : '/login', 'POST', {
        ...(register ? { name: form.get('name') } : {}),
        email: form.get('email'),
        password: form.get('password'),
      });
      onLogin(result.user);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-art">
        <div className="brand"><span className="brand-mark">s.</span><span>salz &amp; kiefer</span></div>
        <div className="auth-art-copy">
          <span className="eyebrow">DEIN ZUHAUSE. DEIN ÜBERBLICK.</span>
          <h1>Deine Ferienwohnungen.<br /><em>Alles im Blick.</em></h1>
          <p>Finanzen, Auslastung und Entwicklung an einem Ort – damit aus guten Gastgebern gute Gastgeber mit Überblick werden.</p>
        </div>
        <div className="auth-landscape"><span>OSTSEE · SEIT 2024</span></div>
      </div>
      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <span className="eyebrow">{register ? 'WILLKOMMEN AN BORD' : 'SCHÖN, DASS DU DA BIST'}</span>
          <h2>{register ? 'Konto erstellen' : 'Melde dich an.'}</h2>
          <p className="muted">{register ? 'Lege dein persönliches Dashboard an.' : 'Melde dich an, um dein Dashboard zu öffnen.'}</p>
          {register && <label>Dein Name<input name="name" autoComplete="name" required maxLength={120} /></label>}
          <label>E-Mail-Adresse<input type="email" name="email" autoComplete="email" required /></label>
          <label>Passwort<input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 12 : 1} required />{register && <small>Mindestens 12 Zeichen</small>}</label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-dark full-width" type="submit" disabled={busy}>{busy ? 'Einen Moment …' : register ? 'Konto erstellen' : 'Anmelden'} <Icon name="arrow" /></button>
          <p className="auth-switch">{register ? 'Schon registriert?' : 'Noch kein Konto?'} <button type="button" onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Jetzt anmelden' : 'Konto erstellen'}</button></p>
        </form>
        <footer>Mit Ruhe verwalten. Mit Klarheit entscheiden.</footer>
      </section>
    </main>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>('overview');
  const [properties, setProperties] = useState<Property[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [selectedProperty, setSelectedProperty] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState(String(new Date().getMonth() + 1));
  const [selectedYear, setSelectedYear] = useState(String(new Date().getFullYear()));
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [showTransactionForm, setShowTransactionForm] = useState(false);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('income');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('fewo-theme') === 'dark');

  useEffect(() => {
    initializeSession().then(setUser).catch(() => setError('Verbindung zur Anwendung nicht möglich.')).finally(() => setReady(true));
  }, []);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const filters = new URLSearchParams({ month: selectedMonth, year: selectedYear });
      if (selectedProperty !== 'all') filters.set('property_id', selectedProperty);
      const filterQuery = `?${filters.toString()}`;
      const [propertyData, transactionData, summary] = await Promise.all([
        api<{ properties: Property[] }>('/properties'),
        api<{ transactions: Transaction[] }>(`/transactions${filterQuery}`),
        api<DashboardData>(`/dashboard${filterQuery}`),
      ]);
      setProperties(propertyData.properties);
      setTransactions(transactionData.transactions);
      setDashboard(summary);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Daten konnten nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, [selectedMonth, selectedProperty, selectedYear, user]);

  useEffect(() => { void loadData(); }, [loadData]);

  const addProperty = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/properties', 'POST', {
        name: form.get('name'), address: form.get('address'), purchase_price: Number(form.get('purchase_price') || 0),
        purchase_date: form.get('purchase_date') || null,
      });
      setShowPropertyForm(false);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Ferienwohnung konnte nicht gespeichert werden.'); }
  };

  const addTransaction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/transactions', 'POST', {
        property_id: Number(form.get('property_id')), kind: transactionKind, category: form.get('category'),
        amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setShowTransactionForm(false);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht gespeichert werden.'); }
  };

  const logout = async () => {
    try { await api('/logout', 'POST', {}); } finally { setUser(null); }
  };

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    localStorage.setItem('fewo-theme', next ? 'dark' : 'light');
  };

  const chartData = useMemo(() => {
    const months = new Map<string, { income: number; expense: number }>();
    dashboard?.monthly.forEach((row) => {
      const item = months.get(row.month) ?? { income: 0, expense: 0 };
      item[row.kind] = Number(row.total);
      months.set(row.month, item);
    });
    return [...months.entries()];
  }, [dashboard]);

  if (!ready) return <div className="loading-screen"><span className="brand-mark">s.</span></div>;
  if (!user) return <AuthScreen onLogin={setUser} />;

  const totals = dashboard?.totals ?? {};
  const activeProperties = selectedProperty === 'all' ? properties : properties.filter((item) => String(item.id) === selectedProperty);
  const propertyCount = properties.length;
  const greetingName = user.name.split(' ')[0];
  const selectedPeriodLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(Number(selectedYear), Number(selectedMonth) - 1, 1));

  return (
    <div className={`app-shell${darkMode ? ' dark' : ''}`}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setView('overview'); }}><span className="brand-mark">s.</span><span>salz &amp; kiefer<small>FERIENWOHNUNGEN</small></span></a>
        <div className="workspace-label">DEIN ARBEITSBEREICH</div>
        <nav className="main-nav" aria-label="Hauptnavigation">
          <button className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}><Icon name="grid" /> Überblick</button>
          <button className={view === 'properties' ? 'active' : ''} onClick={() => setView('properties')}><Icon name="home" /> Ferienwohnungen <span className="nav-count">{propertyCount}</span></button>
          <button className={view === 'finances' ? 'active' : ''} onClick={() => setView('finances')}><Icon name="receipt" /> Einnahmen &amp; Ausgaben</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><strong>Alles im grünen Bereich?</strong><p>Deine Zahlen helfen dir, den Überblick zu behalten.</p></div>
          <button className="profile-button" onClick={logout}><span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="profile-copy"><strong>{user.name}</strong><small>{user.email}</small></span><Icon name="logout" /></button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Mein Konto <span>/</span> <strong>{view === 'overview' ? 'Überblick' : view === 'properties' ? 'Ferienwohnungen' : 'Finanzen'}</strong></div>
          <div className="topbar-actions"><button className="icon-button" aria-label={darkMode ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'} onClick={toggleTheme}><Icon name={darkMode ? 'sun' : 'moon'} /></button><span className="topbar-date">{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(new Date())}</span><span className="avatar avatar-small">{user.name.slice(0, 1).toUpperCase()}</span></div>
        </header>

        <div className="page-content">
          {error && <div className="alert" role="alert">{error}<button onClick={() => setError('')} aria-label="Meldung schließen">×</button></div>}
          <section className="page-heading">
            <div><span className="eyebrow">{view === 'overview' ? 'DEIN FINANZÜBERBLICK' : view === 'properties' ? 'DEINE OBJEKTE' : 'DEINE BUCHHALTUNG'}</span><h1>{view === 'overview' ? <>Moin, {greetingName}<span className="heading-period">.</span></> : view === 'properties' ? 'Ferienwohnungen' : 'Einnahmen & Ausgaben'}</h1><p>{view === 'overview' ? 'Hier ist, was bei deinen Ferienwohnungen gerade passiert.' : view === 'properties' ? 'Alle deine Lieblingsorte auf einen Blick.' : 'Behalte deine Einnahmen und Ausgaben im Blick.'}</p></div>
            <div className="heading-actions">
              <select aria-label="Ferienwohnung filtern" value={selectedProperty} onChange={(event) => setSelectedProperty(event.target.value)}><option value="all">Alle Ferienwohnungen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select>
              <select aria-label="Monat filtern" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Intl.DateTimeFormat('de-DE', { month: 'long' }).format(new Date(2026, index, 1))}</option>)}</select>
              <select aria-label="Jahr filtern" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>{[new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1].map((year) => <option key={year}>{year}</option>)}</select>
              <button className="button button-dark" onClick={() => { setTransactionKind('income'); setShowTransactionForm(true); }}><Icon name="plus" /> Eintrag hinzufügen</button>
            </div>
          </section>

          {propertyCount === 0 && !loading && (
            <section className="welcome-card">
              <div className="welcome-copy"><span className="eyebrow">DEIN START</span><h2>Ein guter Überblick<br />beginnt mit einem Zuhause.</h2><p>Lege deine erste Ferienwohnung an und bringe deine Finanzen an einen Ort.</p><button className="button button-dark" onClick={() => setShowPropertyForm(true)}>Erste Ferienwohnung anlegen <Icon name="arrow" /></button></div><div className="welcome-illustration"><div className="sun-disc" /><div className="house-roof" /><div className="house" /><div className="plant plant-one" /><div className="plant plant-two" /></div>
            </section>
          )}

          {view === 'overview' && propertyCount > 0 && <>
            <section className="metric-grid" aria-label="Kennzahlen">
              <article className="metric-card"><div className="metric-top"><span>Einnahmen heute</span><span className="metric-icon green">↗</span></div><strong>{euro(totals.income_today)}</strong><small>Aktueller Tag</small></article>
              <article className="metric-card"><div className="metric-top"><span>Einnahmen im Monat</span><span className="metric-icon green">↗</span></div><strong>{euro(totals.income_month)}</strong><small>{selectedPeriodLabel}</small></article>
              <article className="metric-card"><div className="metric-top"><span>Ausgaben im Monat</span><span className="metric-icon rose">↘</span></div><strong>{euro(totals.expense_month)}</strong><small>{selectedPeriodLabel}</small></article>
              <article className="metric-card metric-highlight"><div className="metric-top"><span>Gewinn gesamt</span><span className="metric-icon pale">✳</span></div><strong>{euro(totals.profit)}</strong><small>Einnahmen minus Ausgaben</small></article>
            </section>
            <section className="overview-grid">
              <article className="panel chart-panel"><div className="panel-heading"><div><span className="eyebrow">DEINE ENTWICKLUNG</span><h2>Einnahmen &amp; Ausgaben</h2></div><span className="period-pill">Letzte 12 Monate</span></div>
                {chartData.length ? <div className="chart" role="img" aria-label="Balkendiagramm der monatlichen Einnahmen und Ausgaben"><div className="chart-grid"><span>8.000 €</span><span>6.000 €</span><span>4.000 €</span><span>2.000 €</span><span>0 €</span></div><div className="chart-bars">{chartData.map(([month, values]) => { const max = Math.max(...chartData.flatMap(([, value]) => [value.income, value.expense]), 1); return <div className="chart-column" key={month}><div className="bar-pair"><span className="bar income-bar" style={{ height: `${Math.max(3, values.income / max * 100)}%` }} title={`Einnahmen ${euro(values.income)}`} /><span className="bar expense-bar" style={{ height: `${Math.max(3, values.expense / max * 100)}%` }} title={`Ausgaben ${euro(values.expense)}`} /></div><small>{new Intl.DateTimeFormat('de-DE', { month: 'short' }).format(new Date(`${month}-01T12:00:00`))}</small></div>; })}</div></div> : <div className="chart-empty">Deine Monatsübersicht erscheint hier, sobald du Einnahmen oder Ausgaben erfasst.</div>}
                <div className="chart-legend"><span><i className="legend-dot income-dot" /> Einnahmen</span><span><i className="legend-dot expense-dot" /> Ausgaben</span></div>
              </article>
              <article className="panel property-panel"><div className="panel-heading"><div><span className="eyebrow">DEINE OBJEKTE</span><h2>Ferienwohnungen</h2></div><button className="text-button" onClick={() => setView('properties')}>Alle ansehen <Icon name="arrow" /></button></div>{activeProperties.slice(0, 3).map((property, index) => <div className="property-row" key={property.id}><div className={`property-thumb thumb-${index % 3}`}><span>{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-row-copy"><strong>{property.name}</strong><small>{property.address || 'Adresse hinzufügen'}</small></div><span className={`status-dot${property.active ? '' : ' inactive'}`} title={property.active ? 'Aktiv' : 'Inaktiv'} /></div>)}{activeProperties.length === 0 && <div className="chart-empty">Für diesen Filter sind keine Ferienwohnungen vorhanden.</div>}<button className="add-property-link" onClick={() => setShowPropertyForm(true)}><Icon name="plus" /> Ferienwohnung hinzufügen</button></article>
            </section>
            <section className="panel transactions-panel"><div className="panel-heading"><div><span className="eyebrow">DIE LETZTEN BEWEGUNGEN</span><h2>Deine Finanzen</h2></div><button className="text-button" onClick={() => setView('finances')}>Alle Einträge <Icon name="arrow" /></button></div><TransactionTable transactions={transactions.slice(0, 5)} /></section>
          </>}

          {view === 'properties' && <section className="property-grid">{properties.map((property, index) => <article className="property-card" key={property.id}><div className={`property-cover thumb-${index % 3}`}><div className="cover-label">DEIN ZUHAUSE</div><span className="cover-initial">{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-card-body"><div className="property-card-title"><h2>{property.name}</h2><span className={`status-pill${property.active ? '' : ' inactive'}`}>{property.active ? 'Aktiv' : 'Inaktiv'}</span></div><p>{property.address || 'Noch keine Adresse hinterlegt'}</p><div className="property-facts"><span><small>Kaufpreis</small><strong>{euro(property.purchase_price)}</strong></span><span><small>Wohnfläche</small><strong>{property.living_area ? `${property.living_area} m²` : '–'}</strong></span></div><button className="text-button" onClick={() => { setSelectedProperty(String(property.id)); setView('overview'); }}>Finanzübersicht ansehen <Icon name="arrow" /></button></div></article>)}<button className="property-add-card" onClick={() => setShowPropertyForm(true)}><span className="add-circle"><Icon name="plus" /></span><strong>Ferienwohnung hinzufügen</strong><small>Ergänze dein Portfolio</small></button></section>}

          {view === 'finances' && <section className="panel transactions-panel finance-view"><div className="panel-heading"><div><span className="eyebrow">ALLE BEWEGUNGEN</span><h2>Finanzübersicht</h2></div><a className="button button-light" href="/api/export.csv"><span>↓</span> CSV exportieren</a></div><div className="finance-totals"><span><small>Einnahmen {selectedYear}</small><strong>{euro(totals.income_year)}</strong></span><span><small>Ausgaben {selectedYear}</small><strong>{euro(totals.expense_year)}</strong></span><span><small>Aktuelle Kreditbeträge</small><strong>{euro(totals.loan_balance)}</strong></span></div><TransactionTable transactions={transactions} /></section>}

          <div className="page-footnote"><span>✳</span> Deine Daten bleiben privat und sind nur für dich sichtbar.</div>
        </div>
      </main>

      {showPropertyForm && <Modal title="Ferienwohnung anlegen" subtitle="Ein neues Zuhause für deine Zahlen." onClose={() => setShowPropertyForm(false)}><form className="modal-form" onSubmit={addProperty}><label>Name der Ferienwohnung<input name="name" placeholder="z. B. Küstenkiefer" required maxLength={160} /></label><label>Adresse<input name="address" placeholder="Straße, PLZ, Ort" maxLength={255} /></label><div className="form-row"><label>Kaufpreis in €<input name="purchase_price" type="number" min="0" step="0.01" defaultValue="0" required /></label><label>Kaufdatum<input name="purchase_date" type="date" /></label></div><button className="button button-dark full-width" type="submit">Ferienwohnung speichern <Icon name="arrow" /></button></form></Modal>}
      {showTransactionForm && <Modal title={transactionKind === 'income' ? 'Einnahme erfassen' : 'Ausgabe erfassen'} subtitle="Trage eine neue Finanzbewegung ein." onClose={() => setShowTransactionForm(false)}><form className="modal-form" onSubmit={addTransaction}><div className="segmented-control"><button type="button" className={transactionKind === 'income' ? 'selected' : ''} onClick={() => setTransactionKind('income')}>Einnahme</button><button type="button" className={transactionKind === 'expense' ? 'selected' : ''} onClick={() => setTransactionKind('expense')}>Ausgabe</button></div><label>Ferienwohnung<select name="property_id" required defaultValue={selectedProperty === 'all' ? '' : selectedProperty}><option value="" disabled>Ferienwohnung wählen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><div className="form-row"><label>Kategorie<select name="category" required>{(transactionKind === 'income' ? incomeCategories : expenseCategories).map((category) => <option key={category}>{category}</option>)}</select></label><label>Betrag in €<input name="amount" type="number" min="0.01" step="0.01" placeholder="0,00" required /></label></div><div className="form-row"><label>Datum<input name="transaction_date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label><label>Beschreibung<input name="description" maxLength={500} placeholder="Optional" /></label></div><button className="button button-dark full-width" type="submit">Eintrag speichern <Icon name="arrow" /></button></form></Modal>}
    </div>
  );
}

function TransactionTable({ transactions }: { transactions: Transaction[] }) {
  if (transactions.length === 0) return <div className="empty-table"><span className="empty-icon">↗</span><strong>Noch keine Einträge</strong><p>Deine Einnahmen und Ausgaben erscheinen hier.</p></div>;
  return <div className="table-scroll"><table><thead><tr><th>Eintrag</th><th>Ferienwohnung</th><th>Datum</th><th>Betrag</th></tr></thead><tbody>{transactions.map((transaction) => <tr key={transaction.id}><td><span className={`transaction-kind ${transaction.kind}`}>{transaction.kind === 'income' ? '↗' : '↘'}</span><span className="transaction-copy"><strong>{transaction.category}</strong><small>{transaction.description || (transaction.kind === 'income' ? 'Einnahme' : 'Ausgabe')}</small></span></td><td>{transaction.property_name}</td><td>{new Intl.DateTimeFormat('de-DE').format(new Date(`${transaction.transaction_date}T12:00:00`))}</td><td className={transaction.kind === 'income' ? 'amount-income' : ''}>{transaction.kind === 'income' ? '+' : '−'}{euro(transaction.amount)}</td></tr>)}</tbody></table></div>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="modal-close" onClick={onClose} aria-label="Schließen">×</button><span className="eyebrow">SALZ &amp; KIEFER</span><h2 id="modal-title">{title}</h2><p className="muted">{subtitle}</p>{children}</section></div>;
}

export default App;
