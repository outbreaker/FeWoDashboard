import { useEffect, useRef, useState } from 'react';
import { api, currentSessionGeneration, initializeSession, selectTenant, User } from './api';
import logo from './logo.svg';
import AuthScreen from './AuthScreen';
import Workspace from './Workspace';
import { LegalLinks } from './LegalPages';
import { currentPushSubscriptionEndpoint, disablePushNotifications } from './pushNotifications';

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const sessionRecoveryInProgress = useRef(false);
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('reset') ?? '');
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
    const generation = currentSessionGeneration();
    initializeSession()
      .then((currentUser) => {
        if (generation === currentSessionGeneration()) setUser(currentUser);
      })
      .catch(() => {
        if (generation === currentSessionGeneration()) setError('Verbindung zur Anwendung nicht möglich.');
      })
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    const handleSessionExpired = (event: Event) => {
      const generation = (event as CustomEvent<number>).detail;
      if (!user || generation !== currentSessionGeneration() || sessionRecoveryInProgress.current) return;
      sessionRecoveryInProgress.current = true;
      void initializeSession().then((currentUser) => {
        if (generation !== currentSessionGeneration()) return;
        if (currentUser === null) {
          selectTenant(null);
          setUser(null);
        } else {
          setUser(currentUser);
        }
      }).catch(() => {
        if (generation === currentSessionGeneration()) setError('Verbindung zur Anwendung nicht möglich.');
      }).finally(() => {
        sessionRecoveryInProgress.current = false;
      });
    };
    window.addEventListener('fewo-session-expired', handleSessionExpired);
    return () => window.removeEventListener('fewo-session-expired', handleSessionExpired);
  }, [user]);
  const handleLogin = (nextUser: User) => {
    setError('');
    setUser(nextUser);
  };
  const logout = async () => {
    let pushEndpoint: string | null = null;
    try { pushEndpoint = await currentPushSubscriptionEndpoint(); } catch { /* Continue logout if push state cannot be read. */ }
    try { await disablePushNotifications(); } catch { /* The logout request performs server-side cleanup. */ }
    try { await api('/logout', 'POST', { push_endpoint: pushEndpoint }); selectTenant(null); setUser(null); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Abmeldung fehlgeschlagen.'); }
  };
  if (!ready) return <div className="loading-screen"><img className="brand-logo" src={logo} alt="" /></div>;
  if (!user) return <>{error && <p className="form-error" role="alert">{error}</p>}<AuthScreen onLogin={handleLogin} resetToken={resetToken} onResetComplete={() => setResetToken('')} /></>;
  if (user.account_status !== 'active') return <main className="account-pending"><h1>Konto nicht freigegeben</h1><p>Bitte den Plattformadministrator kontaktieren.</p>{error && <p role="alert">{error}</p>}<button className="button button-dark" onClick={() => void logout()}>Abmelden</button><LegalLinks /></main>;
  return <Workspace key={user.id} user={user} onLogout={logout} invitationCode={inviteCode} />;
}

export default App;
