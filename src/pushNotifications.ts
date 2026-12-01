import { api, ApiError } from './api';

type PushConfig = { enabled: boolean; public_key: string | null };

export function pushSupported(): boolean {
  return window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}push-sw.js`, {
    scope: import.meta.env.BASE_URL,
  });
  return await navigator.serviceWorker.ready;
}

function applicationServerKey(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + padding);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function saveSubscription(
  registration: ServiceWorkerRegistration,
  subscription: PushSubscription,
  publicKey: string,
): Promise<void> {
  try {
    await api('/push/subscription', 'POST', subscription.toJSON());
  } catch (issue) {
    if (!(issue instanceof Error) || (issue as ApiError).status !== 409) throw issue;
    await subscription.unsubscribe();
    const replacement = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(publicKey),
    });
    await api('/push/subscription', 'POST', replacement.toJSON());
  }
}

export async function currentPushStatus(tenantId: number | null): Promise<'unsupported' | 'unavailable' | 'enabled' | 'disabled'> {
  if (!pushSupported()) return 'unsupported';
  if (tenantId === null) return 'disabled';
  const config = await api<PushConfig>('/push/config');
  if (!config.enabled || !config.public_key) return 'unavailable';
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return 'disabled';
  await saveSubscription(registration, subscription, config.public_key);
  return 'enabled';
}

export async function enablePushNotifications(tenantId: number | null): Promise<void> {
  if (!pushSupported()) throw new Error('Push-Benachrichtigungen werden von diesem Browser nicht unterstützt.');
  if (tenantId === null) throw new Error('Bitte zuerst einen Mandanten auswählen.');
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
  await saveSubscription(registration, subscription, config.public_key);
}

export async function disablePushNotifications(): Promise<void> {
  if (!pushSupported()) return;
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await api('/push/subscription', 'DELETE', { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export async function currentPushSubscriptionEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null;
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}

export async function clearTenantPushNotifications(tenantId: number, isCurrent: () => boolean): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const scopeUrl = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  const registration = await navigator.serviceWorker.getRegistration(scopeUrl);
  if (!isCurrent() || !registration || typeof registration.getNotifications !== 'function') return;
  const notifications = await registration.getNotifications();
  if (!isCurrent()) return;
  for (const notification of notifications) {
    const data = notification.data as { tenantId?: unknown } | null;
    if (data?.tenantId === tenantId) notification.close();
  }
}

export async function syncPushSubscriptionTenant(tenantId: number | null): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const registration = await registerPushServiceWorker();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  if (tenantId === null) {
    await api('/push/subscription', 'DELETE', { endpoint: subscription.endpoint });
    return;
  }
  const config = await api<PushConfig>('/push/config');
  if (config.enabled && config.public_key) {
    await saveSubscription(registration, subscription, config.public_key);
  }
}
