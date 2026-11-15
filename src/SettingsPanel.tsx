import { FormEvent, useEffect, useState } from 'react';
import { api } from './api';

interface SettingsData {
  gemini_model: string;
  gemini_configured: boolean;
  models: Array<{ id: string; name: string }>;
  models_error: string | null;
  registration_enabled: boolean;
}

export default function SettingsPanel({ onError }: { onError: (message: string) => void }) {
  const [data, setData] = useState<SettingsData | null>(null);
  const [model, setModel] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [testing, setTesting] = useState(false);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [registrationSaving, setRegistrationSaving] = useState(false);
  const [registrationMessage, setRegistrationMessage] = useState('');

  useEffect(() => {
    api<SettingsData>('/settings')
      .then((result) => { setData(result); setModel(result.gemini_model); setRegistrationEnabled(result.registration_enabled); })
      .catch((issue: unknown) => onError(issue instanceof Error ? issue.message : 'Einstellungen konnten nicht geladen werden.'));
  }, [onError]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setMessage('');
    try {
      await api('/settings', 'PUT', { gemini_model: model });
      setMessage('Modell gespeichert.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Einstellung konnte nicht gespeichert werden.');
    } finally { setSaving(false); }
  };

  const saveRegistration = async (event: FormEvent) => {
    event.preventDefault();
    setRegistrationSaving(true); setRegistrationMessage('');
    try {
      const result = await api<{ registration_enabled: boolean }>('/settings', 'PUT', { registration_enabled: registrationEnabled });
      setRegistrationEnabled(result.registration_enabled);
      setRegistrationMessage(result.registration_enabled ? 'Neue Registrierungen sind aktiviert.' : 'Neue Registrierungen sind deaktiviert.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Registrierungseinstellung konnte nicht gespeichert werden.');
    } finally { setRegistrationSaving(false); }
  };

  const test = async () => {
    setTesting(true); setMessage('');
    try {
      const result = await api<{ ok: boolean; seconds: number; message: string }>('/settings/test-gemini', 'POST', { gemini_model: model });
      setMessage(`${result.ok ? 'Test erfolgreich' : 'Test fehlgeschlagen'} (${result.seconds} s): ${result.message}`);
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Test fehlgeschlagen.');
    } finally { setTesting(false); }
  };

  if (!data) return <section className="panel"><p className="muted">Lädt …</p></section>;
  const options = data.models.some((item) => item.id === model) ? data.models : [{ id: model, name: `${model} (aktuell)` }, ...data.models];
  return <>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">PLATTFORMVERWALTUNG</span><h2>Registrierung neuer Nutzer</h2></div></div>
      <form className="settings-form" onSubmit={(event) => void saveRegistration(event)}>
        <label className="registration-toggle"><input type="checkbox" checked={registrationEnabled} onChange={(event) => setRegistrationEnabled(event.target.checked)} /> Neue Registrierungen zulassen</label>
        <div className="settings-actions"><button className="button button-dark" disabled={registrationSaving}>{registrationSaving ? 'Speichert …' : 'Speichern'}</button></div>
      </form>
      {registrationMessage && <p className="success-message" role="status">{registrationMessage}</p>}
      <p className="feature-note">Vorhandene Nutzer können sich weiterhin anmelden. Die Admin-Ersteinrichtung bleibt möglich.</p>
    </section>
    <section className="panel feature-card">
    <div className="panel-heading"><div><span className="eyebrow">KI-ERKENNUNG</span><h2>Gemini-Modell für Rechnungen</h2></div></div>
    {!data.gemini_configured && <p className="form-error" role="alert">GEMINI_API_KEY ist auf dem Server nicht gesetzt.</p>}
    {data.models_error && <p className="form-error" role="alert">{data.models_error}</p>}
    <form className="settings-form" onSubmit={(event) => void save(event)}>
      <label>Modell<select value={model} onChange={(event) => setModel(event.target.value)}>{options.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.id})</option>)}</select></label>
      <div className="settings-actions">
        <button type="button" className="button button-light" disabled={testing || model === ''} onClick={() => void test()}>{testing ? 'Testet …' : 'Modell testen'}</button>
        <button className="button button-dark" disabled={saving || model === ''}>{saving ? 'Speichert …' : 'Speichern'}</button>
      </div>
    </form>
    {message && <p className="success-message" role="status">{message}</p>}
    <p className="feature-note">Es werden alle Modelle angezeigt, die für deinen API-Key Inhalte generieren können. Die Auswahl gilt für alle Nutzer.</p>
    </section>
  </>;
}
