// Globale Filter (Wohnung/Monat/Jahr/Label): URL hat Vorrang, danach die
// mandantenbezogene localStorage-Ablage, danach der aktuelle Monat (#199).
export function filterStorageKey(tenantId) {
  return `fewo-filters-${tenantId}`;
}

function validMonth(value) {
  const month = Number(value);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? String(month) : null;
}

function validYear(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? String(year) : null;
}

function validProperty(value) {
  if (value === 'all') return 'all';
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

export function sanitizeFilter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const property = validProperty(raw.property);
  const month = validMonth(raw.month);
  const year = validYear(raw.year);
  if (!property && !month && !year && typeof raw.label !== 'string') return null;
  return {
    property: property ?? 'all',
    month,
    year,
    label: typeof raw.label === 'string' ? raw.label.slice(0, 100) : '',
  };
}

export function parseFilterParams(search) {
  const params = new URLSearchParams(search);
  if (!['property', 'month', 'year', 'label'].some((key) => params.has(key))) return null;
  return sanitizeFilter({
    property: params.get('property') ?? 'all',
    month: params.get('month'),
    year: params.get('year'),
    label: params.get('label') ?? '',
  });
}

export function loadStoredFilter(tenantId) {
  if (!tenantId) return null;
  try {
    return sanitizeFilter(JSON.parse(localStorage.getItem(filterStorageKey(tenantId)) ?? 'null'));
  } catch {
    return null;
  }
}

export function storeFilter(tenantId, filter) {
  if (!tenantId) return;
  try {
    localStorage.setItem(filterStorageKey(tenantId), JSON.stringify(filter));
  } catch {
    // Speicher voll/blockiert: Filter gilt dann nur für diese Sitzung.
  }
}

export function currentPeriod(now = new Date()) {
  return { month: String(now.getMonth() + 1), year: String(now.getFullYear()) };
}

export function nextPeriod(now = new Date()) {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return { month: String(next.getMonth() + 1), year: String(next.getFullYear()) };
}

// Letzte Wohnungsauswahl fuer Erfassungsformulare (Fahrt/Beleg, #213):
// globale Auswahl hat Vorrang, bei nur einer bearbeitbaren Wohnung diese,
// sonst die zuletzt gewaehlte (localStorage), sonst keine Vorauswahl.
export function loadLastPropertyId() {
  try {
    return validProperty(localStorage.getItem('fewo-last-property')) ?? '';
  } catch {
    return '';
  }
}

export function storeLastPropertyId(propertyId) {
  const valid = validProperty(propertyId);
  if (!valid || valid === 'all') return;
  try {
    localStorage.setItem('fewo-last-property', valid);
  } catch {
    // Speicher voll/blockiert: Auswahl gilt dann nur fuer diese Sitzung.
  }
}

export function preferredPropertyId(editableIds, selectedProperty, lastPropertyId = loadLastPropertyId()) {
  const ids = editableIds.map(String);
  if (ids.includes(String(selectedProperty))) return String(selectedProperty);
  if (ids.length === 1) return ids[0];
  if (ids.includes(String(lastPropertyId))) return String(lastPropertyId);
  return '';
}
