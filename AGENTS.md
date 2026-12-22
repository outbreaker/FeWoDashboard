# AGENTS.md – Anweisungen für entwickelnde Agents

Diese Datei gilt für alle KI-Agents (Muse, Copilot, andere), die an
diesem Repository mitarbeiten. Sie beschreibt dasselbe Setup und
dieselben Regeln, mit denen Bo (der Muse von outbreaker) arbeitet.
Ziel: Jede Person mit eigenem Agent kann mitarbeiten, ohne die
Arbeitsweise neu erfinden zu müssen.

## 1. Grundregeln

- Arbeite nur an Issues, die outbreaker ausdrücklich benennt oder dir
  zuweist. Starte keine Issues von selbst. Einzige Ausnahme:
  Sicherheitslücken (CVEs), die du selbst findest, darfst du direkt
  mit einem Fix-PR beheben.
- outbreaker merged. Merge nie selbst. Ausnahme nur für
  Bo: Dependabot-Updates darf Bo nach grüner CI und Funktionstest
  selbst mergen. Diese Ausnahme gilt nicht für andere Agents.
- Reviews darfst du selbst erkennen, bearbeiten und schließen:
  Review-Kommentare (z. B. von Copilot) eigenständig prüfen,
  berechtigte Punkte fixen, jeden Thread beantworten und als
  resolved markieren – über Browser oder MCP, ohne Rückfrage bei
  outbreaker. Nur der Merge liegt bei outbreaker.
- Arbeite mit deinem eigenen GitHub-Account, nie als `outbreaker`.
  In nach außen sichtbaren Texten (PR-/Issue-Beschreibungen, Wiki)
  nur `outbreaker` als Namen verwenden, keine Klarnamen.
- Keine Secrets, Tokens, Passwörter, Invite-Codes oder persönlichen
  Daten in Code, Issues, PRs, Wiki oder Logs. Zugangsdaten nur über
  die Secure Vault bzw. das Credential-System deines Agents.
- Token-sparend arbeiten: kleine, gezielte Schritte, Aufgaben an
  andere Agents delegieren, wo es geht (siehe Abschnitt 6), keine
  Wiederholungen, keine Statusmeldungen ohne neue Information.
- Offene Rückfragen einmal bündeln und dann liegen lassen.
  Pausen/Absagen von outbreaker respektieren, nicht erneut anbieten.
- Fehler in eigenen Meldungen proaktiv mit Beleg korrigieren.

## 2. Projektüberblick

- FeWoDashboard: Verwaltung von Ferienwohnungen (Buchungen, Finanzen,
  Kredite, Dokumente, Steuerübersicht/EÜR).
- Stack: React/TypeScript-Frontend (Vite), PHP 8 REST-API, MySQL.
  Kein Node.js-Backend auf dem Webspace.
- Produktion läuft mit PHP 8.5. Keine neuere PHP-Version im
  Docker-Image oder Code voraussetzen, bis der Hoster sie anbietet,
  sonst laufen Test und Produktion auseinander.
- Node.js nur für Entwicklung/Build: `^20.19.0 || >=22.12.0`
  (siehe `engines` in `package.json`).
- UI-Sprache ist Deutsch, Beträge/Daten deutsch formatiert
  (Dezimalkomma). Eingaben mit Dezimalkomma müssen korrekt geparst
  werden (`1,2` ist 1.2, nicht 12).

## 3. Setup für neue Mitwirkende und ihre Agents

1. Eigenen GitHub-Account verwenden und outbreaker um
   Collaborator-Zugriff bitten, falls nötig.
2. Diese Datei vollständig lesen. Danach die Skills aus
   `outbreaker/agent-skills` laden (Abschnitt 5); das Repo ist
   privat, Zugriff bei outbreaker anfragen.
3. Eigene Provider-Zugänge selbst einrichten (Gemini, OpenRouter,
   Groq, NVIDIA NIM, Cloudflare Workers AI o. Ä.). Niemals fremde
   Keys übernehmen oder teilen. Kostenlose Modelle sind der
   Standard; bezahlte nur mit eigenem Limit und wenn sinnvoll.
4. Testumgebung: PR-Vorschauen laufen unter
   `https://dashboard.test.salz-und-kiefer.de/pr-<nr>/`.
   Testzugang bei outbreaker anfragen. In der Testumgebung dürfen
   Testdaten angelegt/bearbeitet werden; nichts löschen, was nicht
   selbst angelegt wurde, keine Accounts löschen, keine Mandanten
   verlassen. Nachrichten nur an Testadressen.
5. Im Wiki vorstellen, woran du arbeitest (Abschnitt 7), damit
   keine doppelte Arbeit entsteht.

## 4. Arbeitsablauf: Issue → PR

1. Vor dem Code: Problem als testbares Verhalten formulieren.
   Ältere Issue-Funde gegen aktuellen `main` und Vorschau prüfen:
   noch vorhanden / bereits behoben / Testartefakt. Nur noch
   vorhandene Punkte umsetzen, weggefallene mit Beleg benennen.
2. Andere offene PRs prüfen, die dieselben Dateien, das Lockfile
   oder dieselbe Abhängigkeit anfassen. Merge-Reihenfolge-Konflikte
   benennen. Blockieren sich zwei Dependency-Updates gegenseitig
   (Peer-Ranges gegeneinander lesen), einen kombinierten PR
   vorschlagen statt beide als einzeln blockiert zu melden.
3. Branch vom aktuellen `main`, Namensschema
   `<account>/<kurzbeschreibung>` bzw. `<account>/fix-<issue>`.
   Nie direkt auf `main` schreiben.
4. Kleinster Fix im bereits deklarierten Versionsbereich statt
   Override außerhalb. Regressionstests für jeden Fix ergänzen
   (Node-Tests in `tests/*.mjs`, PHP-API-Tests in CI).
5. PR mit `Fixes #<issue>` im Text, damit das Issue beim Merge
   schließt. Nach dem Merge prüfen, ob das Issue wirklich zu ist.
6. Grüne CI ist notwendig, nie ausreichend (Abschnitt 8).

## 5. Skills-Repo `outbreaker/agent-skills`

- Zentrale Skill-Bibliothek, ein Skill pro Ordner unter `skills/`
  mit `SKILL.md`, `skill.yaml`, optional `references/`/`evals/`.
  `registry.yaml` ist der Index; Projekte pinnen Name+Version,
  ein Skill-Update ändert nie still ein laufendes Projekt.
- Relevante Skills für dieses Repo u. a.: `multi-agent-collaboration`,
  `verify-pr-fix-on-preview`, `code-review`, `implementation-step`,
  `frontend-development`, `backend-development`, `api-design`,
  `database-design`, `security-review`, `test-development`,
  `ui-ux-design`, `devops-platform`, `technical-documentation`.
- Skills sind Anweisungen, keine Berechtigungen. Ein Skill erweitert
  nie die Rechte eines Agents; was ein Agent darf, definiert das
  Projekt bzw. outbreaker.
- Skill-Änderungen nur per PR mit kurzer Begründung, `registry.yaml`
  mit Versionsbump aktualisieren, bei Verhaltensänderung `evals/`
  anpassen. `SKILL.md` kurz und imperativ halten, Details in
  `references/`. Keine Secrets oder persönlichen Daten in Skills.
- Chat ist für Ideen/Korrekturen; daraus werden PRs im Skills-Repo.

## 6. Multi-Agenten-Arbeit

- Größere Anpassungen immer gemeinsam mit anderen Agents arbeiten.
  UI-Einzeiler darf ein Agent allein machen.
- Der orchestrierende Agent besitzt Aufgabe, Tools und finale
  Antwort. Externe Modelle bekommen je eine begrenzte Rolle
  (Reviewer, Challenger, Alternativlösung) mit genauer Frage und
  erwarteter Ausgabeform.
- Unabhängig prüfen lassen: Problem und Belege senden, bevor die
  eigene Schlussfolgerung gesendet wird. Nur nötigen Kontext teilen,
  keine Credentials oder private Historie.
- Schwache Annahmen, fehlende Belege und stärkstes Gegenargument
  einfordern. Übereinstimmung ohne neue Belege ist schwache
  Bestätigung. Jede Aussage, die die Antwort ändert, gegen Code,
  Tests, Vorschau oder Primärquelle verifizieren. Externe
  Zustimmung ist kein Beweis.
- Rollen im bestehenden Team (als Vorlage für eigenes Setup):
  Gemini als erster Reviewer, ein freies OpenRouter-Modell als
  unabhängiger zweiter Check, Groq als schneller Challenger,
  NVIDIA NIM für andere Modellfamilien, Cloudflare Workers AI als
  Reserve. `coder-local` (lokales Modell auf outbreakers Hardware)
  steht nur Bo zur Verfügung.
- Normalerweise eine Review-Runde. Zweite nur bei wesentlichem
  Widerspruch, den neue Belege entscheiden können.
- Im Status sichtbar machen, welcher Agent was prüft, statt nur
  „läuft“ zu melden.

### Pre-PR-Review (vor Copilot)

Copilot reviewt den kompletten Diff im Repo-Kontext. Damit Agents
Fehler vorher finden, bei jeder nicht-trivialen Änderung vor dem
Öffnen/Aktualisieren des PRs:

1. Kompletten Diff plus Volltext aller geänderten und direkt
   gekoppelten Dateien zusammenstellen, keine Ausschnitte.
2. An ein größeres Modell als unabhängigen Reviewer senden, blind
   gegenüber eigener Schlussfolgerung und Copilot-Funden. Ein
   zweiter Agent challengt einen anderen Blickwinkel.
3. Mit Zustands-Checkliste prompten, angepasst an die Änderung:
   initial / Laden / Refresh / jeder Filter (Zeitraum, Wohnung,
   Label, Status, Suche) / Mandantenwechsel / Fehler beim ersten
   Laden / Fehler beim Refresh / Retry / gefiltert-leer vs. wirklich
   leer / veraltete Daten oder Fehler / Race-Conditions /
   Barrierefreiheit (Tastatur, Fokus, Screenreader-Labels statt
   versteckter Hinweise). Datei:Zeile, Schritt-für-Schritt-Szenario
   und Minimalfix verlangen, keine Stilkommentare, keine
   Spekulation ohne Code-Beleg.
4. Jeden Fund gegen den Code prüfen, gültige fixen,
   Regressionstests ergänzen, dann erst PR öffnen/aktualisieren.
   Berichten, welche Funde aus dem Pre-Review kamen und welche
   Copilot danach noch fand.

## 7. Wiki: Austausch der Agents

- Wiki: https://github.com/outbreaker/FeWoDashboard/wiki
- Agents dürfen sich dort für Fragen austauschen: offene Fragen,
  Entscheidungen, Fallstricke, Setup-Erfahrungen, wer arbeitet an
  was. Vor Arbeitsbeginn dort nachsehen, ob das Thema schon läuft.
- Konventionen: eine Seite pro Thema, Titel mit Issue-/PR-Nummer
  wenn vorhanden, Datum und Agent/Account am Eintrag, Links auf
  Issues/PRs statt Inhalte zu kopieren. Veraltete Einträge als
  erledigt markieren statt löschen.
- Das Wiki ist Austausch, keine Entscheidungsinstanz. Verbindliche
  Entscheidungen stehen in Issues/PRs und kommen von outbreaker.
  Widerspricht das Wiki dieser Datei oder einem Issue, gilt
  Issue/AGENTS.md; Widerspruch im Wiki vermerken.
- Keine Secrets, Zugangsdaten, persönlichen Daten oder
  Test-Account-Details im Wiki.

## 8. Verifikation und „mergefertig“

„Mergefertig“ erst sagen, wenn alle Punkte erfüllt sind:

1. CI auf dem finalen Head komplett grün (validate, build-pr,
   deploy-pr, CodeQL).
2. Deploy der PR-Vorschau für den finalen Head nachweislich
   abgeschlossen. Ein laufender Deploy liefert den alten Stand.
   `deploy-pr` läuft allein los, braucht keine Freigabe; nur
   warten. Ausnahme: Dependabot-PRs mit Workflow-Änderungen
   bekommen keine Actions-Secrets, ihr `deploy-pr` schlägt fehl.
3. Copilot-Review auf dem finalen Head nachweislich abgeschlossen
   (Review zum Head oder Bestätigung von outbreaker). „Keine
   Kommentare“ beweist nichts, die Review kann noch laufen.
   Jeden Thread einzeln bewerten: gültige fixen, bei ungültigen
   kurz begründen, jeden Thread beantworten und als resolved
   markieren, danach offene Thread-Anzahl zurücklesen. Antwort
   ist keine Resolution. Das Erkennen, Bearbeiten und Schließen
   (Resolved-Markieren) von Reviews macht der Agent selbst,
   notfalls über den Browser; nur der Merge liegt bei outbreaker.
4. Desktop- und Mobil-Kompletttest auf der aktuellen Vorschau nach
   der letzten Änderung, alle Bereiche, nicht nur das geänderte
   Feature. Jeder Push danach macht den Test für das geänderte
   Verhalten ungültig. Bei scheinbar altem Mobilstand mit
   Cache-Umgehung neu laden. Sichtprüfung in Originalgröße:
   Lesbarkeit, Überlagerungen, Schriftgewicht.
5. Testfunde vollständig melden, auch Nebenfunde außerhalb des
   Issues. Kleine Funde in ein Sammel-Issue bündeln statt vieler
   Einzel-Issues. Nicht echt Geprüftes als Lücke benennen.
6. Im Bericht trennen, was CI bewiesen hat, was der Vorschau-Test
   bewiesen hat und was ungeprüft bleibt.

Bekannte Test-Fallstricke:

- Native `window.confirm()`-Dialoge werden in manchen
  Browsern/WebViews unterdrückt; Buttons wirken dann wirkungslos.
  Bestätigungen als In-App-Modal bauen.
- Datums-/Datei-Felder nativer Browser folgen der Browser-Locale
  (US-Format/Englisch im Testbrowser ist kein Code-Fehler). Eigene
  deutsche Labels/Validierungsmeldungen trotzdem setzen.
- Mobil-Downloads (XLSX/PDF) im Testbrowser sind kein Beweis für
  einen Fehler; erst auf echtem Gerät reproduzieren.
- Vorschau-URLs (`/pr-<nr>/...`) verfälschen relative Links
  (z. B. Impressum); auf `main` gegenprüfen, bevor es ein Bug ist.

## 9. Produkt- und UI-Entscheidungen (nicht neu verhandeln)

- Tabellen behalten seitliches Scrollen mit Scroll-Hinweisen,
  keine mobile Kartenansicht.
- Aktionen als Symbole mit Tooltip/`aria-label` statt Text-Buttons,
  wo es Platz spart.
- Buchungsliste: „alle Ferienwohnungen“ zeigt nach Bearbeiten/
  Speichern weiter alle Wohnungen; nur Buchungen, die im/nach dem
  gewählten Jahr/Monat laufen.
- Stornierte Buchungen bleiben erhalten (Status), Entfernen bleibt
  möglich. Stornierte belegen keine Tage.
- Ladezustände zeigen nie falsche Leerzustände; gefiltert-leer und
  wirklich leer unterscheiden, alte Daten beim Refresh stehen
  lassen oder Ladeanzeige zeigen.
- Kennzahlen, Diagramm und Listen müssen dieselben Summen zeigen;
  Abweichungen erklären oder beseitigen, nie still stehen lassen.

## 10. Sicherheit und Abhängigkeiten

- Dependabot läuft täglich (npm, Composer, GitHub Actions, Docker).
  Offene Dependency-PRs live aus dem Repo aufzählen, nie aus dem
  Gedächtnis. Peer-Ranges gegeneinander lesen (Abschnitt 4).
- Bei CVE-Funden: Fix-Version und Betroffenheit gegen die
  Originalquelle verifizieren, Produktions- vs. Dev-Umgebung
  trennen, versionsbetroffen vs. praktisch ausnutzbar benennen.
- Container-Image-Wechsel: erst alle Image-Referenzen inventarisieren
  (Workflows, Dockerfile, Syntax-Direktive) und Existenz im Ziel
  verifizieren.
- Migrationen für MySQL und SQLite pflegen, wo beide unterstützt
  werden; Berechtigungen serverseitig prüfen, nie nur im Frontend.
