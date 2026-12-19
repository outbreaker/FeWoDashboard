export function parseDecimalInput(value: string, decimals = 2): number | null {
  const input = value.trim();
  if (!input) return null;

  let normalized: string;
  if (input.includes(',')) {
    if (!new RegExp(`^\\d+(?:\\.\\d{3})*(?:,\\d{0,${decimals}})?$`).test(input)) return null;
    normalized = input.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(input)) {
    normalized = input.replace(/\./g, '');
  } else if (new RegExp(`^\\d+(?:\\.\\d{0,${decimals}})?$`).test(input)) {
    normalized = input;
  } else {
    return null;
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

export function formatCurrencyInput(value: string | number): string {
  const amount = typeof value === 'number' ? value : parseCurrencyInput(value);
  return amount === null || !Number.isFinite(amount)
    ? ''
    : new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

export function parseCurrencyInput(value: string): number | null {
  return parseDecimalInput(value, 2);
}

export function formatDecimalInput(value: string | number, decimals = 2): string {
  const amount = typeof value === 'number' ? value : parseDecimalInput(value, decimals);
  return amount === null || !Number.isFinite(amount)
    ? ''
    : new Intl.NumberFormat('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(amount);
}

// Gespeicherte/API-Werte nutzen den Punkt als Dezimaltrenner ("1.200" = 1,2).
// Sie duerfen nicht durchs deutsche Eingabe-Parsing laufen, das "1.200"
// als Tausenderzahl 1200 lesen wuerde (Kredit-Zins/Tilgung 1000-fach).
export function formatStoredDecimalInput(value: string | number, decimals = 2): string {
  const amount = typeof value === 'number'
    ? value
    : /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : parseDecimalInput(value, decimals);
  return amount === null || !Number.isFinite(amount)
    ? ''
    : new Intl.NumberFormat('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(amount);
}
