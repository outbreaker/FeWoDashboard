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
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Expired CSRF session recovery checks passed.');
