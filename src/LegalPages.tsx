export function legalPageForPath(path: string): 'impressum' | 'datenschutz' | 'nutzungshinweis' | null {
  const page = path.replace(/\/+$/, '').split('/').pop()?.toLowerCase();
  return page === 'impressum' || page === 'datenschutz' || page === 'nutzungshinweis' ? page : null;
}

export function LegalLinks() {
  return <nav className="legal-links" aria-label="Rechtliches"><a href="impressum">Impressum</a><a href="datenschutz">Datenschutzerklärung</a><a href="nutzungshinweis">Nutzungshinweis</a></nav>;
}

export default function LegalPage({ page }: { page: 'impressum' | 'datenschutz' | 'nutzungshinweis' }) {
  return (
    <main className="legal-page">
      <header className="legal-header">
        <a className="brand" href="../">SALZ &amp; KIEFER <small>FEWO MANAGEMENT</small></a>
        <LegalLinks />
      </header>
      {page === 'impressum' ? <Impressum /> : page === 'datenschutz' ? <PrivacyPolicy /> : <UsageNotice />}
      <a className="legal-back" href="../">Zurück zur Anwendung</a>
    </main>
  );
}

function Impressum() {
  return (
    <article>
      <h1>Impressum</h1>
      <h2>Angaben gemäß § 5 DDG</h2>
      <address>
        Christian Lange<br />
        Busentscher Weg 30<br />
        15370 Fredersdorf-Vogelsdorf<br />
        Deutschland
      </address>
      <h2>Kontakt</h2>
      <p>E-Mail: <a href="mailto:dashboard@salz-und-kiefer.de">dashboard@salz-und-kiefer.de</a></p>
      <h2>Hosting und technische Umsetzung</h2>
      <p>Webhosting: <a href="https://www.1blu.de/unternehmen/unternehmensgeschichte/">1blu</a><br />Erstellt von: Christian Lange</p>
      <h2>Verantwortlich für den Inhalt</h2>
      <p>Verantwortlich nach § 18 Abs. 2 MStV:</p>
      <address>
        Christian Lange<br />
        Busentscher Weg 30<br />
        15370 Fredersdorf-Vogelsdorf<br />
        Deutschland
      </address>
      <h2>Hinweis zur Anwendung</h2>
      <p>Die Anwendung dient der Verwaltung und Übersicht von Ferienwohnungs-, Buchungs- und Finanzdaten. Sie ersetzt keine steuerliche, rechtliche oder finanzielle Beratung. Angaben und Auswertungen sind durch die Nutzerinnen und Nutzer zu prüfen.</p>
    </article>
  );
}

function PrivacyPolicy() {
  return (
    <article>
      <h1>Datenschutzerklärung</h1>
      <h2>1. Verantwortlicher</h2>
      <address>
        Christian Lange<br />
        Busentscher Weg 30<br />
        15370 Fredersdorf-Vogelsdorf<br />
        Deutschland<br />
        E-Mail: <a href="mailto:dashboard@salz-und-kiefer.de">dashboard@salz-und-kiefer.de</a>
      </address>
      <h2>2. Hosting und Serverzugriffe</h2>
      <p>Die Anwendung wird nach Angabe des Betreibers bei <a href="https://www.1blu.de/unternehmen/unternehmensgeschichte/">1blu</a> gehostet. Die konkrete juristische Vertragspartei, der Serverstandort, die eingesetzten Unterauftragnehmer und die Angaben zum Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO) sind vom Betreiber anhand seines Hosting-Vertrags zu ergänzen. Beim Aufruf können technisch erforderliche Verbindungsdaten wie IP-Adresse, Zeitpunkt, angeforderte Adresse, Referrer, Browser-/Betriebssystemangaben und HTTP-Status in Serverprotokollen verarbeitet werden. Umfang und Löschfristen richten sich nach der tatsächlichen Serverkonfiguration und den Vereinbarungen mit dem Hoster.</p>
      <h2>3. Konten, Anmeldung und Anwendungssitzung</h2>
      <p>Bei Registrierung und Nutzung werden Name, E-Mail-Adresse, gehashte Passwörter, Kontostatus und – falls hochgeladen – Profilbild verarbeitet, um Konten bereitzustellen und zu sichern. Bei der Registrierung werden außerdem Zeitpunkt und Bestätigung der Kenntnisnahme der Datenschutzerklärung und des Nutzungshinweises gespeichert. Für Anmeldung, CSRF-Schutz und optionale OAuth-Anmeldung verwendet die API ein notwendiges Sitzungs-Cookie. Es ist als HttpOnly und SameSite=Lax konfiguriert; im Produktivbetrieb wird es bei HTTPS als Secure-Cookie gesetzt. Das Cookie enthält keine Dashboarddaten. Die Anwendung speichert außerdem die gewünschte Darstellung (Hell-/Dunkelmodus) im lokalen Browser-Speicher.</p>
      <p>Rechtsgrundlage für die Bereitstellung des Nutzerkontos ist Art. 6 Abs. 1 lit. b DSGVO; Sicherheitsmaßnahmen und notwendige Protokollierung beruhen auf Art. 6 Abs. 1 lit. f DSGVO. Einwilligungsbedürftige Analyse- oder Werbe-Tracker werden von der Anwendung nicht eingebunden.</p>
      <h2>4. Vom Nutzer gespeicherte Daten</h2>
      <p>Je nach Nutzung verarbeitet die Anwendung Angaben zu Ferienwohnungen und deren Adressen, Buchungen, Fahrten, Einnahmen und Ausgaben, Krediten, Steuerübersichten, Einladungen und Mitgliedschaften sowie hochgeladene Dokumente und Belege. Diese Daten werden für die vom Nutzer angeforderten Verwaltungs-, Berechnungs-, Anzeige- und Exportfunktionen verarbeitet (Art. 6 Abs. 1 lit. b DSGVO). Daten sind für die jeweiligen Mandanten und freigegebenen Mitglieder entsprechend ihrer Berechtigungen zugänglich.</p>
      <p>Dokumente werden auf dem Server gespeichert. Beim Löschen eines Mandanten durch einen Plattformadministrator werden die diesem Mandanten zugeordneten Anwendungsdaten aus der Datenbank gelöscht; die zugehörigen Dokumentdateien werden anschließend ebenfalls entfernt. Falls Dateien technisch nicht gelöscht werden können, wird der Betreiber darauf hingewiesen. Benutzerkonten und Daten anderer Mandanten werden dadurch nicht gelöscht. Der Betreiber muss Speicherort, Sicherungszeitraum und Löschfristen von Serverprotokollen und Sicherungskopien anhand der Deployment-Konfiguration ergänzen. Bitte nur Daten und Dokumente hochladen, die für die Nutzung erforderlich sind.</p>
      <h2>5. Passwort-Wiederherstellung und optionale Anmeldedienste</h2>
      <p>Bei einer angeforderten Passwort-Wiederherstellung werden E-Mail-Adresse und ein zeitlich begrenzter Einmal-Link verarbeitet. Der Versand erfolgt über die auf dem Server konfigurierte PHP-Mail-Funktion; der Betreiber muss den tatsächlichen Mail-Dienst und dessen Datenschutzinformationen ergänzen.</p>
      <p>Wenn Google- oder Microsoft-Anmeldung eingerichtet und von Ihnen gewählt wird, werden Sie zum jeweiligen Anbieter weitergeleitet. Zur Anmeldung werden die erforderlichen OAuth-Daten (insbesondere Anmeldeanfrage, Kennung und E-Mail-Adresse) zwischen der Anwendung und dem ausgewählten Anbieter ausgetauscht. Maßgeblich sind ergänzend die Datenschutzhinweise des Anbieters: <a href="https://policies.google.com/privacy">Google</a> und <a href="https://privacy.microsoft.com/privacystatement">Microsoft</a>.</p>
      <h2>6. Optionale externe Dienste</h2>
      <p><strong>Rechnungserkennung:</strong> Wenn ein Betreiber einen Gemini-API-Schlüssel konfiguriert und Sie die Erkennung für ein Dokument starten, wird das Dokument an die Google Gemini API zur Analyse übermittelt. Ohne diesen Schlüssel versucht der Server die lokale Erkennung mit pdftotext beziehungsweise Tesseract, sofern diese Programme installiert sind. Die Erkennung erfolgt nur auf Ihre Anforderung. Vor Aktivierung des externen Dienstes muss der Betreiber die geltenden Bedingungen, Speicher-/Löschregeln, Verarbeitungsregion und gegebenenfalls Drittlandübermittlungen des konkret verwendeten Google-Dienstes prüfen und hier konkretisieren. Informationen: <a href="https://ai.google.dev/gemini-api/terms">Gemini API-Bedingungen</a>.</p>
      <p><strong>Routenberechnung:</strong> Wenn Google Maps oder OpenRouteService serverseitig konfiguriert ist und Sie eine Route berechnen, werden die dafür eingegebenen Start- und Zieladressen an den ausgewählten Anbieter übermittelt. OpenRouteService nutzt für die Geocodierung OpenStreetMap-Daten. Die Anbieter werden nur auf ausdrückliche Auswahl für eine Berechnung aufgerufen. Ergänzende Informationen: <a href="https://policies.google.com/privacy">Google</a> und <a href="https://openrouteservice.org/privacy/">OpenRouteService</a>.</p>
      <p>Für die genannten optionalen Dienste muss der Betreiber die tatsächlich aktivierten Anbieter und die jeweiligen Bedingungen zur Auftragsverarbeitung und zu möglichen Drittlandübermittlungen prüfen. Ohne entsprechende Konfiguration werden diese Funktionen nicht angeboten.</p>
      <h2>7. Empfänger und Übermittlungen</h2>
      <p>Zugriff auf gespeicherte Inhalte haben der Betreiber sowie Mitglieder, denen der jeweilige Nutzer Zugriff auf einen Mandanten erteilt hat. Hosting-, E-Mail-, OAuth-, OCR- und Routenanbieter erhalten Daten nur, soweit dies für die jeweilige Funktion erforderlich ist und der Dienst aktiviert beziehungsweise von Ihnen aufgerufen wurde. Eine Übermittlung in Länder außerhalb des Europäischen Wirtschaftsraums kann bei externen Anbietern nicht ohne Prüfung ihrer konkreten Konfiguration ausgeschlossen werden; der Betreiber muss die hierfür verwendete Rechtsgrundlage und Schutzmaßnahmen ergänzen.</p>
      <h2>8. Speicherdauer</h2>
      <p>Mandantenbezogene Daten werden bis zur Löschung des jeweiligen Mandanten gespeichert. Ein Plattformadministrator kann den Mandanten löschen; die zugehörigen Daten in der Anwendungsdatenbank werden dann gelöscht und die zugehörigen Dokumentdateien anschließend entfernt. Benutzerkonten bleiben dabei bestehen und müssen separat gelöscht werden. Technische Sicherungskopien und Serverprotokolle können nach den jeweiligen Aufbewahrungsfristen des Hosters fortbestehen; ihre konkreten Fristen muss der Betreiber anhand der Hosting- und Deployment-Konfiguration ergänzen. Gesetzliche Aufbewahrungspflichten können eine längere Speicherung einzelner geschäftlicher oder steuerrelevanter Daten erfordern.</p>
      <h2>9. Ihre Rechte</h2>
      <p>Sie haben im Rahmen der gesetzlichen Voraussetzungen das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit sowie Widerspruch gegen Verarbeitungen auf Grundlage berechtigter Interessen. Eine erteilte Einwilligung können Sie jederzeit mit Wirkung für die Zukunft widerrufen. Außerdem können Sie sich bei einer Datenschutzaufsichtsbehörde beschweren. Zuständige Aufsichtsbehörde: [Name und Kontakt der zuständigen Datenschutzaufsichtsbehörde].</p>
      <p>Für Anfragen wenden Sie sich an die oben genannte verantwortliche Stelle. Sie können außerdem die Berichtigung Ihrer Kontodaten und die Löschung Ihres Kontos beim Betreiber beantragen. Gesetzliche Pflichten und Rechte anderer Personen können einer vollständigen Löschung entgegenstehen.</p>
      <h2>10. Keine automatisierte Entscheidung</h2>
      <p>Eine automatisierte Entscheidungsfindung oder ein Profiling im Sinne von Art. 22 DSGVO findet durch die Anwendung nicht statt. Erkennungsergebnisse und Berechnungen dienen der Unterstützung und müssen von Ihnen geprüft werden.</p>
      <h2>11. Änderungen</h2>
      <p>Diese Erklärung muss angepasst werden, wenn sich Betreiber, Hosting, Speicherfristen oder aktivierte Dienste ändern. Stand: 11. November 2026.</p>
    </article>
  );
}

function UsageNotice() {
  return (
    <article>
      <h1>Nutzungshinweis</h1>
      <p>Die Anwendung wird nach bestem Wissen und Gewissen entwickelt und bereitgestellt. Die Nutzung erfolgt auf eigene Verantwortung. Berechnungen, Prognosen und erstellte Steuerunterlagen dienen der allgemeinen Information und Unterstützung. Für ihre Richtigkeit, Vollständigkeit oder Eignung im Einzelfall wird keine Garantie übernommen. Prüfe alle Ergebnisse eigenständig und lasse steuerliche oder rechtliche Fragen durch qualifizierte Fachleute beurteilen.</p>
      <p>Zwingende gesetzliche Haftung bleibt unberührt. Fehler und Verbesserungsvorschläge kannst du gern als <a href="https://github.com/outbreaker/FeWoDashboard/issues">GitHub-Issue</a> melden.</p>
    </article>
  );
}
