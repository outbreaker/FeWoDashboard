# Salz & Kiefer – FeWo Management

Responsive Finanzübersicht für Ferienwohnungen. Das Frontend wird als statische React-/TypeScript-Anwendung gebaut; die REST-API läuft mit PHP 8 und MySQL, sodass auf dem Webspace kein Node.js-Backend benötigt wird.

## Voraussetzungen

- PHP 8.1+ mit `pdo_mysql`, `fileinfo`, `mbstring` und `curl`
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

Unmittelbar vor dem FTPS-Upload setzt die Pipeline für PROD und PR-Vorschauen Datum und Uhrzeit des Deployment-Starts als UTC-Zeitstempel im `deployment-time`-Meta-Tag der gebauten `index.html`. Anmeldung und Dashboard zeigen diesen unveränderlichen Stand unten auf der Seite in `Europe/Berlin` (MEZ/MESZ). Lokale Builds ohne Pipeline-Zeitstempel werden als noch nicht deployed gekennzeichnet.

Pull Requests aus diesem Repository werden nach erfolgreicher Validierung als Artefakt gebaut und in das GitHub-Environment `DEV` deployed. Der Build-Job erhält keine Deployment-Secrets; der Deploy-Job führt die SQL-Migrationen aus dem PR-Artefakt erst nach der Environment-Freigabe mit einem Inline-PDO-Migrationsschritt aus. **Im GitHub-Environment `DEV` müssen verpflichtende Reviewer eingerichtet werden**, bevor dieses Deployment aktiviert wird: Das ausgelieferte PHP der PR läuft auf dem DEV-Webspace und erhält Zugriff auf die gemeinsame DEV-Datenbank. Dafür müssen dort dieselben Datenbank-/FTPS-Secrets wie für PROD sowie `DEV_BASE_URL` (Basis-URL der DEV-Webseite ohne abschließenden Schrägstrich) und `ADMIN_REGISTRATION_CODE` hinterlegt sein. Wenn der FTP-Account auf das Website-Document-Root beschränkt ist, kann `FTP_TARGET_DIR=/` gesetzt werden; jede Vorschau landet dann unter `/pr-<PR-Nummer>/`. Alle DEV-Vorschauen verwenden dieselbe DEV-Datenbank. Die PR-Konfiguration liegt in ihrem Vorschauordner und wird durch dessen `.htaccess` geschützt. Der Workflow deployt keine Fork-PRs.

MySQL-DDL wird nicht transaktional ausgeführt. Die Google-Anmeldemigration prüft daher vorhandene Indizes vor dem Anlegen/Löschen, damit ein bereits geändertes DEV-Schema oder eine teilweise ausgeführte Migration erneut verarbeitet werden kann. CI prüft diese Zustände und Wiederholungen gegen einen isolierten MySQL-8-Service.

Nach dem Merge eines Repository-PRs entfernt `cleanup-pr.yml` ausschließlich dessen `pr-<PR-Nummer>`-Ordner einschließlich der PR-Konfiguration per FTPS aus dem DEV-Webspace. Der Cleanup verwendet die FTPS-Secrets und Freigaben des Environments `DEV`, führt keinen PR-Code aus und ist mit DEV-Deployments serialisiert. Bereits geschlossene PRs werden nicht erneut hochgeladen; ohne Merge geschlossene PRs behalten ihre Vorschau. Die gemeinsame DEV-Datenbank und andere Vorschauordner bleiben unverändert.

## Enthaltene Funktionen

- Registrierung und Anmeldung mit PHP-Sessions, `password_hash`, SameSite-/HttpOnly-Cookies und CSRF-Prüfung; Datenschutzerklärung und Nutzungshinweis müssen bei der Registrierung bestätigt werden
- Erstes Administratorkonto nur mit `ADMIN_REGISTRATION_CODE`; weitere Registrierungen sind direkt aktiv und erhalten nur Zugriff auf ihre Mandanten
- Mandantenverwaltung mit Owner-/Editor-/Viewer-Rollen, einmalig verwendbaren Einladungen und zusätzlicher Plattform-Adminrolle
- Optional konfigurierter OAuth-Login via Google und Microsoft; Redirect-URLs: `/api/oauth/google/callback` und `/api/oauth/microsoft/callback`
- Mandantenbezogene Ferienwohnungen sowie Einnahmen- und Ausgabenerfassung
- Kreditverwaltung mit Tilgungsplan und Sondertilgungen; regelmäßige Ausgaben mit monatlichem, vierteljährlichem, halbjährlichem oder jährlichem Intervall
- Buchungsimport aus CSV/XLSX mit Dublettenerkennung und Belegungskalender
- Geschützte Dokumentablage außerhalb des Web-Roots (PDF/JPG/PNG/XLSX/DOCX), Dublettenerkennung pro Ferienwohnung und Löschen mit Bearbeitungsrechten
- AfA-, Grundsteuer- und EÜR-Übersicht
- Flexible Diagramme für Tages-/Wochen-/Monats-/Quartals-/Jahresgruppen, Balken/Linie sowie historische und saisonale Prognosen mit Jahresübersicht für das laufende und bis zu vier Folgejahre
- CSV- und XLSX-Finanzexport sowie Jahres-Steuerübersicht mit direktem Excel- und PDF-Download
- Passwort-zurücksetzen per Einmal-Link (Mailzustellung benötigt PHP-Mail-Konfiguration)
- MySQL-Migrationen und strikte Parameterbindung über PDO

### Mandanten, Mitglieder und Plattformadministration

Bei **Konto erstellen** optional einen neuen Mandanten anlegen (automatisch **Owner**) oder einen Einladungscode einlösen. Ohne Auswahl entsteht ein aktives Konto ohne Zugriff auf fremde Daten. Unter **Mandanten & Mitglieder** kann jeder angemeldete Benutzer später weitere Mandanten erstellen oder Einladungen annehmen. Die Auswahl **Mandant** oben wechselt den Arbeitsbereich; Ferienwohnungen, Dokumente, Finanzen und Reports beziehen sich auf diesen Mandanten.

| Rolle | Berechtigungen |
|---|---|
| Admin (zusätzliche Plattformrolle) | Alle Mandanten konfigurieren, Mitglieder und Einladungen verwalten, Mandanten sperren/entsperren und endgültig löschen; Konten verwalten und weitere Admins benennen. Kein automatischer Zugriff auf Wohnungsdaten, Buchungen, Kredite, Dokumente, Finanzen oder Reports. |
| Owner (je Mandant) | Neue Ferienwohnungen anlegen, bestehende Daten bearbeiten, Mitglieder entfernen und deren Rolle ändern; Einmalcodes für Editor, Viewer oder weitere Owner erzeugen und widerrufen. |
| Editor (je Mandant) | Bestehende Ferienwohnungen und deren Daten bearbeiten, Dokumente hochladen, Reports erstellen; keine neuen Ferienwohnungen und keine Mitgliederverwaltung. |
| Viewer (je Mandant) | Alle Wohnungsdaten, Dokumente und Reports einschließlich Downloads/Exporten lesen; nichts verändern. |

Ein Konto kann in beliebig vielen Mandanten unterschiedliche Rollen besitzen. Admins können zusätzlich ausdrücklich als Owner, Editor oder Viewer Mitglied sein, etwa durch eine Einladung. Die Plattformrolle allein erzeugt keine Mitgliedschaft und übersteuert keine Mandantenrolle: Ein Admin mit Viewer-Mitgliedschaft darf Daten nur lesen, mit Editor-Mitgliedschaft bearbeiten und erst als Owner neue Ferienwohnungen anlegen. Er kann unabhängig davon weiterhin Mandanten und Mitglieder administrieren. Erstellt ein Admin selbst einen neuen Mandanten, wird er wie jeder Ersteller ausdrücklich dessen Owner. **Nutzerverwaltung** regelt ausschließlich den Kontostatus und die zusätzliche Adminrolle; die Mandantenrollen werden unter **Mandanten & Mitglieder → Verwalten** vergeben. Das eigene Plattformkonto kann dort nicht geändert werden; mindestens ein aktiver Admin und je Mandant ein aktiver Owner bleiben erhalten. Vor dem Deaktivieren eines alleinigen Owners muss ein weiterer aktiver Owner benannt werden.

Die Arbeitsbereichsauswahl zeigt nur aktive Mandanten mit eigener Owner-/Editor-/Viewer-Mitgliedschaft. Alle übrigen Mandanten bleiben für Plattformadministratoren unter **Mandanten & Mitglieder** verwaltbar, ohne ihre Wohnungs- oder Finanzdaten zu laden. Bestehende explizite Mitgliedschaften bleiben unverändert; eine Migration ist für diese Trennung nicht erforderlich.

Einladungscodes sind zufällige 256-Bit-Werte, werden nur direkt nach dem Erzeugen angezeigt und ausschließlich gehasht gespeichert. Die erfolgreiche Registrierung bzw. Annahme durch ein bestehendes Konto verbraucht den Code atomar zusammen mit der Mitgliedschaft. Fehlgeschlagene Registrierungen verbrauchen ihn nicht. Die Liste zeigt offene, verbrauchte und widerrufene Einladungen. Wer bereits Mitglied ist, ändert seine Rolle nicht über einen weiteren Code, sondern durch einen Owner.

Gesperrte Mandanten sind für alle Rollen vom Wohnungsdatenzugriff ausgeschlossen; Admins können sie weiterhin verwalten, entsperren oder löschen. Das Entfernen eines Mitglieds und Rollenänderungen wirken serverseitig auch auf bestehende Sitzungen. Das Löschen eines Mandanten erhält die Benutzerkonten und andere Mandanten.

Migration **012_tenants** ordnet bestehende Wohnungen je bisherigem Eigentümer einem Mandanten zu und macht diesen zum Owner. Bisherige Objektfreigaben werden zu Mitgliedschaften: höchstes Bearbeitungsrecht innerhalb des Mandanten ergibt **Editor**, reines Leserecht **Viewer**. **Dadurch gilt die bisherige Objektfreigabe künftig für alle Wohnungen desselben Mandanten**; diese Mitgliedschaften nach dem Upgrade prüfen. Für getrennte Personenkreise separate Mandanten verwenden. Der vorhandene Admin bleibt Plattformadmin. Alte `property_access`-Einträge und `can_create_properties` bleiben aus Kompatibilitätsgründen gespeichert, vergeben aber keine Rechte mehr; `/admin/property-access` wird nicht mehr unterstützt.

Die Oberfläche nennt die bearbeitende Mandantenrolle **Editor**. Ihr bestehender API-/Datenbankwert `user` bleibt zur Kompatibilität mit Mitgliedschaften und offenen Einladungen unverändert; die Plattformrolle `user` ist davon unabhängig.

Die API akzeptiert `X-Tenant-ID` oder `tenant_id` als Queryparameter zur Mandantenauswahl (auch bei Downloads). Ohne Auswahl liefern Lese-Endpunkte alle zugänglichen aktiven Mandanten; zum Anlegen einer Ferienwohnung ist die Auswahl verpflichtend. Mitgliedschaft und Schreibrechte werden unabhängig von der Oberfläche serverseitig geprüft.

Rechnungserkennung: In der Dokumentenliste liest „Betrag erkennen“ den Rechnungsbetrag aus PDF/JPG/PNG; erst nach Bestätigung wird eine Einnahme oder Ausgabe angelegt. Mit dem optionalen Secret `GEMINI_API_KEY` (kostenloser Google-AI-Studio-Key, Modellwahl unter „Einstellungen“ (nur Admins), Standard `gemini-3.8-flash`) wird die Datei zur Auswertung an die Gemini-API gesendet; ohne Key nutzt die App – falls auf dem Server installiert – `pdftotext`/`tesseract`.

Nach einer bestätigten Buchung zeigt das Dokument ein **✓ €**-Icon mit „Einnahme erzeugt“ bzw. „Ausgabe erzeugt“. Wiederholte Bestätigungen erzeugen keine zweite Buchung. „Löschen“ entfernt nach Rückfrage den Archiveintrag und die Datei, nicht die erzeugte Buchung. Frühere Buchungen hatten keine Dokumentverknüpfung und können daher nicht nachträglich zuverlässig markiert werden. Die Dublettenerkennung vergleicht Dateiinhalte je Ferienwohnung, auch bei umbenannten Dateien und älteren Dokumenten; vorhandene Duplikate bleiben zum manuellen Löschen erhalten.

Uploads sind auf 10 MB begrenzt. `public/.user.ini` setzt für PHP-FPM/CGI `upload_max_filesize=10M` und `post_max_size=12M`; der Docker-Container verwendet dieselben Werte. Bei anderen PHP-Betriebsarten oder strengeren Hosting-/Proxy-Limits muss der Betreiber diese Grenzen entsprechend konfigurieren. XLSX/DOCX werden auch akzeptiert, wenn die MIME-Erkennung sie als ZIP-Container meldet.

OAuth benötigt die optionalen GitHub-Environment-Secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID` und `MICROSOFT_CLIENT_SECRET`; die jeweilige Callback-URL muss beim Anbieter eingetragen werden. Die gewünschte Designreferenz `https://test.outbreaker.org/` war aus dieser Laufumgebung nicht erreichbar (DNS-Auflösung fehlgeschlagen), daher konnte das Design nicht verlässlich an deren konkrete Optik angepasst werden.

Die Prognose ist im Dashboard unter „Überblick“ → „Einnahmen & Ausgaben“ im Auswahlfeld „Prognose“ zu finden. Sie verwendet Durchschnittswerte gespeicherter Monatsdaten; die saisonbereinigte Variante vergleicht denselben Kalendermonat der Historie. Die Jahresübersicht kombiniert im laufenden Jahr bisherige Buchungen mit der Prognose der verbleibenden Monate. Regelmäßige Ausgaben aus „Finanzen“ werden in zukünftigen Prognosemonaten berücksichtigt, aber nicht automatisch als bezahlte Transaktionen gebucht. Eine vollständige externe Steuerberater-Schnittstelle oder echte Kalender-/Booking-Provider-Integration ist nicht enthalten.

### Jahresübersicht für die Steuererklärung

Unter **Steuern & EÜR** oben die Ferienwohnung (oder alle zugänglichen Wohnungen) und im Feld **Steuerjahr** das Jahr zwischen 2000 und 2100 wählen. Der Bericht umfasst unabhängig vom Dashboard-Monatsfilter immer Januar bis Dezember. **Ansicht** wechselt zwischen **Monatsdetails** und **Jahressummen**. Er zeigt Einnahmen und Ausgaben je Kategorie, Steuergruppen, Grundsteuer, Abschreibung, Fahrten (Anzahl und Kilometer) und Belegung. Einnahmen werden nach **Mieteinnahmen**, **Reinigungspauschalen**, unaufgeteilten Buchungseinnahmen und sonstigen Einnahmen ausgewiesen. Ausgaben sind nach **Betriebskosten**, **Finanzierungskosten (Zinsen)**, **Instandhaltung/Anschaffungen**, **Vertrieb/Provisionen**, Tilgung/unaufgeteilten Kreditraten und sonstigen Ausgaben gruppiert. Unbekannte Kategorien werden nicht weggelassen. Gruppen sind Zwischensummen, keine zusätzlichen Buchungen.

**Excel exportieren** lädt eine `.xlsx`-Datei mit 15 Blättern: Monats-/Jahresübersicht, vollständige Zahlungs-Einzelposten, AfA, Kreditplan und Kreditplan-Einzelposten, Einnahmen-/Ausgabengruppen, Fahrten-Monatswerte und Fahrten-Einzelposten, Fahrtbelege, Belegung, Jahressummen, Vermietungen, Objektdaten, Mandanten-/Steuerberaterangaben und Hinweise. **PDF exportieren** enthält dieselben Daten als mehrseitigen Bericht im A3-Querformat. **CSV exportieren** im Steuerreport enthält alle Dimensionen als rechteckiges Langformat mit Steuerjahr, Bereich, Wohnung, Zeitraum/Datum, Posten, Wert, Einheit, Hin-/Rückkilometern und Beschreibung/Quelle (UTF-8, Semikolon, Formel-Escaping). Exporte enthalten unabhängig von Ansicht und Tabellenseite immer beide Ansichten und alle Jahres-Einzelposten. Bei mehr als 100.000 Einzelposten pro Blatt bricht Excel mit einem Hinweis ab statt Daten zu kürzen. Die älteren Finanz-/EÜR-CSV-API-Routen bleiben reine Beleglisten.

Die Steuerberechnung verwendet nur erfasste Zahlungen; regelmäßige Kosten, Grundsteuer-Fälligkeiten und berechnete Kreditraten sind keine Zahlungsbelege. Kreditplanwerte einschließlich Sondertilgungen erscheinen separat und erhöhen die Steuersummen nicht. Tatsächliche Zinszahlungen bitte als **Zinsen**, Tilgungen als **Tilgung** erfassen; unaufgeteilte **Kreditrate**, **Tilgung** und **Anschaffungen** werden nicht sofort abgezogen. Die Entscheidung über Aktivierung/Sofortabzug (auch Reparaturen/Renovierungen) trifft der Steuerberater. Ergebnisse sind ausdrücklich **vorläufig und vor Eigennutzungsaufteilung**. Separat erfasste Grundsteuerzahlungen werden berücksichtigt, außer es gibt bereits eine Grundsteuer-Ausgabe mit derselben Wohnung, demselben Datum und Betrag (bestehende Dublettenregel).

Für die neue Erfassung stehen **Mieteinnahmen** und **Reinigungspauschale** sowie **Provisionen/Plattformgebühren** zur Verfügung. Alte Airbnb-/Booking.com-/Direktbuchungszahlungen bleiben ausdrücklich unaufgeteilt: ein Reinigungsanteil oder Bruttoerlös lässt sich nicht aus Nettoauszahlungen erraten. Buchungsimporte werden nur für die Belegung ausgewertet und erzeugen keine bezahlte Transaktion. Bruttomiete, Reinigung und Provisionen korrekt erfassen; alte Nettozahlungen dabei nicht zusätzlich zählen.

Im Steuerreport können pro Mandant Steuerdaten und Steuerberaterkontakt (Mandantenname/-anschrift, Steuer-IDs und Kontaktdaten) hinterlegt werden. Die Angaben sind tenant-spezifisch und erscheinen in den Exporten. Vermietungszeiträume sowie Buchungsbetrag, Gebühren und Auszahlung werden separat ausgewiesen und nicht zu den erfassten Zahlungseingängen addiert. Die Objektdaten umfassen Kaufpreis, Gebäudewert, Inventar, Kaufdatum, Wohnfläche und Gebäude-/Grundanteile.

Die optionale Steuerprognose unterstützt 2025 und 2026 und schätzt die Einkommensteuer nach § 32a EStG anhand des voraussichtlichen zu versteuernden Einkommens, des Vermietungsergebnisses und der Zusammenveranlagung. Erwartete Einkommensteuerzahlungen für das Gesamtjahr können zusätzlich angegeben werden, um eine grobe Differenz zwischen Steuer und Zahlungen zu schätzen; ohne diese freiwillige Angabe zeigt die Prognose keinen Erstattungs-/Nachzahlungsbetrag. Die Steuerklasse wird angezeigt, aber nicht zur Berechnung der Jahressteuer verwendet und reicht allein nicht aus, um den Lohnsteuerabzug zu bestimmen. Solidaritätszuschlag, Kirchensteuer, Steuerermäßigungen und weitere individuelle Besteuerungsmerkmale sind nicht enthalten; die Prognose ist keine Steuerberatung und keine vollständige Erstattungsberechnung.

**Lohnsteuerbescheinigung statt vollständiger Steuererklärung:** Im Modus **Lohnsteuerbescheinigung manuell übertragen** werden nur die relevanten Arbeitgeberfelder **Nr. 3** (Bruttoarbeitslohn ohne Versorgungsbezüge), **Nr. 23a** (Arbeitnehmeranteil gesetzliche Rentenversicherung), **Nr. 25** (gesetzliche Krankenversicherung, nicht private Versicherung) und **Nr. 26** (soziale Pflegeversicherung) für sich selbst und bei Zusammenveranlagung optional für den Ehe-/Lebenspartner erfasst. Jahreswerte mehrerer regulärer Arbeitgeber zusammenzählen; Zahlen wie `60.000,50` sind zulässig. Keine Identitätsfelder, kein Dokumentupload, keine KI. **Nr. 4** (Lohnsteuer) wird nicht erhoben, weil sie für die isolierte Steuerdifferenz nicht benötigt wird. Sämtliche Gehaltswerte und Ergebnisse bleiben nur im Arbeitsspeicher der Ansicht, ohne API-Aufruf, Browser-/Datenbankspeicherung oder Aufnahme in Mandantenprofil und Excel/PDF/CSV. Bei Mandanten-, Wohnungs- oder Jahreswechsel sowie Neuladen der Berichtsdaten werden Eingaben und Ergebnisse verworfen; Änderungen an Eingaben/Modus/Veranlagung machen die Prognose ungültig. Ohne Zusammenveranlagung werden Partnerwerte gelöscht und nicht einbezogen.

Das Bescheinigungsjahr ist mit dem Vorjahr des gewählten Prognosejahrs vorbelegt. Es dient nur als Herkunftshinweis: Für das Prognosejahr werden **unveränderte Jahresgehälter und Beiträge** angenommen, ohne automatische Skalierung. Berücksichtigt werden:

- Arbeitnehmer-Pauschbetrag **1.230 € je Arbeitnehmer**, höchstens dessen Arbeitslohn, nach [§ 9a EStG](https://www.gesetze-im-internet.de/estg/__9a.html). Höhere tatsächliche Werbungskosten werden nicht berücksichtigt.
- Arbeitnehmer-Rentenbeiträge zu **100 %** für reguläre Arbeitnehmer mit gleichen Arbeitgeber-/Arbeitnehmeranteilen. Nr. 23a darf den regulären Jahres-Arbeitnehmerhöchstbeitrag **8.983,80 € (2025)** bzw. **9.430,20 € (2026)** nicht überschreiten; darüber wird auf den bekannten-zvE-Modus verwiesen. Grundlage: Jahres-Beitragsbemessungsgrenze allgemeine Rentenversicherung **96.600 € / 101.400 €**, Beitragssatz **18,6 %**, Arbeitnehmerhälfte **9,3 %**. Bei dieser Beschränkung bleiben Arbeitnehmer- und Arbeitgeberbeiträge zusammen unter dem Sonderausgaben-Höchstbetrag nach [§ 10 Abs. 3 EStG](https://www.gesetze-im-internet.de/estg/__10.html) (knappschaftliche Rentenversicherung); nach Abzug des steuerfreien Arbeitgeberanteils bleiben die eingegebenen Arbeitnehmerbeiträge vollständig abzugsfähig. Keine zusätzlichen Altersvorsorgebeiträge/Rürup-Verträge im Modell.
- Gesetzliche Basis-Krankenversicherung nach [§ 10 Abs. 1 Nr. 3 EStG](https://www.gesetze-im-internet.de/estg/__10.html), bei Anspruch auf Krankengeld (standardmäßig aktiviert) **4 % Kürzung**; soziale Pflegeversicherung vollständig. Keine Erstattungen, Zuschüsse oder Zusatzbeiträge außerhalb der übertragenen Arbeitnehmerwerte.
- Sonderausgaben-Pauschbetrag nach [§ 10c EStG](https://www.gesetze-im-internet.de/estg/__10c.html): **36 € einzeln / 72 € gemeinsam**, nicht zusätzlich 36 € pro nicht arbeitendem Partner im Einzelmodus.

**Nr. 27 (Arbeitslosenversicherung) und andere sonstige Vorsorgeaufwendungen werden bewusst nicht erhoben/abgezogen**, auch wenn der Höchstbetrag von grundsätzlich 1.900 € für Arbeitnehmer (§ 10 Abs. 4 EStG) noch nicht durch Basis-Kranken-/Pflegebeiträge ausgeschöpft ist. Basis-Kranken-/Pflegebeiträge bleiben auch oberhalb dieses Höchstbetrags abziehbar. Diese Vereinfachung kann die isolierte Entlastung verändern. Sonderfälle wie Versorgungsbezüge/Pension, private Versicherung, Steuerklasse-II-Entlastung, ungleiche Rentenanteile, Progressionsvorbehalt, andere Einkünfte oder weitere individuelle Abzüge gehören in den weiterhin verfügbaren Modus **Bekanntes zu versteuerndes Einkommen**; dort werden keine Bescheinigungsabzüge automatisch vorgenommen.

Die Rechnung vergleicht den unveränderten [Einkommensteuertarif nach § 32a EStG](https://www.gesetze-im-internet.de/estg/__32a.html) ohne und mit dem vorläufigen Vermietungsergebnis nach AfA (Splitting bei Zusammenveranlagung). Negative Bemessungsgrundlagen werden erst nach Einbeziehung der Abzüge und des Vermietungsergebnisses auf null begrenzt; kein Verlustvor-/rücktrag. Ein Verlust zeigt **„Zusätzliche Einkommensteuerentlastung durch Wohnung (Prognose)“**, ein Gewinn eine zusätzliche Belastung, fehlende Tarifwirkung null. **Kein Gesamterstattungsbetrag**: `estimatedRefund` bleibt im Bescheinigungsmodus `null`. Das vorläufige Ergebnis wird vollständig der Person/dem Haushalt zugerechnet und als steuerlich anerkannt/abziehbar angenommen; Eigentumsanteile, Eigennutzung und Verlustanerkennung sind gesondert zu prüfen. Kein garantierter Steuervorteil, keine vollständige Steuererklärung.

Weitere Rechtsgrundlagen für reguläre Rentenbeiträge: [§ 159 SGB VI (Beitragsbemessungsgrenze)](https://www.gesetze-im-internet.de/sgb_6/__159.html), [§ 168 SGB VI (Beitragstragung)](https://www.gesetze-im-internet.de/sgb_6/__168.html) und die jährlichen Sozialversicherungsrechengrößen-Verordnungen. Die Quellenlinks sind Rechtsverweise, keine behauptete Live-Verifikation: Beim Implementieren waren die amtlichen Seiten wegen DNS-/Netzwerkbeschränkungen nicht abrufbar. Vor verbindlicher Nutzung aktuelle Rechtslage fachlich prüfen.

#### Fahrten und Routenanbieter

Unter **Buchung** sowie im Steuerreport gibt es **Wohnungseinstellungen & Fahrten**. Wohnung auswählen, **Meine Startadresse für diese Wohnung** speichern und die Zieladresse über **Ferienwohnungen → Bearbeiten** hinterlegen. Startadressen sind je Benutzer/Wohnung privat; im gemeinsamen Report stehen nur Datum, Zweck, Kilometer und Streckenquelle, nicht die private Adresse. Eine Fahrt kann als Hinfahrt, Rückfahrt oder Hin- und Rückfahrt erfasst werden. Google Maps oder OpenRouteService berechnen beide Richtungen unabhängig; Werte werden serverseitig aus dem berechneten Ergebnis übernommen. Bei Adressänderungen oder nach 30 Minuten muss neu berechnet werden. Gespeicherte Fahrten behalten Adress-, Kilometer- und Anbieter-Snapshots, sodass frühere Jahresreports unverändert bleiben. Fehlerhafte Fahrten können gelöscht und neu erfasst werden.

Für Google Maps muss **GOOGLE_MAPS_API_KEY** in den GitHub-Environments **DEV** und **PROD** (oder als PHP-Prozessumgebung) gesetzt und in Google Cloud die **Routes API** aktiviert sein. Google kann Abrechnung und Quoten voraussetzen. Für OpenRouteService ist **OPENROUTESERVICE_API_KEY** als optionales Secret in denselben Environments oder als PHP-Prozessumgebung zu setzen; den Schlüssel gibt es über das OpenRouteService-Entwicklerportal. Die Anbieter erscheinen nur, wenn ihr jeweiliger Key konfiguriert ist. Beide Keys bleiben ausschließlich serverseitig in der geschützten PHP-Konfiguration, niemals im Frontend; geeignete API- und IP-Einschränkungen werden empfohlen. OpenRouteService verarbeitet Adressen mit seiner Geocoding-API und berechnet die Straßenroute mit `driving-car`; bei Verwendung ist die OpenStreetMap-Datenquelle zu nennen (© OpenStreetMap contributors). Kontingente, Tarife und Nutzungsbedingungen des Anbieters können sich ändern und sollten vor Aktivierung geprüft werden. Ohne konfigurierten Anbieter, bei Fehler oder fehlender Route wird ausdrücklich abgebrochen, nicht per Luftlinie geschätzt. Abweichende tatsächliche Kilometer können mit Pflichtangabe einer Quelle/Begründung manuell erfasst werden. Fahrten sind Nachweise, keine automatische Kilometerpauschale oder bezahlte Ausgabe.

#### Belegung und Eigennutzung

Der Kalender erfasst explizit **Eigennutzung** und **sonstige Sperrung / ungeklärt**. Bestehende Sperrungen bleiben ungeklärt; sie lassen sich im Kalender zuordnen oder löschen. Der Report zählt vermietete Tage, freie Leerstandstage, Eigennutzung, sonstige Sperrungen und Konflikttage monatlich/jährlich sowie je Wohnung. Anreise inklusive, Abreise exklusiv; überschneidende Buchungen zählen pro Wohnung/Tag einmal, Schaltjahre und Zeitumstellungen korrekt. Vermietung hat bei widersprüchlichen Altbeständen Vorrang; Konflikte werden separat gewarnt. Vermietung + Leerstand + Eigennutzung + sonstige Sperrungen ergeben die Kalendertage. Bei mehreren Wohnungen sind aggregierte Werte **Wohnungstage**, nicht unterschiedliche Tage.

Fehlende Buchungen/Eigennutzungen sind nicht automatisch nachweislich Leerstand. Der Kalender betrachtet das ganze Jahr; Erwerb, Verkauf, Vermietungsbereitschaft und Belegungs-Vollständigkeit sind zu prüfen. Eine steuerliche Kostenaufteilung wird bewusst nicht automatisch aus dieser Statistik berechnet.

Die vereinfachte AfA verwendet Kaufpreis, Gebäudeanteil, Inventarpreis und AfA-Satz aus den Objektdaten. Im Kaufjahr beginnt sie im Kaufmonat; die Jahres-AfA wird centgenau auf die aktiven Monate verteilt. Diese Übersicht ersetzt keine Steuerberatung: insbesondere Inventar-AfA, Kaufnebenkosten, Eigennutzung und individuelle Abziehbarkeit fachlich prüfen lassen.

### Google-Anmeldung und zusätzliche Adresse

Für PROD muss beim Google-OAuth-Webclient unter **Autorisierte Weiterleitungs-URIs** exakt `https://dashboard.salz-und-kiefer.de/api/oauth/google/callback` eingetragen sein. Die JavaScript-Quelle `https://dashboard.salz-und-kiefer.de` allein genügt nicht. DEV-Vorschauen benötigen ihre eigene vollständige Callback-URL mit `/pr-<PR-Nummer>/api/oauth/google/callback`.

Unter **Einstellungen → Google-Anmeldung** können aktive Benutzer eine zusätzliche Google-E-Mail-Adresse hinterlegen, ändern oder durch Leeren des Feldes entfernen. Das aktuelle Dashboard-Passwort muss bestätigt werden. Die Hauptadresse für Passwort-Anmeldung, Passwort-Reset, Daten und Rechte bleibt unverändert. Eine Adresse darf keinem anderen Konto als Haupt- oder Google-Anmeldeadresse zugeordnet sein. `gmail.com` und `googlemail.com` werden nicht automatisch gleichgesetzt; trage die tatsächlich von Google übermittelte Adresse ein.

Beim Ändern oder Entfernen der zusätzlichen Adresse werden bisherige Google-Verknüpfungen dieses Kontos aufgehoben. Die nächste Anmeldung verknüpft das Konto erneut anhand der Hauptadresse oder der aktuellen zusätzlichen Adresse. Beide Google-Konten können anschließend parallel verwendet werden; Microsoft-Verknüpfungen bleiben unverändert.

Google-Anmeldungen mit bestätigter E-Mail-Adresse werden einem vorhandenen Konto zugeordnet. Existiert noch keines, wird ein normales aktives Benutzerkonto ohne Mandantenzugriff angelegt. Anschließend kann es unter **Mandanten & Mitglieder** einen Mandanten erstellen oder eine Einladung annehmen. Bereits bestehende Konten mit Status `pending` müssen weiterhin durch einen Administrator aktiviert werden. Die Admin-Ersteinrichtung muss über **Konto erstellen** mit `ADMIN_REGISTRATION_CODE` erfolgen; Google-Registrierungen können sie nicht umgehen. Deaktivierte Konten bleiben gesperrt.

Neue Google-Konten erhalten ein zufälliges, nicht ausgegebenes Passwort. Für eine spätere Passwort-Anmeldung oder Änderungen der zusätzlichen Google-Adresse kann über **Passwort vergessen?** ein eigenes Passwort gesetzt werden; dafür muss der PHP-Mailversand funktionieren. Fehler beim OAuth-Callback werden mit einem nicht sensitiven Grund im PHP-Fehlerprotokoll und einer passenden Meldung auf dem Anmeldebildschirm angezeigt.

Migration `010_google_login_emails` ergänzt die zusätzlichen Adressen und erlaubt mehrere Google-Identitäten pro Konto. Die bestehenden Migrationen im Deployment wenden sie automatisch an.

## Prüfungen

Die Monatsausgaben und Diagramme berücksichtigen gebuchte Ausgaben sowie geplante Kreditraten (Zins und Tilgung, einschließlich Sondertilgungen) und aktive regelmäßige Ausgaben. Tages- und Wochenansichten verwenden die jeweiligen Fälligkeitstermine; bei Monatsende wird der Tag auf den letzten gültigen Monatstag begrenzt. „Gewinn gesamt“ ist der kumulierte Liquiditätsüberschuss bis heute einschließlich dieser Kosten, kein steuerlicher Gewinn. Die Monatssumme umfasst den gesamten gewählten Monat. Die Planwerte erzeugen keine bezahlten Transaktionen; dieselben Kosten sollten deshalb nicht zusätzlich manuell als Ausgabe gebucht werden.

- `npm run build` – TypeScript-Prüfung und produktiver Frontend-Build
- `npm test` – PHP-Validierungstests sowie Finanz-, Dokument-, OAuth- und Mandanten-API-Regressionstests mit isolierten SQLite-Datenbanken; OAuth-Tests verwenden simulierte Anbieterantworten ohne externe Anmeldungen
- `MYSQL_TEST_DSN='mysql:host=127.0.0.1;port=3306;charset=utf8mb4' MYSQL_TEST_USER=root MYSQL_TEST_PASSWORD=... php tests/mysql_migrations.php` – MySQL-Migrationschecks; benötigt einen Testserver und Rechte zum Erstellen/Löschen einer zufällig benannten, isolierten Testdatenbank
- `npm run test:exports` – nach `npm ci`: XLSX-/PDF-Regressionstests für vollständige Einzelposten, Monats-/Jahressummen und mehrseitige PDFs
- `npm run test:deployment` – Anzeige des Pipeline-Zeitstempels, deutsche Winter-/Sommerzeit und lokale Builds ohne Deployment
- `find public database tests -name '*.php' -print0 | xargs -0 -n1 php -l` – PHP-Syntaxprüfung