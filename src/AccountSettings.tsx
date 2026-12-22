import { FormEvent, PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { api, apiUrl, NotificationPreference } from './api';
import PasswordInput from './PasswordInput';

interface AccountData {
  email: string;
  google_login_email: string;
}

const CROP_SIZE = 240;
const OUTPUT_SIZE = 512;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export default function AccountSettings({ onError, avatarKey, userName, onAvatarChange, tenantId, tenantName }: {
  onError: (message: string) => void;
  avatarKey: string | null;
  userName: string;
  onAvatarChange: (avatarKey: string | null) => void;
  tenantId: number | null;
  tenantName: string | null;
}) {
  const [data, setData] = useState<AccountData | null>(null);
  const [cropBitmap, setCropBitmap] = useState<ImageBitmap | null>(null);
  const [cropDimensions, setCropDimensions] = useState<{ width: number; height: number } | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState('');
  const avatarInput = useRef<HTMLInputElement>(null);
  const cropPreview = useRef<HTMLCanvasElement>(null);
  const dragStart = useRef<{ pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const bitmapRequest = useRef(0);
  const cropScale = cropDimensions
    ? Math.max(CROP_SIZE / cropDimensions.width, CROP_SIZE / cropDimensions.height) * cropZoom
    : 1;
  const cropImageWidth = (cropDimensions?.width ?? CROP_SIZE) * cropScale;
  const cropImageHeight = (cropDimensions?.height ?? CROP_SIZE) * cropScale;
  const cropX = clamp(cropOffset.x, CROP_SIZE - cropImageWidth, 0);
  const cropY = clamp(cropOffset.y, CROP_SIZE - cropImageHeight, 0);

  useEffect(() => () => cropBitmap?.close(), [cropBitmap]);

  useEffect(() => {
    const canvas = cropPreview.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !cropBitmap) return;
    context.clearRect(0, 0, CROP_SIZE, CROP_SIZE);
    context.save();
    context.beginPath();
    context.arc(CROP_SIZE / 2, CROP_SIZE / 2, CROP_SIZE / 2, 0, Math.PI * 2);
    context.clip();
    context.drawImage(cropBitmap, cropX, cropY, cropImageWidth, cropImageHeight);
    context.restore();
  }, [cropBitmap, cropImageHeight, cropImageWidth, cropX, cropY]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreference[] | null>(null);
  const [notificationPrefsSaving, setNotificationPrefsSaving] = useState(false);
  const [notificationPrefsMessage, setNotificationPrefsMessage] = useState('');
  const notificationPrefsRequest = useRef(0);

  useEffect(() => {
    const requestId = ++notificationPrefsRequest.current;
    setNotificationPrefs(null);
    setNotificationPrefsMessage('');
    if (tenantId === null) return;
    api<{ preferences: NotificationPreference[] }>('/notifications/preferences')
      .then((result) => { if (notificationPrefsRequest.current === requestId) setNotificationPrefs(result.preferences); })
      .catch((issue: unknown) => { if (notificationPrefsRequest.current === requestId) onError(issue instanceof Error ? issue.message : 'Benachrichtigungseinstellungen konnten nicht geladen werden.'); });
  }, [onError, tenantId]);

  const saveNotificationPref = async (entityType: NotificationPreference['entity_type'], channel: 'push_enabled' | 'email_enabled', value: boolean) => {
    if (!notificationPrefs || notificationPrefsSaving || tenantId === null) return;
    const requestId = ++notificationPrefsRequest.current;
    const previous = notificationPrefs;
    const next = previous.map((pref) => pref.entity_type === entityType ? { ...pref, [channel]: value } : pref);
    setNotificationPrefs(next);
    setNotificationPrefsSaving(true);
    setNotificationPrefsMessage('');
    try {
      const result = await api<{ preferences: NotificationPreference[] }>('/notifications/preferences', 'PUT', { preferences: next });
      if (notificationPrefsRequest.current === requestId) {
        setNotificationPrefs(result.preferences);
        setNotificationPrefsMessage('Benachrichtigungseinstellung gespeichert.');
      }
    } catch (issue) {
      if (notificationPrefsRequest.current === requestId) {
        setNotificationPrefs(previous);
        onError(issue instanceof Error ? issue.message : 'Benachrichtigungseinstellung konnte nicht gespeichert werden.');
      }
    } finally {
      if (notificationPrefsRequest.current === requestId) setNotificationPrefsSaving(false);
    }
  };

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

  const saveAvatar = async () => {
    if (!cropBitmap || !cropDimensions) return;
    setAvatarSaving(true);
    setAvatarMessage('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Das Bild konnte nicht zugeschnitten werden.');
      const sourceSize = CROP_SIZE / cropScale;
      context.drawImage(
        cropBitmap,
        -cropX / cropScale,
        -cropY / cropScale,
        sourceSize,
        sourceSize,
        0,
        0,
        OUTPUT_SIZE,
        OUTPUT_SIZE,
      );
      const croppedBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Das Bild konnte nicht zugeschnitten werden.')), 'image/jpeg', 0.9);
      });
      const form = new FormData();
      form.append('file', new File([croppedBlob], 'profile-image.jpg', { type: 'image/jpeg' }));
      const result = await api<{ avatar_key: string }>('/account/avatar', 'POST', form);
      onAvatarChange(result.avatar_key);
      setCropBitmap(null);
      setCropDimensions(null);
      setCropZoom(1);
      setCropOffset({ x: 0, y: 0 });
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
      setCropBitmap(null);
      setCropDimensions(null);
      setCropZoom(1);
      setCropOffset({ x: 0, y: 0 });
      if (avatarInput.current) avatarInput.current.value = '';
      setAvatarMessage('Profilbild entfernt.');
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Profilbild konnte nicht entfernt werden.');
    } finally { setAvatarSaving(false); }
  };

  const selectAvatar = async (file: File | null, input: HTMLInputElement) => {
    const requestId = ++bitmapRequest.current;
    if (file && file.size > 5 * 1024 * 1024) {
      onError('Das Profilbild darf höchstens 5 MB groß sein.');
      input.value = '';
      return;
    }
    if (file && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onError('Erlaubt sind JPG-, PNG- oder WebP-Bilder.');
      input.value = '';
      return;
    }
    setCropBitmap(null);
    setCropDimensions(null);
    setCropZoom(1);
    setCropOffset({ x: 0, y: 0 });
    setAvatarMessage('');
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      if (requestId !== bitmapRequest.current) {
        bitmap.close();
        return;
      }
      const { width, height } = bitmap;
      if (!width || !height || width > 4096 || height > 4096 || width * height > 16777216) {
        bitmap.close();
        input.value = '';
        onError('Das Bild darf höchstens 4096 × 4096 Pixel groß sein.');
        return;
      }
      const scale = Math.max(CROP_SIZE / width, CROP_SIZE / height);
      setCropDimensions({ width, height });
      setCropOffset({ x: (CROP_SIZE - width * scale) / 2, y: (CROP_SIZE - height * scale) / 2 });
      setCropBitmap(bitmap);
    } catch {
      if (requestId !== bitmapRequest.current) return;
      input.value = '';
      onError('Das ausgewählte Bild konnte nicht geöffnet werden.');
    }
  };

  const beginCropDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!cropDimensions) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offsetX: cropX, offsetY: cropY };
  };

  const moveCrop = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setCropOffset({
      x: clamp(start.offsetX + event.clientX - start.x, CROP_SIZE - cropImageWidth, 0),
      y: clamp(start.offsetY + event.clientY - start.y, CROP_SIZE - cropImageHeight, 0),
    });
  };

  const changeCropZoom = (value: number) => {
    if (!cropDimensions) return;
    const scale = Math.max(CROP_SIZE / cropDimensions.width, CROP_SIZE / cropDimensions.height) * value;
    const sourceCenterX = (CROP_SIZE / 2 - cropX) / cropScale;
    const sourceCenterY = (CROP_SIZE / 2 - cropY) / cropScale;
    setCropZoom(value);
    setCropOffset({
      x: clamp(CROP_SIZE / 2 - sourceCenterX * scale, CROP_SIZE - cropDimensions.width * scale, 0),
      y: clamp(CROP_SIZE / 2 - sourceCenterY * scale, CROP_SIZE - cropDimensions.height * scale, 0),
    });
  };

  return <>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">PROFIL</span><h2>Profilbild</h2></div></div>
      <div className="avatar-settings">
        <div className="avatar-settings-preview">{avatarKey ? <img src={apiUrl(`/account/avatar?v=${encodeURIComponent(avatarKey)}`)} alt="Dein aktuelles Profilbild" /> : <span aria-label="Kein Profilbild gesetzt">{userName.slice(0, 1).toUpperCase()}</span>}</div>
        <div className="avatar-settings-controls">
          <label>Bild auswählen<input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void selectAvatar(event.target.files?.[0] ?? null, event.currentTarget)} /></label>
          {cropBitmap && <>
            <p className="avatar-crop-help">Verschiebe das Bild im Rahmen und passe den Ausschnitt an.</p>
            <div className="avatar-crop-frame" role="img" aria-label="Profilbildausschnitt. Mit den Pfeiltasten verschieben." tabIndex={0}
              onPointerDown={beginCropDrag} onPointerMove={moveCrop}
              onPointerUp={() => { dragStart.current = null; }} onPointerCancel={() => { dragStart.current = null; }}
              onKeyDown={(event) => {
                const step = event.shiftKey ? 20 : 5;
                const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as const;
                const move = moves[event.key as keyof typeof moves];
                if (!move || !cropDimensions) return;
                event.preventDefault();
                setCropOffset({ x: clamp(cropX + move[0], CROP_SIZE - cropImageWidth, 0), y: clamp(cropY + move[1], CROP_SIZE - cropImageHeight, 0) });
              }}>
              <canvas ref={cropPreview} width={CROP_SIZE} height={CROP_SIZE} aria-hidden="true" />
            </div>
            <label className="avatar-crop-zoom">Zoom<input type="range" min="1" max="3" step="0.01" value={cropZoom} onChange={(event) => changeCropZoom(Number(event.target.value))} /></label>
          </>}
          <div className="avatar-settings-actions"><button className="button button-dark" type="button" disabled={!cropBitmap || !cropDimensions || avatarSaving} onClick={() => void saveAvatar()}>{avatarSaving ? 'Speichert …' : 'Zuschnitt speichern'}</button>{avatarKey && <button className="button button-light" type="button" disabled={avatarSaving} onClick={() => void removeAvatar()}>Bild entfernen</button>}</div>
          <small>JPG, PNG oder WebP · maximal 5 MB</small>
        </div>
      </div>
      {avatarMessage && <p className="success-message" role="status">{avatarMessage}</p>}
    </section>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">BENACHRICHTIGUNGEN</span><h2>Wie möchtest du informiert werden?</h2></div></div>
      {tenantId === null ? <p className="muted">Wähle zuerst einen Mandanten aus, für den du die Benachrichtigungen einstellen möchtest.</p> : !notificationPrefs ? <p className="muted">Lädt …</p> : <>
        <p className="settings-intro">Diese Auswahl gilt für dich im Mandanten <strong>{tenantName}</strong>, wenn andere Mitglieder etwas ändern. Eigene Änderungen lösen keine Benachrichtigung an dich aus. Änderungen werden sofort gespeichert.</p>
        <div className="notification-settings">
          {notificationPrefs.map((pref) => {
            const isFinance = pref.entity_type === 'transaction';
            return <fieldset key={pref.entity_type}>
              <legend>{isFinance ? 'Finanzeinträge' : 'Dokumente'}</legend>
              <p>{isFinance ? 'Wenn Einnahmen oder Ausgaben angelegt, geändert oder gelöscht werden.' : 'Wenn Dokumente hochgeladen, geändert oder gelöscht werden.'}</p>
              <label><input type="checkbox" checked={pref.push_enabled} disabled={notificationPrefsSaving} onChange={(event) => void saveNotificationPref(pref.entity_type, 'push_enabled', event.target.checked)} /><span><strong>Push-Benachrichtigung</strong><small>Auf Geräten, auf denen du Push für dieses Dashboard aktiviert hast.</small></span></label>
              <label><input type="checkbox" checked={pref.email_enabled} disabled={notificationPrefsSaving} onChange={(event) => void saveNotificationPref(pref.entity_type, 'email_enabled', event.target.checked)} /><span><strong>E-Mail</strong><small>An deine hinterlegte E-Mail-Adresse.</small></span></label>
            </fieldset>;
          })}
        </div>
        {notificationPrefsMessage && <p className="success-message" role="status">{notificationPrefsMessage}</p>}
      </>}
    </section>
    <section className="panel feature-card">
      <div className="panel-heading"><div><span className="eyebrow">ANMELDUNG</span><h2>Google-Anmeldung</h2></div></div>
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
