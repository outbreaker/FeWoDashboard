import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, styles, rootApp] = await Promise.all([
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
]);

const mainNavigation = app.match(/<nav className="main-nav"[\s\S]*?<\/nav>/)?.[0];
assert.ok(mainNavigation);

const topbar = app.match(/<header className=\{`topbar[\s\S]*?<\/header>/)?.[0];
assert.ok(topbar);
assert.match(topbar, /<label className="tenant-selector"><select aria-label="Mandant auswählen"/);
assert.match(topbar, /className="header-filters"[\s\S]*?aria-label="Ferienwohnung filtern"[\s\S]*?aria-label="Monat filtern"[\s\S]*?aria-label="Jahr filtern"/);
assert.match(topbar, /className="icon-button header-pin" aria-label="Kopfzeile fixieren" aria-pressed=\{headerPinned\}[\s\S]*?onClick=\{toggleHeaderPin\}/);
assert.match(app, /useState\(\(\) => localStorage\.getItem\('fewo-header-pinned'\) === 'true'\)/);
assert.match(app, /className=\{`app-shell\$\{darkMode \? ' dark' : ''\}\$\{headerPinned \? ' header-pinned' : ''\}`\}/);
assert.match(app, /localStorage\.setItem\('fewo-header-pinned', String\(next\)\)/);
assert.match(app, /setHeaderPinned\(next\);\s*setHeaderHidden\(false\)/);
assert.match(app, /if \(headerPinned \|\| currentScrollY <= 0 \|\| currentScrollY < lastScrollY\.current\) setHeaderHidden\(false\)/);
assert.match(app, /removeEventListener\('scroll', handleScroll\);\s*\}, \[headerPinned\]\)/);
assert.match(app, /window\.addEventListener\('scroll', handleScroll, \{ passive: true \}\)/);
assert.match(app, /currentScrollY < lastScrollY\.current\) setHeaderHidden\(false\)/);
assert.match(app, /currentScrollY > lastScrollY\.current\) setHeaderHidden\(true\)/);

const metricGrid = app.match(/<section className="metric-grid"[\s\S]*?<\/section>/)?.[0];
assert.ok(metricGrid);
const metricLabels = [...metricGrid.matchAll(/<span>([^<]+)<\/span>/g)]
  .map(([, label]) => label);
assert.deepEqual(metricLabels, ['Einnahmen im Monat', 'Ausgaben im Monat', 'Summe Monat', 'Summe Jahr']);
assert.match(metricGrid, /euro\(monthlySum\)/);
assert.match(metricGrid, /euro\(yearlySum\)/);
assert.match(app, /const monthlySum = Number\(totals\.income_month \?\? 0\) - Number\(totals\.expense_month \?\? 0\)/);
assert.match(app, /const yearlySum = Number\(totals\.income_year \?\? 0\) - Number\(totals\.expense_year \?\? 0\)/);
assert.match(app, /const currentYear = new Date\(\)\.getFullYear\(\)/);
assert.match(app, /const yearOptions = \[\.\.\.Array\.from\(\{ length: 7 \}, \(_, index\) => currentYear - 1 \+ index\), Number\(selectedYear\)\]/);

const labels = [...mainNavigation.matchAll(/<Icon name="[^"]+" \/> ([^<]+)/g)]
  .map(([, label]) => label.replace(/&amp;/g, '&').trim());
assert.deepEqual(labels, ['Überblick', 'Einnahmen & Ausgaben', 'Buchungen', 'Dokumente', 'Kredite', 'Steuerübersicht']);

assert.match(app, /const urlViews: View\[\] = \[[\s\S]*?'tenants'\];/);
assert.match(app, /const getUrlView = \(\): View => \{[\s\S]*?urlViews\.includes\(view as View\) \? view as View : 'overview'/);
assert.match(app, /useState<View>\(getUrlView\)/);
assert.match(app, /url\.searchParams\.set\('view', normalizedView\)/);
assert.match(app, /window\.history\.pushState\(\{\}, '', `\$\{url\.pathname\}\$\{url\.search\}\$\{url\.hash\}`\)/);
assert.match(app, /window\.addEventListener\('popstate', handlePopState\)/);
assert.match(app, /const urlView = view === 'trip' \? tripReturnView : view/);
assert.match(app, /const normalizeView = useCallback\(\(candidate: View\): View => \{/);
assert.match(app, /candidate === 'admin' && user\.role !== 'admin'/);
assert.match(app, /tenantReady && !canAccessTenantData && !\['settings', 'admin', 'tenants'\]\.includes\(candidate\)/);
assert.match(app, /setRequestedView\(normalizeView\(getUrlView\(\)\)\)/);
assert.match(app, /if \(view !== requestedView\) setRequestedView\(view\)/);
const pageContent = app.slice(app.indexOf('<div className="page-content"'), app.indexOf('</main>'));
assert.match(pageContent, /\{\(tenantReady && canAccessTenantData\) \|\| \['settings', 'admin', 'tenants'\]\.includes\(view\) \? <>[\s\S]*<FeatureViews tenantId=\{selectedTenant\}[\s\S]*<FeatureViews tenantId=\{selectedTenant\} view="tax"[\s\S]*<\/> : !error && <p role="status">Mandanten werden geladen …<\/p>\}/);
assert.match(app, /<div className="page-content" key=\{selectedTenant \?\? 'none'\}>/);

const authScreen = await readFile(new URL('../src/AuthScreen.tsx', import.meta.url), 'utf8');
assert.match(rootApp, /const \[resetToken, setResetToken\] = useState/);
assert.match(rootApp, /onResetComplete=\{\(\) => setResetToken\(''\)\}/);
assert.match(authScreen, /onResetComplete\(\);\s*setMode\('login'\)/);
assert.match(authScreen, /oauthReturnViews\.includes\(view\)/);
assert.match(authScreen, /turnstile\.render/);
assert.match(authScreen, /resetCaptcha\(\)/);
assert.match(authScreen, /issue as ApiError\)\.status === 403/);
assert.match(authScreen, /setVerificationEmail\(email\)/);
const securityHeaders = await readFile(new URL('../public/.htaccess', import.meta.url), 'utf8');
assert.match(securityHeaders, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
assert.match(securityHeaders, /connect-src 'self' https:\/\/challenges\.cloudflare\.com/);
assert.match(securityHeaders, /frame-src 'self' blob: https:\/\/challenges\.cloudflare\.com/);
assert.match(authScreen, /oauthStartUrl\(provider, true\)/);
assert.match(authScreen, /oauthStartUrl\(provider\)/);

assert.match(app, /<button className="text-button" onClick=\{\(\) => setView\('properties'\)\}>Alle ansehen/);
assert.match(app, /<button className="button button-dark booking-heading-action" onClick=\{\(\) => triggerBookingAction\('trip'\)\}>＋ Fahrt erfassen<\/button>/);
assert.match(app, /<button className="button button-dark booking-heading-action" onClick=\{\(\) => triggerBookingAction\('booking'\)\}>＋ Buchung erfassen<\/button>/);
assert.match(app, /<a className="button button-light" href=\{apiUrl\('\/export\.csv'\)\}><span>↓<\/span> CSV<\/a><button className="button button-dark" onClick=\{\(\) => void exportFinances\(\)\}>XLSX ↓<\/button>/);
assert.match(styles, /\.main-nav \{[^}]*overflow-x: auto/);
assert.match(styles, /\.topbar \{[^}]*position: sticky;[^}]*top: 0/);
assert.match(styles, /\.topbar-hidden \{ transform: translateY\(-100%\); \}/);
assert.match(styles, /\.tenant-selector select \{[^}]*height: 36px;[^}]*color: var\(--ink\)/);
assert.match(styles, /\.header-filters select \{[^}]*color: var\(--ink\)/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.tenant-selector select \{[^}]*height: 34px;/);
assert.match(styles, /\.header-pin\[aria-pressed='true'\] \{/);
assert.match(styles, /@media \(min-width: 761px\) \{\s*\.main-content \{[^}]*\}\s*\.app-shell:not\(\.header-pinned\) \.topbar \{ position: relative; transform: none; \}\s*\.header-pinned \.sidebar \{ position: sticky; top: 0; align-self: flex-start; height: 100vh; overflow-y: auto; \}\s*\}/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.topbar \{ grid-template: "tenant search actions" "filters filters filters"/);
assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.notification-menu \{ position: static; \}\s*\.notifications-panel \{ top: calc\(100% \+ 7px\); right: 17px; width: min\(340px, calc\(100% - 34px\)\); \}/);
assert.match(styles, /\.notification-copy \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
assert.match(styles, /@media \(max-width: 760px\) \{\s*\.sidebar \{ position: fixed;[^}]*bottom: 0;/);
assert.match(styles, /@media \(max-width: 468px\) \{\s*\.sidebar::after \{[^}]*content: '›'/);

console.log('Navigation order and mobile overflow cue checks passed.');
