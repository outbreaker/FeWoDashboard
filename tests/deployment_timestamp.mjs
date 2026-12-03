import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'vite';

const directory = await mkdtemp(resolve('.deployment-test-'));
try {
  const cleanupWorkflow = await readFile(new URL('../.github/workflows/cleanup-pr.yml', import.meta.url), 'utf8');
  assert.match(cleanupWorkflow, /  pull_request:\n    types: \[closed\]/, 'Closed PR cleanup uses the pull_request event');
  assert.doesNotMatch(cleanupWorkflow, /pull_request_target/, 'Cleanup workflow avoids the deprecated pull_request_target event');
  assert.match(cleanupWorkflow, /^    if: github\.event\.pull_request\.head\.repo\.full_name == github\.repository\s*$/m, 'Cleanup runs for closed PRs from this repository regardless of merge status');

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
  const prDeploy = workflow.split('\n  deploy-pr:\n')[1];
  assert.ok(prDeploy, 'PR deploy job exists');
  assert.match(prDeploy, /'APP_STORAGE_PATH' => '\/www\/salzkieferdashboardtest\/storage'/, 'PR previews use the persistent shared DEV storage directory for sessions');
  for (const [name, job, target] of [['Production', prodDeploy, 'FTP_TARGET_DIR'], ['PR fallback', prDeploy, 'PR_TARGET_DIR']]) {
    const mirror = job.match(/mirror --reverse[^;]*/)?.[0];
    assert.match(mirror, /--exclude '\^index\[\.\]html\$'/, `${name} mirror does not publish the entry HTML`);
    const upload = job.indexOf(`-o \\"$${target}/index.html.tmp\\"`);
    const rename = job.indexOf(`mv \\"$${target}/index.html.tmp\\" \\"$${target}/index.html\\"`);
    assert.ok(upload > job.indexOf('mirror --reverse') && rename > upload, `${name} publishes entry HTML by rename after uploading assets`);
    assert.match(job, /set cmd:fail-exit true/, `${name} stops before publishing on transfer errors`);
  }
  assert.match(prDeploy, /python3 \.github\/scripts\/deploy_pr\.py\s+\\\n\s+--root "\$RUNNER_TEMP\/pr-package\/public"\s+\\\n\s+--config "\$RUNNER_TEMP\/fewodashboard-config\.php"\s+\\\n\s+--target "\$PR_TARGET_DIR"/, 'PR deploy invokes the tested incremental uploader with the artifact and private configuration');
  const helperBranch = prDeploy.split('if [[ -f .github/scripts/deploy_pr.py ]]; then')[1]?.split('\n          else\n')[0];
  const fallbackBranch = prDeploy.split('\n          else\n')[1];
  assert.ok(helperBranch && fallbackBranch, 'PR deploy bootstraps safely when trusted main does not contain the helper yet');
  assert.match(helperBranch, /--workers "\$PR_FTPS_WORKERS"/, 'Incremental uploads use the configured bounded connection count');
  assert.match(prDeploy, /PR_FTPS_WORKERS: \$\{\{ vars\.PR_FTPS_WORKERS \|\| '3' \}\}/, 'Repository variable selects workers with default three');
  assert.doesNotMatch(helperBranch, /lftp|mirror --reverse|apt-get/, 'Incremental branch does not install lftp or repeat the legacy mirror');
  assert.match(fallbackBranch, /sudo apt-get install --yes lftp[\s\S]+lftp -u/, 'Only the fallback installs and executes lftp');
  assert.match(fallbackBranch, /Legacy FTPS fallback requires a safe absolute FTP target and PR number[\s\S]*exit 1/, 'Fallback validates interpolated target paths before FTPS commands');
  assert.match(fallbackBranch, /\(cd \\"\$PR_TARGET_DIR\\"\) \|\| mkdir \\"\$PR_TARGET_DIR\\"; put \/dev\/null/, 'Fallback verifies or creates the directory before invalidating the manifest');
  assert.doesNotMatch(fallbackBranch.match(/mirror --reverse[^;]*/)?.[0], /(?:^|\s)(?:--delete(?:-first|-excluded)?|-e)(?:\s|$)/, 'Fallback mirror does not delete remote files');
  for (const setting of ['cmd:fail-exit', 'ftp:ssl-force', 'ftp:ssl-protect-data', 'ssl:verify-certificate']) {
    assert.ok(fallbackBranch.includes(`set ${setting} true`), `Fallback retains ${setting}`);
  }
  assert.ok(fallbackBranch.indexOf('fewodashboard-config.php.tmp') < fallbackBranch.indexOf('index.html.tmp'), 'Fallback configuration precedes final HTML');
  assert.ok(fallbackBranch.indexOf('put /dev/null -o \\"$PR_TARGET_DIR/fewodashboard-config.php.deploy-manifest.json\\"') > 0
    && fallbackBranch.indexOf('put /dev/null') < fallbackBranch.indexOf('mirror --reverse'), 'Fallback invalidates any incremental baseline before application overwrites');
  const deployShell = prDeploy.split('        run: |\n').at(-1).split('\n').map(line => line.slice(10)).join('\n');
  assert.equal(spawnSync('bash', ['-n'], { input: deployShell, encoding: 'utf8' }).status, 0, 'Both deployment branches are valid Bash');
  const fallbackGuard = fallbackBranch.match(/if \[\[ ! "\$PR_NUMBER"[\s\S]*?\n\s*fi/)?.[0];
  assert.ok(fallbackGuard, 'Fallback path validation is available for execution tests');
  for (const [target, number, expectedStatus] of [
    ['/', '139', 0], ['/preview', '139', 0],
    ['.', '139', 1], ['/../outside', '139', 1], ['/preview/./outside', '139', 1],
    ['/preview"\nput /outside', '139', 1], ['/preview\\outside', '139', 1],
    ['/preview', '../other', 1],
  ]) {
    assert.equal(spawnSync('bash', ['-c', fallbackGuard], {
      env: { ...process.env, FTP_TARGET_DIR: target, PR_NUMBER: number },
      encoding: 'utf8',
    }).status, expectedStatus, 'Fallback permits only safe absolute targets and numeric PR identities');
  }
  assert.match(prDeploy, /ref: main/, 'PR deployment helper comes from the trusted branch');
  assert.equal((prDeploy.match(/uses: actions\/checkout@/g) || []).length, 1, 'Secret-bearing job has only the trusted main checkout');
  assert.doesNotMatch(prDeploy, /ref:.*(?:github\.event|pull|head)|pr-package\/.*deploy_pr\.py/, 'PR code is never selected as the secret-bearing deployment helper');
  for (const job of [prDeploy, cleanupWorkflow]) {
    assert.match(job, /group: dev-deploy\n\s+cancel-in-progress: false/, 'DEV deployments and cleanup remain serialized');
  }
  assert.match(prDeploy, /name: Apply shared DEV database migrations/, 'Shared DEV migrations remain before FTPS');
  assert.ok(prDeploy.indexOf('Apply shared DEV database migrations') < prDeploy.indexOf('python3 .github/scripts/deploy_pr.py'));
  assert.ok(prDeploy.indexOf('sed -i') < prDeploy.indexOf('python3 .github/scripts/deploy_pr.py'), 'PR timestamp is stamped before hashing/upload');
  // The Python deployment tests exercise actual operation order and failure paths,
  // including config-before-index, final index rename, and manifest-last publication.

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
