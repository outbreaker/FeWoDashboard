import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = (await readFile(new URL('../src/api.ts', import.meta.url), 'utf8'))
  .replace(/const apiBase = .*;/, "const apiBase = '/api';");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const apiModule = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  () => ({
    copyDocumentUpload: async () => ({ form: new FormData(), copied: false }),
    documentUploadFailure: async () => 'Upload failed',
  }),
  apiModule,
  apiModule.exports,
);

const requests = [];
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
globalThis.window = new EventTarget();
let expiredEvents = 0;
window.addEventListener('fewo-session-expired', () => { expiredEvents++; });
globalThis.fetch = async (url, options = {}) => {
  requests.push({ url, options });
  if (url.endsWith('/session')) {
    const csrf = requests.filter((request) => request.url.endsWith('/session')).length === 1
      ? 'old-token' : 'fresh-token';
    return new Response(JSON.stringify({ csrf, user: null }), { status: 200 });
  }
  if (requests.filter((request) => request.url.endsWith('/login')).length === 1) {
    return new Response(JSON.stringify({ error: 'Sitzung abgelaufen. Bitte laden Sie die Seite neu.' }), { status: 403 });
  }
  if (url.endsWith('/tenants')) {
    return new Response(JSON.stringify({ error: 'Bitte melden Sie sich an.' }), { status: 401 });
  }
  return new Response(JSON.stringify({ user: { id: 1 } }), { status: 200 });
};

try {
  await apiModule.exports.initializeSession();
  const result = await apiModule.exports.api('/login', 'POST', { email: 'user@example.test' });
  assert.deepEqual(result, { user: { id: 1 } });
  const loginRequests = requests.filter((request) => request.url.endsWith('/login'));
  assert.equal(loginRequests.length, 2, 'The rejected request is retried once');
  assert.equal(loginRequests[0].options.headers['X-CSRF-Token'], 'old-token');
  assert.equal(loginRequests[1].options.headers['X-CSRF-Token'], 'fresh-token');
  assert.equal(requests.filter((request) => request.url.endsWith('/session')).length, 2);
  await assert.rejects(apiModule.exports.api('/tenants'), /Bitte melden Sie sich an/);
  assert.equal(expiredEvents, 1, 'An expired authenticated session notifies the app shell');
  assert.equal(requests.filter((request) => request.url.endsWith('/tenants')).length, 1, 'Unauthorized API requests are not retried');
} finally {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
}

console.log('Expired CSRF session recovery checks passed.');
