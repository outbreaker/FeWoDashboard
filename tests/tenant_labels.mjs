import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [panel, app] = await Promise.all([
  readFile(new URL('../src/TenantPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
]);

assert.match(panel, /tenant\.status === 'active' && \(tenant\.role === 'owner' \|\| tenant\.role === 'user'\) && <button[\s\S]*?>Labels verwalten/);
assert.match(panel, /const labelTenant = tenants\.find\(\(tenant\) => tenant\.id === labelTenantId && tenant\.status === 'active' && \(tenant\.role === 'owner' \|\| tenant\.role === 'user'\)\)/);
assert.match(panel, /<TenantLabels key=\{labelTenant\.id\}/);
assert.match(panel, /className="modal-backdrop" onMouseDown=\{\(event\) => \{ if \(event\.target === event\.currentTarget\) onClose\(\); \}\}[\s\S]*?className="modal tenant-label-modal" role="dialog" aria-modal="true" aria-labelledby="tenant-label-title"/);
assert.match(panel, /<h2 id="tenant-label-title">Labels – \{tenant\.name\}<\/h2>/);
assert.match(panel, /api<\{ labels: string\[\] \}>\(`\/tenants\/\$\{tenant\.id\}\/labels`\)/);
assert.match(panel, /api\(`\/tenants\/\$\{tenant\.id\}\/labels`, 'DELETE', \{ label \}\)/);
assert.match(panel, /window\.confirm\(`Label „\$\{label\}“ aus allen Buchungen dieses Mandanten entfernen\? Die Buchungen selbst werden nicht gelöscht\.`\)/);
assert.match(panel, /if \(active\) setLabels\(result\.labels\)/);
assert.match(panel, /return \(\) => \{ active = false; \}/);
assert.match(panel, /if \(mounted\.current\) setLabels/);
assert.match(panel, /disabled=\{deleting\}/);
assert.match(panel, /role="alert"/);
assert.match(panel, /Labels erneut laden/);
assert.match(app, /if \(tenantScope\.current !== tenantId\) return;\s*setSelectedLabel\(\(current\) => current === label \? '' : current\);\s*setLabelRefresh/);
assert.match(app, /useEffect\(\(\) => \{ void loadData\(\); \}, \[loadData, labelRefresh\]\)/);

console.log('Tenant label management contract and workspace refresh checks passed.');
