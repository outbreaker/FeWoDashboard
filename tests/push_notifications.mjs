import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [worker, client, control, api, vite, workflow, workspace, app, helpers, dockerfile, migration, readme, audit, workerScript, transactionRoutes, documentRoutes, queueMigration] = await Promise.all([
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
]);

assert.match(worker, /addEventListener\('push'/);
assert.match(worker, /setAppBadge\(count\)/);
assert.match(worker, /showNotification\(title/);
assert.match(worker, /addEventListener\('notificationclick'/);
assert.match(worker, /openWindow\(targetUrl\.href\)/);
assert.match(worker, /payload\.tenantId/);
assert.match(worker, /data: \{ count, tenantId, eventId: payload\.eventId/);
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
assert.match(workspace, /clearTenantPushNotifications\(selectedTenant/);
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

console.log('Web Push and service worker wiring checks passed.');
