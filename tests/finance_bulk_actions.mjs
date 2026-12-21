import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Issue #202: Inline-Kategorie und Bulk-Aktionen in der Finanztabelle.
const [table, workspace, styles, api] = await Promise.all([
  readFile(new URL('../src/TransactionTable.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/api.ts', import.meta.url), 'utf8'),
]);

// Inline-Dropdown: Kategorien je Art, Fremdkategorie bleibt Option,
// kontrollierter Wert (alter Wert bleibt bei Fehler), deaktiviert beim Speichern.
assert.match(api, /export const expenseCategories = \[/);
assert.match(table, /transaction\.kind === 'income' \? incomeCategories : expenseCategories/);
assert.match(table, /categories\.includes\(transaction\.category\) \? categories : \[transaction\.category, \.\.\.categories\]/);
assert.match(table, /<select className="transaction-category-select" aria-label=\{`Kategorie ändern: \$\{rowLabel\}`\} value=\{transaction\.category\} disabled=\{savingIds\.has\(transaction\.id\) \|\| bulkBusy\}/);
assert.match(table, /await onBulkUpdate\(\[transaction\.id\], \{ category \}\)/);

// Mehrfachauswahl inkl. „alle sichtbaren“, Bereinigung auf sichtbare
// bearbeitbare Einträge bei Listen-/Filter-/Mandantenwechsel.
assert.match(table, /aria-label="Alle sichtbaren bearbeitbaren Einträge auswählen"/);
assert.match(table, /input\.indeterminate = selectedTransactions\.length > 0 && !allSelected/);
assert.match(table, /aria-label=\{`Eintrag auswählen: \$\{rowLabel\}`\}/);
assert.match(table, /setSelectedIds\(\(current\) => current\.filter\(\(id\) => transactions\.some/);
assert.match(table, /\}, \[transactions\]\);/);

// Bulk-Leiste: Anzahl, Kategorie nur bei gleicher Art, Label mit
// Vorschlägen aus availableLabels, Auswahl aufheben.
assert.match(table, /className="transaction-bulk-bar" role="region" aria-label="Mehrfachauswahl bearbeiten"/);
assert.match(table, /\{selectedTransactions\.length\} \{selectedTransactions\.length === 1 \? 'Eintrag' : 'Einträge'\} ausgewählt/);
assert.match(table, /const mixedSelection = selectedKinds\.size > 1;/);
assert.match(table, /disabled=\{mixedSelection \|\| busy\}/);
assert.match(table, /Kategorie nur bei gleicher Art \(Einnahme\/Ausgabe\) möglich\./);
assert.match(table, /<datalist id=\{labelListId\}>\{availableLabels\.map/);
assert.match(table, /applyBulk\(\{ add_labels: \[bulkLabelValue\] \}, event\.currentTarget\)/);
assert.match(table, />Auswahl aufheben<\/button>/);
assert.match(table, /setSelectedIds\(\[\]\);\s+setBulkCategory\(''\);/);

// Verdrahtung: nur die Finanzansicht bekommt Bulk-Props (Übersicht bleibt
// read-only), Endpunkt ist PATCH /transactions/bulk mit Erfolgsmeldung.
assert.match(workspace, /api<\{ updated\?: number \}>\('\/transactions\/bulk', 'PATCH', \{ ids, \.\.\.changes \}\)/);
assert.match(workspace, /const updated = typeof result\.updated === 'number' \? result\.updated : ids\.length;/);
assert.match(workspace, /updated === 0[\s\S]*?Keine Änderung nötig/);
assert.match(workspace, /updated === 1 \? 'Eintrag aktualisiert\.' : `\$\{updated\} Einträge aktualisiert\.`/);
assert.match(workspace, /availableLabels=\{availableLabels\} onBulkUpdate=\{bulkUpdateTransactions\}/);
assert.equal((workspace.match(/onBulkUpdate=/g) ?? []).length, 1, 'only the finance view enables bulk editing');

// Mobil/A11y: seitliches Scrollen, Zielgrößen, umbrechende Bulk-Leiste,
// sichtbarer Fokus über die globale Regel.
assert.match(styles, /\.transaction-checkbox \{ width: 24px; height: 24px;/);
assert.match(styles, /\.transaction-category-select \{ min-height: 36px;/);
assert.match(styles, /\.transaction-bulk-bar \{ display: flex; flex-wrap: wrap;/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.table-scroll \.transaction-table-editable \{ min-width: 680px; width: 680px; \}/);
assert.match(styles, /button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible \{ outline: 3px solid #9cc9ae;/);

// Review-Funde #202 (B1): Bulk-Kategorie wird bei jeder Auswahländerung
// zurückgesetzt und der Apply-Button ist nur für eine Kategorie der
// aktuellen Auswahl-Art aktiv – eine Einnahme-Kategorie kann so nie auf
// Ausgaben geschrieben werden (und umgekehrt).
assert.match(table, /const updateSelection = \(ids: number\[\]\) => \{\s+setBulkCategory\(''\);\s+setSelectedIds\(ids\);\s+\};/);
assert.match(table, /onChange=\{\(event\) => updateSelection\(event\.target\.checked \? editableTransactions\.map/);
assert.match(table, /updateSelection\(checked \? \[\.\.\.selectedIds, transaction\.id\] : selectedIds\.filter/);
assert.match(table, /disabled=\{!bulkCategories\.includes\(bulkCategory\) \|\| mixedSelection \|\| busy\}/);
assert.doesNotMatch(table, /disabled=\{!bulkCategory \|\|/);

// W1: parallele Inline-Saves überschreiben sich nicht (Set statt Einzel-ID).
assert.match(table, /const \[savingIds, setSavingIds\] = useState<ReadonlySet<number>>\(new Set\(\)\);/);
assert.match(table, /setSavingIds\(\(current\) => new Set\(current\)\.add\(transaction\.id\)\)/);
assert.match(table, /next\.delete\(transaction\.id\)/);
assert.doesNotMatch(table, /savingId[^s]/);

// W4: Fokus kehrt nach Inline-Save aufs Select und nach Bulk-Apply auf
// Button bzw. Select-all-Checkbox zurück; Speicherzustand als Live-Region.
assert.match(table, /window\.setTimeout\(\(\) => \{ if \(document\.contains\(select\)\) select\.focus\(\); \}, 0\)/);
assert.match(table, /if \(document\.contains\(button\) && !button\.disabled\) button\.focus\(\);\s+else selectAllRef\.current\?\.focus\(\);/);
assert.match(table, /className="transaction-save-status" role="status" aria-live="polite">\{busy \? 'Speichern …' : ''\}/);

// K3: bestehendes Leerzeichen-Label nur bei exakter Übereinstimmung,
// neue Leerzeichen-Labels bleiben blockiert.
assert.match(table, /const bulkLabelValue = availableLabels\.includes\(bulkLabel\) \? bulkLabel : bulkLabel\.trim\(\);/);
assert.match(table, /const bulkLabelValid = bulkLabelValue !== '' && \(availableLabels\.includes\(bulkLabelValue\) \|\| !\/\\s\/u\.test\(bulkLabelValue\)\);/);
assert.match(table, /disabled=\{!bulkLabelValid \|\| busy\}/);

// K5: Tenant-Scope-Guard für Notice/Error nach dem await.
assert.match(workspace, /const bulkUpdateTransactions = async \(ids: number\[\], changes: TransactionBulkChanges\) => \{\s+const tenantId = tenantScope\.current;/);
assert.match(workspace, /if \(tenantScope\.current === tenantId\) \{\s+setNotice\(/);
assert.match(workspace, /if \(tenantScope\.current === tenantId\) \{\s+setError\(/);
// Refresh über Zähler statt stale loadData(), damit ein während des
// Requests geänderter Filter nicht überschrieben wird (Copilot #221).
assert.match(workspace, /setLabelRefresh\(\(current\) => current \+ 1\);/);

// K4: 16px mobil gegen iOS-Zoom, Checkbox-Trefferfläche mindestens 36px.
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.transaction-category-select, \.transaction-bulk-field select, \.transaction-bulk-field input \{ font-size: 16px; \}/);
assert.match(styles, /\.transaction-checkbox-label \{ display: inline-flex; align-items: center; justify-content: center; min-width: 36px; min-height: 36px;/);
assert.equal((table.match(/className="transaction-checkbox-label"/g) ?? []).length, 2);
// Checkbox-Zelle bleibt Tabellenzelle, sonst steht sie über dem Eintrag.
assert.match(styles, /\.transaction-table td\.transaction-select-column \{ display: table-cell; vertical-align: middle; \}/);

console.log('Finance inline category and bulk action checks passed.');
