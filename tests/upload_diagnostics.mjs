import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { documentUploadFailure } from '../src/uploadDiagnostics.js';

const readable = { size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
const failure = await documentUploadFailure(readable, new TypeError('secret URL and file name'), 12, true);
assert.match(failure, /keine Serverantwort/);
assert.match(failure, /Anfragefehler TypeError; Dauer 12 ms; Verbindung online; Datei vollständig lesbar/);
assert.doesNotMatch(failure, /secret URL and file name/);

const unreadable = { size: 3, arrayBuffer: async () => { throw new DOMException('private path', 'NotReadableError'); } };
const readFailure = await documentUploadFailure(unreadable, new Error('private information'), 1, false);
assert.match(readFailure, /Anfragefehler unbekannt; Dauer 1 ms; Verbindung offline; Datei nicht lesbar \(NotReadableError\)/);
assert.doesNotMatch(readFailure, /private/);
assert.match(await documentUploadFailure({ size: 3, arrayBuffer: async () => new ArrayBuffer(1) }, null, 0, undefined), /Datei unvollständig gelesen/);
assert.match(await documentUploadFailure({ size: 10 * 1024 * 1024 + 1, arrayBuffer: () => { throw new Error('must not read'); } }, null, 0, undefined), /Datei nicht geprüft/);
assert.match(await documentUploadFailure(null, null, 0, undefined), /Verbindung unbekannt; Datei nicht geprüft/);

const api = await readFile(new URL('../src/api.ts', import.meta.url), 'utf8');
assert.match(api, /path === '\/documents' && method === 'POST' && isFormData/);
assert.match(api, /throw new Error\('Server nicht erreichbar oder Zeitüberschreitung\. Bitte erneut versuchen\.'\)/);
assert.match(api, /if \(!response\.ok\)/);
console.log('Document upload diagnostics checks passed.');
