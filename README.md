# Salz & Kiefer – Ferienwohnungs-Dashboard

Responsive Finanzübersicht für Ferienwohnungen. Das Frontend wird als statische React-/TypeScript-Anwendung gebaut; die REST-API läuft mit PHP 8 und MySQL, sodass auf dem Webspace kein Node.js-Backend benötigt wird.

## Voraussetzungen

- PHP 8.1+ mit `pdo_mysql`, `fileinfo` und `mbstring`
- MySQL 8+
- Node.js 20+ und npm nur für Entwicklung und Frontend-Build

## Lokal starten

1. `cp .env.example .env` und die MySQL-Zugangsdaten als Prozessumgebung setzen. PHP lädt `.env` nicht automatisch; Zugangsdaten gehören nicht ins Repository.
2. Datenbank und Benutzer in MySQL anlegen.
3. Migrationen ausführen: `php database/migrate.php`
4. Abhängigkeiten installieren und Frontend bauen: `npm ci && npm run build`
5. PHP-API starten: `php -S 127.0.0.1:8000 -t public public/api/index.php`
6. In einem zweiten Terminal `npm run dev` ausführen und die angezeigte Vite-Adresse öffnen.

Das Vite-Frontend leitet `/api` während der Entwicklung an den PHP-Server weiter. Für ein Deployment muss der Inhalt von `public/` das Web-Document-Root bilden.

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