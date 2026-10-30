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

Demo-Anmeldung: `demo@fewodashboard.local` / `DemoPass1234!`. Die Beispieldaten enthalten die Ferienwohnung „Dünenblick“, eine Einnahme und eine Ausgabe. Dieses Konto und Passwort sind ausschließlich für die lokale Demo gedacht.

Für Entwicklung ohne Docker: `cp .env.example .env`, MySQL-Zugangsdaten als Prozessumgebung setzen, die Datenbank anlegen, `php database/migrate.php` ausführen, danach `npm ci && npm run build`; API und Vite-Frontend wie unten starten. PHP lädt `.env` nicht automatisch.

Das Vite-Frontend leitet `/api` während der Entwicklung an den PHP-Server weiter. Für ein Deployment muss der Inhalt von `public/` das Web-Document-Root bilden.

## 1Blu-Deployment

Der `main`-Push startet nach bestandener Validierung einen separaten Job im GitHub-Environment `PROD`. Die Datenbank-Credentials werden aus den Environment-Secrets gelesen und zuerst für die Schema-Migration genutzt. Der Datenbankserver muss daher Verbindungen vom GitHub-Runner erlauben. Anschließend wird die DB-Konfiguration als PHP-Datei erstellt und per FTPS **neben** `FTP_TARGET_DIR` abgelegt – nicht im Website-Document-Root. Die API lädt diese Datei von dort. Daher muss `FTP_TARGET_DIR` exakt auf das Document-Root der Domain zeigen und dessen übergeordnetes Verzeichnis darf nicht öffentlich ausgeliefert werden.

Der Workflow unterstützt `DB_HOST`/`DB_DATABASE` (alternativ `DB_SERVER`/`DB_NAME`) sowie `FTP_TARGET_DIR` (alternativ `FTP_DIR`). Die Datenbankdatei wird nicht in den Website-Ordner synchronisiert; der Upload nutzt FTPS und die temporäre Datei wird anschließend serverseitig umbenannt.

## Enthaltene Funktionen

- Registrierung und Anmeldung mit PHP-Sessions, `password_hash`, SameSite-/HttpOnly-Cookies und CSRF-Prüfung
- Benutzerbezogene Ferienwohnungen sowie Einnahmen- und Ausgabenerfassung
- Dashboard-Kennzahlen und Verlauf der letzten zwölf Monate
- CSV-Export der Finanzbewegungen
- MySQL-Migrationen und strikte Parameterbindung über PDO

Die Datenbank enthält außerdem Ausgangstabellen für Kredite, Buchungen und Dokumentmetadaten. Weitere Funktionen aus dem Produktumfang (u. a. Buchungsimporte, Kredittilgungsplan, Steuerberichte, XLSX/PDF und OAuth) sind noch nicht implementiert.

## Prüfungen

- `npm run build` – TypeScript-Prüfung und produktiver Frontend-Build
- `npm test` – PHP-Validierungstests
- `find public database tests -name '*.php' -print0 | xargs -0 -n1 php -l` – PHP-Syntaxprüfung