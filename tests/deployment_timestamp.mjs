import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'vite';

const directory = await mkdtemp(resolve('.deployment-test-'));
try {
  await build({
    logLevel: 'silent',
    build: {
      ssr: resolve('src/DeploymentTimestamp.tsx'),
      outDir: directory,
      emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: 'timestamp.mjs' } },
    },
  });
  const { default: DeploymentTimestamp } = await import(pathToFileURL(resolve(directory, 'timestamp.mjs')));
  let timestamp = '';
  globalThis.document = {
    querySelector(selector) {
      assert.equal(selector, 'meta[name="deployment-time"]');
      return { content: timestamp };
    },
  };
  const render = () => renderToStaticMarkup(createElement(DeploymentTimestamp));
  assert.match(render(), /Lokale Version/);
  assert.doesNotMatch(render(), /<time/);

  timestamp = '2026-11-01T21:06:46Z';
  const winter = render();
  assert.match(winter, /dateTime="2026-11-01T21:06:46Z"/);
  assert.match(winter, /01\.11\.2026/);
  assert.match(winter, /22:06:46 MEZ/);
  assert.equal(render(), winter);

  timestamp = '2026-07-01T21:06:46Z';
  assert.match(render(), /23:06:46 MESZ/);
  timestamp = 'invalid';
  assert.throws(render, RangeError);
  console.log('Deployment timestamp checks passed.');
} finally {
  delete globalThis.document;
  await rm(directory, { recursive: true, force: true });
}
