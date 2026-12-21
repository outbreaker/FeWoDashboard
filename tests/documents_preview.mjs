import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../public/api/document_routes.php', import.meta.url), 'utf8');

// Vorschau: PDF im iframe, Bilder als img, beides über inline=1; Office ohne Vorschau.
assert.match(view, /mime_type === 'application\/pdf'.*<iframe className="document-preview" src=\{apiUrl\(`\/documents\/\$\{detailDocument\.id\}\/download\?inline=1`\)\}/s);
assert.match(view, /image\/jpeg.*image\/png.*<img className="document-preview-image" src=\{apiUrl\(`\/documents\/\$\{detailDocument\.id\}\/download\?inline=1`\)\}/s);
assert.match(view, /Für dieses Format gibt es keine Vorschau/);
assert.match(view, /className="document-modal"/);
assert.match(styles, /\.document-modal \{ width: min\(860px, 100%\); \}/);
assert.match(styles, /\.document-preview \{[^}]*height: min\(65vh, 720px\)/);

// Backend: inline nur für PDF/JPG/PNG, sonst attachment, immer nosniff.
assert.match(routes, /\$inline = \$queryInt\('inline'\) === 1\s+&& in_array\(\$document\['mime_type'\], \['application\/pdf', 'image\/jpeg', 'image\/png'\], true\);/);
assert.match(routes, /X-Content-Type-Options: nosniff/);
assert.match(routes, /Content-Disposition: ' \. \(\$inline \? 'inline' : 'attachment'\)/);

// Drag-and-Drop im Upload-Formular füllt das Dateifeld und validiert Typ/Größe.
assert.match(view, /onDrop=\{\(event\) => \{ event\.preventDefault\(\); setDragging\(false\); dropFile\(event\.dataTransfer\.files\); \}\}/);
assert.match(view, /files\.length > 1.*Bitte nur eine Datei ablegen/s);
const htaccess = readFileSync(new URL('../public/.htaccess', import.meta.url), 'utf8');
assert.match(htaccess, /SetEnvIfExpr "%\{REQUEST_URI\} =~ m#api\/documents\/\[0-9\]\+\/download\$# && %\{QUERY_STRING\} =~ \/\(\^\|&\)inline=1\(&\|\$\)\/" DOC_PREVIEW=1/);
assert.match(htaccess, /X-Frame-Options "DENY" env=!DOC_PREVIEW/);
assert.match(htaccess, /X-Frame-Options "SAMEORIGIN" env=DOC_PREVIEW/);
assert.match(htaccess, /frame-ancestors 'none'.*env=!DOC_PREVIEW/);
assert.match(routes, /Content-Security-Policy: default-src 'none'; sandbox/);
assert.match(view, /const transfer = new DataTransfer\(\);\s+transfer\.items\.add\(file\);\s+fileInputRef\.current\.files = transfer\.files;/);
assert.match(view, /!\/\\\.\(pdf\|jpe\?g\|png\|xlsx\|docx\)\$\/i\.test\(file\.name\)/);
assert.match(view, /file\.size > 10 \* 1024 \* 1024/);
assert.match(view, /document-upload-form\$\{dragging \? ' is-dragging' : ''\}/);
assert.match(styles, /\.document-upload-form\.is-dragging \{ outline: 2px dashed/);

console.log('Document preview and drag-and-drop checks passed.');
