import { FormEvent, useEffect, useState } from 'react';
import { api } from './api';

interface AccountData {
  email: string;
  google_login_email: string;
}

export default function AccountSettings({ onError }: { onError: (message: string) => void }) {
  const [data, setData] = useState<AccountData | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    api<AccountData>('/account/google-email')
      .then((result) => { setData(result); setEmail(result.google_login_email); })
      .catch((issue: unknown) => onError(issue instanceof Error ? issue.message : 'Kontoeinstellungen konnten nicht geladen werden.'));
  }, [onError]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setMessage('');
    try {
      const result = await api<AccountData>('/account/google-email', 'PUT', { google_login_email: email, password });
      setData(result); setEmail(result.google_login_email); setPassword('');
      setMessage(result.google_login_email ? 'Google-Anmeldeadresse gespeichert.' : 'Zusätzliche Google-Anmeldeadresse entfernt.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Google-Anmeldeadresse konnte nicht gespeichert werden.');
    } finally { setSaving(false); }
  };

  return <section className="panel feature-card">
    <div className="panel-heading"><div><span className="eyebrow">MEIN KONTO</span><h2>Google-Anmeldung</h2></div></div>
    {!data ? <p className="muted">Lädt …</p> : <>
      <p className="settings-intro">Deine Hauptadresse <strong>{data.email}</strong> bleibt unverändert. Hinterlege die genaue Adresse, die Google bei der Anmeldung verwendet.</p>
      <form className="settings-form" onSubmit={(event) => void save(event)}>
        <label>Zusätzliche Google-E-Mail-Adresse<input type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /><small>Leer lassen, um die zusätzliche Adresse zu entfernen.</small></label>
        <label>Aktuelles Dashboard-Passwort<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <div className="settings-actions"><button className="button button-dark" disabled={saving}>{saving ? 'Speichert …' : 'Speichern'}</button></div>
      </form>
      {message && <p className="success-message" role="status">{message}</p>}
      <p className="feature-note">Beim Ändern oder Entfernen werden bisherige Google-Verknüpfungen aufgehoben. Danach kannst du dich mit deiner Hauptadresse oder der neuen zusätzlichen Adresse über Google anmelden. Dein Dashboard-Passwort funktioniert weiterhin.</p>
      <p className="feature-note">Ein über Google neu erstelltes Konto hat zunächst kein bekanntes Dashboard-Passwort. Über „Passwort vergessen?“ auf dem Anmeldebildschirm kannst du eines setzen, sofern der Mailversand eingerichtet ist.</p>
    </>}
  </section>;
}
