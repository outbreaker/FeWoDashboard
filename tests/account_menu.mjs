import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, settings, styles, auth] = await Promise.all([
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/AccountSettings.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/AuthScreen.tsx', import.meta.url), 'utf8'),
]);

const mainNavigation = app.match(/<nav className="main-nav"[\s\S]*?<\/nav>/)?.[0];
assert.ok(mainNavigation);
assert.doesNotMatch(mainNavigation, /Mandanten &amp; Mitglieder|Nutzerverwaltung|Einstellungen/);
assert.match(app, /aria-label="Konto und Einstellungen öffnen" aria-expanded=\{accountMenuOpen\}/);
assert.match(app, /aria-label="Konto"/);
assert.match(app, /Mandanten &amp; Mitglieder/);
assert.match(app, /user\.role === 'admin' && <button type="button" onClick=\{\(\) => \{ setView\('admin'\)/);
assert.match(app, /Abmelden/);
assert.match(app, /document\.addEventListener\('pointerdown', closeOnOutsideClick\)/);
assert.match(app, /document\.addEventListener\('keydown', closeOnEscape\)/);
assert.doesNotMatch(app, /account-menu-chevron/);
assert.match(app, /avatarKey \? <img className="avatar avatar-small avatar-image"/);
assert.match(settings, /accept="image\/jpeg,image\/png,image\/webp"/);
assert.match(settings, /role="img" aria-label="Profilbildausschnitt/);
assert.match(settings, /onPointerDown=\{beginCropDrag\} onPointerMove=\{moveCrop\}/);
assert.match(settings, /type="range" min="1" max="3"/);
assert.match(settings, /context\.drawImage\(/);
assert.match(settings, /canvas\.toBlob\(/);
assert.match(settings, /createImageBitmap\(file\)/);
assert.match(settings, /api<\{ avatar_key: string \}>\('\/account\/avatar', 'POST', form\)/);
assert.match(settings, /api<\{ avatar_key: null \}>\('\/account\/avatar', 'DELETE'\)/);
assert.match(styles, /\.account-menu-panel \{ position: absolute/);
assert.match(styles, /\.account-menu-panel \{ background: var\(--surface\); \}/);
assert.match(styles, /\.avatar-settings-preview img \{ width: 100%; height: 100%; object-fit: cover; \}/);
assert.match(auth, /await api<\{ message: string \}>\('\/password-reset', 'POST', \{ email, captcha_token: captchaToken \}\);\s*setMessage\(result\.message\);\s*setMode\('forgot-sent'\)/);
const resetConfirmation = auth.match(/\{mode === 'forgot-sent' \? <>([\s\S]*?)<\/> : <>\s*<span className="eyebrow">/)?.[1];
assert.ok(resetConfirmation, 'Successful reset request renders a separate confirmation');
assert.match(resetConfirmation, /role="status">\{message\}/);
assert.match(resetConfirmation, /type="button" onClick=\{\(\) => \{ setMode\('login'\); setMessage\(''\); setError\(''\); \}\}>Zurück zur Anmeldung/);
assert.doesNotMatch(resetConfirmation, /<input|type="submit"|captcha/i);
assert.match(auth, /if \(isRegister \|\| mode === 'forgot'\) resetCaptcha\(\)/);
console.log('Account menu and profile image checks passed.');
