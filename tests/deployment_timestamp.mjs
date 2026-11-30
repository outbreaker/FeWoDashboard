import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'vite';

const directory = await mkdtemp(resolve('.deployment-test-'));
try {
  const cleanupWorkflow = await readFile(new URL('../.github/workflows/cleanup-pr.yml', import.meta.url), 'utf8');
  assert.match(cleanupWorkflow, /  pull_request:\n    types: \[closed\]/, 'Merged PR cleanup uses the pull_request event');
  assert.doesNotMatch(cleanupWorkflow, /pull_request_target/, 'Cleanup workflow avoids the deprecated pull_request_target event');
  assert.match(cleanupWorkflow, /if: github\.event\.pull_request\.merged == true && github\.event\.pull_request\.head\.repo\.full_name == github\.repository/, 'Cleanup only runs for merged PRs from this repository');

  const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const prodDeploy = workflow.split('\n  deploy:\n')[1]?.split('\n  build-pr:\n')[0];
  assert.ok(prodDeploy, 'Production deploy job exists');
  assert.match(prodDeploy, /'APP_STORAGE_PATH' => application_root\(\) \. '\/storage'/, 'Production storage follows the PHP application root');
  const prodMirror = prodDeploy.match(/mirror --reverse[^;]*/)?.[0];
  assert.ok(prodMirror, 'Production upload uses reverse mirror');
  assert.match(prodMirror, /--exclude-glob storage\/(?:\s|$)/, 'Production mirror excludes storage');
  assert.doesNotMatch(prodMirror, /(?:^|\s)(?:--delete(?:-first|-excluded)?|-e)(?:\s|$)/, 'Production mirror does not delete remote files');
  assert.match(prodDeploy, /\(cd \\"\$FTP_TARGET_DIR\/storage\\"\) \|\| mkdir \\"\$FTP_TARGET_DIR\/storage\\"; put \\"\$RUNNER_TEMP\/\$probe\\"/, 'Production deploy reuses an existing storage directory or creates it before uploading the probe');
  assert.match(prodDeploy, /if \[\[ "\$status" != 403 \]\]; then[\s\S]*?exit 1[\s\S]*?fi/, 'Production deployment requires storage to be inaccessible over HTTP');
  assert.match(prodDeploy, /rm \\"\$FTP_TARGET_DIR\/storage\/\$probe\\"/, 'Only the generated access probe is removed from storage');
  assert.ok(prodDeploy.indexOf('mirror --reverse') < prodDeploy.indexOf('put \\"$RUNNER_TEMP/fewodashboard-config.php\\"'), 'Deploy bootstrap before configuration that calls application_root');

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
