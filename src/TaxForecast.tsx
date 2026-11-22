import { FormEvent, useState } from 'react';
import { estimateGermanIncomeTax, taxMoney } from './taxReport';
import { estimateCertificateRentalTax, parseCertificateAmount, WageCertificate } from './wageCertificate';
import CurrencyInput from './CurrencyInput';

const emptyCertificate = (): Record<keyof Omit<WageCertificate, 'sicknessBenefit'>, string> & { sicknessBenefit: boolean } => ({
  grossWages: '0', pensionContributions: '0', healthContributions: '0', careContributions: '0', sicknessBenefit: true,
});
type CertificateFields = ReturnType<typeof emptyCertificate>;

function WageCertificateForm({ title, value, onChange }: {
  title: string; value: CertificateFields; onChange: (value: CertificateFields) => void;
}) {
  const fields = [
    ['grossWages', '3', 'Bruttoarbeitslohn (ohne Versorgungsbezüge)'],
    ['pensionContributions', '23a', 'Arbeitnehmeranteil zur gesetzlichen Rentenversicherung'],
    ['healthContributions', '25', 'Arbeitnehmerbeiträge zur gesetzlichen Krankenversicherung'],
    ['careContributions', '26', 'Arbeitnehmerbeiträge zur sozialen Pflegeversicherung'],
  ] as const;
  return <fieldset className="wage-certificate"><legend>{title} · Lohnsteuerbescheinigung</legend>
    <p className="feature-note">Jahresbeträge in EUR anhand der nummerierten Arbeitgeberbescheinigung übertragen; mehrere reguläre Arbeitgeber zusammenzählen. Keine Namen oder Steuer-IDs nötig.</p>
    {fields.map(([field, number, label]) => <label className="wage-certificate-row" key={field}>
      <span className="wage-certificate-number">Nr. {number}</span><span>{label}</span>
      <CurrencyInput name={`${title}-${field}`} autoComplete="off" value={value[field]} min="0" required
        onValueChange={(amount) => onChange({ ...value, [field]: amount })} />
    </label>)}
    <label className="tax-estimate-checkbox"><input type="checkbox" checked={value.sicknessBenefit}
      onChange={(event) => onChange({ ...value, sicknessBenefit: event.target.checked })} /> Krankenversicherung mit Anspruch auf Krankengeld (Nr. 25 wird um 4 % gekürzt)</label>
  </fieldset>;
}

export default function TaxForecast({ year, rentalResult }: { year: number; rentalResult: number }) {
  const [mode, setMode] = useState<'certificate' | 'taxable'>('certificate');
  const [joint, setJoint] = useState(false);
  const [referenceYear, setReferenceYear] = useState(String(year - 1));
  const [self, setSelf] = useState(emptyCertificate);
  const [spouse, setSpouse] = useState(emptyCertificate);
  const [estimate, setEstimate] = useState<ReturnType<typeof estimateGermanIncomeTax> | null>(null);
  const [certificateEstimate, setCertificateEstimate] = useState<ReturnType<typeof estimateCertificateRentalTax> | null>(null);
  const [error, setError] = useState('');
  const invalidate = () => { setEstimate(null); setCertificateEstimate(null); setError(''); };
  const readCertificate = (fields: CertificateFields): WageCertificate => ({
    grossWages: parseCertificateAmount(fields.grossWages),
    pensionContributions: parseCertificateAmount(fields.pensionContributions),
    healthContributions: parseCertificateAmount(fields.healthContributions),
    careContributions: parseCertificateAmount(fields.careContributions),
    sicknessBenefit: fields.sicknessBenefit,
  });
  const calculate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    invalidate();
    try {
      if (mode === 'certificate') {
        if (!/^\d{4}$/.test(referenceYear) || Number(referenceYear) < 2000 || Number(referenceYear) > 2100) throw new RangeError('Bitte ein gültiges Bescheinigungsjahr angeben.');
        const result = estimateCertificateRentalTax({ year, rentalResult, jointAssessment: joint, self: readCertificate(self), spouse: joint ? readCertificate(spouse) : undefined });
        setEstimate(result); setCertificateEstimate(result);
      } else {
        const form = new FormData(event.currentTarget);
        setEstimate(estimateGermanIncomeTax({
          year, rentalResult, jointAssessment: joint, taxableIncome: Number(form.get('taxable_income')),
          spouseTaxableIncome: joint ? Number(form.get('spouse_taxable_income') || 0) : 0,
          incomeTaxPaid: String(form.get('income_tax_paid') ?? '').trim() === '' ? null : Number(form.get('income_tax_paid')),
        }));
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Berechnung nicht möglich.'); }
  };
  return <article className="panel feature-card"><h2>Unverbindliche Steuerprognose</h2>
    <p className="feature-note">Nur der zusätzliche Einkommensteuereffekt der Ferienwohnung, keine vollständige Steuererklärung. Gehaltsangaben und Prognose bleiben ausschließlich im Arbeitsspeicher dieser Ansicht: kein Upload, keine KI, keine Speicherung und kein Steuerexport.</p>
    <label className="tax-forecast-mode">Ausgangswerte<select value={mode} onChange={(event) => {
      invalidate(); setMode(event.target.value as typeof mode); setSelf(emptyCertificate()); setSpouse(emptyCertificate());
    }}><option value="certificate">Lohnsteuerbescheinigung manuell übertragen</option><option value="taxable">Bekanntes zu versteuerndes Einkommen</option></select></label>
    <form key={mode} className="modal-form" autoComplete="off" onSubmit={calculate} onChange={invalidate}>
      <label className="tax-estimate-checkbox"><input type="checkbox" checked={joint} onChange={(event) => {
        setJoint(event.target.checked); setSpouse(emptyCertificate()); invalidate();
      }} /> Zusammenveranlagung</label>
      {mode === 'certificate' ? <>
        <label>Jahr der Lohnsteuerbescheinigung<input type="number" min="2000" max="2100" value={referenceYear} onChange={(event) => setReferenceYear(event.target.value)} required /></label>
        <p className="feature-note">Für das Prognosejahr {year} werden unveränderte Jahresgehälter und Beiträge aus {referenceYear || 'dem Bescheinigungsjahr'} angenommen. Keine automatische Hochrechnung oder Anpassung.</p>
        <WageCertificateForm title="Eigene Angaben" value={self} onChange={setSelf} />
        {joint && <WageCertificateForm title="Ehe-/Lebenspartner" value={spouse} onChange={setSpouse} />}
        <p className="feature-note">Nur reguläre Arbeitnehmer mit gesetzlicher Renten-, Kranken- und Pflegeversicherung und gleichen Arbeitgeber-/Arbeitnehmer-Rentenanteilen. Werbungskosten pauschal bis 1.230 € je Arbeitnehmer, Basisvorsorge und Sonderausgaben-Pauschbetrag 36 € / 72 € bei Zusammenveranlagung. Arbeitslosenversicherung (Nr. 27) und andere gedeckelte Vorsorgebeiträge bleiben bewusst unberücksichtigt, auch bei freiem Höchstbetrag. Nr. 4 (einbehaltene Lohnsteuer) ist für den Wohnungseffekt nicht erforderlich.</p>
        <p className="feature-note">Bei Versorgungsbezügen, privater Versicherung, Steuerklasse-II-Entlastung, höheren Werbungskosten, Erstattungen/Zuschüssen, Progressionsvorbehalt, weiteren Einkünften oder anderen Abzügen bitte „Bekanntes zu versteuerndes Einkommen“ nutzen.</p>
      </> : <>
        <p className="feature-note">Voraussichtliches zu versteuerndes Einkommen ohne Ferienwohnung, nicht Bruttolohn; der letzte Steuerbescheid dient als Orientierung. Bereits berücksichtigte Abzüge werden nicht erneut abgezogen.</p>
        <div className="form-row"><label>Steuerklasse<select defaultValue="1">{[1, 2, 3, 4, 5, 6].map((value) => <option key={value}>{value}</option>)}</select></label><label>Voraussichtliches zu versteuerndes Einkommen ohne Vermietung (€)<input name="taxable_income" type="number" min="0" step="0.01" defaultValue="0" required /></label></div>
        {joint && <label>Zu versteuerndes Einkommen Ehe-/Lebenspartner (€)<input name="spouse_taxable_income" type="number" min="0" step="0.01" defaultValue="0" /></label>}
        <label>Voraussichtliche Einkommensteuerzahlungen für das Gesamtjahr (Lohnsteuer + Vorauszahlungen, €; optional)<input name="income_tax_paid" type="number" min="0" step="0.01" /></label>
        <p className="feature-note">Die Steuerklasse beeinflusst nur den Lohnsteuerabzug, nicht die Jahressteuer. Ohne freiwillige Angabe der Jahreszahlungen wird kein Erstattungs-/Nachzahlungsbetrag berechnet.</p>
      </>}
      <button className="button button-dark" type="submit">Prognose berechnen</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {estimate && <div aria-live="polite">
      {certificateEstimate ? <>
        <p className="feature-note">Abzüge insgesamt: {taxMoney(certificateEstimate.deductions)} € · geschätztes zu versteuerndes Einkommen ohne Wohnung: {taxMoney(certificateEstimate.taxableIncomeWithoutRental)} €.</p>
        <div className="metric-grid tax-metrics"><article className="metric-card metric-highlight"><div className="metric-top">{estimate.rentalTaxEffect < 0 ? 'Zusätzliche Einkommensteuerentlastung durch Wohnung (Prognose)' : estimate.rentalTaxEffect > 0 ? 'Zusätzliche Einkommensteuerbelastung durch Wohnung (Prognose)' : 'Keine zusätzliche Einkommensteuerentlastung durch Wohnung (Prognose)'}</div><strong>{taxMoney(Math.abs(estimate.rentalTaxEffect))} €</strong><small>Vermietungsergebnis nach AfA: {taxMoney(rentalResult)} €</small></article></div>
        <p className="feature-note">Vergleich der Einkommensteuer ohne / mit Wohnung: {taxMoney(estimate.taxWithoutRental)} € / {taxMoney(estimate.taxWithRental)} €. Kein Gesamterstattungsbetrag.</p>
      </> : <div className="metric-grid tax-metrics"><article className="metric-card"><div className="metric-top">Einkommensteuer ohne Vermietung</div><strong>{taxMoney(estimate.taxWithoutRental)} €</strong></article><article className="metric-card"><div className="metric-top">Einkommensteuer mit Vermietung</div><strong>{taxMoney(estimate.taxWithRental)} €</strong></article><article className="metric-card"><div className="metric-top">Steuereffekt Vermietung</div><strong>{taxMoney(estimate.rentalTaxEffect)} €</strong></article>{estimate.estimatedRefund !== null && <article className="metric-card metric-highlight"><div className="metric-top">{estimate.estimatedRefund >= 0 ? 'Einkommensteuer-Überschuss (Schätzung)' : 'Einkommensteuer-Nachzahlung (Schätzung)'}</div><strong>{taxMoney(Math.abs(estimate.estimatedRefund))} €</strong></article>}</div>}
    </div>}
    <p className="feature-note">Tarif 2025/2026 nach § 32a EStG, bei Zusammenveranlagung Splitting. Ohne Solidaritätszuschlag, Kirchensteuer, Steuerermäßigungen oder individuelle Besteuerungsmerkmale. Das vorläufige Vermietungsergebnis wird vollständig Ihnen zugerechnet und als steuerlich anerkannt/abziehbar angenommen; Eigentumsanteile, Eigennutzung und Anerkennung eines Verlusts müssen gesondert geprüft werden. Keine garantierte Erstattung, keine Steuerberatung.</p>
  </article>;
}
