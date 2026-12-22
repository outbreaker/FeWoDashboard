import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [views, styles, app, api, accountSettings] = await Promise.all([
  readFile(new URL('../src/features/DocumentsView.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/api.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/AccountSettings.tsx', import.meta.url), 'utf8'),
]);

assert.match(views, /Dokument hochladen &amp; analysieren/);
assert.match(views, /capture="environment"/);
assert.ok(views.includes('if (/\\.(jpe?g|png)$/i.test(file.name)) setCropFile(file);'));
assert.ok(views.includes('else void processFile(file);'));
assert.match(views, /cropFile && <DocumentCropDialog/);
assert.match(views, /onDrop=\{\(event\) => \{ event\.preventDefault\(\); setDragging\(false\); selectFile\(event\.dataTransfer\.files\[0\]\); \}\}/);
assert.match(views, /createImageBitmap\(file\)/);
assert.match(views, /onPointerDown=\{beginSelection\} onPointerMove=\{moveSelection\} onPointerUp=\{endSelection\}/);
assert.match(views, /output\.toBlob\(/);
assert.ok(views.includes("'Zuschneiden & analysieren'"));
assert.ok(!views.includes("'Zuschneiden &amp; analysieren'"));
assert.match(views, /api<\{ id: number \}>\('\/documents', 'POST', upload\)/);
assert.match(views, /setBusyPhase\('analyzing'\)/);
assert.match(views, /finance-analysis-backdrop" role="status" aria-live="polite"/);
assert.match(views, /busyPhase === 'analyzing' \? 'Beleg wird analysiert'/);
assert.match(styles, /\.finance-document-upload \{[^}]*min-height: 52px/);
assert.match(styles, /\.finance-analysis-spinner \{[^}]*animation: finance-analysis-spin/);
assert.match(views, /document\.transaction_category/);
assert.match(views, /document\.transaction_amount/);
assert.match(views, /import LabelInput from '\.\.\/LabelInput'/);
assert.match(views, /<LabelInput initialLabels=\{\[\]\} suggestions=\{availableLabels\} \/>/);
assert.match(views, /labels: form\.getAll\('labels'\)/);
assert.match(api, /document_id: number \| null/);
assert.match(api, /created_by_name: string/);
assert.match(api, /actor_avatar_key: string \| null/);
assert.match(app, /onOpen=\{setDetailTransaction\}/);
assert.match(app, /<FinanceDocumentDrop properties=\{properties\} selectedProperty=\{normalizedSelectedProperty\} availableLabels=\{availableLabels\}/);
assert.match(app, /<dt>Angelegt von<\/dt><dd><span className="audit-user">/);
assert.match(app, /api<\{ notifications: AuditNotification\[\] \}>\('\/notifications'\)/);
assert.match(app, /\/notifications\/\$\{id\}\/read/);
assert.match(app, /read \? 'POST' : 'DELETE'/);
assert.match(app, /title=\{notification\.read_at === null \? 'Als gelesen markieren' : 'Als ungelesen markieren'\} aria-label=\{notification\.read_at === null \? 'Als gelesen markieren' : 'Als ungelesen markieren'\}/);
assert.match(app, /className="icon-button notification-read-toggle"[\s\S]*?<Icon name=\{notification\.read_at === null \? 'eyeOff' : 'eye'\} \/><\/button><button type="button" className="notification-item"[^>]*onClick=\{\(\) => void openNotification\(notification\)\}/);
assert.match(styles, /\.notification-row \{[^}]*min-width: 0;/);
assert.match(styles, /\.notification-item \{[^}]*min-width: 0;/);
assert.match(app, /title="Alle als gelesen markieren" aria-label="Alle als gelesen markieren"/);
assert.match(app, /title="Alle Benachrichtigungen löschen" aria-label="Alle Benachrichtigungen löschen"/);
assert.match(app, /updateNotifications\('read'\)/);
assert.match(app, /updateNotifications\('delete'\)/);
assert.match(app, /\/notifications\/read-all/);
assert.match(app, /setAppBadge\?\.\(unreadNotifications\)/);
assert.match(app, /document\.addEventListener\('visibilitychange', refreshWhenVisible\)/);
assert.match(app, /document\.addEventListener\('visibilitychange', updateAppBadge\)/);
assert.match(app, /setView\(notification\.entity_type === 'document' \? 'documents' : 'finances'\)/);
const transactionTable = await readFile(new URL('../src/TransactionTable.tsx', import.meta.url), 'utf8');
assert.match(transactionTable, /aria-label="Dokument hinterlegt"/);
assert.match(app, /detailTransaction\.document_id \? <a className="button button-dark" href=\{apiUrl\(`\/documents\/\$\{detailTransaction\.document_id\}\/download`\)\}>Herunterladen<\/a>/);
assert.match(styles, /\.button-dark \{[^}]*background: #50694c; color: #fffdf8;/);
assert.match(app, /Kein Dokument hinterlegt/);
assert.match(app, /onClick=\{\(\) => editTransaction\(detailTransaction\)\}/);
assert.match(app, /onClick=\{\(\) => void deleteTransaction\(detailTransaction\)\}/);
assert.match(app, /detailTransaction\?\.id === transaction\.id\) setDetailTransaction\(null\)/);
assert.match(transactionTable, /event\.stopPropagation\(\)/);
assert.match(views, /className="document-open" onClick=\{\(\) => setDetailDocument\(document\)\}/);
assert.match(views, /className="document-open" onClick=\{\(\) => setDetailDocument\(document\)\}>[\s\S]*?<span className="document-icon">[\s\S]*?<span className="document-copy"><strong>\{document\.original_name\}<\/strong><small>[\s\S]*?<\/small>[\s\S]*?<\/button>\s*\{canRead\(document\)/);
assert.match(styles, /\.document-open \{[^}]*display: flex; flex: 1;/);
assert.match(views, /title="Dokumentdetails"/);
assert.match(views, /<dt>Angelegt von<\/dt><dd><span className="audit-user">/);
assert.match(views, /properties\.find\(\(property\) => property\.id === detailDocument\.property_id\)\?\.name/);
assert.match(views, /detailDocument\.document_date/);
assert.match(views, /href=\{apiUrl\(`\/documents\/\$\{detailDocument\.id\}\/download`\)\}>Herunterladen<\/a>/);

console.log('Finance document upload, crop, and progress UI checks passed.');

assert.match(app, /notificationFilter/, 'notifications can be filtered by type');
assert.match(app, /notification\.count > 1/, 'grouped notifications show their count');
assert.doesNotMatch(app, /\/notifications\/preferences|Kanäle/, 'channel preferences are not in the notification panel');
assert.match(accountSettings, /\/notifications\/preferences/, 'channel preferences are loaded and saved in account settings');
assert.match(app, /\/notifications\?type=\$\{type\}/, 'notification type filter is requested from the API');
assert.match(accountSettings, /notificationPrefsRequest\.current === requestId/, 'notification preferences are guarded against tenant switches');
