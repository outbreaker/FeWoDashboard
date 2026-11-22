import { estimateGermanIncomeTax } from './taxReport';
import { parseCurrencyInput } from './currency';

export interface WageCertificate {
  grossWages: number;
  pensionContributions: number;
  healthContributions: number;
  careContributions: number;
  sicknessBenefit: boolean;
}

export function parseCertificateAmount(value: string): number {
  const amount = parseCurrencyInput(value);
  if (amount === null || amount > Number.MAX_SAFE_INTEGER / 100) {
    throw new RangeError('Bitte gültige Einkommensangaben im deutschen Zahlenformat mit höchstens zwei Nachkommastellen eingeben.');
  }
  return amount;
}

export function certificateDeductions(certificate: WageCertificate, year: number) {
  if (![2025, 2026].includes(year)) throw new RangeError('Nicht unterstütztes Steuerjahr.');
  const values = [certificate.grossWages, certificate.pensionContributions, certificate.healthContributions, certificate.careContributions];
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER / 100)
    || typeof certificate.sicknessBenefit !== 'boolean') {
    throw new RangeError('Bitte gültige Einkommensangaben eingeben.');
  }
  // Standard employees: equal employer/employee shares, below the § 10 maximum.
  const pensionLimit = year === 2025 ? 8983.80 : 9430.20;
  if (certificate.pensionContributions > pensionLimit) {
    throw new RangeError('Nr. 23a überschreitet den regulären Arbeitnehmer-Jahreshöchstbeitrag. Bitte den Modus „Bekanntes zu versteuerndes Einkommen“ verwenden.');
  }
  if (certificate.pensionContributions + certificate.healthContributions + certificate.careContributions > certificate.grossWages) {
    throw new RangeError('Die Beiträge überschreiten den Bruttoarbeitslohn. Bitte Angaben prüfen oder den Modus „Bekanntes zu versteuerndes Einkommen“ verwenden.');
  }
  const employeeExpenses = Math.min(1230, certificate.grossWages);
  const pension = certificate.pensionContributions;
  const health = Math.round(certificate.healthContributions * (certificate.sicknessBenefit ? 0.96 : 1) * 100) / 100;
  const care = certificate.careContributions;
  return { employeeExpenses, pension, health, care, total: employeeExpenses + pension + health + care };
}

export function estimateCertificateRentalTax(input: {
  year: number; self: WageCertificate; spouse?: WageCertificate; jointAssessment: boolean; rentalResult: number;
}) {
  const self = certificateDeductions(input.self, input.year);
  const spouse = input.jointAssessment && input.spouse ? certificateDeductions(input.spouse, input.year) : null;
  if (!Number.isFinite(input.rentalResult)) throw new RangeError('Bitte ein gültiges Vermietungsergebnis verwenden.');
  const specialExpenses = input.jointAssessment ? 72 : 36;
  const deductions = self.total + (spouse?.total ?? 0) + specialExpenses;
  const wages = input.self.grossWages + (spouse ? input.spouse!.grossWages : 0);
  const baseline = wages - deductions;
  const taxableIncomeWithoutRental = Math.max(0, baseline);
  const taxableIncomeWithRental = Math.max(0, baseline + input.rentalResult);
  return {
    ...estimateGermanIncomeTax({
      year: input.year, taxableIncome: taxableIncomeWithoutRental,
      rentalResult: taxableIncomeWithRental - taxableIncomeWithoutRental,
      jointAssessment: input.jointAssessment,
    }),
    taxableIncomeWithoutRental, taxableIncomeWithRental, deductions, specialExpenses, self, spouse,
  };
}
