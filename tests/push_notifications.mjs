import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [worker, client, control, api, vite, workflow] = await Promise.all([
  readFile(new URL('../static/push-sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/pushNotifications.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/PushNotificationControl.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../public/api/index.php', import.meta.url), 'utf8'),
  readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
  readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
]);

assert.match(worker, /addEventListener\('push'/);
assert.match(worker, /setAppBadge\(count\)/);
assert.match(worker, /showNotification\(title/);
assert.match(worker, /addEventListener\('notificationclick'/);
assert.match(worker, /openWindow\(self\.registration\.scope\)/);
assert.match(client, /register\(`\$\{import\.meta\.env\.BASE_URL\}push-sw\.js`/);
assert.match(client, /scope: import\.meta\.env\.BASE_URL/);
assert.match(client, /Notification\.requestPermission\(\)/);
assert.match(client, /userVisibleOnly: true/);
assert.match(control, /Push-Benachrichtigungen aktivieren/);
assert.match(api, /if \(\$path === '\/push\/config' && \$method === 'GET'\)/);
assert.match(api, /if \(\$path === '\/push\/subscription' && \$method === 'POST'\)/);
assert.match(api, /if \(\$path === '\/push\/subscription' && \$method === 'DELETE'\)/);
assert.match(vite, /publicDir: 'static'/);
assert.match(workflow, /VAPID_PRIVATE_KEY/);

console.log('Web Push and service worker wiring checks passed.');
