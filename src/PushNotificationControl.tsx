import { useEffect, useState } from 'react';
import Icon from './Icon';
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

  if (tenantId === null || (status !== 'enabled' && status !== 'disabled')) return null;
  const enabled = status === 'enabled';
  const label = enabled ? 'Push-Benachrichtigungen ausschalten' : 'Push-Benachrichtigungen aktivieren';
  return <div className="push-notification-control">
    <button className="icon-button" type="button" aria-label="Push-Benachrichtigungen" aria-pressed={enabled} aria-busy={busy} title={`${label}. App-Symbol-Badges hängen von Browser und Launcher ab.`} disabled={busy} onClick={() => void toggle()}>
      <Icon name={enabled ? 'bell' : 'bellOff'} />
    </button>
    {error && <p className="push-notification-status" role="alert">{error}</p>}
  </div>;
}
