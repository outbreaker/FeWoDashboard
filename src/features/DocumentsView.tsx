import { FormEvent, PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { api, apiUrl, euro, incomeCategories, Property } from '../api';
import { categorySymbol } from '../categoryIcons';
import CurrencyInput from '../CurrencyInput';
import LabelInput from '../LabelInput';
import { preferredPropertyId, storeLastPropertyId } from '../filterState';
import { DocumentRecord } from './documentTypes';
import { EmptyFeature, FeatureHeading, LoadingFeature, Modal, errorText, propertyParam, today } from './shared';

const invoiceCategories = ['Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Sonstige Kosten'];
interface InvoiceSuggestion { amount: number; date: string | null; description: string | null; source: string }

export default function DocumentsView({ properties, selectedProperty, onError, onRefresh, notificationDocumentId, onNotificationDocumentOpened }: { properties: Property[]; selectedProperty: string; onError: (message: string) => void; onRefresh: () => void; notificationDocumentId: number | null; onNotificationDocumentOpened: () => void }) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsLoaded, setDocumentsLoaded] = useState(false);
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  useEffect(() => { setPropertyId(selectedProperty === 'all' ? '' : selectedProperty); }, [selectedProperty]);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<number | null>(null);
  const actionInFlight = useRef(false);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('expense');
  const [pending, setPending] = useState<{ document: DocumentRecord; suggestion: InvoiceSuggestion } | null>(null);
  const [detailDocument, setDetailDocument] = useState<DocumentRecord | null>(null);
  const [saved, setSaved] = useState('');
  const [documentQuery, setDocumentQuery] = useState('');
  const [dragging, setDragging] = useState(false);
  const [droppedFileName, setDroppedFileName] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropFile = (files: FileList) => {
    const file = files[0];
    if (!file || !fileInputRef.current || busy) return;
    if (files.length > 1) { onError('Bitte nur eine Datei ablegen.'); return; }
    if (!/\.(pdf|jpe?g|png|xlsx|docx)$/i.test(file.name)) { onError('Erlaubt sind PDF, JPG, PNG, XLSX und DOCX.'); return; }
    if (file.size > 10 * 1024 * 1024) { onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.'); return; }
    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      fileInputRef.current.files = transfer.files;
    } catch { onError('Ablegen wird hier nicht unterstützt – bitte die Datei über die Auswahl hinzufügen.'); return; }
    fileInputRef.current.setCustomValidity('');
    setDroppedFileName(file.name);
  };
  const propertyDocuments = selectedProperty === 'all' ? documents : documents.filter((document) => String(document.property_id) === selectedProperty);
  const visibleDocuments = propertyDocuments.filter((document) => !documentQuery.trim() || `${document.original_name} ${document.document_type} ${document.description ?? ''}`.toLowerCase().includes(documentQuery.trim().toLowerCase()));
  useEffect(() => {
    let active = true;
    setDocumentsLoaded(false);
    api<{ documents: DocumentRecord[] }>(`/documents${propertyParam(selectedProperty)}`)
      .then((result) => {
        if (!active) return;
        setDocuments(result.documents);
        setDocumentsLoaded(true);
        if (notificationDocumentId !== null) {
          const target = result.documents.find((document) => document.id === notificationDocumentId);
          if (target) setDetailDocument(target);
          onNotificationDocumentOpened();
        }
      })
      .catch((error: unknown) => { if (active) { setDocumentsLoaded(true); onError(errorText(error)); } });
    return () => { active = false; };
  }, [notificationDocumentId, onError, onNotificationDocumentOpened, refresh, selectedProperty]);
  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (actionInFlight.current) return;
    const element = event.currentTarget;
    const form = new FormData(element);
    const file = form.get('file');
    if (file instanceof File && file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return;
    }
    actionInFlight.current = true;
    setBusy(true);
    try {
      const result = await api<{ duplicate: boolean }>('/documents', 'POST', form);
      element.reset(); setDroppedFileName(''); setRefresh((value) => value + 1);
      setSaved(result.duplicate ? 'Diese Datei ist für die Ferienwohnung bereits vorhanden. Es wurde kein Duplikat angelegt.' : 'Dokument wurde hochgeladen.');
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const readInvoice = async (document: DocumentRecord) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setReading(document.id); setSaved('');
    try {
      const result = await api<{ suggestion: InvoiceSuggestion }>(`/documents/${document.id}/extract`, 'POST');
      setTransactionKind('expense');
      setPending({ document, suggestion: result.suggestion });
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setReading(null); }
  };
  const confirmExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending || actionInFlight.current) return;
    const form = new FormData(event.currentTarget);
    actionInFlight.current = true;
    setBusy(true);
    try {
      const result = await api<{ duplicate?: boolean }>('/transactions', 'POST', {
        property_id: pending.document.property_id, document_id: pending.document.id, kind: transactionKind, category: form.get('category'),
        amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setSaved(result.duplicate ? 'Für dieses Dokument wurde bereits eine Buchung erzeugt. Es wurde keine weitere angelegt.' : `${transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} über ${euro(Number(form.get('amount')))} wurde übernommen.`);
      setPending(null); setRefresh((value) => value + 1); onRefresh();
    } catch (error) { onError(errorText(error)); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const deleteDocument = async (document: DocumentRecord) => {
    if (actionInFlight.current || !window.confirm(`„${document.original_name}“ endgültig löschen? Bereits erzeugte Einnahmen und Ausgaben bleiben erhalten.`)) return;
    actionInFlight.current = true;
    setBusy(true);
    try {
      await api(`/documents/${document.id}`, 'DELETE');
      if (pending?.document.id === document.id) setPending(null);
      setDocuments((current) => current.filter((item) => item.id !== document.id));
      setSaved('Dokument wurde gelöscht. Bereits erzeugte Buchungen bleiben erhalten.');
    } catch (error) { onError(errorText(error)); setRefresh((value) => value + 1); }
    finally { actionInFlight.current = false; setBusy(false); }
  };
  const canEdit = (document: DocumentRecord) => properties.some((property) => property.id === document.property_id && property.can_edit);
  const canRead = (document: DocumentRecord) => !document.transaction_kind && /\.(pdf|jpe?g|png)$/i.test(document.original_name) && canEdit(document);
  return <section className="feature-stack">
    <FeatureHeading eyebrow="ARCHIV" title="Dokumente" description="Belege und Unterlagen privat je Ferienwohnung ablegen. Der Monatsfilter oben gilt hier nicht – angezeigt werden alle Dokumente der gewählten Wohnung." />
    <article className="panel feature-card">{editableProperties.length > 0 ? <form className={`document-upload-form${dragging ? ' is-dragging' : ''}`} onSubmit={upload} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); dropFile(event.dataTransfer.files); }}><label>Ferienwohnung<select name="property_id" required value={editableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} onChange={(event) => setPropertyId(event.target.value)}><option value="">Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><label>Dokumenttyp<select name="document_type"><option>Rechnung</option><option>Kreditvertrag</option><option>Versicherung</option><option>Nebenkosten</option><option>Kaufvertrag</option><option>Steuerunterlage</option><option>Sonstiges</option></select></label><label>Datum<input name="document_date" type="date" /></label><label>Beschreibung<input name="description" maxLength={500} placeholder="Optional" /></label><label>Datei (PDF, JPG, PNG, XLSX, DOCX) – auswählen oder hierher ziehen<input ref={fileInputRef} name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" required onInvalid={(event) => event.currentTarget.setCustomValidity('Bitte eine Datei auswählen.')} onInput={(event) => { event.currentTarget.setCustomValidity(''); setDroppedFileName(''); }} />{droppedFileName && <small role="status">Abgelegt: {droppedFileName}</small>}</label><button className="button button-dark" disabled={busy}>{busy ? 'Lädt hoch …' : 'Dokument hochladen'}</button></form> : <p className="feature-note">Zum Hochladen benötigst du Bearbeitungsrechte für eine Ferienwohnung.</p>}<p className="feature-note">Maximale Dateigröße: 10 MB. Dateien werden geschützt gespeichert und können nur mit entsprechender Berechtigung geladen werden.</p></article>
    <article className="panel feature-card">
      <div className="panel-heading documents-heading"><div><span className="eyebrow">DEIN ARCHIV</span><h2>{documentsLoaded ? `${visibleDocuments.length} ${visibleDocuments.length === 1 ? 'Dokument' : 'Dokumente'}` : 'Dokumente'}</h2></div><input type="search" aria-label="Dokumente durchsuchen" placeholder="Dokumente durchsuchen …" value={documentQuery} onChange={(event) => setDocumentQuery(event.target.value)} /></div>
      {!documentsLoaded ? <LoadingFeature text="Dokumente werden geladen …" /> : visibleDocuments.length === 0 ? <EmptyFeature text={propertyDocuments.length === 0 ? (selectedProperty === 'all' ? 'Noch keine Dokumente hochgeladen.' : 'Keine Dokumente für diese Ferienwohnung.') : 'Kein Dokument passt zur Suche.'} /> : <div className="document-list">{visibleDocuments.map((document) => <div className="document-row" key={document.id}>
        <button type="button" className="document-open" onClick={() => setDetailDocument(document)}>
          <span className="document-icon">{document.original_name.split('.').pop()?.toUpperCase().slice(0, 4)}</span>
          <span className="document-copy"><strong>{document.original_name}</strong><small>{document.document_type} · {document.description || 'Keine Beschreibung'} · {document.document_date ? new Intl.DateTimeFormat('de-DE').format(new Date(`${document.document_date}T12:00:00`)) : 'ohne Datum'}</small>{document.transaction_kind && <small>{document.transaction_kind === 'income' ? 'Einnahme' : 'Ausgabe'} · <span aria-hidden="true">{categorySymbol(document.transaction_category ?? '')}</span> {document.transaction_category} · {new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(document.transaction_amount))}</small>}</span>
          {document.transaction_kind && <span className="document-booked" role="img" title={document.transaction_kind === 'income' ? 'Einnahme erzeugt' : 'Ausgabe erzeugt'} aria-label={document.transaction_kind === 'income' ? 'Einnahme erzeugt' : 'Ausgabe erzeugt'}>✓ €</span>}
        </button>
        {canRead(document) && <button className="text-button" disabled={busy || reading !== null} onClick={() => void readInvoice(document)}>{reading === document.id ? 'Liest …' : 'Betrag erkennen'}</button>}
        <a className="text-button" href={apiUrl(`/documents/${document.id}/download`)}>Herunterladen ↓</a>
        {canEdit(document) && <button className="text-button" disabled={busy || reading !== null} onClick={() => void deleteDocument(document)}>Löschen</button>}
      </div>)}</div>}
      {saved && <p className="success-message" role="status">{saved}</p>}
      {detailDocument && <Modal title="Dokumentdetails" className="document-modal" onClose={() => setDetailDocument(null)}><dl className="transaction-details"><dt>Ferienwohnung</dt><dd>{properties.find((property) => property.id === detailDocument.property_id)?.name ?? 'Unbekannt'}</dd><dt>Dokument</dt><dd>{detailDocument.original_name}</dd><dt>Dokumenttyp</dt><dd>{detailDocument.document_type}</dd><dt>Datum</dt><dd>{detailDocument.document_date ? new Intl.DateTimeFormat('de-DE').format(new Date(`${detailDocument.document_date}T12:00:00`)) : 'Kein Datum hinterlegt'}</dd><dt>Beschreibung</dt><dd>{detailDocument.description || 'Keine Beschreibung'}</dd><dt>Angelegt von</dt><dd><span className="audit-user">{detailDocument.created_by_avatar_key ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(detailDocument.created_by_avatar_key)}`)} alt="" /> : <span className="avatar avatar-small">{detailDocument.created_by_name.slice(0, 1).toUpperCase()}</span>}{detailDocument.created_by_name}</span></dd>{detailDocument.transaction_kind && <><dt>Buchung</dt><dd>{detailDocument.transaction_kind === 'income' ? 'Einnahme' : 'Ausgabe'} · <span aria-hidden="true">{categorySymbol(detailDocument.transaction_category ?? '')}</span> {detailDocument.transaction_category} · {new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(detailDocument.transaction_amount))}</dd></>}</dl><DocumentPreview key={detailDocument.id} document={detailDocument} /><div className="feature-actions transaction-detail-actions"><a className="button button-dark" href={apiUrl(`/documents/${detailDocument.id}/download`)}>Herunterladen</a><button type="button" className="button button-light" onClick={() => setDetailDocument(null)}>Schließen</button></div></Modal>}
      {pending && <form key={pending.document.id} className="document-upload-form" onSubmit={confirmExpense}>
        <strong>Erkannten Betrag prüfen: {pending.document.original_name}</strong>
        <label>Buchungsart<select value={transactionKind} onChange={(event) => setTransactionKind(event.target.value === 'income' ? 'income' : 'expense')}><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></label>
        <label>Kategorie<select key={transactionKind} name="category" defaultValue={transactionKind === 'income' ? 'Sonstige Einnahmen' : 'Sonstige Kosten'}>{(transactionKind === 'income' ? incomeCategories : invoiceCategories).map((category) => <option key={category} value={category}>{categorySymbol(category)} {category}</option>)}</select></label>
        <label>Betrag in €<CurrencyInput name="amount" min="0.01" defaultValue={pending.suggestion.amount} required /></label>
        <label>Datum<input name="transaction_date" type="date" defaultValue={pending.suggestion.date ?? pending.document.document_date ?? today()} required /></label>
        <label>Beschreibung<input name="description" maxLength={500} defaultValue={pending.suggestion.description ?? pending.document.description} /></label>
        <div className="feature-actions"><button className="button button-dark" disabled={busy || reading !== null}>Bestätigen &amp; als {transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} speichern</button><button type="button" className="button button-light" disabled={busy} onClick={() => setPending(null)}>Verwerfen</button></div>
        <p className="feature-note">Automatisch erkannt ({pending.suggestion.source === 'gemini' ? 'KI' : 'Texterkennung'}) – bitte Werte prüfen. Es wird erst nach Bestätigung eine Buchung angelegt.</p>
      </form>}
    </article>
  </section>;
}

// Vorschau über Blob-URL: Die App verbietet Framing per X-Frame-Options/CSP,
// ein direktes iframe auf die API würde blockiert. Fetch + Blob umgeht das,
// ohne die Header für andere Antworten aufzuweichen.
function DocumentPreview({ document }: { document: DocumentRecord }) {
  const previewable = document.mime_type === 'application/pdf' || document.mime_type === 'image/jpeg' || document.mime_type === 'image/png';
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!previewable) return;
    let active = true;
    let objectUrl = '';
    fetch(apiUrl(`/documents/${document.id}/download?inline=1`), { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        objectUrl = URL.createObjectURL(await response.blob());
        if (active) setUrl(objectUrl); else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [document.id, previewable]);
  if (!previewable) return <p className="feature-note">Für dieses Format gibt es keine Vorschau – bitte herunterladen.</p>;
  if (failed) return <p className="feature-note">Vorschau konnte nicht geladen werden – bitte herunterladen.</p>;
  if (!url) return <p className="feature-note" role="status">Vorschau wird geladen …</p>;
  return document.mime_type === 'application/pdf'
    ? <object className="document-preview" data={url} type="application/pdf" aria-label={`Vorschau: ${document.original_name}`}><p className="feature-note">Vorschau wird hier nicht unterstützt – bitte herunterladen.</p></object>
    : <img className="document-preview-image" src={url} alt={`Vorschau: ${document.original_name}`} onError={() => setFailed(true)} />;
}

export function FinanceDocumentDrop({ properties, selectedProperty, availableLabels, onError, onRefresh }: {
  properties: Property[]; selectedProperty: string; availableLabels: string[]; onError: (message: string) => void; onRefresh: () => void;
}) {
  const editableProperties = properties.filter((property) => property.can_edit);
  const [propertyId, setPropertyId] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyPhase, setBusyPhase] = useState<'uploading' | 'analyzing' | 'saving' | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('expense');
  const [pending, setPending] = useState<{ document: { id: number; property_id: number; original_name: string }; suggestion: InvoiceSuggestion } | null>(null);
  const [saved, setSaved] = useState('');
  const actionInFlight = useRef(false);
  useEffect(() => {
    setPropertyId(preferredPropertyId(properties.filter((property) => property.can_edit).map((property) => property.id), selectedProperty));
  }, [properties, selectedProperty]);
  const validateFile = (file: File) => {
    if (!editableProperties.some((property) => String(property.id) === propertyId)) {
      onError('Bitte zuerst eine Ferienwohnung mit Bearbeitungsrechten auswählen.');
      return false;
    }
    if (file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return false;
    }
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) {
      onError('Für die automatische Belegerkennung sind PDF, JPG oder PNG erforderlich.');
      return false;
    }
    return true;
  };
  const processFile = async (file: File | undefined) => {
    if (!file || actionInFlight.current || !validateFile(file)) return;
    actionInFlight.current = true;
    setBusy(true);
    setBusyPhase('uploading');
    setSaved('');
    let uploaded = false;
    try {
      const upload = new FormData();
      upload.set('property_id', propertyId);
      upload.set('document_type', 'Rechnung');
      upload.set('file', file);
      const document = await api<{ id: number }>('/documents', 'POST', upload);
      uploaded = true;
      setBusyPhase('analyzing');
      const result = await api<{ suggestion: InvoiceSuggestion }>(`/documents/${document.id}/extract`, 'POST');
      setTransactionKind('expense');
      setPending({ document: { id: document.id, property_id: Number(propertyId), original_name: file.name }, suggestion: result.suggestion });
    } catch (error) {
      if (uploaded) setSaved('Das Dokument wurde im Archiv gespeichert, konnte aber nicht automatisch erkannt werden.');
      onError(errorText(error));
    } finally {
      actionInFlight.current = false;
      setBusy(false);
      setBusyPhase(null);
    }
  };
  const selectFile = (file: File | undefined) => {
    if (!file || actionInFlight.current || !validateFile(file)) return;
    if (/\.(jpe?g|png)$/i.test(file.name)) setCropFile(file);
    else void processFile(file);
  };
  const confirmTransaction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending || actionInFlight.current) return;
    const form = new FormData(event.currentTarget);
    actionInFlight.current = true;
    setBusy(true);
    setBusyPhase('saving');
    try {
      const result = await api<{ duplicate?: boolean }>('/transactions', 'POST', {
        property_id: pending.document.property_id, document_id: pending.document.id, kind: transactionKind, category: form.get('category'),
        labels: form.getAll('labels'), amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setPending(null);
      setSaved(result.duplicate ? 'Für dieses Dokument wurde bereits eine Buchung erzeugt.' : `${transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} wurde gespeichert.`);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
    finally {
      actionInFlight.current = false;
      setBusy(false);
      setBusyPhase(null);
    }
  };
  return <>
    <article className="panel feature-card">
      <div className="finance-document-drop-controls"><label>Ferienwohnung<select value={propertyId} onChange={(event) => { setPropertyId(event.target.value); storeLastPropertyId(event.target.value); }} disabled={busy || editableProperties.length === 0}><option value="">Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label></div>
      <div className={`finance-document-dropzone${dragging ? ' is-dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0]); }}>
        <strong>{dragging ? 'Beleg hier ablegen' : 'Beleg hochladen oder fotografieren'}</strong>
        <span>PDF, JPG oder PNG · max. 10 MB · Werte werden automatisch erkannt und können anschließend geprüft werden.</span>
        <label className="finance-document-upload button button-dark">
          <span aria-hidden="true">↑</span>Dokument hochladen &amp; analysieren
          <input aria-label="Belegdatei auswählen" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" capture="environment" disabled={busy || editableProperties.length === 0} onChange={(event) => { selectFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        </label>
      </div>
      {saved && <p className="success-message" role="status">{saved}</p>}
    </article>
    {cropFile && <DocumentCropDialog file={cropFile} onCancel={() => setCropFile(null)} onUseOriginal={() => { setCropFile(null); void processFile(cropFile); }} onCrop={(file) => { setCropFile(null); void processFile(file); }} />}
    {busy && <div className="finance-analysis-backdrop" role="status" aria-live="polite">
      <div className="finance-analysis-dialog">
        <span className="finance-analysis-spinner" aria-hidden="true" />
        <strong>{busyPhase === 'analyzing' ? 'Beleg wird analysiert' : busyPhase === 'saving' ? 'Buchung wird gespeichert' : 'Beleg wird hochgeladen'}</strong>
        <span>Bitte warte einen Moment.</span>
      </div>
    </div>}
    {pending && <Modal title="Erkannten Beleg prüfen" onClose={() => { if (!busy) setPending(null); }}>
      <p className="muted">{pending.document.original_name} · {properties.find((property) => property.id === pending.document.property_id)?.name}</p>
      <form className="modal-form" onSubmit={confirmTransaction}>
        <div className="segmented-control"><button type="button" className={transactionKind === 'income' ? 'selected' : ''} onClick={() => setTransactionKind('income')}>Einnahme</button><button type="button" className={transactionKind === 'expense' ? 'selected' : ''} onClick={() => setTransactionKind('expense')}>Ausgabe</button></div>
        <label>Kategorie<select key={transactionKind} name="category" defaultValue={transactionKind === 'income' ? 'Sonstige Einnahmen' : 'Sonstige Kosten'}>{(transactionKind === 'income' ? incomeCategories : invoiceCategories).map((category) => <option key={category} value={category}>{categorySymbol(category)} {category}</option>)}</select></label>
        <label>Betrag in €<CurrencyInput name="amount" min="0.01" defaultValue={pending.suggestion.amount} required /></label>
        <label>Datum<input name="transaction_date" type="date" defaultValue={pending.suggestion.date ?? today()} required /></label>
        <label>Beschreibung<input name="description" maxLength={500} defaultValue={pending.suggestion.description ?? ''} /></label>
        <LabelInput initialLabels={[]} suggestions={availableLabels} />
        <button className="button button-dark full-width" disabled={busy}>Bestätigen &amp; als {transactionKind === 'income' ? 'Einnahme' : 'Ausgabe'} speichern</button>
        <p className="feature-note">Automatisch erkannt ({pending.suggestion.source === 'gemini' ? 'KI' : 'Texterkennung'}) – bitte Werte prüfen. Erst nach Bestätigung wird eine Buchung angelegt.</p>
      </form>
    </Modal>}
  </>;
}

function DocumentCropDialog({ file, onCancel, onUseOriginal, onCrop }: {
  file: File; onCancel: () => void; onUseOriginal: () => void; onCrop: (file: File) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);
  const dragStart = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [selection, setSelection] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [error, setError] = useState('');
  const [cropping, setCropping] = useState(false);

  useEffect(() => {
    let active = true;
    createImageBitmap(file).then((image) => {
      if (!active) {
        image.close();
        return;
      }
      const scale = Math.min(1, 1000 / image.width, 700 / image.height);
      bitmapRef.current = image;
      setBitmap(image);
      setPreviewSize({ width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
    }).catch(() => setError('Das Bild konnte nicht zum Zuschneiden geöffnet werden.'));
    return () => {
      active = false;
      bitmapRef.current?.close();
      bitmapRef.current = null;
    };
  }, [file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !bitmap || !previewSize) return;
    canvas.width = previewSize.width;
    canvas.height = previewSize.height;
    context.drawImage(bitmap, 0, 0, previewSize.width, previewSize.height);
    if (!selection) return;
    context.fillStyle = 'rgba(20, 32, 25, .48)';
    context.fillRect(0, 0, canvas.width, selection.y);
    context.fillRect(0, selection.y + selection.height, canvas.width, canvas.height - selection.y - selection.height);
    context.fillRect(0, selection.y, selection.x, selection.height);
    context.fillRect(selection.x + selection.width, selection.y, canvas.width - selection.x - selection.width, selection.height);
    context.strokeStyle = '#fff';
    context.lineWidth = Math.max(2, previewSize.width / 350);
    context.strokeRect(selection.x, selection.y, selection.width, selection.height);
  }, [bitmap, previewSize, selection]);

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - bounds.left) * canvas.width / bounds.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - bounds.top) * canvas.height / bounds.height)),
    };
  };
  const updateSelection = (point: { x: number; y: number }) => {
    const start = dragStart.current;
    if (!start || !previewSize) return;
    const x = Math.min(start.x, point.x);
    const y = Math.min(start.y, point.y);
    setSelection({ x, y, width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) });
  };
  const beginSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!bitmap || !previewSize) return;
    const point = canvasPoint(event);
    dragStart.current = { pointerId: event.pointerId, ...point };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 });
  };
  const moveSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragStart.current?.pointerId === event.pointerId) updateSelection(canvasPoint(event));
  };
  const endSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragStart.current?.pointerId !== event.pointerId) return;
    updateSelection(canvasPoint(event));
    dragStart.current = null;
  };
  const cropImage = async () => {
    const image = bitmapRef.current;
    if (!image || !previewSize || !selection) return;
    setCropping(true);
    setError('');
    try {
      const factorX = image.width / previewSize.width;
      const factorY = image.height / previewSize.height;
      const sourceX = Math.max(0, Math.floor(selection.x * factorX));
      const sourceY = Math.max(0, Math.floor(selection.y * factorY));
      const sourceWidth = Math.min(image.width - sourceX, Math.max(1, Math.ceil(selection.width * factorX)));
      const sourceHeight = Math.min(image.height - sourceY, Math.max(1, Math.ceil(selection.height * factorY)));
      const scale = Math.min(1, 2500 / Math.max(sourceWidth, sourceHeight));
      const output = document.createElement('canvas');
      output.width = Math.max(1, Math.round(sourceWidth * scale));
      output.height = Math.max(1, Math.round(sourceHeight * scale));
      const context = output.getContext('2d');
      if (!context) throw new Error('Das Bild konnte nicht zugeschnitten werden.');
      context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, output.width, output.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        output.toBlob((result) => result ? resolve(result) : reject(new Error('Das Bild konnte nicht zugeschnitten werden.')), 'image/jpeg', 0.9);
      });
      const filename = `${file.name.replace(/\.[^.]+$/, '')}.jpg`;
      onCrop(new File([blob], filename, { type: 'image/jpeg', lastModified: file.lastModified }));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Das Bild konnte nicht zugeschnitten werden.');
      setCropping(false);
    }
  };

  return <Modal title="Belegfoto zuschneiden" onClose={onCancel}>
    <p className="feature-note">Ziehe mit dem Finger oder der Maus einen Rahmen um den Beleg. Anschließend wird nur der ausgewählte Ausschnitt hochgeladen und analysiert.</p>
    {previewSize ? <canvas ref={canvasRef} className="finance-document-crop-canvas" onPointerDown={beginSelection} onPointerMove={moveSelection} onPointerUp={endSelection} onPointerCancel={endSelection} aria-label="Belegfoto; durch Ziehen den zuzuschneidenden Bereich auswählen" /> : <p role="status">Bild wird vorbereitet …</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="finance-document-crop-actions">
      <button type="button" className="button button-light" onClick={onCancel} disabled={cropping}>Abbrechen</button>
      <button type="button" className="button button-light" onClick={onUseOriginal} disabled={cropping}>Original verwenden</button>
      <button type="button" className="button button-dark" onClick={() => void cropImage()} disabled={!bitmap || !selection || selection.width < 5 || selection.height < 5 || cropping}>{cropping ? 'Wird zugeschnitten …' : 'Zuschneiden & analysieren'}</button>
    </div>
  </Modal>;
}
