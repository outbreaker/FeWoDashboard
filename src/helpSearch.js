const pages = [
  {
    label: 'Überblick',
    description: 'Finanzüberblick, Kennzahlen und aktuelle Bewegungen',
    destination: 'overview',
    keywords: 'start dashboard zahlen übersicht startseite startbildschirm zusammenfassung statistik kennzahlen saldo bilanz umsatz gewinn verlust entwicklung',
  },
  {
    label: 'Ferienwohnungen',
    description: 'Ferienwohnungen, Ferienhäuser und Objektdaten verwalten',
    destination: 'properties',
    keywords: 'wohnung wohnungen objekt objekte haus zuhause immobilie ferienhaus ferienhäuser unterkunft apartment appartement portfolio adresse wohnfläche kaufpreis afa objektverwaltung anlegen erstellen hinzufügen bearbeiten verwalten',
  },
  {
    label: 'Einnahmen & Ausgaben',
    description: 'Einnahmen, Ausgaben und regelmäßige Finanzbewegungen erfassen',
    destination: 'finances',
    keywords: 'finanzen finanzübersicht buchhaltung buchhaltungskonto einnahme einnahmen eintragen erfassen verbuchen umsatz mieteinnahme vermietung auszahlung ausgabe ausgaben kosten ausgabe erfassen kosten erfassen bezahlen zahlung strom wasser internet hausgeld versicherung grundsteuer reparatur renovierung anschaffung reinigung provision plattformgebühr transaktion eintrag bewegung konto geldbetrag betrag',
  },
  {
    label: 'Buchungen',
    description: 'Buchungen, Reservierungen, Belegung und Gäste verwalten',
    destination: 'bookings',
    keywords: 'buchung buchungen booking reservierung reservierungen reservation gast gäste belegung belegungskalender kalender anreise abreise checkin checkout übernachtung aufenthalt portal airbnb booking.com buchung erfassen anlegen erstellen verwalten',
  },
  {
    label: 'Dokumente',
    description: 'Rechnungen, Belege, Nachweise und Verträge hochladen und verwalten',
    destination: 'documents',
    keywords: 'dokument dokumente datei dateien rechnung rechnungen invoice beleg belege quittung quittungen nachweis nachweise vertrag verträge handwerker handwerkerrechnung upload hochladen herunterladen anhang pdf scan archiv papierkram',
  },
  {
    label: 'Fahrten',
    description: 'Fahrten und Reisen zur Ferienwohnung ansehen und erfassen',
    destination: 'tax-travel',
    keywords: 'fahrt fahrten fahren reise reisen reisetätigkeit ausflug dienstfahrt geschäftsfahrt kilometer kilometerpauschale km strecke distanz entfernung startadresse ziel wohnung objekt besuch reise erfassen fahrt erfassen fahrtkosten reisekosten fahrtbuch fahrtenbuch',
  },
  {
    label: 'Kredite',
    description: 'Kredite, Darlehen, Zinsen und Tilgungspläne verwalten',
    destination: 'loans',
    keywords: 'kredit kredite darlehen finanzierung finanzieren bank darlehensgeber tilgung tilgungsplan tilgungsrate monatsrate zinsen zinssatz restschuld sondertilgung laufzeit annuität kredit erfassen',
  },
  {
    label: 'Steuerübersicht',
    description: 'Steuern, EÜR, Steuerberaterdaten und steuerliche Übersicht',
    destination: 'tax',
    keywords: 'steuer steuern steuerübersicht steuererklärung steuererklärungen steuerberater steuerberatung finanzamt eür einnahmenüberschussrechnung einnahmen überschussrechnung afa abschreibung abschreibungen werbungskosten steuerdaten export steuerreport jahresabschluss',
  },
];

function normalize(value) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

export function findHelpPages(query) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  return pages
    .map((page, index) => {
      const words = normalize(`${page.label} ${page.description} ${page.keywords}`)
        .split(/[^\p{Letter}\p{Number}]+/u)
        .filter(Boolean);
      const matches = terms.map((term) => words.find((word) => word === term || word.startsWith(term)));
      return { page, index, matches };
    })
    .filter(({ matches }) => matches.every(Boolean))
    .sort((left, right) => {
      const exactMatches = (matches) => matches.filter((word, index) => word === terms[index]).length;
      return exactMatches(right.matches) - exactMatches(left.matches) || left.index - right.index;
    })
    .slice(0, 5)
    .map(({ page }) => page);
}
