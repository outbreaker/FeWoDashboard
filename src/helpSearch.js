const pages = [
  {
    label: 'Überblick',
    description: 'Finanzüberblick und aktuelle Bewegungen',
    destination: 'overview',
    keywords: 'start dashboard zahlen übersicht',
  },
  {
    label: 'Ferienwohnungen',
    description: 'Objekte und Wohnungsdaten verwalten',
    destination: 'properties',
    keywords: 'wohnung wohnungen objekt objekte haus zuhause immobilie',
  },
  {
    label: 'Einnahmen & Ausgaben',
    description: 'Finanzbewegungen und regelmäßige Ausgaben',
    destination: 'finances',
    keywords: 'finanzen buchhaltung einnahme einnahmen ausgabe ausgaben kosten zahlung strom hausgeld',
  },
  {
    label: 'Buchungen',
    description: 'Buchungen und Gäste verwalten',
    destination: 'bookings',
    keywords: 'buchung buchungen booking reservierung reservierungen gast gäste belegung',
  },
  {
    label: 'Dokumente',
    description: 'Rechnungen, Belege und Verträge hochladen',
    destination: 'documents',
    keywords: 'dokument dokumente rechnung rechnungen invoice belege beleg handwerker handwerkerrechnung upload hochladen',
  },
  {
    label: 'Fahrten',
    description: 'Fahrten ansehen und neue Fahrten erfassen',
    destination: 'tax-travel',
    keywords: 'fahrt fahrten reise reisen fahrt zur wohnung dienstfahrt kilometer km strecke',
  },
  {
    label: 'Kredite',
    description: 'Kredite und Tilgungspläne verwalten',
    destination: 'loans',
    keywords: 'kredit kredite darlehen bank tilgung zinsen',
  },
  {
    label: 'Steuerübersicht',
    description: 'Steuern, EÜR und Steuerberaterdaten',
    destination: 'tax',
    keywords: 'steuer steuern steuerübersicht steuerberater eür afa',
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
    .filter((page) => {
      const searchableText = normalize(`${page.label} ${page.description} ${page.keywords}`);
      return terms.every((term) => searchableText.includes(term));
    })
    .slice(0, 5);
}
