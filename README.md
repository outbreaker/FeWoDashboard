# Salz & Kiefer – Ferienwohnungs-Dashboard

Responsive Finanzübersicht für Ferienwohnungen. Das Frontend wird als statische React-/TypeScript-Anwendung gebaut; die REST-API läuft mit PHP 8 und MySQL, sodass auf dem Webspace kein Node.js-Backend benötigt wird.

## Voraussetzungen

- PHP 8.1+ mit `pdo_mysql`, `fileinfo` und `mbstring`
- MySQL 8+
- Node.js 20+ und npm nur für Entwicklung und Frontend-Build

## Lokal starten

Für einen fertigen lokalen Testcontainer genügt:

```sh
./test.sh
```

Das Script baut das Docker-Image, startet die Anwendung auf `http://127.0.0.1:8080` und prüft API-Anmeldung sowie Beispieldaten. Der Container bleibt danach laufen; mit `docker stop fewodashboard-local` wird er gestoppt. Das SQLite-Datenbankverzeichnis liegt in einem flüchtigen Docker-tmpfs und benötigt weder MySQL noch persistenten Speicher.

Demo-Anmeldung: `demo@fewodashboard.local` / `DemoPass1234!`. Die Beispieldaten enthalten die Ferienwohnung „Dünenblick“, eine Einnahme und eine Ausgabe. Dieses Konto und Passwort sind ausschließlich für die lokale Demo gedacht und funktionieren nur in der von `test.sh` gestarteten Docker-Instanz.

Für Entwicklung ohne Docker: `cp .env.example .env`, MySQL-Zugangsdaten als Prozessumgebung setzen, die Datenbank anlegen, `php database/migrate.php` ausführen, danach `npm ci && npm run build`; API und Vite-Frontend wie unten starten. PHP lädt `.env` nicht automatisch.

Das Vite-Frontend leitet `/api` während der Entwicklung an den PHP-Server weiter. Für ein Deployment muss der Inhalt von `public/` das Web-Document-Root bilden.

## 1Blu-Deployment

Der `main`-Push startet nach bestandener Validierung einen separaten Job im GitHub-Environment `PROD`. Die Datenbank-Credentials werden aus den Environment-Secrets gelesen und zuerst für die Schema-Migration genutzt. Der Datenbankserver muss daher Verbindungen vom GitHub-Runner erlauben. Anschließend wird die DB-Konfiguration als PHP-Datei erstellt und per FTPS neben `FTP_TARGET_DIR` abgelegt; bei `FTP_TARGET_DIR=/` liegt sie im FTP-Wurzelverzeichnis. Dieses darf bei einem gejailten FTP-Konto dem Website-Document-Root entsprechen; die `.htaccess` schützt die Konfiguration vor HTTP-Zugriffen.

Der Workflow unterstützt `DB_HOST`/`DB_DATABASE` (alternativ `DB_SERVER`/`DB_NAME`) sowie `FTP_TARGET_DIR` (alternativ `FTP_DIR`). Zusätzlich wird `ADMIN_REGISTRATION_CODE` als GitHub-Environment-Secret benötigt. Die Datenbankdatei wird nicht in den Website-Ordner synchronisiert; der Upload nutzt FTPS und die temporäre Datei wird anschließend serverseitig umbenannt.

Pull Requests aus diesem Repository werden nach erfolgreicher Validierung als Artefakt gebaut und in das GitHub-Environment `DEV` deployed. Der Build-Job erhält keine Deployment-Secrets; der Deploy-Job führt die SQL-Migrationen aus dem PR-Artefakt erst nach der Environment-Freigabe mit einem Inline-PDO-Migrationsschritt aus. **Im GitHub-Environment `DEV` müssen verpflichtende Reviewer eingerichtet werden**, bevor dieses Deployment aktiviert wird: Das ausgelieferte PHP der PR läuft auf dem DEV-Webspace und erhält Zugriff auf die gemeinsame DEV-Datenbank. Dafür müssen dort dieselben Datenbank-/FTPS-Secrets wie für PROD sowie `DEV_BASE_URL` (Basis-URL der DEV-Webseite ohne abschließenden Schrägstrich) und `ADMIN_REGISTRATION_CODE` hinterlegt sein. Wenn der FTP-Account auf das Website-Document-Root beschränkt ist, kann `FTP_TARGET_DIR=/` gesetzt werden; jede Vorschau landet dann unter `/pr-<PR-Nummer>/`. Alle DEV-Vorschauen verwenden dieselbe DEV-Datenbank. Die PR-Konfiguration liegt in ihrem Vorschauordner und wird durch dessen `.htaccess` geschützt. Der Workflow deployt keine Fork-PRs.

Nach dem Merge eines Repository-PRs entfernt `cleanup-pr.yml` ausschließlich dessen `pr-<PR-Nummer>`-Ordner einschließlich der PR-Konfiguration per FTPS aus dem DEV-Webspace. Der Cleanup verwendet die FTPS-Secrets und Freigaben des Environments `DEV`, führt keinen PR-Code aus und ist mit DEV-Deployments serialisiert. Bereits geschlossene PRs werden nicht erneut hochgeladen; ohne Merge geschlossene PRs behalten ihre Vorschau. Die gemeinsame DEV-Datenbank und andere Vorschauordner bleiben unverändert.

## Enthaltene Funktionen

- Registrierung und Anmeldung mit PHP-Sessions, `password_hash`, SameSite-/HttpOnly-Cookies und CSRF-Prüfung
- Erstes Administratorkonto nur mit `ADMIN_REGISTRATION_CODE`; weitere Registrierungen warten bis zur Admin-Freigabe
- Admin-Nutzerverwaltung mit Aktivierung/Deaktivierung, Objekt-Erstellrecht sowie Lese-/Bearbeitungsrechten pro Ferienwohnung
- Optional konfigurierter OAuth-Login via Google und Microsoft; Redirect-URLs: `/api/oauth/google/callback` und `/api/oauth/microsoft/callback`
- Benutzerbezogene Ferienwohnungen sowie Einnahmen- und Ausgabenerfassung
- Kreditverwaltung mit Tilgungsplan und Sondertilgungen; regelmäßige Ausgaben mit monatlichem, vierteljährlichem, halbjährlichem oder jährlichem Intervall
- Buchungsimport aus CSV/XLSX mit Dublettenerkennung und Belegungskalender
- Geschützte Dokumentablage außerhalb des Web-Roots (PDF/JPG/PNG/XLSX/DOCX)
- AfA-, Grundsteuer- und EÜR-Übersicht
- Flexible Diagramme für Tages-/Wochen-/Monats-/Quartals-/Jahresgruppen, Balken/Linie sowie historische und saisonale Prognosen mit Jahresübersicht für das laufende und bis zu vier Folgejahre
- CSV- und XLSX-Finanzexport sowie Jahres-Steuerübersicht mit direktem Excel- und PDF-Download
- Passwort-zurücksetzen per Einmal-Link (Mailzustellung benötigt PHP-Mail-Konfiguration)
- MySQL-Migrationen und strikte Parameterbindung über PDO

Rechnungserkennung: In der Dokumentenliste liest „Betrag erkennen“ den Rechnungsbetrag aus PDF/JPG/PNG; erst nach Bestätigung wird eine Ausgabe angelegt. Mit dem optionalen Secret `GEMINI_API_KEY` (kostenloser Google-AI-Studio-Key, Modellwahl unter „Einstellungen“ (nur Admins), Standard `gemini-3.8-flash`) wird die Datei zur Auswertung an die Gemini-API gesendet; ohne Key nutzt die App – falls auf dem Server installiert – `pdftotext`/`tesseract`.

OAuth benötigt die optionalen GitHub-Environment-Secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID` und `MICROSOFT_CLIENT_SECRET`; die jeweilige Callback-URL muss beim Anbieter eingetragen werden. Die gewünschte Designreferenz `https://test.outbreaker.org/` war aus dieser Laufumgebung nicht erreichbar (DNS-Auflösung fehlgeschlagen), daher konnte das Design nicht verlässlich an deren konkrete Optik angepasst werden.

Die Prognose ist im Dashboard unter „Überblick“ → „Einnahmen & Ausgaben“ im Auswahlfeld „Prognose“ zu finden. Sie verwendet Durchschnittswerte gespeicherter Monatsdaten; die saisonbereinigte Variante vergleicht denselben Kalendermonat der Historie. Die Jahresübersicht kombiniert im laufenden Jahr bisherige Buchungen mit der Prognose der verbleibenden Monate. Regelmäßige Ausgaben aus „Finanzen“ werden in zukünftigen Prognosemonaten berücksichtigt, aber nicht automatisch als bezahlte Transaktionen gebucht. Eine vollständige externe Steuerberater-Schnittstelle oder echte Kalender-/Booking-Provider-Integration ist nicht enthalten.

### Jahresübersicht für die Steuererklärung

Unter **Steuern & EÜR** oben die Ferienwohnung (oder alle zugänglichen Wohnungen) und im Feld **Steuerjahr** das Jahr zwischen 2000 und 2100 wählen. Der Bericht umfasst unabhängig vom Dashboard-Monatsfilter immer Januar bis Dezember. Er zeigt Einnahmen und Ausgaben je Kategorie (einschließlich gebuchter Kreditzinsen, Tilgung, Kreditraten und Grundsteuer), Abschreibung je Wohnung sowie Monats- und Jahressummen für bezahlte Ausgaben, abziehbare Kosten einschließlich AfA, Zahlungsüberschuss und steuerliches Ergebnis. Beträge werden mit zwei Nachkommastellen dargestellt.

**Excel exportieren** lädt eine echte `.xlsx`-Datei mit sechs Blättern herunter: Jahresübersicht, vollständige Einzelposten, monatliche AfA, monatlicher Kreditplan, Kreditplan-Einzelposten und Hinweise mit Jahr/Objekten. **PDF exportieren** lädt dieselben Daten als mehrseitigen Bericht im A3-Querformat herunter; kein Druckdialog erforderlich. Beide Exporte enthalten alle Einzelposten des gewählten Jahres, nicht nur die aktuell sichtbare Tabellenseite. Bei mehr als 100.000 Einzelposten pro Blatt wird der Excel-Export mit einem Hinweis abgebrochen statt unbemerkt gekürzt. Der bestehende CSV-Export bleibt eine reine Beleg-/Transaktionsliste.

Die Steuerberechnung verwendet nur erfasste Zahlungen; regelmäßige Kosten, Grundsteuer-Fälligkeiten und berechnete Kreditraten sind keine Zahlungsbelege. Kreditplanwerte einschließlich Sondertilgungen erscheinen separat und erhöhen die Steuersummen nicht. Tatsächliche Zinszahlungen bitte als **Zinsen**, Tilgungen als **Tilgung** erfassen; unaufgeteilte **Kreditrate** und **Tilgung** werden nicht als abziehbar angesetzt. Separat erfasste Grundsteuerzahlungen werden berücksichtigt, außer es gibt bereits eine Grundsteuer-Ausgabe mit derselben Wohnung, demselben Datum und Betrag (bestehende Dublettenregel).

Die vereinfachte AfA verwendet Kaufpreis, Gebäudeanteil, Inventarpreis und AfA-Satz aus den Objektdaten. Im Kaufjahr beginnt sie im Kaufmonat; die Jahres-AfA wird centgenau auf die aktiven Monate verteilt. Diese Übersicht ersetzt keine Steuerberatung: insbesondere Inventar-AfA, Kaufnebenkosten, Eigennutzung und individuelle Abziehbarkeit fachlich prüfen lassen.

## Prüfungen

Die Monatsausgaben und Diagramme berücksichtigen gebuchte Ausgaben sowie geplante Kreditraten (Zins und Tilgung, einschließlich Sondertilgungen) und aktive regelmäßige Ausgaben. Tages- und Wochenansichten verwenden die jeweiligen Fälligkeitstermine; bei Monatsende wird der Tag auf den letzten gültigen Monatstag begrenzt. „Gewinn gesamt“ ist der kumulierte Liquiditätsüberschuss bis heute einschließlich dieser Kosten, kein steuerlicher Gewinn. Die Monatssumme umfasst den gesamten gewählten Monat. Die Planwerte erzeugen keine bezahlten Transaktionen; dieselben Kosten sollten deshalb nicht zusätzlich manuell als Ausgabe gebucht werden.

- `npm run build` – TypeScript-Prüfung und produktiver Frontend-Build
- `npm test` – PHP-Validierungstests und Finanz-API-Regressionstests mit isolierter SQLite-Datenbank
- `npm run test:exports` – nach `npm ci`: XLSX-/PDF-Regressionstests für vollständige Einzelposten, Monats-/Jahressummen und mehrseitige PDFs
- `find public database tests -name '*.php' -print0 | xargs -0 -n1 php -l` – PHP-Syntaxprüfung