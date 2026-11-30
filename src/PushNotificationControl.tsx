import { useEffect, useState } from 'react';
import { currentPushStatus, disablePushNotifications, enablePushNotifications } from './pushNotifications';

export default function PushNotificationControl({ tenantId }: { tenantId: number | null }) {
  const [status, setStatus] = useState<'loading' | 'unsupported' | 'unavailable' | 'enabled' | 'disabled'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (tenantId === null) {
      setStatus('disabled');
      return () => { active = false; };
    }
    currentPushStatus(tenantId)
      .then((nextStatus) => { if (active) setStatus(nextStatus); })
      .catch(() => { if (active) setStatus('unavailable'); });
    return () => { active = false; };
  }, [tenantId]);

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (status === 'enabled') {
        await disablePushNotifications();
        setStatus('disabled');
      } else {
        await enablePushNotifications(tenantId);
        setStatus('enabled');
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Push-Einstellungen konnten nicht geändert werden.');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'unsupported') return <p className="push-notification-status">Push wird von diesem Browser nicht unterstützt.</p>;
  if (status === 'unavailable') return <p className="push-notification-status">Push-Benachrichtigungen sind derzeit nicht verfügbar.</p>;
  if (tenantId === null) return <p className="push-notification-status">Bitte zuerst einen Mandanten auswählen, um Push-Benachrichtigungen zu verwalten.</p>;
  return <div className="push-notification-control">
    <button className="button" type="button" disabled={busy || status === 'loading'} onClick={() => void toggle()}>
      {status === 'loading' ? 'Push-Status wird geladen …' : status === 'enabled' ? 'Push-Benachrichtigungen ausschalten' : 'Push-Benachrichtigungen aktivieren'}
    </button>
    <small className="push-notification-status">App-Symbol-Badges hängen von Browser und Launcher ab; Android zeigt eventuell nur einen Punkt statt einer Zahl.</small>
    {error && <p className="push-notification-status" role="alert">{error}</p>}
  </div>;
}
