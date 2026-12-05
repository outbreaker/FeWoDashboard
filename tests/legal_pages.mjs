import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [legal, entry, app] = await Promise.all([
  readFile(new URL('../src/LegalPages.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/main.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/AuthScreen.tsx', import.meta.url), 'utf8'),
]);
const registrationAckStart = app.lastIndexOf('{isRegister && <>', app.indexOf('name="privacy_policy_accepted"'));
const registrationAckFields = app.slice(registrationAckStart, app.indexOf('{error &&', registrationAckStart));
const loginOauthStart = app.indexOf("{mode === 'login' && !register && (googleIdentity || loginProviders.length > 0)");
const registrationOauthStart = app.indexOf('{isRegister && oauthProviders.some');
const loginOauthFields = app.slice(loginOauthStart, registrationOauthStart);

assert.match(legal, /page === 'impressum' \|\| page === 'datenschutz' \|\| page === 'nutzungshinweis'/);
assert.match(legal, /Angaben gemäß § 5 DDG/);
assert.match(legal, /Datenschutzerklärung/);
assert.match(legal, /Vertrag zur Auftragsverarbeitung/);
assert.match(legal, /Google Gemini API/);
assert.match(legal, /OpenRouteService/);
assert.match(legal, /dashboard@salz-und-kiefer\.de/);
assert.match(legal, /https:\/\/www\.1blu\.de\/unternehmen\/unternehmensgeschichte\//);
assert.match(legal, /Erstellt von: Christian Lange/);
assert.match(legal, /Benutzerkonten bleiben dabei bestehen/);
assert.match(legal, /Christian Lange<br \/>/);
assert.match(legal, /nach bestem Wissen und Gewissen/);
assert.match(legal, /Richtigkeit, Vollständigkeit oder Eignung im Einzelfall wird keine Garantie übernommen/);
assert.match(legal, /Berechnungen, Prognosen und erstellte Steuerunterlagen/);
assert.match(legal, /qualifizierte Fachleute beurteilen/);
assert.match(legal, /Zwingende gesetzliche Haftung bleibt unberührt/);
assert.match(legal, /github\.com\/outbreaker\/FeWoDashboard\/issues/);
assert.match(entry, /legalPageForPath\(window\.location\.pathname\)/);
assert.match(app, /<LegalLinks \/>/);
assert.ok(registrationAckStart >= 0);
assert.match(registrationAckFields, /name="privacy_policy_accepted"/);
assert.match(registrationAckFields, /name="usage_notice_accepted"/);
assert.match(registrationAckFields, /required/);
assert.match(app, /privacy_policy_accepted: privacyAcknowledged/);
assert.match(app, /usage_notice_accepted: usageNoticeAcknowledged/);
assert.match(app, /api\('\/oauth\/acknowledgements', 'POST'/);
assert.match(app, /startOAuth\('google', true\)/);
assert.match(app, /params\.set\('intent', 'register'\)/);
assert.ok(loginOauthStart >= 0);
assert.doesNotMatch(loginOauthFields, /auth-acknowledgment/);
assert.doesNotMatch(app, /oauthPrivacyAcknowledged|oauthUsageNoticeAcknowledged/);

console.log('Public legal pages and navigation checks passed.');
