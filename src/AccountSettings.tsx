import { FormEvent, useEffect, useRef, useState } from 'react';
import { api, apiUrl } from './api';
import PasswordInput from './PasswordInput';

interface AccountData {
  email: string;
  google_login_email: string;
}

export default function AccountSettings({ onError, avatarKey, userName, onAvatarChange }: {
  onError: (message: string) => void;
  avatarKey: string | null;
  userName: string;
  onAvatarChange: (avatarKey: string | null) => void;
}) {
  const [data, setData] = useState<AccountData | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState('');
  const avatarInput = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');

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

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordMessage('');
    if (newPassword !== passwordConfirmation) {
      setPasswordMessage('Die neuen Passwörter stimmen nicht überein.');
      return;
    }
    setPasswordSaving(true);
    try {
      await api('/account/password', 'PUT', {
        current_password: currentPassword,
        password: newPassword,
        password_confirmation: passwordConfirmation,
      });
      setCurrentPassword('');
      setNewPassword('');
      setPasswordConfirmation('');
      setPasswordMessage('Dein Passwort wurde geändert.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Passwort konnte nicht geändert werden.');
    } finally { setPasswordSaving(false); }
  };

  const saveAvatar = async (event: FormEvent) => {
    event.preventDefault();
    if (!avatarFile) return;
    setAvatarSaving(true);
    setAvatarMessage('');
    try {
      const form = new FormData();
      form.append('file', avatarFile);
      const result = await api<{ avatar_key: string }>('/account/avatar', 'POST', form);
      onAvatarChange(result.avatar_key);
      setAvatarFile(null);
      if (avatarInput.current) avatarInput.current.value = '';
      setAvatarMessage('Profilbild gespeichert.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Profilbild konnte nicht gespeichert werden.');
    } finally { setAvatarSaving(false); }
  };

  const removeAvatar = async () => {
    setAvatarSaving(true);
    setAvatarMessage('');
    try {
      await api<{ avatar_key: null }>('/account/avatar', 'DELETE');
      onAvatarChange(null);
      setAvatarFile(null);
      if (avatarInput.current) avatarInput.current.value = '';
      setAvatarMessage('Profilbild entfernt.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Profilbild konnte nicht entfernt werden.');
    } finally { setAvatarSaving(false); }
  };

  return <>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">MEIN KONTO</span><h2>Profilbild</h2></div></div>
      <form className="avatar-settings" onSubmit={(event) => void saveAvatar(event)}>
        <div className="avatar-settings-preview">{avatarKey ? <img src={apiUrl(`/account/avatar?v=${encodeURIComponent(avatarKey)}`)} alt="Dein aktuelles Profilbild" /> : <span aria-label="Kein Profilbild gesetzt">{userName.slice(0, 1).toUpperCase()}</span>}</div>
        <div className="avatar-settings-controls">
          <label>Bild auswählen<input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            if (file && file.size > 5 * 1024 * 1024) {
              setAvatarFile(null);
              setAvatarMessage('');
              onError('Das Profilbild darf höchstens 5 MB groß sein.');
              event.target.value = '';
              return;
            }
            if (file && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
              setAvatarFile(null);
              setAvatarMessage('');
              onError('Erlaubt sind JPG-, PNG- oder WebP-Bilder.');
              event.target.value = '';
              return;
            }
            setAvatarFile(file);
            setAvatarMessage('');
          }} /></label>
          <div className="avatar-settings-actions"><button className="button button-dark" disabled={!avatarFile || avatarSaving}>{avatarSaving ? 'Speichert …' : 'Bild speichern'}</button>{avatarKey && <button className="button button-light" type="button" disabled={avatarSaving} onClick={() => void removeAvatar()}>Bild entfernen</button>}</div>
          <small>JPG, PNG oder WebP · maximal 5 MB</small>
        </div>
      </form>
      {avatarMessage && <p className="success-message" role="status">{avatarMessage}</p>}
    </section>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">MEIN KONTO</span><h2>Google-Anmeldung</h2></div></div>
      {!data ? <p className="muted">Lädt …</p> : <>
        <p className="settings-intro">Deine Hauptadresse <strong>{data.email}</strong> bleibt unverändert. Hinterlege die genaue Adresse, die Google bei der Anmeldung verwendet.</p>
        <form className="settings-form" onSubmit={(event) => void save(event)}>
          <label>Zusätzliche Google-E-Mail-Adresse<input type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /><small>Leer lassen, um die zusätzliche Adresse zu entfernen.</small></label>
          <label>Aktuelles Dashboard-Passwort<PasswordInput autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <div className="settings-actions"><button className="button button-dark" disabled={saving}>{saving ? 'Speichert …' : 'Speichern'}</button></div>
        </form>
        {message && <p className="success-message" role="status">{message}</p>}
        <p className="feature-note">Beim Ändern oder Entfernen werden bisherige Google-Verknüpfungen aufgehoben. Danach kannst du dich mit deiner Hauptadresse oder der neuen zusätzlichen Adresse über Google anmelden. Dein Dashboard-Passwort funktioniert weiterhin.</p>
        <p className="feature-note">Ein über Google neu erstelltes Konto hat zunächst kein bekanntes Dashboard-Passwort. Über „Passwort vergessen?“ auf dem Anmeldebildschirm kannst du eines setzen, sofern der Mailversand eingerichtet ist.</p>
      </>}
    </section>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">SICHERHEIT</span><h2>Dashboard-Passwort ändern</h2></div></div>
      <form className="settings-form" onSubmit={(event) => void changePassword(event)}>
        <label>Aktuelles Passwort<PasswordInput autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
        <label>Neues Passwort<PasswordInput autoComplete="new-password" minLength={12} maxLength={200} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><small>Mindestens 12 Zeichen</small></label>
        <label>Neues Passwort bestätigen<PasswordInput autoComplete="new-password" minLength={12} maxLength={200} required value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} /></label>
        <div className="settings-actions"><button className="button button-dark" disabled={passwordSaving}>{passwordSaving ? 'Speichert …' : 'Passwort ändern'}</button></div>
      </form>
      {passwordMessage && <p className={passwordMessage.startsWith('Die neuen') ? 'form-error' : 'success-message'} role={passwordMessage.startsWith('Die neuen') ? 'alert' : 'status'}>{passwordMessage}</p>}
    </section>
  </>;
}
