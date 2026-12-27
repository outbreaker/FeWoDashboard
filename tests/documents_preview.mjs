import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const htaccess = readFileSync(new URL('../public/.htaccess', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../src/features/DocumentPreview.tsx', import.meta.url), 'utf8');
const pdfPreview = readFileSync(new URL('../src/features/PdfPreview.tsx', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const workspace = readFileSync(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../public/api/document_routes.php', import.meta.url), 'utf8');

// Vorschau: PDF per PDF.js auf Canvas (Android Chrome hat keinen Inline-
// PDF-Viewer, Issue #231), Bilder als img, beides über inline=1; Office
// ohne Vorschau. PDF.js wird erst bei aufgeklappter Vorschau nachgeladen.
assert.match(preview, /fetch\(apiUrl\(`\/documents\/\$\{documentId\}\/download\?inline=1`\), \{ credentials: 'same-origin', signal: controller\.signal \}\)/);
assert.match(preview, /URL\.createObjectURL\(blob\)/);
assert.match(preview, /URL\.revokeObjectURL\(objectUrl\)/);
assert.doesNotMatch(preview, /<object/);
assert.match(preview, /import\('\.\/PdfPreview'\)/);
assert.doesNotMatch(preview, /from 'pdfjs-dist'/);
assert.ok(packageJson.dependencies['pdfjs-dist'], 'pdfjs-dist dependency missing');
assert.match(pdfPreview, /from 'pdfjs-dist'/);
assert.match(pdfPreview, /pdfjs-dist\/build\/pdf\.worker\.min\.mjs\?url/);
assert.match(pdfPreview, /GlobalWorkerOptions\.workerSrc = workerUrl/);
assert.match(pdfPreview, /getDocument\(\{/);
assert.doesNotMatch(pdfPreview, /enableScripting: true/);
assert.match(pdfPreview, /useWasm: false/);
assert.match(pdfPreview, /canvas\.getContext\('2d'\)/);
assert.match(pdfPreview, /page\.render\(\{ canvas, canvasContext, viewport \}\)/);
assert.match(pdfPreview, /previous\.replaceWith\(canvas\)/);
assert.doesNotMatch(pdfPreview, /Free the previous canvases before rendering/);
assert.match(pdfPreview, /const MAX_PAGES = 20;/);
assert.match(pdfPreview, /const MAX_CANVAS_PIXELS = 10_000_000;/);
assert.match(pdfPreview, /budgetWidth/);
assert.equal(packageJson.engines.node, '>=22.13.0');
assert.match(pdfPreview, /ersten \{progress\.shown\} von \{progress\.total\} Seiten/);
assert.match(pdfPreview, /renderTask\?\.cancel\(\)/);
assert.match(pdfPreview, /loadingTask\.destroy\(\)/);
assert.match(pdfPreview, /aria-label=\{`Vorschau: \$\{documentName\}`\}/);
assert.match(pdfPreview, /PDF-Vorschau vergrößern/);
assert.match(preview, /Erneut versuchen/);
assert.match(preview, /setRetryCount\(retryCount \+ 1\)/);
assert.match(preview, />Öffnen<\/a>/);
assert.match(preview, />Herunterladen<\/a>/);
assert.match(preview, /role="alert"/);
assert.match(htaccess, /worker-src 'self';/);
assert.match(htaccess, /object-src blob:/);
assert.match(preview, /<img className="document-preview-image" src=\{url\}/);
assert.match(view, /documentId=\{detailDocument\.id\} documentName=\{detailDocument\.original_name\} mimeType=\{detailDocument\.mime_type\}/);
assert.match(preview, /Für dieses Format gibt es keine Vorschau/);
assert.match(view, /className="document-modal"/);
assert.match(styles, /\.document-modal \{ width: min\(860px, 100%\); \}/);
assert.match(styles, /\.document-preview \{[^}]*height: min\(65vh, 720px\)[^}]*overflow: auto/);
assert.match(styles, /\.document-preview-page \{[^}]*width: 100%/);
assert.match(styles, /\.document-preview:focus-visible \{ outline:/);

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
