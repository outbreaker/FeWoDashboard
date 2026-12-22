import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const [worker, client, control, api, vite, workflow, workspace, app, helpers, dockerfile, migration, readme, audit, workerScript, transactionRoutes, documentRoutes, queueMigration, accountSettings, styles] = await Promise.all([
  readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/pushNotifications.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/PushNotificationControl.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/index.php', import.meta.url), 'utf8'),
  readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
  readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/push_helpers.php', import.meta.url), 'utf8'),
  readFile(new URL('../Dockerfile', import.meta.url), 'utf8'),
  readFile(new URL('../database/migrations/033_push_subscription_tenants.sql', import.meta.url), 'utf8'),
  readFile(new URL('../README.md', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/audit_helpers.php', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/process_push_queue.php', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/transaction_routes.php', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/document_routes.php', import.meta.url), 'utf8'),
  readFile(new URL('../database/migrations/034_push_notification_queue.sql', import.meta.url), 'utf8'),
  readFile(new URL('../src/AccountSettings.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(worker, /addEventListener\('push'/);
assert.match(worker, /setAppBadge\(count\)/);
assert.match(worker, /showNotification\(title/);
assert.match(worker, /addEventListener\('notificationclick'/);
assert.match(worker, /openWindow\(targetUrl\.href\)/);
assert.match(worker, /payload\.tenantId/);
assert.match(worker, /data: \{ count, tenantId, eventId \}/);
assert.match(worker, /targetUrl\.searchParams\.set\('tenant_id'/);
assert.match(client, /register\(`\$\{import\.meta\.env\.BASE_URL\}push-sw\.js`/);
assert.match(client, /scope: import\.meta\.env\.BASE_URL/);
assert.match(client, /Notification\.requestPermission\(\)/);
assert.match(client, /userVisibleOnly: true/);
assert.match(control, /Push-Benachrichtigungen aktivieren/);
assert.match(control, /Launcher/);
assert.match(control, /if \(tenantId === null \|\| \(status !== 'enabled' && status !== 'disabled'\)\) return null/);
assert.match(control, /className="icon-button"/);
assert.match(control, /aria-label="Push-Benachrichtigungen"/);
assert.match(control, /aria-pressed=\{enabled\}/);
assert.match(control, /aria-busy=\{busy\}/);
assert.match(control, /disabled=\{busy\}/);
assert.match(control, /enabled \? 'bell' : 'bellOff'/);
assert.match(control, /role="alert"/);
assert.doesNotMatch(control, /className="button"|<small/);
assert.match(workspace, /className="notifications-actions"><PushNotificationControl key=\{selectedTenant\} tenantId=\{selectedTenant\} \/><button[^>]+title="Alle als gelesen markieren"/);
assert.equal(workspace.match(/<PushNotificationControl\b/g)?.length, 1);
assert.match(api, /if \(\$path === '\/push\/config' && \$method === 'GET'\)/);
assert.match(api, /if \(\$path === '\/push\/subscription' && \$method === 'POST'\)/);
assert.match(api, /if \(\$path === '\/push\/subscription' && \$method === 'DELETE'\)/);
assert.match(api, /DELETE FROM push_subscriptions WHERE user_id = \?/);
assert.match(api, /DELETE FROM push_subscriptions WHERE user_id = \? AND endpoint_hash = \?/);
assert.match(vite, /publicDir: 'static'/);
assert.match(workflow, /VAPID_PRIVATE_KEY/);
assert.match(workspace, /syncPushSubscriptionTenant\(selectedTenant\)/);
assert.match(workspace, /notificationsTenant !== selectedTenant/);
// Copilot-Review #222: Gefilterte Anfrage braucht einen Fehlerpfad, sonst
// bleibt der Ladezustand bei einem API-Fehler endlos stehen. Fehler nur
// für den aktuellen Filter/Mandanten übernehmen (Race-Schutz), Retry möglich.
assert.match(workspace, /\.catch\(\(issue\) => \{ if \(active && tenantScope\.current === tenantId\) setFilteredNotificationsError\(\{ type,/, 'filtered request error is tracked for current tenant/filter only');
assert.match(workspace, /filteredNotificationsLoading = notificationFilter !== 'all' && filteredNotifications\?\.type !== notificationFilter && filteredNotificationsError\?\.type !== notificationFilter/, 'error ends the loading state');
assert.match(workspace, /setFilteredNotificationsError\(null\); setFilteredNotificationsRetry/, 'retry clears the error and refetches');
assert.match(workspace, /Erneut versuchen/, 'retry offered in the panel');
assert.match(workspace, /setNotificationFilter\('all'\); setFilteredNotifications\(null\); setFilteredNotificationsError\(null\)/, 'tenant switch clears the filtered error');
assert.match(workspace, /clearTenantPushNotifications\(selectedTenant/);
// Kanal-Einstellungen gehören in die Benutzereinstellungen, nicht als
// unverständliche Checkboxen in den Filter der Glocke.
assert.doesNotMatch(workspace, /Kanäle|notification-prefs|toggleNotificationPrefs/, 'no channel settings in the notification panel');
assert.match(workspace, /<AccountSettings[^>]+tenantId=\{canAccessTenantData \? selectedTenant : null\}/, 'settings receive the selected tenant');
assert.match(accountSettings, /Wie möchtest du informiert werden\?/, 'channel settings live in account settings');
assert.match(accountSettings, /Push-Benachrichtigung/, 'push option is labelled in full');
assert.match(accountSettings, /An deine hinterlegte E-Mail-Adresse/, 'email option explains its target');
assert.match(accountSettings, /Eigene Änderungen lösen keine Benachrichtigung an dich aus/, 'own changes are explained');
assert.match(accountSettings, /api<\{ preferences: NotificationPreference\[\] \}>\('\/notifications\/preferences', 'PUT'/, 'settings save through the preferences API');
assert.match(styles, /\.notification-settings input\[type='checkbox'\] \{ width: 18px; height: 18px;/, 'checkboxes keep a normal size');
assert.doesNotMatch(workspace, /if \(document\.visibilityState !== 'visible'\) return/);
assert.match(app, /disablePushNotifications\(\)/);
assert.match(app, /currentPushSubscriptionEndpoint\(\)/);
assert.match(app, /api\('\/logout', 'POST', \{ push_endpoint: pushEndpoint \}\)/);
assert.match(client, /scope: import\.meta\.env\.BASE_URL/);
assert.match(client, /await navigator\.serviceWorker\.ready/);
assert.match(client, /return await navigator\.serviceWorker\.ready/);
assert.match(helpers, /push_p256_public_key_is_valid/);
assert.match(helpers, /LIMIT 40/);
assert.match(helpers, /s\.tenant_id = \?/);
assert.match(helpers, /new \\GuzzleHttp\\Client/);
assert.match(helpers, /\\Http\\Adapter\\Guzzle7\\Client::createWithConfig/);
assert.match(helpers, /\$httpClient, null, null, \$asyncClient/);
assert.match(helpers, /function claim_push_notifications/);
assert.match(helpers, /function finish_push_notification/);
assert.match(helpers, /q\.lock_token = \?/);
assert.match(helpers, /\$subscriptions = pending_push_subscriptions\(\$db, \$tenantId, \$actorUserId, \$eventId\)/);
assert.match(helpers, /elseif \(!\$report->isSuccess\(\)\) \{\s*\$failed = true;\s*\} else \{\s*record_push_delivery\(\$db, \$eventId, \$subscriptionIds\[\$report->getEndpoint\(\)\]\)/);
assert.match(audit, /enqueue_push_notification\(\$db, \$eventId\)/);
assert.match(workerScript, /PHP_SAPI !== 'cli'/);
assert.match(workerScript, /process_push_notification_queue\(\$db\)/);
assert.match(helpers, /fastcgi_finish_request\(\)/);
assert.match(helpers, /process_push_notification_queue\(\$db, 1, \$eventId\)/);
assert.match(transactionRoutes, /schedule_push_notification_delivery\(\$db, \$pushEventId\)/);
assert.match(documentRoutes, /schedule_push_notification_delivery\(\$db, \$pushEventId\)/);
assert.doesNotMatch(transactionRoutes, /send_tenant_push_notifications/);
assert.doesNotMatch(documentRoutes, /send_tenant_push_notifications/);
assert.match(queueMigration, /REFERENCES audit_events\(id\) ON DELETE CASCADE/);
assert.match(queueMigration, /push_notification_queue_ready_idx/);
assert.match(api, /DELETE FROM push_subscriptions WHERE user_id = \?/);
assert.match(readme, /public\/api\/process_push_queue\.php/);
assert.match(dockerfile, /composer install/);
assert.match(dockerfile, /libonig5/);
assert.match(migration, /tenant_id/);
assert.match(readme, /an den aktuell ausgewählten Mandanten gebunden/);

function workerHarness() {
  const handlers = new Map();
  const shown = [];
  const badges = [];
  const context = {
    URL,
    self: {
      addEventListener: (type, handler) => {
        assert.ok(!handlers.has(type), `Only one ${type} handler may be registered`);
        handlers.set(type, handler);
      },
      navigator: {
        setAppBadge: async (count) => { badges.push(count); },
        clearAppBadge: async () => { badges.push(0); },
      },
      registration: {
        scope: 'https://example.test/app/',
        showNotification: async (title, options) => { shown.push({ title, ...options }); },
      },
    },
  };
  vm.runInNewContext(worker, context);
  return {
    shown,
    badges,
    async push(payload) {
      let completed;
      handlers.get('push')({
        data: { json: () => payload },
        waitUntil: (promise) => { completed = promise; },
      });
      await completed;
    },
  };
}
const runtime = workerHarness();
const payload = { title: 'Same title', body: 'Same body', tenantId: 11, eventId: 42, count: 1 };
await runtime.push(payload);
await runtime.push({ ...payload, count: 2 });
assert.equal(runtime.shown.length, 2, 'Every push must show a notification to honor userVisibleOnly');
assert.equal(runtime.shown[0].badge, 'https://example.test/app/push-badge-tree-v2.png', 'Badge URL must resolve within the registration scope');
assert.equal(runtime.shown[0].icon, 'https://example.test/app/android-chrome-192x192.png', 'Notification icon must remain separate from the badge');
assert.equal(runtime.shown[0].tag, 'fewodashboard-tenant-11-event-42');
assert.equal(runtime.shown[1].tag, runtime.shown[0].tag, 'Repeated audit deliveries replace the same visible notification');
assert.equal(runtime.shown[1].renotify, false, 'Replacement must not request another alert');
assert.deepEqual(runtime.badges, [1, 2], 'Repeated deliveries must still update the badge');
await runtime.push({ ...payload, eventId: 43 });
await runtime.push({ ...payload, tenantId: 12 });
assert.equal(new Set(runtime.shown.map(({ tag }) => tag)).size, 3, 'Identical text must not merge distinct events or tenants');
assert.equal(runtime.shown[2].body, runtime.shown[0].body);
for (const malformed of [
  { ...payload, eventId: null }, { ...payload, eventId: -1 }, { ...payload, eventId: '42' },
  { ...payload, tenantId: null }, { ...payload, tenantId: -1 }, null, 'invalid',
]) {
  await runtime.push(malformed);
  assert.equal(runtime.shown.at(-1).tag, undefined, 'Missing or invalid identity must not collapse unrelated notifications');
}
const separateDevice = workerHarness();
await separateDevice.push(payload);
assert.equal(separateDevice.shown.length, 1, 'Another registration/device must independently display the event');

console.log('Web Push and service worker wiring checks passed.');
