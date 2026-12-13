import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [panel, app, styles] = await Promise.all([
  readFile(new URL('../src/TenantPanel.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(panel, /\(tenant\.role === 'owner' \|\| isAdmin\) && <button type="button" className="icon-button" title="Mandant verwalten" aria-label=\{`Mandant \$\{tenant\.name\} verwalten`\} onClick=\{\(\) => openTenantManagement\(tenant\.id\)\}><svg[^>]*aria-hidden="true"/);
assert.match(panel, /tenant\.status === 'active' && \(tenant\.role === 'owner' \|\| tenant\.role === 'user'\) && <button type="button" className="button button-light" title="Labels verwalten \(umbenennen und löschen\)" aria-label=\{`Labels für \$\{tenant\.name\} verwalten`\} onClick=\{\(\) => setLabelTenantId\(tenant\.id\)\}><svg[^>]*aria-hidden="true"/);
assert.match(styles, /\.tenant-table-actions \{ display: flex; gap: 6px; \}/);
assert.match(styles, /\.tenant-table-actions \.icon-button \{ flex: 0 0 36px; width: 36px; height: 36px; \}/);
assert.match(panel, /const labelTenant = tenants\.find\(\(tenant\) => tenant\.id === labelTenantId && tenant\.status === 'active' && \(tenant\.role === 'owner' \|\| tenant\.role === 'user'\)\)/);
assert.match(panel, /<TenantLabels key=\{labelTenant\.id\}/);
assert.match(panel, /className="modal-backdrop" onMouseDown=\{\(event\) => \{ if \(event\.target === event\.currentTarget\) onClose\(\); \}\}[\s\S]*?className="modal tenant-label-modal" role="dialog" aria-modal="true" aria-labelledby="tenant-label-title"/);
assert.match(panel, /<h2 id="tenant-label-title">Labels – \{tenant\.name\}<\/h2>/);
assert.match(panel, /api<\{ labels: string\[\] \}>\(`\/tenants\/\$\{tenant\.id\}\/labels`\)/);
assert.match(panel, /api\(`\/tenants\/\$\{tenant\.id\}\/labels`, 'DELETE', \{ label \}\)/);
assert.match(panel, /api<\{ labels: string\[\] \}>\(`\/tenants\/\$\{tenant\.id\}\/labels`, 'PUT', \{ label, new_label: newLabel \}\)/);
assert.match(panel, /title="Label löschen" aria-label=\{`Label \$\{label\} löschen`\}[\s\S]*?<svg[^>]*aria-hidden="true"><path d="M4 7h16/);
assert.match(panel, /title="Label umbenennen" aria-label=\{`Label \$\{label\} umbenennen`\}[\s\S]*?<svg[^>]*aria-hidden="true"><path d="m16 4 4 4/);
assert.match(styles, /\.tenant-label-actions \{ display: flex; justify-content: flex-end; gap: 5px; \}/);
assert.match(styles, /\.tenant-label-modal table \{ table-layout: fixed; \}/);
assert.match(styles, /\.tenant-label-modal td:first-child \{ display: table-cell; white-space: normal; overflow-wrap: anywhere; \}/);
assert.match(styles, /\.tenant-label-modal th:last-child, \.tenant-label-modal td:last-child \{ width: 89px; \}/);
assert.match(styles, /\.tenant-label-rename \.icon-button \{ flex: 0 0 32px; \}/);
assert.match(styles, /@media \(max-width: 600px\) \{[\s\S]*?\.tenant-label-rename \{ flex-wrap: wrap; \}[\s\S]*?\.tenant-label-rename input \{ flex: 1 0 100%; \}/);
assert.match(panel, /window\.confirm\(`Label „\$\{label\}“ aus allen Buchungen dieses Mandanten entfernen\? Die Buchungen selbst werden nicht gelöscht\.`\)/);
assert.match(panel, /if \(active\) setLabels\(result\.labels\)/);
assert.match(panel, /return \(\) => \{ active = false; \}/);
assert.match(panel, /if \(mounted\.current\) setLabels/);
assert.match(panel, /disabled=\{deleting \|\| renaming\}/);
assert.match(panel, /role="alert"/);
assert.match(panel, /Labels erneut laden/);
assert.match(app, /if \(tenantScope\.current !== tenantId\) return;\s*setSelectedLabel\(\(current\) => current === label \? \(newLabel \?\? ''\) : current\);\s*setLabelRefresh/);
assert.match(app, /useEffect\(\(\) => \{ void loadData\(\); \}, \[loadData, labelRefresh\]\)/);

console.log('Tenant label management contract and workspace refresh checks passed.');
