import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, apiUrl, AuditNotification, DashboardData, euro, incomeCategories, initializeSession, Property, selectTenant, Tenant, tenantRoleLabels, Transaction, User } from './api';
import AnalyticsChart from './AnalyticsChart';
import FeatureViews, { FinanceDocumentDrop } from './FeatureViews';
import TravelPanel from './TravelPanel';
import AdminPanel from './AdminPanel';
import SettingsPanel from './SettingsPanel';
import AccountSettings from './AccountSettings';
import { downloadWorkbook } from './xlsx';
import RecurringExpenses from './RecurringExpenses';
import logo from './logo.svg';
import DeploymentTimestamp from './DeploymentTimestamp';
import TenantPanel from './TenantPanel';
import CurrencyInput from './CurrencyInput';
import PropertyAllocationFields from './PropertyAllocationFields';
import PasswordInput from './PasswordInput';
import { LegalLinks } from './LegalPages';
import { findHelpPages, HelpDestination } from './helpSearch';
import LabelInput from './LabelInput';

type View = 'overview' | 'properties' | 'finances' | 'loans' | 'bookings' | 'documents' | 'tax' | 'trip' | 'admin' | 'settings' | 'tenants';
type LabelTotal = { label: string; year: number; total: string };

const expenseCategories = ['Kreditrate', 'Zinsen', 'Tilgung', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Provisionen', 'Plattformgebühren', 'Sonstige Kosten'];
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

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: 'M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z',
    home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
    receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
    plus: 'M12 5v14 M5 12h14',
    edit: 'm16 4 4 4 M4 20l4-.8L19 8l-3-3L5 16z M14.5 6.5l3 3',
    trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 14h10l1-14 M9 7V4h6v3',
    arrow: 'M5 12h14 M13 6l6 6-6 6',
    sun: 'M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6 7 7 M17 17l1.4 1.4 M18.4 5.6 17 7 M7 17l-1.4 1.4 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    moon: 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13z',
    pin: 'M8 3h8l-1 6 3 3v2H6v-2l3-3-1-6z M12 14v7',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M17 17l4 4',
    bank: 'M3 10 12 4l9 6z M5 10v8 M9 10v8 M15 10v8 M19 10v8 M3 21h18',
    booking: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 14h3',
    calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4',
    document: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 13h6 M9 17h6',
    bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
    eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    eyeOff: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M4 4l16 16',
    checkAll: 'm3 12 4 4 8-8 M11 16l2 2 8-8',
    tax: 'M5 19 19 5 M7.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M16.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20a6.5 6.5 0 0 1 13 0 M16 4.5a3.5 3.5 0 0 1 0 6.5 M18 14a6 6 0 0 1 3.5 6',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1-2 3.4-.2-.1a1.7 1.7 0 0 0-1.9.2 1.7 1.7 0 0 0-.9 1.6V22h-4v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.8-.2l-.2.1-2-3.4.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1 2-3.4.2.1a1.7 1.7 0 0 0 1.9-.2 1.7 1.7 0 0 0 .9-1.6V2h4v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.8.2l.2-.1 2 3.4-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1H21v4h-.1a1.7 1.7 0 0 0-1.5 1z',
    logout: 'M10 17l5-5-5-5 M15 12H3 M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] ?? paths.grid} /></svg>;
}

function AuthScreen({ onLogin, resetToken }: { onLogin: (user: User) => void; resetToken: string }) {
  const [register, setRegister] = useState(false);
  const [tenantAction, setTenantAction] = useState('none');
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>(resetToken ? 'reset' : 'login');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [oauthError] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get('oauth') !== 'failed') return '';
    const messages: Record<string, string> = {
      session_invalid: 'Die Anmeldesitzung ist ungültig oder abgelaufen. Bitte starte die Anmeldung erneut.',
      token_failed: 'Der Anbieter konnte die Anmeldung nicht bestätigen. Bitte erneut versuchen oder den Betreiber kontaktieren.',
      profile_invalid: 'Der Anbieter hat keine gültige, bestätigte E-Mail-Adresse übermittelt.',
      account_disabled: 'Dieses Konto wurde durch den Administrator deaktiviert.',
      account_missing: 'Bitte erstelle zuerst ein Dashboard-Konto mit derselben E-Mail-Adresse.',
      account_conflict: 'Die Anmeldeadresse ist nicht eindeutig zugeordnet. Bitte den Betreiber kontaktieren.',
      admin_setup_required: 'Bitte richte zuerst über „Konto erstellen“ das Administratorkonto mit dem Registrierungscode ein.',
      legal_acknowledgement_required: 'Bitte bestätige bei der Registrierung die Datenschutzerklärung und den Nutzungshinweis.',
      registration_disabled: 'Die Registrierung neuer Nutzer ist derzeit deaktiviert.',
      registration_required: 'Für ein neues Konto wähle bitte zuerst „Konto erstellen“.',
      server_error: 'Die Anmeldung konnte auf dem Server nicht verarbeitet werden. Bitte den Betreiber kontaktieren.',
    };
    return messages[query.get('reason') ?? ''] ?? 'Die Anmeldung über den Anbieter ist fehlgeschlagen.';
  });
  const [busy, setBusy] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [usageNoticeAcknowledged, setUsageNoticeAcknowledged] = useState(false);
  const [authConfig, setAuthConfig] = useState<{ admin_setup_required: boolean; admin_registration_available: boolean; registration_enabled: boolean } | null>(null);
  const isRegister = register && mode === 'login';
  useEffect(() => {
    api<{ admin_setup_required: boolean; admin_registration_available: boolean; registration_enabled: boolean }>('/auth/config')
      .then(setAuthConfig)
      .catch(() => setAuthConfig(null));
    api<{ providers: Array<{ id: string; name: string }> }>('/oauth/providers')
      .then((result) => setOauthProviders(result.providers))
      .catch(() => setOauthProviders([]));
  }, []);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if ((isRegister || mode === 'reset') && password !== form.get('password_confirmation')) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const result = await api<{ message: string }>('/password-reset', 'POST', { email: form.get('email') });
        setMessage(result.message);
      } else if (mode === 'reset') {
        const result = await api<{ message: string }>('/password-reset/confirm', 'POST', { token: resetToken, password, password_confirmation: form.get('password_confirmation') });
        setMessage(result.message);
        setMode('login');
        window.history.replaceState({}, '', window.location.pathname);
      } else {
        const result = await api<{ user: User }>(isRegister ? '/register' : '/login', 'POST', {
          ...(isRegister ? { name: form.get('name'), tenant_name: form.get('tenant_name') ?? '', invitation_code: form.get('invitation_code') ?? '' } : {}),
          ...(isRegister && authConfig?.admin_setup_required ? { registration_code: form.get('registration_code') } : {}),
          email: form.get('email'),
          password,
          ...(isRegister ? { password_confirmation: form.get('password_confirmation') } : {}),
          ...(isRegister ? {
            privacy_policy_accepted: privacyAcknowledged,
            usage_notice_accepted: usageNoticeAcknowledged,
          } : {}),
        });
        onLogin(result.user);
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };
  const startOAuth = async (provider: string, registering = false) => {
    setError('');
    if (provider === 'google' && registering) {
      if (!privacyAcknowledged || !usageNoticeAcknowledged) {
        setError('Bitte bestätige bei der Registrierung die Datenschutzerklärung und den Nutzungshinweis.');
        return;
      }
      setBusy(true);
      try {
        await api('/oauth/acknowledgements', 'POST', { privacy_policy_accepted: true, usage_notice_accepted: true });
      } catch (issue) {
        setError(issue instanceof Error ? issue.message : 'Bestätigung konnte nicht gespeichert werden.');
        setBusy(false);
        return;
      }
      window.location.assign(apiUrl(`/oauth/${provider}/start?intent=register`));
      return;
    }
    window.location.assign(apiUrl(`/oauth/${provider}/start`));
  };

  return (
    <main className="auth-page">
      <div className="auth-art">
        <div className="brand"><img className="brand-logo" src={logo} alt="" /><span>SALZ &amp; KIEFER</span></div>
        <div className="auth-art-copy">
          <span className="eyebrow">DEIN ZUHAUSE. DEIN ÜBERBLICK.</span>
          <h1>Deine Ferienwohnungen.<br /><em>Alles im Blick.</em></h1>
          <p>Finanzen, Auslastung und Entwicklung an einem Ort – damit aus guten Gastgebern gute Gastgeber mit Überblick werden.</p>
        </div>
        <div className="auth-landscape"><span>FEWO MANAGEMENT</span></div>
      </div>
      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <span className="eyebrow">{isRegister ? 'WILLKOMMEN AN BORD' : mode === 'reset' ? 'NEUES PASSWORT' : mode === 'forgot' ? 'ZUGANG WIEDERHERSTELLEN' : 'SCHÖN, DASS DU DA BIST'}</span>
          <h2>{isRegister ? 'Konto erstellen' : mode === 'reset' ? 'Passwort neu setzen.' : mode === 'forgot' ? 'Passwort vergessen?' : 'Melde dich an.'}</h2>
          <p className="muted">{isRegister ? 'Lege dein persönliches Dashboard an.' : mode === 'reset' ? 'Wähle ein neues, sicheres Passwort.' : mode === 'forgot' ? 'Wir senden dir einen Link, falls ein Konto zu dieser Adresse besteht.' : 'Melde dich an, um dein Dashboard zu öffnen.'}</p>
          {isRegister && <label>Dein Name<input name="name" autoComplete="name" required maxLength={120} /></label>}
          {isRegister && <><label>Mandant<select value={tenantAction} onChange={(event) => setTenantAction(event.target.value)}><option value="none">Später erstellen oder beitreten</option><option value="create">Neuen Mandanten erstellen (Owner)</option><option value="join">Mit Einladungscode beitreten</option></select></label>
            {tenantAction === 'create' && <label>Mandantenname<input name="tenant_name" required maxLength={160} /></label>}
            {tenantAction === 'join' && <label>Einladungscode<input name="invitation_code" required minLength={64} maxLength={64} autoComplete="off" /></label>}</>}
          {isRegister && authConfig?.admin_setup_required && authConfig.admin_registration_available && <label>Admin-Registrierungscode<input name="registration_code" type="password" autoComplete="off" required /></label>}
          {isRegister && authConfig?.admin_setup_required && !authConfig.admin_registration_available && <p className="form-error" role="alert">Die Admin-Ersteinrichtung ist noch nicht konfiguriert. Bitte den Betreiber kontaktieren.</p>}
          {mode !== 'reset' && <label>E-Mail-Adresse<input type="email" name="email" autoComplete="email" required /></label>}
          {mode !== 'forgot' && <label>{mode === 'reset' ? 'Neues Passwort' : 'Passwort'}<PasswordInput name="password" autoComplete={isRegister || mode === 'reset' ? 'new-password' : 'current-password'} minLength={isRegister || mode === 'reset' ? 12 : 1} maxLength={isRegister || mode === 'reset' ? 200 : undefined} required />{(isRegister || mode === 'reset') && <small>Mindestens 12 Zeichen</small>}</label>}
          {(isRegister || mode === 'reset') && <label>Neues Passwort bestätigen<PasswordInput name="password_confirmation" autoComplete="new-password" minLength={12} required /></label>}
          {isRegister && <>
            <label className="auth-acknowledgment"><input type="checkbox" name="privacy_policy_accepted" checked={privacyAcknowledged} onChange={(event) => setPrivacyAcknowledged(event.target.checked)} required />Ich habe die <a href="datenschutz" target="_blank" rel="noreferrer">Datenschutzerklärung</a> gelesen und zur Kenntnis genommen.</label>
            <label className="auth-acknowledgment"><input type="checkbox" name="usage_notice_accepted" checked={usageNoticeAcknowledged} onChange={(event) => setUsageNoticeAcknowledged(event.target.checked)} required />Ich habe den <a href="nutzungshinweis" target="_blank" rel="noreferrer">Nutzungshinweis</a> gelesen und stimme ihm zu.</label>
          </>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {oauthError && <p className="form-error" role="alert">{oauthError}</p>}
          {message && <p className="success-message" role="status">{message}</p>}
          <button className="button button-dark full-width" type="submit" disabled={busy}>{busy ? 'Einen Moment …' : isRegister ? 'Konto erstellen' : mode === 'reset' ? 'Passwort speichern' : mode === 'forgot' ? 'Link anfordern' : 'Anmelden'} <Icon name="arrow" /></button>
          {mode === 'login' && !register && oauthProviders.length > 0 && <div className="oauth-options"><span>ODER SICHER ANMELDEN MIT</span>{oauthProviders.map((provider) => <button type="button" className={`button ${provider.id === 'google' ? 'button-google' : 'button-light'}`} key={provider.id} onClick={() => void startOAuth(provider.id)} disabled={busy}>{provider.id === 'google' && <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.91 3.28-4.73 3.28-8.09z" /><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23z" /><path fill="#FBBC05" d="M5.84 14.04a6.6 6.6 0 0 1 0-4.08V7.12H2.15a11 11 0 0 0 0 9.76l3.69-2.84z" /><path fill="#EA4335" d="M12 4.5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.14 14.97 0 12 0A11 11 0 0 0 2.15 7.12l3.69 2.84C6.71 7.36 9.14 4.5 12 4.5z" /></svg>}{provider.id === 'google' ? `Mit ${provider.name} anmelden` : provider.name}</button>)}</div>}
          {isRegister && oauthProviders.some((provider) => provider.id === 'google') && <div className="oauth-options"><span>ODER REGISTRIEREN MIT</span><button type="button" className="button button-google" onClick={() => void startOAuth('google', true)} disabled={busy}>Mit Google registrieren</button></div>}
          {mode === 'login' && !register && <p className="auth-switch"><button type="button" onClick={() => { setMode('forgot'); setMessage(''); setError(''); }}>Passwort vergessen?</button></p>}
          {mode !== 'reset' && (isRegister || authConfig?.registration_enabled !== false) && <p className="auth-switch">{isRegister ? 'Schon registriert?' : 'Noch kein Konto?'} <button type="button" onClick={() => { setRegister(!register); setMode('login'); setError(''); setMessage(''); }}>{isRegister ? 'Jetzt anmelden' : 'Konto erstellen'}</button></p>}
          {(mode === 'forgot' || mode === 'reset') && <p className="auth-switch"><button type="button" onClick={() => { setMode('login'); setMessage(''); setError(''); }}>{mode === 'reset' ? 'Zur Anmeldung' : 'Zurück zur Anmeldung'}</button></p>}
        </form>
        <footer>Mit Ruhe verwalten. Mit Klarheit entscheiden.<LegalLinks /><DeploymentTimestamp /></footer>
      </section>
    </main>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get('reset') ?? '');
  const [inviteCode] = useState(() => {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('invite');
    if (fromUrl) {
      if (/^[a-f0-9]{64}$/.test(fromUrl)) sessionStorage.setItem('fewo-invitation', fromUrl);
      else sessionStorage.removeItem('fewo-invitation');
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const code = fromUrl ?? sessionStorage.getItem('fewo-invitation') ?? '';
    return /^[a-f0-9]{64}$/.test(code) ? code : '';
  });
  const [error, setError] = useState('');
  useEffect(() => {
    selectTenant(null);
    initializeSession().then(setUser).catch(() => setError('Verbindung zur Anwendung nicht möglich.')).finally(() => setReady(true));
  }, []);
  const logout = async () => {
    try { await api('/logout', 'POST', {}); selectTenant(null); setUser(null); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Abmeldung fehlgeschlagen.'); }
  };
  if (!ready) return <div className="loading-screen"><img className="brand-logo" src={logo} alt="" /></div>;
  if (!user) return <>{error && <p className="form-error" role="alert">{error}</p>}<AuthScreen onLogin={setUser} resetToken={resetToken} /></>;
  if (user.account_status !== 'active') return <main className="account-pending"><h1>Konto nicht freigegeben</h1><p>Bitte den Plattformadministrator kontaktieren.</p>{error && <p role="alert">{error}</p>}<button className="button button-dark" onClick={() => void logout()}>Abmelden</button><LegalLinks /></main>;
  return <Workspace key={user.id} user={user} onLogout={logout} invitationCode={inviteCode} />;
}

function Workspace({ user, onLogout, invitationCode }: { user: User; onLogout: () => Promise<void>; invitationCode: string }) {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantReady, setTenantReady] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState<number | null>(null);
  const [requestedView, setView] = useState<View>('overview');
  const [focusedTrip, setFocusedTrip] = useState<{ id: number; year: number; propertyId: number } | null>(null);
  const [tripReturnView, setTripReturnView] = useState<'bookings' | 'tax'>('bookings');
  const [taxTripReturnRevision, setTaxTripReturnRevision] = useState(0);
  const currentTenant = tenants.find((tenant) => tenant.id === selectedTenant);
  const canAccessTenantData = !!currentTenant?.role && currentTenant.status === 'active';
  const view = !canAccessTenantData && !['settings', 'admin', 'tenants'].includes(requestedView) ? 'tenants' : requestedView;
  const [properties, setProperties] = useState<Property[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [labelTotals, setLabelTotals] = useState<LabelTotal[]>([]);
  const [availableLabels, setAvailableLabels] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<AuditNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [notificationDocumentId, setNotificationDocumentId] = useState<number | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dataRevision, setDataRevision] = useState(0);
  const [selectedProperty, setSelectedProperty] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState(String(new Date().getMonth() + 1));
  const [selectedYear, setSelectedYear] = useState(String(new Date().getFullYear()));
  const [selectedLabel, setSelectedLabel] = useState('');
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [showTransactionForm, setShowTransactionForm] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [detailTransaction, setDetailTransaction] = useState<Transaction | null>(null);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('income');
  const [bookingAction, setBookingAction] = useState<{ type: 'booking' | 'trip'; id: number } | null>(null);
  const bookingActionSequence = useRef(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('fewo-theme') === 'dark');
  const [headerHidden, setHeaderHidden] = useState(false);
  const [headerPinned, setHeaderPinned] = useState(() => localStorage.getItem('fewo-header-pinned') === 'true');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const notificationRevision = useRef(0);
  const [helpQuery, setHelpQuery] = useState('');
  const [helpSearchOpen, setHelpSearchOpen] = useState(false);
  const [taxPageRequest, setTaxPageRequest] = useState<{ page: 'overview' | 'travel'; revision: number }>({ page: 'overview', revision: 0 });
  const [avatarKey, setAvatarKey] = useState(user.avatar_key);
  const invitationAttempted = useRef(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const helpSearchRef = useRef<HTMLDivElement>(null);
  const helpSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const lastScrollY = useRef(0);
  const loadRevision = useRef(0);
  const tenantScope = useRef<number | null>(null);
  const reportError = useCallback((message: string) => setError(message), []);
  const acknowledgeNotificationDocument = useCallback(() => setNotificationDocumentId(null), []);

  useEffect(() => {
    lastScrollY.current = window.scrollY;
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (headerPinned || currentScrollY <= 0 || currentScrollY < lastScrollY.current) setHeaderHidden(false);
      else if (currentScrollY > lastScrollY.current) setHeaderHidden(true);
      lastScrollY.current = currentScrollY;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [headerPinned]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
        accountMenuTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!notificationsRef.current?.contains(event.target as Node)) setNotificationsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [notificationsOpen]);

  useEffect(() => {
    if (!helpSearchOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!helpSearchRef.current?.contains(event.target as Node)) setHelpSearchOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHelpSearchOpen(false);
        helpSearchTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [helpSearchOpen]);

  const resetWorkspace = () => {
    loadRevision.current++;
    notificationRevision.current++;
    setSelectedProperty('all');
    setSelectedLabel('');
    setProperties([]);
    setTransactions([]);
    setLabelTotals([]);
    setAvailableLabels([]);
    setDashboard(null);
    setLoading(false);
    setShowPropertyForm(false);
    setEditingProperty(null);
    setShowTransactionForm(false);
    setEditingTransaction(null);
    setDetailTransaction(null);
    setNotifications([]);
    setNotificationsOpen(false);
    setNotificationsBusy(false);
    setNotificationDocumentId(null);
  };
  const refreshTenants = async () => {
    const data = await api<{ tenants: Tenant[] }>('/tenants');
    const next = data.tenants.find((tenant) => tenant.id === selectedTenant && tenant.status === 'active' && tenant.role)
      ?? data.tenants.find((tenant) => tenant.status === 'active' && tenant.role);
    const id = next?.id ?? null;
    selectTenant(id);
    tenantScope.current = id;
    resetWorkspace();
    setSelectedTenant(id);
    setTenants(data.tenants);
    setTenantReady(true);
  };
  useEffect(() => {
    const initializeTenants = async () => {
      if (invitationCode && !invitationAttempted.current) {
        invitationAttempted.current = true;
        try {
          await api('/tenants/join', 'POST', { invitation_code: invitationCode });
          sessionStorage.removeItem('fewo-invitation');
          setView('tenants');
        } catch (issue) {
          if (!(issue instanceof Error) || !issue.message.startsWith('Server nicht erreichbar')) sessionStorage.removeItem('fewo-invitation');
          reportError(issue instanceof Error ? issue.message : 'Die Einladung konnte nicht angenommen werden.');
        }
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
      await refreshTenants();
    };
    void initializeTenants().catch((issue) => reportError(issue instanceof Error ? issue.message : 'Mandanten konnten nicht geladen werden.'));
  }, [invitationCode]);

  const loadData = useCallback(async () => {
    if (!tenantReady || !canAccessTenantData || selectedTenant === null || selectedTenant !== tenantScope.current) return;
    const revision = ++loadRevision.current;
    setLoading(true);
    setError('');
    try {
      const filters = new URLSearchParams({ month: selectedMonth, year: selectedYear });
      if (selectedProperty !== 'all') filters.set('property_id', selectedProperty);
      if (selectedLabel) filters.set('label', selectedLabel);
      const filterQuery = `?${filters.toString()}`;
      const [propertyData, transactionData, summary] = await Promise.all([
        api<{ properties: Property[] }>('/properties'),
        api<{ transactions: Transaction[]; label_totals: LabelTotal[]; available_labels: string[] }>(`/transactions${filterQuery}`),
        api<DashboardData>(`/dashboard${filterQuery}`),
      ]);
      if (revision !== loadRevision.current) return;
      setProperties(propertyData.properties);
      setTransactions(transactionData.transactions);
      setLabelTotals(transactionData.label_totals);
      setAvailableLabels(transactionData.available_labels);
      setDashboard(summary);
      setDataRevision((revision) => revision + 1);
    } catch (issue) {
      if (revision === loadRevision.current) setError(issue instanceof Error ? issue.message : 'Daten konnten nicht geladen werden.');
    } finally {
      if (revision === loadRevision.current) setLoading(false);
    }
  }, [selectedMonth, selectedProperty, selectedYear, selectedLabel, selectedTenant, tenantReady, tenants, canAccessTenantData]);

  useEffect(() => {
    if (selectedLabel && !labelTotals.some((row) => row.label === selectedLabel)) setSelectedLabel('');
  }, [labelTotals, selectedLabel]);

  useEffect(() => { void loadData(); }, [loadData]);

  useEffect(() => {
    if (!tenantReady || !canAccessTenantData || selectedTenant === null) {
      setNotifications([]);
      return;
    }
    let active = true;
    const refresh = () => {
      const revision = notificationRevision.current;
      api<{ notifications: AuditNotification[] }>('/notifications')
        .then((result) => { if (active && revision === notificationRevision.current) setNotifications(result.notifications); })
        .catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [canAccessTenantData, selectedTenant, tenantReady]);

  const unreadNotifications = notifications.filter((notification) => notification.read_at === null).length;
  useEffect(() => {
    const badgeNavigator = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unreadNotifications > 0) void badgeNavigator.setAppBadge?.(unreadNotifications).catch(() => undefined);
    else void badgeNavigator.clearAppBadge?.().catch(() => undefined);
  }, [unreadNotifications]);

  const updateNotifications = async (action: 'read' | 'delete') => {
    if (notificationsBusy || selectedTenant === null) return;
    const tenantId = selectedTenant;
    setNotificationsBusy(true);
    notificationRevision.current++;
    try {
      await api(action === 'read' ? '/notifications/read-all' : '/notifications', action === 'read' ? 'POST' : 'DELETE', {});
      if (tenantScope.current !== tenantId) return;
      const revision = ++notificationRevision.current;
      const result = await api<{ notifications: AuditNotification[] }>('/notifications');
      if (tenantScope.current === tenantId && revision === notificationRevision.current) setNotifications(result.notifications);
    } catch (issue) {
      if (tenantScope.current === tenantId) reportError(issue instanceof Error ? issue.message : 'Benachrichtigungen konnten nicht aktualisiert werden.');
    } finally {
      if (tenantScope.current === tenantId) setNotificationsBusy(false);
    }
  };

  const updateNotificationRead = async (notification: AuditNotification, read: boolean) => {
    if (notificationsBusy || selectedTenant === null) return;
    const tenantId = selectedTenant;
    setNotificationsBusy(true);
    let revision = ++notificationRevision.current;
    try {
      await api(`/notifications/${notification.id}/read`, read ? 'POST' : 'DELETE', {});
      if (tenantScope.current !== tenantId || notificationRevision.current !== revision) return;
      revision = ++notificationRevision.current;
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read_at: read ? new Date().toISOString() : null } : item));
    } catch (issue) {
      if (tenantScope.current === tenantId && notificationRevision.current === revision) reportError(issue instanceof Error ? issue.message : 'Benachrichtigung konnte nicht aktualisiert werden.');
    } finally {
      if (tenantScope.current === tenantId && notificationRevision.current === revision) setNotificationsBusy(false);
    }
  };

  const openNotification = async (notification: AuditNotification) => {
    if (notification.read_at === null) void updateNotificationRead(notification, true);
    setNotificationsOpen(false);
    setSelectedProperty(String(notification.property_id));
    setView(notification.entity_type === 'document' ? 'documents' : 'finances');
    if (notification.entity_type === 'document') {
      setNotificationDocumentId(notification.entity_id);
    } else {
      setNotificationDocumentId(null);
      try {
        const result = await api<{ transactions: Transaction[] }>(`/transactions?transaction_id=${notification.entity_id}`);
        if (result.transactions[0]) setDetailTransaction(result.transactions[0]);
      } catch (issue) {
        reportError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht geöffnet werden.');
      }
    }
  };

  const saveProperty = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (document.activeElement instanceof HTMLInputElement && formElement.contains(document.activeElement)) {
      flushSync(() => (document.activeElement as HTMLInputElement).blur());
    }
    if (!formElement.reportValidity()) return;
    const form = new FormData(formElement);
    const propertyData = {
      name: form.get('name'), address: form.get('address'), purchase_price: Number(form.get('purchase_price') || 0),
      building_price: Number(form.get('building_price') || 0),
      purchase_date: form.get('purchase_date') || null, living_area: Number(form.get('living_area') || 0) || null,
      inventory_price: Number(form.get('inventory_price') || 0), building_share: Number(form.get('building_share') || 80),
      depreciation_rate: Number(form.get('depreciation_rate') || 2),
    };

    try {
      await api(editingProperty ? `/properties/${editingProperty.id}` : '/properties', editingProperty ? 'PUT' : 'POST', propertyData);
      setShowPropertyForm(false);
      setEditingProperty(null);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Ferienwohnung konnte nicht gespeichert werden.'); }
  };

  const saveTransaction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api(editingTransaction ? `/transactions/${editingTransaction.id}` : '/transactions', editingTransaction ? 'PUT' : 'POST', {
        property_id: Number(form.get('property_id')), kind: transactionKind, category: form.get('category'),
        labels: form.getAll('labels'), amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setShowTransactionForm(false);
      setEditingTransaction(null);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht gespeichert werden.'); }
  };

  const deleteTransaction = async (transaction: Transaction) => {
    if (!window.confirm(`Soll der Eintrag „${transaction.category}“ wirklich gelöscht werden?`)) return;
    try {
      await api(`/transactions/${transaction.id}`, 'DELETE');
      if (detailTransaction?.id === transaction.id) setDetailTransaction(null);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht gelöscht werden.'); }
  };

  const editTransaction = (transaction: Transaction) => {
    setDetailTransaction(null);
    setEditingTransaction(transaction);
    setTransactionKind(transaction.kind);
    setShowTransactionForm(true);
  };

  const exportFinances = async () => {
    try {
      const filters = new URLSearchParams({ month: selectedMonth, year: selectedYear, export: '1' });
      if (selectedProperty !== 'all') filters.set('property_id', selectedProperty);
      if (selectedLabel) filters.set('label', selectedLabel);
      const data = await api<{ transactions: Transaction[] }>(`/transactions?${filters}`);
      await downloadWorkbook(`finanzen-${selectedYear}-${selectedMonth.padStart(2, '0')}.xlsx`, [
        { name: 'Bewegungen', rows: [['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Labels', 'Betrag (EUR)', 'Beschreibung'], ...data.transactions.map((transaction) => [transaction.transaction_date, transaction.property_name, transaction.kind === 'income' ? 'Einnahme' : 'Ausgabe', transaction.category, transaction.labels.join(', '), Number(transaction.amount), transaction.description])] },
        { name: 'Monatsübersicht', rows: [['Monat', 'Art', 'Betrag (EUR)'], ...(dashboard?.monthly ?? []).map((row) => [row.month, row.kind === 'income' ? 'Einnahme' : 'Ausgabe', Number(row.total)])] },
        { name: 'Jahresübersicht', rows: [['Kennzahl', 'Betrag (EUR)'], ['Einnahmen', Number(dashboard?.totals.income_year ?? 0)], ['Ausgaben', Number(dashboard?.totals.expense_year ?? 0)], ['Gewinn', Number(dashboard?.totals.income_year ?? 0) - Number(dashboard?.totals.expense_year ?? 0)], ['Kreditsumme', Number(dashboard?.totals.loan_balance ?? 0)]] },
      ]);
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'XLSX-Export fehlgeschlagen.'); }
  };

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    localStorage.setItem('fewo-theme', next ? 'dark' : 'light');
  };

  const toggleHeaderPin = () => {
    const next = !headerPinned;
    setHeaderPinned(next);
    setHeaderHidden(false);
    localStorage.setItem('fewo-header-pinned', String(next));
  };

  const totals = dashboard?.totals ?? {};
  const monthlySum = Number(totals.income_month ?? 0) - Number(totals.expense_month ?? 0);
  const yearlySum = Number(totals.income_year ?? 0) - Number(totals.expense_year ?? 0);
  const activeProperties = selectedProperty === 'all' ? properties : properties.filter((item) => String(item.id) === selectedProperty);
  const currentYear = new Date().getFullYear();
  const yearOptions = [...Array.from({ length: 7 }, (_, index) => currentYear - 1 + index), Number(selectedYear)];
  const propertyCount = properties.length;
  const greetingName = user.name.split(' ')[0];
  const selectedPeriodLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(Number(selectedYear), Number(selectedMonth) - 1, 1));
  const titles: Record<View, string> = { overview: 'Überblick', properties: 'Ferienwohnungen', finances: 'Finanzen', loans: 'Kredite', bookings: 'Buchung', documents: 'Dokumente', tax: 'Steuern & EÜR', trip: 'Verwaltungsreise', admin: 'Nutzerverwaltung', settings: 'Einstellungen', tenants: 'Mandanten & Mitglieder' };
  const canCreateProperties = canAccessTenantData && currentTenant?.role === 'owner';
  const managementView = ['settings', 'admin', 'tenants', 'trip'].includes(view);
  const editableProperties = properties.filter((property) => property.can_edit);
  const canWriteSelectedProperty = selectedProperty === 'all'
    ? editableProperties.length > 0
    : editableProperties.some((property) => String(property.id) === selectedProperty);
  const triggerBookingAction = (type: 'booking' | 'trip') => {
    setBookingAction({ type, id: ++bookingActionSequence.current });
  };
  const openTrip = (trip: { id: number; trip_date: string; property_id: number }) => {
    setFocusedTrip({ id: trip.id, year: Number(trip.trip_date.slice(0, 4)), propertyId: trip.property_id });
    setTripReturnView(view === 'tax' ? 'tax' : 'bookings');
    setView('trip');
  };
  const closeTrip = () => {
    setFocusedTrip(null);
    if (tripReturnView === 'tax') setTaxTripReturnRevision((revision) => revision + 1);
    setView(tripReturnView);
  };
  const navigateFromHelp = (destination: HelpDestination) => {
    if (destination === 'tax' || destination === 'tax-travel') {
      setTaxPageRequest((current) => ({ page: destination === 'tax-travel' ? 'travel' : 'overview', revision: current.revision + 1 }));
      setView('tax');
    } else {
      setView(destination);
    }
    setHelpQuery('');
    setHelpSearchOpen(false);
  };
  const acknowledgeBookingAction = useCallback(() => setBookingAction(null), []);

  return (
    <div className={`app-shell${darkMode ? ' dark' : ''}${headerPinned ? ' header-pinned' : ''}`}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setView('overview'); }}><img className="brand-logo" src={logo} alt="" /><span>SALZ &amp; KIEFER<small>FEWO MANAGEMENT</small></span></a>
        <div className="workspace-label">DEIN ARBEITSBEREICH</div>
        <nav className="main-nav" aria-label="Hauptnavigation">
          {canAccessTenantData && <>
          <button className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}><Icon name="grid" /> Überblick</button>
          <button className={view === 'finances' ? 'active' : ''} onClick={() => setView('finances')}><Icon name="receipt" /> Einnahmen &amp; Ausgaben</button>
          <button className={view === 'bookings' ? 'active' : ''} onClick={() => setView('bookings')}><Icon name="booking" /> Buchungen</button>
          <button className={view === 'documents' ? 'active' : ''} onClick={() => setView('documents')}><Icon name="document" /> Dokumente</button>
          <button className={view === 'loans' ? 'active' : ''} onClick={() => setView('loans')}><Icon name="bank" /> Kredite</button>
          <button className={view === 'tax' ? 'active' : ''} onClick={() => setView('tax')}><Icon name="tax" /> Steuerübersicht</button>
          </>}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><strong>Alles im grünen Bereich?</strong><p>Deine Zahlen helfen dir, den Überblick zu behalten.</p></div>
        </div>
      </aside>

      <main className="main-content">
        <header className={`topbar${headerHidden ? ' topbar-hidden' : ''}`}>
          <label className="tenant-selector">Mandant<select aria-label="Mandant auswählen" value={selectedTenant ?? ''} onChange={(event) => {
            const id = Number(event.target.value) || null;
            selectTenant(id); tenantScope.current = id; resetWorkspace(); setSelectedTenant(id); setError('');
          }}><option value="" disabled>Mandant mit Datenzugriff wählen</option>{tenants.filter((tenant) => tenant.status === 'active' && tenant.role).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name} ({tenant.role ? tenantRoleLabels[tenant.role] : ''})</option>)}</select></label>
          {selectedTenant !== null && <div className="header-filters">
            <select aria-label="Ferienwohnung filtern" value={selectedProperty} onChange={(event) => setSelectedProperty(event.target.value)}><option value="all">Alle Ferienwohnungen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select>
            <select aria-label="Monat filtern" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Intl.DateTimeFormat('de-DE', { month: 'long' }).format(new Date(2026, index, 1))}</option>)}</select>
            <select aria-label="Jahr filtern" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>{[...new Set(yearOptions)].sort((a, b) => a - b).map((year) => <option key={year}>{year}</option>)}</select>
          </div>}
          <div className="help-search" ref={helpSearchRef}>
            <button ref={helpSearchTriggerRef} type="button" className="icon-button" aria-label="Hilfe und Suche öffnen" aria-expanded={helpSearchOpen} aria-controls="help-search-panel" onClick={() => setHelpSearchOpen((open) => !open)}><Icon name="search" /></button>
            {helpSearchOpen && <div className="help-search-panel" id="help-search-panel">
              <input autoFocus type="search" aria-label="Hilfe und Seiten suchen" placeholder="z. B. Buchung, Fahrt, Rechnung" value={helpQuery} onChange={(event) => setHelpQuery(event.target.value)} />
              {helpQuery.trim() && <div className="help-search-results" role="group" aria-label="Passende Seiten">
                {findHelpPages(helpQuery).length > 0 ? findHelpPages(helpQuery).map((page) => <button key={page.destination} type="button" onClick={() => navigateFromHelp(page.destination)}><strong>{page.label}</strong><small>{page.description}</small></button>) : <p>Keine passende Seite gefunden.</p>}
              </div>}
            </div>}
          </div>
          <div className="topbar-actions"><div className="notification-menu" ref={notificationsRef}><button type="button" className="icon-button notification-trigger" aria-label={`Benachrichtigungen${unreadNotifications ? `, ${unreadNotifications} ungelesen` : ''}`} aria-expanded={notificationsOpen} aria-controls="notifications-panel" onClick={() => setNotificationsOpen((open) => !open)}><Icon name="bell" />{unreadNotifications > 0 && <span className="notification-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>{notificationsOpen && <div className="notifications-panel" id="notifications-panel"><div className="notifications-heading"><strong>Benachrichtigungen</strong><div className="notifications-actions"><button type="button" className="icon-button" title="Alle als gelesen markieren" aria-label="Alle als gelesen markieren" disabled={notificationsBusy || notifications.length === 0} onClick={() => void updateNotifications('read')}><Icon name="checkAll" /></button><button type="button" className="icon-button" title="Alle Benachrichtigungen löschen" aria-label="Alle Benachrichtigungen löschen" disabled={notificationsBusy || notifications.length === 0} onClick={() => void updateNotifications('delete')}><Icon name="trash" /></button></div></div>{notifications.length === 0 ? <p>Keine neuen Änderungen.</p> : notifications.map((notification) => <div key={notification.id} className={`notification-row${notification.read_at === null ? ' unread' : ''}`}><button type="button" className="icon-button notification-read-toggle" title={notification.read_at === null ? 'Als gelesen markieren' : 'Als ungelesen markieren'} aria-label={notification.read_at === null ? 'Als gelesen markieren' : 'Als ungelesen markieren'} disabled={notificationsBusy} onClick={() => void updateNotificationRead(notification, notification.read_at === null)}><Icon name={notification.read_at === null ? 'eyeOff' : 'eye'} /></button><button type="button" className="notification-item" disabled={notificationsBusy} onClick={() => void openNotification(notification)}><span className="notification-copy"><strong>{notification.actor_name}</strong><small>{notification.action === 'created' ? 'hat einen Eintrag angelegt' : notification.action === 'updated' ? 'hat einen Eintrag geändert' : 'hat einen Eintrag gelöscht'} · {notification.property_name}</small><small>{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(`${notification.created_at.replace(' ', 'T')}Z`))}</small></span></button></div>)}</div>}</div><button type="button" className="icon-button header-pin" aria-label="Header fixieren" aria-pressed={headerPinned} title={headerPinned ? 'Header-Fixierung lösen' : 'Header fixieren'} onClick={toggleHeaderPin}><Icon name="pin" /></button><button className="icon-button" aria-label={darkMode ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'} onClick={toggleTheme}><Icon name={darkMode ? 'sun' : 'moon'} /></button><span className="topbar-date">{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(new Date())}</span><div className="account-menu" ref={accountMenuRef}><button ref={accountMenuTriggerRef} className="account-menu-trigger" type="button" aria-label="Konto und Einstellungen öffnen" aria-expanded={accountMenuOpen} aria-controls="account-menu-panel" onClick={() => setAccountMenuOpen((open) => !open)}>{avatarKey ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(avatarKey)}`)} alt="" /> : <span className="avatar avatar-small">{user.name.slice(0, 1).toUpperCase()}</span>}</button>{accountMenuOpen && <nav className="account-menu-panel" id="account-menu-panel" aria-label="Konto"><div className="account-menu-identity"><strong>{user.name}</strong><small>{user.email}</small></div><button type="button" onClick={() => { setView('settings'); setAccountMenuOpen(false); }}><Icon name="settings" /> Einstellungen</button><button type="button" onClick={() => { setView('tenants'); setAccountMenuOpen(false); }}><Icon name="users" /> Mandanten &amp; Mitglieder</button>{user.role === 'admin' && <button type="button" onClick={() => { setView('admin'); setAccountMenuOpen(false); }}><Icon name="users" /> Nutzerverwaltung</button>}<button className="account-menu-logout" type="button" onClick={() => { setAccountMenuOpen(false); void onLogout(); }}><Icon name="logout" /> Abmelden</button></nav>}</div></div>
        </header>

        <div className="page-content" key={selectedTenant ?? 'none'}>
          {error && <div className="alert" role="alert">{error}<button onClick={() => setError('')} aria-label="Meldung schließen">×</button></div>}
          <section className="page-heading">
            <div><span className="eyebrow">{view === 'overview' ? 'DEIN FINANZÜBERBLICK' : view === 'properties' ? 'DEINE OBJEKTE' : view === 'finances' ? 'DEINE BUCHHALTUNG' : view === 'settings' ? 'MEIN KONTO' : view === 'trip' ? 'FAHRT & BELEGE' : 'DEIN ÜBERBLICK'}</span><h1>{view === 'overview' ? <>Moin, {greetingName}<span className="heading-period">.</span></> : titles[view]}</h1><p>{view === 'overview' ? 'Hier ist, was bei deinen Ferienwohnungen gerade passiert.' : view === 'properties' ? 'Alle deine Lieblingsorte auf einen Blick.' : view === 'finances' ? 'Behalte deine Einnahmen und Ausgaben im Blick.' : view === 'settings' ? 'Deine Kontoeinstellungen und Anmeldung.' : view === 'trip' ? 'Hier kannst du diese Verwaltungsreise und ihre Belege bearbeiten.' : 'Alle relevanten Informationen zu deinen Ferienwohnungen.'}</p></div>
            {!managementView && <div className="heading-actions">
              {view === 'finances' && canWriteSelectedProperty && <button className="button button-dark" onClick={() => { setEditingTransaction(null); setTransactionKind('income'); setShowTransactionForm(true); }}><Icon name="plus" /> Eintrag hinzufügen</button>}
              {view === 'bookings' && editableProperties.length > 0 && <>
                <button className="button button-dark booking-heading-action" onClick={() => triggerBookingAction('trip')}>＋ Fahrt erfassen</button>
                <button className="button button-dark booking-heading-action" onClick={() => triggerBookingAction('booking')}>＋ Buchung erfassen</button>
              </>}
            </div>}
          </section>

          {!managementView && propertyCount === 0 && !loading && canCreateProperties && (
            <section className="welcome-card">
              <div className="welcome-copy"><span className="eyebrow">DEIN START</span><h2>Ein guter Überblick<br />beginnt mit einem Zuhause.</h2><p>Lege deine erste Ferienwohnung an und bringe deine Finanzen an einen Ort.</p><button className="button button-dark" onClick={() => setShowPropertyForm(true)}>Erste Ferienwohnung anlegen <Icon name="arrow" /></button></div><div className="welcome-illustration"><div className="sun-disc" /><div className="house-roof" /><div className="house" /><div className="plant plant-one" /><div className="plant plant-two" /></div>
            </section>
          )}
          {!managementView && propertyCount === 0 && !loading && !canCreateProperties && <section className="panel no-access-panel"><h2>Noch keine Ferienwohnung vorhanden</h2><p>Unter Mandanten &amp; Mitglieder kannst du einen Mandanten erstellen oder eine Einladung annehmen. Bestehende Wohnungen werden durch einen Owner angelegt.</p><button className="button button-dark" onClick={() => setView('tenants')}>Mandanten &amp; Mitglieder</button></section>}

          {view === 'overview' && propertyCount > 0 && <>
            <section className="metric-grid" aria-label="Kennzahlen">
              <article className="metric-card"><div className="metric-top"><span>Einnahmen im Monat</span><span className="metric-icon green">↗</span></div><strong>{euro(totals.income_month)}</strong><small>{selectedPeriodLabel}</small></article>
              <article className="metric-card"><div className="metric-top"><span>Ausgaben im Monat</span><span className="metric-icon rose">↘</span></div><strong>{euro(totals.expense_month)}</strong><small>{selectedPeriodLabel} · inkl. Kreditraten {euro(totals.expense_loans_month)} und regelmäßige Ausgaben {euro(totals.expense_recurring_month)}</small></article>
              <article className="metric-card"><div className="metric-top"><span>Summe Monat</span><span className="metric-icon pale">✳</span></div><strong>{euro(monthlySum)}</strong><small>{selectedPeriodLabel} · Einnahmen abzüglich Ausgaben</small></article>
              <article className="metric-card metric-highlight"><div className="metric-top"><span>Summe Jahr</span><span className="metric-icon pale">✳</span></div><strong>{euro(yearlySum)}</strong><small>{selectedYear} · Einnahmen abzüglich Ausgaben</small></article>
            </section>
            <section className="overview-grid">
              <AnalyticsChart propertyId={selectedProperty} dataRevision={dataRevision} />
              <article className="panel property-panel"><div className="panel-heading"><div><span className="eyebrow">DEINE OBJEKTE</span><h2>Ferienwohnungen</h2></div><button className="text-button" onClick={() => setView('properties')}>Alle ansehen <Icon name="arrow" /></button></div>{activeProperties.slice(0, 3).map((property, index) => <div className="property-row" key={property.id}><div className={`property-thumb thumb-${index % 3}`}><span>{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-row-copy"><strong>{property.name}</strong><small>{property.address || 'Adresse hinzufügen'}</small></div><span className={`status-dot${property.active ? '' : ' inactive'}`} title={property.active ? 'Aktiv' : 'Inaktiv'} /></div>)}{activeProperties.length === 0 && <div className="chart-empty">Für diesen Filter sind keine Ferienwohnungen vorhanden.</div>}{canCreateProperties && <button className="add-property-link" onClick={() => setShowPropertyForm(true)}><Icon name="plus" /> Ferienwohnung hinzufügen</button>}</article>
            </section>
            <section className="panel transactions-panel"><div className="panel-heading"><div><span className="eyebrow">DIE LETZTEN BEWEGUNGEN</span><h2>Deine Finanzen</h2></div><button className="text-button" onClick={() => setView('finances')}>Alle Einträge <Icon name="arrow" /></button></div><TransactionTable transactions={transactions.slice(0, 5)} onOpen={setDetailTransaction} /></section>
          </>}

          {view === 'properties' && <section className="property-grid">{properties.map((property, index) => <article className="property-card" key={property.id}><div className={`property-cover thumb-${index % 3}`}><div className="cover-label">DEIN ZUHAUSE</div><span className="cover-initial">{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-card-body"><div className="property-card-title"><h2>{property.name}</h2><span className={`status-pill${property.active ? '' : ' inactive'}`}>{property.active ? 'Aktiv' : 'Inaktiv'}</span></div><p>{property.address || 'Noch keine Adresse hinterlegt'}</p><div className="property-facts"><span><small>Kaufpreis</small><strong>{euro(property.purchase_price)}</strong></span><span><small>Wohnfläche</small><strong>{property.living_area ? `${property.living_area} m²` : '–'}</strong></span></div><div className="property-card-actions"><button className="text-button" onClick={() => { setSelectedProperty(String(property.id)); setView('overview'); }}>Finanzübersicht ansehen <Icon name="arrow" /></button>{property.can_edit && <button className="text-button" onClick={() => { setEditingProperty(property); setShowPropertyForm(true); }}>Bearbeiten</button>}</div></div></article>)}{canCreateProperties && <button className="property-add-card" onClick={() => setShowPropertyForm(true)}><span className="add-circle"><Icon name="plus" /></span><strong>Ferienwohnung hinzufügen</strong><small>Ergänze dein Portfolio</small></button>}</section>}

          {view === 'finances' && <>
            <FinanceDocumentDrop properties={properties} selectedProperty={selectedProperty} onError={reportError} onRefresh={() => { void loadData(); }} />
            <section className="panel label-totals-panel">
              <div className="panel-heading">
                <div><span className="eyebrow">JAHRESSUMMEN NACH LABEL</span><h2>Summen nach Label</h2></div>
              </div>
              <LabelTotalsTable totals={labelTotals.filter((row) => !selectedLabel || row.label === selectedLabel)} />
            </section>
            <section className="panel transactions-panel finance-view">
              <div className="panel-heading">
                <div><span className="eyebrow">ALLE BEWEGUNGEN</span><h2>Finanzübersicht</h2></div>
                <div className="feature-actions finance-actions"><select className="finance-label-filter" aria-label="Label filtern" value={selectedLabel} onChange={(event) => setSelectedLabel(event.target.value)}><option value="">Alle Labels</option>{[...new Set(labelTotals.map((row) => row.label))].sort().map((label) => <option key={label}>{label}</option>)}</select><a className="button button-light" href={apiUrl('/export.csv')}><span>↓</span> CSV</a><button className="button button-dark" onClick={() => void exportFinances()}>XLSX ↓</button></div>
              </div>
              <div className="finance-totals"><span><small>Einnahmen {selectedYear}</small><strong>{euro(totals.income_year)}</strong></span><span><small>Ausgaben {selectedYear}</small><strong>{euro(totals.expense_year)}</strong></span><span><small>Aktuelle Kreditbeträge</small><strong>{euro(totals.loan_balance)}</strong></span></div>
              <TransactionTable transactions={transactions} onOpen={setDetailTransaction} canEdit={(transaction) => editableProperties.some((property) => property.id === transaction.property_id)} onEdit={editTransaction} onDelete={(transaction) => void deleteTransaction(transaction)} />
            </section>
            <RecurringExpenses properties={properties} selectedProperty={selectedProperty} onError={reportError} />
          </>}

          {view === 'tenants' && <TenantPanel tenants={tenants} user={user} onChange={refreshTenants} onError={reportError} />}
          {view === 'admin' && user.role === 'admin' && <AdminPanel userId={user.id} onError={reportError} />}
          {view === 'settings' && <AccountSettings onError={reportError} avatarKey={avatarKey} userName={user.name} onAvatarChange={setAvatarKey} />}
          {view === 'settings' && user.role === 'admin' && <SettingsPanel onError={reportError} />}
          {view === 'trip' && focusedTrip && <TravelPanel focusedOnly focusedTripId={focusedTrip.id} properties={properties} selectedProperty={String(focusedTrip.propertyId)} year={focusedTrip.year} onBack={closeTrip} onError={reportError} onRefresh={() => { void loadData(); }} />}
          {(['loans', 'bookings', 'documents'] as const).includes(view as 'loans' | 'bookings' | 'documents') && <FeatureViews tenantId={selectedTenant} view={view as 'loans' | 'bookings' | 'documents'} properties={properties} selectedProperty={selectedProperty} selectedMonth={selectedMonth} selectedYear={selectedYear} bookingAction={view === 'bookings' ? bookingAction : null} onBookingActionHandled={acknowledgeBookingAction} onPeriodChange={(month, year) => { setSelectedMonth(month); setSelectedYear(year); }} dataRevision={dataRevision} onError={reportError} onRefresh={() => { void loadData(); }} onOpenTrip={openTrip} notificationDocumentId={notificationDocumentId} onNotificationDocumentOpened={acknowledgeNotificationDocument} />}
          {(view === 'tax' || (view === 'trip' && tripReturnView === 'tax')) && <div hidden={view !== 'tax'}><FeatureViews tenantId={selectedTenant} view="tax" properties={properties} selectedProperty={selectedProperty} selectedMonth={selectedMonth} selectedYear={selectedYear} bookingAction={null} onBookingActionHandled={acknowledgeBookingAction} onPeriodChange={(month, year) => { setSelectedMonth(month); setSelectedYear(year); }} dataRevision={dataRevision} taxTripReturnRevision={taxTripReturnRevision} taxPageRequest={taxPageRequest} onError={reportError} onRefresh={() => { void loadData(); }} onOpenTrip={openTrip} notificationDocumentId={null} onNotificationDocumentOpened={acknowledgeNotificationDocument} /></div>}

          <div className="page-footnote"><span>✳</span> Deine Daten sehen nur du und von dir freigegebene Nutzer.</div>
          <footer><LegalLinks /><DeploymentTimestamp /></footer>
        </div>
      </main>

      {showPropertyForm && <Modal title={editingProperty ? 'Ferienwohnung bearbeiten' : 'Ferienwohnung anlegen'} subtitle={editingProperty ? 'Aktualisiere die Objektdaten.' : 'Ein neues Zuhause für deine Zahlen.'} onClose={() => { setShowPropertyForm(false); setEditingProperty(null); }}><form className="modal-form" onSubmit={saveProperty}><label>Name der Ferienwohnung<input name="name" placeholder="z. B. Küstenkiefer" required maxLength={160} defaultValue={editingProperty?.name ?? ''} /></label><label>Adresse<input name="address" placeholder="Straße, PLZ, Ort" maxLength={255} defaultValue={editingProperty?.address ?? ''} /></label><PropertyAllocationFields property={editingProperty} /><label>AfA-Satz pro Jahr (%)<input name="depreciation_rate" type="number" min="0.01" max="100" step="0.01" defaultValue={editingProperty?.depreciation_rate ?? '2'} /></label><button className="button button-dark full-width" type="submit">Ferienwohnung speichern <Icon name="arrow" /></button></form></Modal>}
      {showTransactionForm && <Modal title={editingTransaction ? 'Eintrag bearbeiten' : transactionKind === 'income' ? 'Einnahme erfassen' : 'Ausgabe erfassen'} subtitle={editingTransaction ? 'Passe die Angaben zur Finanzbewegung an.' : 'Trage eine neue Finanzbewegung ein.'} onClose={() => { setShowTransactionForm(false); setEditingTransaction(null); }}><form className="modal-form" onSubmit={saveTransaction}><div className="segmented-control"><button type="button" className={transactionKind === 'income' ? 'selected' : ''} onClick={() => setTransactionKind('income')}>Einnahme</button><button type="button" className={transactionKind === 'expense' ? 'selected' : ''} onClick={() => setTransactionKind('expense')}>Ausgabe</button></div><label>Ferienwohnung<select name="property_id" required defaultValue={editingTransaction?.property_id ?? (selectedProperty === 'all' ? '' : selectedProperty)}><option value="" disabled>Ferienwohnung wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><div className="form-row"><label>Kategorie<select name="category" required defaultValue={editingTransaction?.category}>{editingTransaction && !(transactionKind === 'income' ? incomeCategories : expenseCategories).includes(editingTransaction.category) && <option>{editingTransaction.category}</option>}{(transactionKind === 'income' ? incomeCategories : expenseCategories).map((category) => <option key={category}>{category}</option>)}</select></label><label>Betrag in €<CurrencyInput name="amount" min="0.01" placeholder="0,00" required defaultValue={editingTransaction?.amount} /></label></div><div className="form-row"><label>Datum<input name="transaction_date" type="date" defaultValue={editingTransaction?.transaction_date ?? new Date().toISOString().slice(0, 10)} required /></label><label>Beschreibung<input name="description" maxLength={500} placeholder="Optional" defaultValue={editingTransaction?.description ?? ''} /></label></div><LabelInput initialLabels={editingTransaction?.labels ?? []} suggestions={availableLabels} /><button className="button button-dark full-width" type="submit">{editingTransaction ? 'Änderungen speichern' : 'Eintrag speichern'} <Icon name="arrow" /></button></form></Modal>}
      {detailTransaction && <Modal title="Finanzbewegung" subtitle={detailTransaction.kind === 'income' ? 'Einnahme' : 'Ausgabe'} onClose={() => setDetailTransaction(null)}><dl className="transaction-details"><dt>Ferienwohnung</dt><dd>{detailTransaction.property_name}</dd><dt>Kategorie</dt><dd>{detailTransaction.category}</dd>{detailTransaction.labels.length > 0 && <><dt>Labels</dt><dd>{detailTransaction.labels.map((label) => <span className="label-chip" key={label}>{label}</span>)}</dd></>}<dt>Datum</dt><dd>{new Intl.DateTimeFormat('de-DE').format(new Date(`${detailTransaction.transaction_date}T12:00:00`))}</dd><dt>Betrag</dt><dd>{new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(detailTransaction.amount))}</dd><dt>Beschreibung</dt><dd>{detailTransaction.description || 'Keine Beschreibung'}</dd><dt>Angelegt von</dt><dd><span className="audit-user">{detailTransaction.created_by_avatar_key ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(detailTransaction.created_by_avatar_key)}`)} alt="" /> : <span className="avatar avatar-small">{detailTransaction.created_by_name.slice(0, 1).toUpperCase()}</span>}{detailTransaction.created_by_name}</span></dd><dt>Dokument</dt><dd>{detailTransaction.document_id ? <a className="button button-dark" href={apiUrl(`/documents/${detailTransaction.document_id}/download`)}>Download</a> : 'Kein Dokument hinterlegt'}</dd></dl>{editableProperties.some((property) => property.id === detailTransaction.property_id) && <div className="feature-actions transaction-detail-actions"><button type="button" className="button button-light" onClick={() => editTransaction(detailTransaction)}><Icon name="edit" /> Bearbeiten</button><button type="button" className="button transaction-detail-delete" onClick={() => void deleteTransaction(detailTransaction)}><Icon name="trash" /> Löschen</button></div>}</Modal>}
    </div>
  );
}

function LabelTotalsTable({ totals }: { totals: LabelTotal[] }) {
  if (totals.length === 0) return <p className="label-totals-empty">Noch keine Labels vergeben.</p>;
  const years = [...new Set(totals.map((row) => row.year))].sort((a, b) => a - b);
  const labels = [...new Set(totals.map((row) => row.label))].sort((a, b) => a.localeCompare(b, 'de'));
  return <div className="table-scroll"><table className="label-totals-table"><thead><tr><th>Label</th>{years.map((year) => <th key={year}>{year}</th>)}<th>Summe gesamt</th></tr></thead><tbody>{labels.map((label) => {
    const amounts = new Map(totals.filter((row) => row.label === label).map((row) => [row.year, Number(row.total)]));
    const total = [...amounts.values()].reduce((sum, amount) => sum + amount, 0);
    return <tr key={label}><th scope="row">{label}</th>{years.map((year) => <td key={year}>{euro(amounts.get(year) ?? 0)}</td>)}<td>{euro(total)}</td></tr>;
  })}</tbody></table></div>;
}

function TransactionTable({ transactions, onOpen, canEdit, onEdit, onDelete }: { transactions: Transaction[]; onOpen: (transaction: Transaction) => void; canEdit?: (transaction: Transaction) => boolean; onEdit?: (transaction: Transaction) => void; onDelete?: (transaction: Transaction) => void }) {
  if (transactions.length === 0) return <div className="empty-table"><span className="empty-icon">↗</span><strong>Noch keine Einträge</strong><p>Deine Einnahmen und Ausgaben erscheinen hier.</p></div>;
  const showActions = !!canEdit && !!onEdit && !!onDelete && transactions.some(canEdit);
  return <div className="table-scroll"><table className="transaction-table"><thead><tr><th>Eintrag</th><th className="transaction-property-column">Ferienwohnung</th><th className="transaction-date-column">Datum</th><th className="transaction-amount-column">Betrag</th>{showActions && <th className="transaction-actions-column">Aktionen</th>}</tr></thead><tbody>{transactions.map((transaction, index) => <Fragment key={transaction.id}>
    <tr className={`transaction-row${transaction.description ? ' transaction-has-description' : ''}${index === transactions.length - 1 ? ' transaction-last' : ''}`} onClick={() => onOpen(transaction)}><td><span className={`transaction-kind ${transaction.kind}`}>{transaction.kind === 'income' ? '↗' : '↘'}</span><button type="button" className="transaction-open transaction-category-open" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}><span className="transaction-category-symbol" role="img" aria-label={transaction.category} title={transaction.category}>{transactionCategorySymbols[transaction.category] ?? '•'}</span><span className="transaction-copy"><strong className="transaction-category-label">{transaction.category}</strong>{transaction.description && <small>{transaction.description}</small>}</span></button>{transaction.document_id && <span className="transaction-document" role="img" aria-label="Dokument hinterlegt" title="Dokument hinterlegt"><Icon name="document" /></span>}</td><td className="transaction-property-column" title={transaction.property_name}>{transaction.property_name}</td><td className="transaction-date-column">{new Intl.DateTimeFormat('de-DE').format(new Date(`${transaction.transaction_date}T12:00:00`))}</td><td className={`transaction-amount-column ${transaction.kind === 'income' ? 'amount-income' : 'amount-expense'}`}>{transaction.kind === 'income' ? '+' : '−'}{euro(transaction.amount)}</td>{showActions && <td className="transaction-actions-column"><div className="transaction-actions" onClick={(event) => event.stopPropagation()}>{canEdit(transaction) && <><button type="button" className="icon-button" aria-label="Eintrag bearbeiten" title="Bearbeiten" onClick={() => onEdit(transaction)}><Icon name="edit" /></button><button type="button" className="icon-button transaction-delete" aria-label="Eintrag löschen" title="Löschen" onClick={() => onDelete(transaction)}><Icon name="trash" /></button></>}</div></td>}</tr>
    {transaction.description && <tr className="transaction-description-row" onClick={() => onOpen(transaction)}><td colSpan={3}><button type="button" className="transaction-open transaction-mobile-description" onClick={(event) => { event.stopPropagation(); onOpen(transaction); }}>{transaction.description}</button></td><td />{showActions && <td className="transaction-actions-column" />}</tr>}
  </Fragment>)}</tbody></table></div>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="modal-close" onClick={onClose} aria-label="Schließen">×</button><span className="eyebrow">SALZ &amp; KIEFER</span><h2 id="modal-title">{title}</h2><p className="muted">{subtitle}</p>{children}</section></div>;
}

export default App;
