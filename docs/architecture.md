# Architektur

Dieses Dokument beschreibt die Architektur von FeWoDashboard anhand des
[C4-Modells](https://c4model.com/). Es ist eine technische Übersicht für
Entwicklung, Betrieb und Erweiterungen. Die Diagramme verwenden Mermaid und
werden unter anderem von GitHub direkt gerendert.

## Systemüberblick (C4 Level 1: System Context)

FeWoDashboard unterstützt die Verwaltung von Ferienwohnungen, Buchungen,
Dokumenten, Finanzen, Krediten und Steuerberichten. Nutzer arbeiten im Browser
mit einem ausgewählten Mandanten. Die Anwendung selbst ist die einzige
Schnittstelle, die auf die mandantenbezogenen Daten zugreift.

```mermaid
%%{init: {"themeCSS": ".edgeLabel, .edgeLabel p, .edgeLabel span { background-color: #ffffff !important; color: #172033 !important; } .edgeLabel rect { fill: #ffffff !important; }"}}%%
flowchart LR
    subgraph canvas[" "]
        direction LR
        user(["Nutzer<br/>Verwaltet Ferienwohnungen, Buchungen,<br/>Dokumente, Finanzen und Reports"])
        app["FeWoDashboard<br/>React-/TypeScript-Frontend<br/>PHP-REST-API"]
        oauth["Google / Microsoft OAuth<br/>Optionaler Login"]
        routes["Routenanbieter<br/>Google Routes oder OpenRouteService"]
        gemini["Google Gemini<br/>Optionale OCR und Prognosen"]
        push["Web-Push-Dienst<br/>Benachrichtigungszustellung"]
        db[("Anwendungsdatenbank<br/>MySQL Produktion / SQLite lokal")]
        storage["Geschützter Dateispeicher<br/>Dokumente und Avatare"]

        user -->|HTTPS| app
        app -->|OAuth 2.0 / PKCE| oauth
        app -->|HTTPS| routes
        app -->|HTTPS| gemini
        app -->|Web Push| push
        app -->|PDO| db
        app -->|Dateisystem| storage
    end

    classDef actor fill:#ffffff,stroke:#334155,color:#172033,stroke-width:1.5px
    classDef system fill:#e8f1ff,stroke:#315b8a,color:#172033,stroke-width:2px
    classDef external fill:#ffffff,stroke:#64748b,color:#172033
    classDef data fill:#fff4d6,stroke:#8a6d2f,color:#172033
    class user actor
    class app system
    class oauth,routes,gemini,push,storage external
    class db data
    style canvas fill:#ffffff,stroke:#ffffff,color:#172033
    linkStyle default stroke:#334155,stroke-width:1.5px,color:#172033
```

### Vertrauensgrenzen

- Der Browser enthält nur öffentliche, gebaute Frontend-Dateien. Geheimnisse
  und API-Schlüssel verbleiben auf dem PHP-Server.
- Die REST-API prüft Session, CSRF-Token und Mandantenmitgliedschaft, bevor
  Daten geladen oder geändert werden.
- Dokumente und Avatare liegen unter `storage/` und werden durch Apache
  gegen direkten HTTP-Zugriff geschützt.
- OAuth, Routenanbieter, Gemini und Push sind optionale externe Integrationen.
  Ihre Konfiguration erfolgt ausschließlich über die Serverumgebung bzw. die
  geschützte PHP-Konfiguration.

## Laufzeitbausteine (C4 Level 2: Containers)

```mermaid
%%{init: {"themeCSS": ".edgeLabel, .edgeLabel p, .edgeLabel span { background-color: #ffffff !important; color: #172033 !important; } .edgeLabel rect { fill: #ffffff !important; }"}}%%
flowchart LR
    subgraph canvas[" "]
        direction LR
        user(["Nutzer<br/>Browser"])

        subgraph system["FeWoDashboard"]
            direction TB
            spa["React SPA<br/>TypeScript, React, Vite<br/>Statische Oberfläche und UI-Zustand"]
            api["PHP REST API<br/>PHP 8, Sessions, PDO<br/>Authentifizierung, Autorisierung und Fachlogik"]
            db[("Datenbank<br/>MySQL / SQLite")]
            storage[("Dateispeicher<br/>Geschützte Dokumente und Avatare")]
        end

        services["Optionale externe Dienste<br/>OAuth, Routen, Gemini und Web Push"]
        ci["GitHub Actions<br/>Build, Migrationen und Deployment"]

        user -->|HTTPS| spa
        spa -->|Same-origin /api<br/>JSON und Multipart| api
        api -->|PDO| db
        api --> storage
        api -->|HTTPS, bei Konfiguration| services
        ci -->|Baut nach public/| spa
        ci -->|Veröffentlicht PHP und Konfiguration| api
        ci -->|Führt nummerierte Migrationen aus| db
    end

    classDef actor fill:#ffffff,stroke:#334155,color:#172033,stroke-width:1.5px
    classDef container fill:#e8f1ff,stroke:#315b8a,color:#172033
    classDef data fill:#fff4d6,stroke:#8a6d2f,color:#172033
    classDef external fill:#ffffff,stroke:#64748b,color:#172033
    class user actor
    class spa,api container
    class db,storage data
    class services,ci external
    style canvas fill:#ffffff,stroke:#ffffff,color:#172033
    style system fill:#f8fafc,stroke:#64748b,color:#172033,stroke-width:1.5px
    linkStyle default stroke:#334155,stroke-width:1.5px,color:#172033
```

### Browser und Frontend

`src/main.tsx` startet React und rendert `App`. `App` entscheidet zwischen
Anmeldung und dem geschützten `Workspace`. `Workspace` hält den globalen
Arbeitsbereichszustand (Mandant, Ansicht, Filter, Aktualisierung) und lädt
gemeinsame Dashboarddaten. Die Fachansichten sind in kleinere Module
aufgeteilt:

| Bereich | Frontend-Module | Zuständigkeit |
| --- | --- | --- |
| Anmeldung | `AuthScreen.tsx`, `AccountSettings.tsx` | Registrierung, Login, OAuth, Konto |
| Arbeitsbereich | `Workspace.tsx`, `WorkspaceModal.tsx` | Navigation, Mandant, gemeinsamer Zustand |
| Dashboard | `FeatureViews.tsx`, `AnalyticsChart.tsx`, `TransactionTable.tsx` | Übersicht, Kennzahlen und Tabellen |
| Fachansichten | `src/features/BookingsView.tsx`, `DocumentsView.tsx`, `LoansView.tsx`, `TaxView.tsx` | Buchungen, Dokumente, Kredite und Steuern |
| Verwaltung | `TenantPanel.tsx`, `AdminPanel.tsx`, `SettingsPanel.tsx` | Mandanten, Nutzer, Einstellungen |
| Querschnitt | `api.ts`, `pushNotifications.ts`, `taxReport.ts`, `xlsx.ts` | API-Client, Push, PDF- und Tabellenexport |

Der API-Client in `src/api.ts` ergänzt jede Anfrage um den ausgewählten
`tenant_id`, sendet Sessions/Cookies und versieht schreibende Anfragen mit dem
CSRF-Header. Uploads werden als Multipart-Anfragen übertragen.

### PHP-API und Fachmodule

`public/api/index.php` ist der HTTP-Einstiegspunkt. Es lädt zuerst Bootstrap,
Hilfsfunktionen und Route-Module, normalisiert den Pfad (auch bei
`/pr-<nummer>/api`) und startet die Session. Die Route-Module kapseln die
fachlichen Endpunkte:

| PHP-Modul | Fachlichkeit |
| --- | --- |
| `transaction_routes.php` | Einnahmen, Ausgaben und Labels |
| `dashboard_routes.php`, `analytics_routes.php` | Dashboarddaten, Diagramme und Prognosen |
| `document_routes.php`, `document_helpers.php` | Upload, Download und Dokumentprüfung |
| `loan_routes.php`, `recurring_expense_routes.php` | Kredite und wiederkehrende Ausgaben |
| `tax_routes.php`, `tax_report.php` | Steuerprofile, Steuerdaten und Exporte |
| `travel_routes.php`, `travel_helpers.php` | Reisen, Nachweise und Kilometer |
| `tenant_routes.php`, `tenant_helpers.php` | Mandanten, Rollen und Einladungen |
| `oauth_helpers.php` | OAuth-Codeaustausch und Kontoverknüpfung |
| `audit_helpers.php`, `push_helpers.php` | Aktivitätsprotokoll und Benachrichtigungen |

`bootstrap.php` stellt Konfiguration, PDO-Verbindung, JSON-Antworten,
Session-Anforderungen und CSRF-Prüfung bereit. Autorisierung erfolgt zusätzlich
über Mandantenmitgliedschaft und die jeweilige Rolle (Owner, Editor oder
Viewer); die Plattformrolle `admin` ist davon getrennt.

### Daten und Migrationen

`database/migrations/` enthält je Migration eine nummerierte MySQL-Datei und
eine SQLite-Variante. `database/migrate.php` wählt anhand von `DB_DRIVER` die
passenden Dateien und protokolliert angewendete Versionen in
`schema_migrations`. MySQL-DDL wird ohne PDO-Transaktion ausgeführt, SQLite
Migrationen werden transaktional angewendet.

## Komponenten und Interaktionen (C4 Level 3)

### Frontend-Komponenten

```mermaid
flowchart LR
    App["App.tsx<br/>Session und Login"] --> Workspace["Workspace.tsx<br/>Mandant, Navigation, Zustand"]
    Workspace --> FeatureViews["FeatureViews.tsx<br/>Fachansichten"]
    FeatureViews --> Bookings["BookingsView"]
    FeatureViews --> Documents["DocumentsView"]
    FeatureViews --> Loans["LoansView"]
    FeatureViews --> Tax["TaxView"]
    Workspace --> Shared["Dashboard, Finance,<br/>Admin und Settings"]
    App --> API["src/api.ts<br/>Session, tenant_id, CSRF, Fetch"]
    Workspace --> API
    Documents --> API
    Bookings --> API
    Loans --> API
    Tax --> API
    API --> PHP["public/api/index.php"]
```

### PHP-Komponenten

```mermaid
flowchart TD
    Router["index.php<br/>Routing und Session"] --> Bootstrap["bootstrap.php<br/>Config, PDO, CSRF, Responses"]
    Router --> Tenant["tenant_routes.php"]
    Router --> Transactions["transaction_routes.php"]
    Router --> Documents["document_routes.php"]
    Router --> Loans["loan_routes.php"]
    Router --> Tax["tax_routes.php"]
    Router --> Travel["travel_routes.php"]
    Router --> Dashboard["dashboard_routes.php / analytics_routes.php"]
    Router --> OAuth["oauth_helpers.php"]
    Router --> Audit["audit_helpers.php / push_helpers.php"]
    Tenant --> DB[("MySQL / SQLite")]
    Transactions --> DB
    Documents --> DB
    Loans --> DB
    Tax --> DB
    Travel --> DB
    Dashboard --> DB
    Documents --> Files["storage/documents und storage/avatars"]
    Audit --> DB
```

## Wichtige Abläufe

### Anmeldung und Mandantenauswahl

1. `App` ruft `GET /api/session` auf und erhält Session- und CSRF-Informationen.
2. Nach dem Login lädt `Workspace` `GET /api/tenants`.
3. Die Auswahl eines aktiven Mandanten wird lokal im API-Client gesetzt und als
   `tenant_id` an Folgeanfragen angehängt.
4. Die API ermittelt die Mitgliedschaft und verweigert fehlende oder nicht
   erlaubte Zugriffe vor der Fachoperation.

### Fachdaten laden und ändern

```mermaid
sequenceDiagram
    actor User as Nutzer
    participant UI as React-Ansicht
    participant Client as src/api.ts
    participant API as PHP REST API
    participant DB as Datenbank

    User->>UI: Ansicht öffnen / Formular senden
    UI->>Client: api(path, method, body)
    Client->>API: Session-Cookie, tenant_id, ggf. X-CSRF-Token
    API->>API: Session und Mandantenrolle prüfen
    API->>DB: Prepared Query
    DB-->>API: Ergebnis
    API-->>Client: JSON
    Client-->>UI: Daten aktualisieren / Fehler anzeigen
```

### Dokumente

Dokument-Metadaten werden mandantenbezogen in der Datenbank gespeichert. Die
Datei selbst wird unter dem konfigurierten Speicherpfad abgelegt. Downloads
laufen wieder durch die API, damit Berechtigungen geprüft werden; der
Webserver liefert `storage/` nicht direkt aus.

### Deployment

Vite baut die SPA nach `public/`; dort liegen auch die PHP-Dateien der API.
GitHub Actions führt vor dem Deployment die Migrationen aus und überträgt den
öffentlichen Teil per FTPS. Die private PHP-Konfiguration wird separat
bereitgestellt. Produktionszugriffe verwenden den Root-Pfad, PR-Vorschauen
werden unter `/pr-<nummer>/` mit eigener Session-Cookie-Basis ausgeliefert und
teilen sich die konfigurierte DEV-Datenbank.

## Relevante Einstiegspunkte

| Zweck | Pfad |
| --- | --- |
| Frontend-Einstieg | `src/main.tsx`, `src/App.tsx` |
| Arbeitsbereich | `src/Workspace.tsx` |
| Frontend-API-Client | `src/api.ts` |
| API-Einstieg | `public/api/index.php` |
| API-Konfiguration und PDO | `public/api/bootstrap.php` |
| Schema-Migrationen | `database/migrate.php`, `database/migrations/` |
| Webserver-Routing und Schutz | `public/.htaccess` |
| Build-Konfiguration | `vite.config.ts` |
| Deployment | `.github/workflows/ci.yml` |
