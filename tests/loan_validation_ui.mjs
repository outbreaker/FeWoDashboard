import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [featureViews, api, styles] = await Promise.all([
  readFile(new URL('../src/features/LoansView.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/api.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(api, /error\.fields = data\.fields/);
assert.match(featureViews, /setLoanError\(error instanceof Error \? error as ApiError/);
assert.match(featureViews, /loanError && <p className="form-error" role="alert">\{loanError\.message\}<\/p>/);
assert.match(featureViews, /term_months: Number\(form\.get\('term_months'\)\)/);
assert.match(featureViews, /paymentMode === 'fixed'[\s\S]*?name="term_months"/);
assert.match(featureViews, /loan\.start_date \? euroCents\(loan\.monthly_payment\) : 'Nicht berechnet'/);
assert.match(featureViews, /loan\.start_date \? euroCents\(loan\.remaining_balance\) : 'Nicht berechnet'/);
assert.match(featureViews, /loan\.start_date \? euroCents\(loan\.interest_total\) : 'Nicht berechnet'/);
assert.match(featureViews, /Ratenbeginn noch nicht festgelegt · Tilgungsplan nicht berechnet/);
for (const field of ['property_id', 'bank', 'principal', 'interest_rate', 'monthly_payment', 'term_months', 'repayment_rate', 'start_date']) {
  assert.ok(featureViews.includes(`loanError?.fields?.${field}`), `loan form displays validation for ${field}`);
}
assert.match(styles, /input\[aria-invalid='true'\], select\[aria-invalid='true'\]/);

console.log('Loan validation UI checks passed.');
