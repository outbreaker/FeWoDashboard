import { useEffect, useRef, useState } from 'react';
import { api, apiUrl, ApiError, User } from './api';
import logo from './logo.svg';
import PasswordInput from './PasswordInput';
import { LegalLinks } from './LegalPages';
import DeploymentTimestamp from './DeploymentTimestamp';
import Icon from './Icon';
import GoogleIdentityButton, { GoogleIdentityConfig } from './GoogleIdentityButton';

const oauthReturnViews = ['overview', 'properties', 'finances', 'loans', 'bookings', 'documents', 'tax', 'admin', 'settings', 'tenants'];

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: {
        sitekey: string;
        callback: (token: string) => void;
        'expired-callback': () => void;
        'error-callback': () => void;
      }) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId: string) => void;
    };
  }
}

export default function AuthScreen({ onLogin, resetToken, onResetComplete }: { onLogin: (user: User) => void; resetToken: string; onResetComplete: () => void }) {
  const [register, setRegister] = useState(false);
  const [tenantAction, setTenantAction] = useState('none');
  const [mode, setMode] = useState<'login' | 'forgot' | 'forgot-sent' | 'reset'>(resetToken ? 'reset' : 'login');
  const [error, setError] = useState('');
  const [message, setMessage] = useState(() => {
    const verified = new URLSearchParams(window.location.search).get('email_verified');
    return verified === '1' ? 'Deine E-Mail-Adresse wurde bestätigt. Du kannst dich jetzt anmelden.'
      : verified === '0' ? 'Der Bestätigungslink ist ungültig oder abgelaufen. Bitte fordere einen neuen Link an.' : '';
  });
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
  const [authConfig, setAuthConfig] = useState<{ admin_setup_required: boolean; admin_registration_available: boolean; registration_enabled: boolean; turnstile_site_key: string; google_identity?: GoogleIdentityConfig | null } | null>(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaWidgetId, setCaptchaWidgetId] = useState<string | null>(null);
  const [verificationEmail, setVerificationEmail] = useState('');
  const captchaContainer = useRef<HTMLDivElement>(null);
  const isRegister = register && mode === 'login';
  const showCaptcha = isRegister || mode === 'forgot' || (mode === 'login' && verificationEmail !== '');
  const googleIdentity = authConfig?.google_identity ?? null;
  const loginProviders = googleIdentity ? oauthProviders.filter((provider) => provider.id !== 'google') : oauthProviders;
  const oauthStartUrl = (provider: string, registering = false) => {
    const params = new URLSearchParams();
    const view = new URLSearchParams(window.location.search).get('view');
    if (registering) params.set('intent', 'register');
    if (view && oauthReturnViews.includes(view)) params.set('view', view);
    const query = params.toString();
    return apiUrl(`/oauth/${provider}/start${query ? `?${query}` : ''}`);
  };
  useEffect(() => {
    api<{ admin_setup_required: boolean; admin_registration_available: boolean; registration_enabled: boolean; turnstile_site_key: string; google_identity?: GoogleIdentityConfig | null }>('/auth/config')
      .then(setAuthConfig)
      .catch(() => setAuthConfig(null));
    api<{ providers: Array<{ id: string; name: string }> }>('/oauth/providers')
      .then((result) => setOauthProviders(result.providers))
      .catch(() => setOauthProviders([]));
  }, []);
  useEffect(() => {
    const siteKey = authConfig?.turnstile_site_key;
    if (!showCaptcha || !siteKey || !captchaContainer.current) return;
    let cancelled = false;
    let widgetId: string | null = null;
    let script: HTMLScriptElement | null = null;
    let loadListener: (() => void) | null = null;
    const renderWidget = () => {
      if (cancelled || !window.turnstile || !captchaContainer.current) return;
      widgetId = window.turnstile.render(captchaContainer.current, {
        sitekey: siteKey,
        callback: setCaptchaToken,
        'expired-callback': () => setCaptchaToken(''),
        'error-callback': () => setCaptchaToken(''),
      });
      setCaptchaWidgetId(widgetId);
    };
    if (window.turnstile) {
      renderWidget();
    } else {
      script = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
      if (!script) {
        script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = 'true';
        document.head.append(script);
      }
      loadListener = renderWidget;
      script.addEventListener('load', loadListener);
    }
    return () => {
      cancelled = true;
      if (script && loadListener) script.removeEventListener('load', loadListener);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
      setCaptchaWidgetId(null);
      setCaptchaToken('');
    };
  }, [authConfig?.turnstile_site_key, showCaptcha]);
  const resetCaptcha = () => {
    setCaptchaToken('');
    if (captchaWidgetId && window.turnstile) window.turnstile.reset(captchaWidgetId);
  };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    if ((isRegister || mode === 'forgot') && !captchaToken) {
      setError('Bitte bestätige zuerst die Bot-Prüfung.');
      return;
    }
    if ((isRegister || mode === 'reset') && password !== form.get('password_confirmation')) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const result = await api<{ message: string }>('/password-reset', 'POST', { email, captcha_token: captchaToken });
        setMessage(result.message);
        setMode('forgot-sent');
      } else if (mode === 'reset') {
        const result = await api<{ message: string }>('/password-reset/confirm', 'POST', { token: resetToken, password, password_confirmation: form.get('password_confirmation') });
        setMessage(result.message);
        onResetComplete();
        setMode('login');
        window.history.replaceState({}, '', window.location.pathname);
      } else {
        const result = await api<{ user?: User; message?: string }>(isRegister ? '/register' : '/login', 'POST', {
          ...(isRegister ? { name: form.get('name'), tenant_name: form.get('tenant_name') ?? '', invitation_code: form.get('invitation_code') ?? '' } : {}),
          ...(isRegister && authConfig?.admin_setup_required ? { registration_code: form.get('registration_code') } : {}),
          email: form.get('email'),
          password,
          ...(isRegister ? { password_confirmation: form.get('password_confirmation') } : {}),
          ...(isRegister ? {
            privacy_policy_accepted: privacyAcknowledged,
            usage_notice_accepted: usageNoticeAcknowledged,
            captcha_token: captchaToken,
          } : {}),
        });
        if (isRegister) {
          setMessage(result.message ?? 'Konto erstellt. Bitte bestätige deine E-Mail-Adresse über den zugesendeten Link.');
          setVerificationEmail(String(form.get('email') ?? ''));
          setRegister(false);
          resetCaptcha();
        } else if (result.user) {
          setVerificationEmail('');
          onLogin(result.user);
        }
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Anmeldung fehlgeschlagen.');
      if (isRegister || mode === 'forgot') resetCaptcha();
      if (!isRegister && mode === 'login' && issue instanceof Error
        && (issue as ApiError).status === 403 && issue.message.startsWith('Bitte bestätige zuerst')) {
        setVerificationEmail(email);
      }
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
        if (!captchaToken) {
          setError('Bitte bestätige zuerst die Bot-Prüfung.');
          setBusy(false);
          return;
        }
        await api('/oauth/acknowledgements', 'POST', { privacy_policy_accepted: true, usage_notice_accepted: true, captcha_token: captchaToken });
      } catch (issue) {
        setError(issue instanceof Error ? issue.message : 'Bestätigung konnte nicht gespeichert werden.');
        resetCaptcha();
        setBusy(false);
        return;
      }
      window.location.assign(oauthStartUrl(provider, true));
      return;
    }
    window.location.assign(oauthStartUrl(provider));
  };
  const resendVerification = async () => {
    setError('');
    if (!captchaToken) {
      setError('Bitte bestätige zuerst die Bot-Prüfung.');
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ message: string }>('/email-verification/resend', 'POST', {
        email: verificationEmail,
        captcha_token: captchaToken,
      });
      setMessage(result.message);
      resetCaptcha();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Der Bestätigungslink konnte nicht erneut versendet werden.');
      resetCaptcha();
    } finally {
      setBusy(false);
    }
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
          {mode === 'forgot-sent' ? <>
            <span className="eyebrow">ZUGANG WIEDERHERSTELLEN</span>
            <h2>Prüfe dein E-Mail-Postfach.</h2>
            <p className="success-message" role="status">{message}</p>
            <button className="button button-dark full-width" type="button" onClick={() => { setMode('login'); setMessage(''); setError(''); }}>Zurück zur Anmeldung <Icon name="arrow" /></button>
          </> : <>
          <span className="eyebrow">{isRegister ? 'WILLKOMMEN AN BORD' : mode === 'reset' ? 'NEUES PASSWORT' : mode === 'forgot' ? 'ZUGANG WIEDERHERSTELLEN' : 'SCHÖN, DASS DU DA BIST'}</span>
          <h2>{isRegister ? 'Konto erstellen' : mode === 'reset' ? 'Passwort neu setzen.' : mode === 'forgot' ? 'Passwort vergessen?' : 'Melde dich an.'}</h2>
          <p className="muted">{isRegister ? 'Lege dein persönliches Dashboard an.' : mode === 'reset' ? 'Wähle ein neues, sicheres Passwort.' : mode === 'forgot' ? 'Wir senden dir einen Link, falls ein Konto zu dieser Adresse besteht.' : 'Melde dich an, um dein Dashboard zu öffnen.'}</p>
          {isRegister && <label>Dein Name<input name="name" autoComplete="name" required maxLength={120} /></label>}
          {isRegister && <><label>Mandant<select value={tenantAction} onChange={(event) => setTenantAction(event.target.value)}><option value="none">Später erstellen oder beitreten</option><option value="create">Neuen Mandanten erstellen (Eigentümer)</option><option value="join">Mit Einladungscode beitreten</option></select></label>
            {tenantAction === 'create' && <label>Mandantenname<input name="tenant_name" required maxLength={160} /></label>}
            {tenantAction === 'join' && <label>Einladungscode<input name="invitation_code" required minLength={64} maxLength={64} autoComplete="off" /></label>}</>}
          {isRegister && authConfig?.admin_setup_required && authConfig.admin_registration_available && <label>Admin-Registrierungscode<input name="registration_code" type="password" autoComplete="off" required /></label>}
          {isRegister && authConfig?.admin_setup_required && !authConfig.admin_registration_available && <p className="form-error" role="alert">Die Admin-Ersteinrichtung ist noch nicht konfiguriert. Bitte den Betreiber kontaktieren.</p>}
          {showCaptcha && authConfig?.turnstile_site_key && <div ref={captchaContainer} className="auth-captcha" />}
          {showCaptcha && !authConfig?.turnstile_site_key && <p className="form-error" role="alert">Der Bot-Schutz ist nicht konfiguriert. Bitte den Betreiber kontaktieren.</p>}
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
          {mode === 'login' && verificationEmail && <button className="button button-light full-width" type="button" onClick={() => void resendVerification()} disabled={busy || !captchaToken}>Bestätigungslink erneut senden</button>}
          <button className="button button-dark full-width" type="submit" disabled={busy || ((isRegister || mode === 'forgot') && !captchaToken)}>{busy ? 'Einen Moment …' : isRegister ? 'Konto erstellen' : mode === 'reset' ? 'Passwort speichern' : mode === 'forgot' ? 'Link anfordern' : 'Anmelden'} <Icon name="arrow" /></button>
          {mode === 'login' && !register && (googleIdentity || loginProviders.length > 0) && <div className="oauth-options"><span>ODER SICHER ANMELDEN MIT</span>{googleIdentity && <GoogleIdentityButton config={googleIdentity} />}{loginProviders.map((provider) => <button type="button" className={`button ${provider.id === 'google' ? 'button-google' : 'button-light'}`} key={provider.id} onClick={() => void startOAuth(provider.id)} disabled={busy}>{provider.id === 'google' && <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.91 3.28-4.73 3.28-8.09z" /><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23z" /><path fill="#FBBC05" d="M5.84 14.04a6.6 6.6 0 0 1 0-4.08V7.12H2.15a11 11 0 0 0 0 9.76l3.69-2.84z" /><path fill="#EA4335" d="M12 4.5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.14 14.97 0 12 0A11 11 0 0 0 2.15 7.12l3.69 2.84C6.71 7.36 9.14 4.5 12 4.5z" /></svg>}{provider.id === 'google' ? `Mit ${provider.name} anmelden` : provider.name}</button>)}</div>}
          {isRegister && oauthProviders.some((provider) => provider.id === 'google') && <div className="oauth-options"><span>ODER REGISTRIEREN MIT</span><button type="button" className="button button-google" onClick={() => void startOAuth('google', true)} disabled={busy}>Mit Google registrieren</button></div>}
          {mode === 'login' && !register && <p className="auth-switch"><button type="button" onClick={() => { setMode('forgot'); setMessage(''); setError(''); }}>Passwort vergessen?</button></p>}
          {mode !== 'reset' && (isRegister || authConfig?.registration_enabled !== false) && <p className="auth-switch">{isRegister ? 'Schon registriert?' : 'Noch kein Konto?'} <button type="button" onClick={() => { setRegister(!register); setMode('login'); setError(''); setMessage(''); }}>{isRegister ? 'Jetzt anmelden' : 'Konto erstellen'}</button></p>}
          {(mode === 'forgot' || mode === 'reset') && <p className="auth-switch"><button type="button" onClick={() => { setMode('login'); setMessage(''); setError(''); }}>{mode === 'reset' ? 'Zur Anmeldung' : 'Zurück zur Anmeldung'}</button></p>}
          </>}
        </form>
        <footer>Mit Ruhe verwalten. Mit Klarheit entscheiden.<LegalLinks /><DeploymentTimestamp /></footer>
      </section>
    </main>
  );
}
