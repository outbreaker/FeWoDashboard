import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const htaccess = readFileSync(new URL('../public/.htaccess', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../src/features/DocumentPreview.tsx', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../public/api/document_routes.php', import.meta.url), 'utf8');

// Vorschau: PDF als object, Bilder als img, beides über inline=1; Office ohne Vorschau.
assert.match(preview, /fetch\(apiUrl\(`\/documents\/\$\{documentId\}\/download\?inline=1`\), \{ credentials: 'same-origin' \}\)/);
assert.match(preview, /URL\.createObjectURL\(await response\.blob\(\)\)/);
assert.match(preview, /URL\.revokeObjectURL\(objectUrl\)/);
assert.match(preview, /<object className="document-preview" data=\{url\} type="application\/pdf"/);
assert.match(htaccess, /object-src blob:/);
assert.match(preview, /<img className="document-preview-image" src=\{url\}/);
assert.match(view, /documentId=\{detailDocument\.id\} documentName=\{detailDocument\.original_name\} mimeType=\{detailDocument\.mime_type\}/);
assert.match(preview, /Für dieses Format gibt es keine Vorschau/);
assert.match(view, /className="document-modal"/);
assert.match(styles, /\.document-modal \{ width: min\(860px, 100%\); \}/);
assert.match(styles, /\.document-preview \{[^}]*height: min\(65vh, 720px\)/);

// Vorschau klappt per Button auf und wieder zu, auch in Einnahmen & Ausgaben.
assert.match(preview, /const \[expanded, setExpanded\] = useState\(false\);/);
assert.match(preview, /if \(!expanded \|\| !previewable\) return;/);
assert.match(preview, /className="document-preview-toggle" aria-expanded=\{expanded\}/);
assert.match(preview, /expanded \? 'Dokument ausblenden' : 'Dokument anzeigen'/);
assert.match(workspace, /mimeType=\{detailTransaction\.document_mime_type\}/);

// Backend: inline nur für PDF/JPG/PNG, sonst attachment, immer nosniff.
assert.match(routes, /\$inline = \$queryInt\('inline'\) === 1\s+&& in_array\(\$document\['mime_type'\], \['application\/pdf', 'image\/jpeg', 'image\/png'\], true\);/);
assert.match(routes, /X-Content-Type-Options: nosniff/);
assert.match(routes, /Content-Disposition: ' \. \(\$inline \? 'inline' : 'attachment'\)/);

// Drag-and-Drop im Upload-Formular füllt das Dateifeld und validiert Typ/Größe.
assert.match(view, /onDrop=\{\(event\) => \{ event\.preventDefault\(\); setDragging\(false\); dropFile\(event\.dataTransfer\.files\); \}\}/);
assert.match(view, /files\.length > 1.*Bitte nur eine Datei ablegen/s);
assert.match(htaccess, /X-Frame-Options "DENY"/);
assert.match(htaccess, /frame-ancestors 'none'/);
assert.match(htaccess, /img-src 'self' data: blob:/);
assert.match(htaccess, /frame-src 'self' blob:/);
assert.doesNotMatch(htaccess, /DOC_PREVIEW|SAMEORIGIN/);
assert.match(routes, /Content-Security-Policy: default-src 'none'; sandbox/);
assert.match(view, /const transfer = new DataTransfer\(\);\s+transfer\.items\.add\(file\);\s+fileInputRef\.current\.files = transfer\.files;/);
assert.match(view, /!\/\\\.\(pdf\|jpe\?g\|png\|xlsx\|docx\)\$\/i\.test\(file\.name\)/);
assert.match(view, /file\.size > 10 \* 1024 \* 1024/);
assert.match(view, /document-upload-form\$\{dragging \? ' is-dragging' : ''\}/);
assert.match(view, /document-drop-overlay/);
assert.match(view, /Dokument hier ablegen/);
assert.match(styles, /\.document-drop-overlay \{ position: absolute; inset: -6px;/);

console.log('Document preview and drag-and-drop checks passed.');
