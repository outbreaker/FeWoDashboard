import { api } from './api';

type PushConfig = { enabled: boolean; public_key: string | null };

export function pushSupported(): boolean {
  return window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register(`${import.meta.env.BASE_URL}push-sw.js`, {
    scope: import.meta.env.BASE_URL,
  });
}

function applicationServerKey(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + padding);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function currentPushStatus(): Promise<'unsupported' | 'unavailable' | 'enabled' | 'disabled'> {
  if (!pushSupported()) return 'unsupported';
  const config = await api<PushConfig>('/push/config');
  if (!config.enabled || !config.public_key) return 'unavailable';
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return 'disabled';
  await api('/push/subscription', 'POST', subscription.toJSON());
  return 'enabled';
}

export async function enablePushNotifications(): Promise<void> {
  if (!pushSupported()) throw new Error('Push-Benachrichtigungen werden von diesem Browser nicht unterstützt.');
  const config = await api<PushConfig>('/push/config');
  if (!config.enabled || !config.public_key) {
    throw new Error('Push-Benachrichtigungen sind auf diesem Server nicht konfiguriert.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Bitte erlaube Benachrichtigungen in den Browser-Einstellungen.');
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription()
    ?? await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(config.public_key),
    });
  await api('/push/subscription', 'POST', subscription.toJSON());
}

export async function disablePushNotifications(): Promise<void> {
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await api('/push/subscription', 'DELETE', { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}
