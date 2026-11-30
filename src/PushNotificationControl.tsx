import { useEffect, useState } from 'react';
import { currentPushStatus, disablePushNotifications, enablePushNotifications } from './pushNotifications';

export default function PushNotificationControl() {
  const [status, setStatus] = useState<'loading' | 'unsupported' | 'unavailable' | 'enabled' | 'disabled'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    currentPushStatus()
      .then((nextStatus) => { if (active) setStatus(nextStatus); })
      .catch(() => { if (active) setStatus('unavailable'); });
    return () => { active = false; };
  }, []);

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (status === 'enabled') {
        await disablePushNotifications();
        setStatus('disabled');
      } else {
        await enablePushNotifications();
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
  return <div className="push-notification-control">
    <button className="button" type="button" disabled={busy || status === 'loading'} onClick={() => void toggle()}>
      {status === 'loading' ? 'Push-Status wird geladen …' : status === 'enabled' ? 'Push-Benachrichtigungen ausschalten' : 'Push-Benachrichtigungen aktivieren'}
    </button>
    {error && <p className="push-notification-status" role="alert">{error}</p>}
  </div>;
}
