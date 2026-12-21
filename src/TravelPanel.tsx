import { DragEvent, FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, apiUrl, Property } from './api';
import { taxMoney } from './taxReport';
import CurrencyInput from './CurrencyInput';
import DecimalInput from './DecimalInput';
import ScrollableTable from './ScrollableTable';
import { preferredPropertyId, storeLastPropertyId } from './filterState';
import Icon from './Icon';

interface Trip {
  id: number; property_id: number; property_name: string; trip_date: string; purpose: string;
  return_date: string | null; outbound_km: number; return_km: number; distance_source: string; route_provider: string | null; distance_note: string;
  origin_address: string | null; destination_address: string | null;
  evidence: TripEvidence[];
}

interface TripEvidence {
  id: number; trip_id: number; document_id: number | null; document_name: string | null;
  evidence_type: 'receipt' | 'proof'; evidence_date: string; description: string; amount: number | null;
}

interface TripDocument { id: number; original_name: string }
interface EvidencePrefill { date: string; description: string; amount: string | number }
interface EvidenceSuggestion { amount: number | null; date: string | null; description: string | null; source: string }

type TripType = 'round_trip' | 'outbound' | 'return';

export default function TravelPanel({ properties, selectedProperty, year, onError, onRefresh, openTripRequest, onOpenTrip, focusedTripId, focusedOnly, onBack, dataRevision, returnRevision }: {
  properties: Property[]; selectedProperty: string; year: number; onError: (message: string) => void; onRefresh: () => void;
  openTripRequest?: number | null;
  dataRevision?: number; returnRevision?: number;
  onOpenTrip?: (trip: Trip) => void; focusedTripId?: number | null; focusedOnly?: boolean; onBack?: () => void;
}) {
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  const [origin, setOrigin] = useState('');
  const [savedOrigin, setSavedOrigin] = useState('');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [tripsLoaded, setTripsLoaded] = useState(false);
  const [tripFormValid, setTripFormValid] = useState(false);
  const tripFormRef = useRef<HTMLFormElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [calculatingRoute, setCalculatingRoute] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [sourceMode, setSource] = useState<'auto' | 'route' | 'manual'>('auto');
  const [selectedRouteProvider, setRouteProvider] = useState<'google' | 'openrouteservice'>('openrouteservice');
  const [routeProviders, setRouteProviders] = useState({ google: false, openrouteservice: false });
  const [providersReady, setProvidersReady] = useState(false);
  const source = sourceMode === 'auto' ? (routeProviders.openrouteservice ? 'route' : 'manual') : sourceMode;
  const routeProvider = sourceMode === 'auto' ? 'openrouteservice' : selectedRouteProvider;
  const [route, setRoute] = useState<{ propertyId: string; address: string; provider: string; outbound_km: number; return_km: number } | null>(null);
  const [tripType, setTripType] = useState<TripType>('round_trip');
  const [page, setPage] = useState(0);
  const [originReady, setOriginReady] = useState(false);
  const [showTripForm, setShowTripForm] = useState(false);
  const [tripTemplate, setTripTemplate] = useState<Trip | null>(null);
  const [selectedTripId, setSelectedTripId] = useState<number | null>(focusedTripId ?? null);
  const [editingTrip, setEditingTrip] = useState(false);
  const [editTripType, setEditTripType] = useState<TripType>('round_trip');
  const [evidenceFor, setEvidenceFor] = useState<Trip | null>(null);
  const [editingEvidence, setEditingEvidence] = useState<TripEvidence | null>(null);
  const [evidenceDocuments, setEvidenceDocuments] = useState<TripDocument[]>([]);
  const [droppedEvidenceFile, setDroppedEvidenceFile] = useState<File | null>(null);
  const [evidenceDragging, setEvidenceDragging] = useState(false);
  const [uploadedEvidenceDocumentId, setUploadedEvidenceDocumentId] = useState<number | null>(null);
  const [evidencePrefill, setEvidencePrefill] = useState<EvidencePrefill | null>(null);
  const [evidenceFormRevision, setEvidenceFormRevision] = useState(0);
  const [analyzingEvidence, setAnalyzingEvidence] = useState(false);
  const editableProperties = properties.filter((item) => item.can_edit);
  const property = properties.find((item) => String(item.id) === propertyId);
  const selectedTrip = trips.find((trip) => trip.id === selectedTripId) ?? null;
  useEffect(() => { setPropertyId(selectedProperty === 'all' ? '' : selectedProperty); }, [selectedProperty]);
  useEffect(() => { setSelectedTripId(focusedTripId ?? null); setEditingTrip(false); }, [focusedTripId, propertyId, year]);
  useEffect(() => {
    let active = true;
    api<{ providers: { google: boolean; openrouteservice: boolean } }>('/trips/route/providers')
      .then((result) => { if (active) { setRouteProviders(result.providers); setProvidersReady(true); } })
      .catch((error: unknown) => { if (active) { setProvidersReady(true); onError(message(error)); } });
    return () => { active = false; };
  }, [onError]);
  useEffect(() => { if (tripFormRef.current) setTripFormValid(tripFormRef.current.checkValidity()); });
  useEffect(() => {
    if (openTripRequest == null) return;
    setPropertyId(preferredPropertyId(editableProperties.map((item) => item.id), selectedProperty));
    setTripTemplate(null); setSource('auto'); setTripType('round_trip'); setRoute(null); setRouteError(''); setTripFormValid(false);
    setShowTripForm(true);
  }, [openTripRequest]);
  useLayoutEffect(() => {
    let active = true;
    setPage(0); setTrips([]); setTripsLoaded(false);
    const query = new URLSearchParams({ year: String(year) });
    if (propertyId) query.set('property_id', propertyId);
    api<{ trips: Trip[] }>(`/trips?${query}`).then((result) => { if (active) { setTrips(result.trips); setTripsLoaded(true); } }).catch((error: unknown) => { if (active) { setTripsLoaded(true); onError(message(error)); } });
    return () => { active = false; };
  }, [onError, propertyId, revision, year, dataRevision, returnRevision]);
  useEffect(() => {
    let active = true;
    setOrigin(''); setSavedOrigin(''); setRoute(null); setOriginReady(false);
    if (propertyId) {
      api<{ origin_address: string }>(`/properties/${propertyId}/travel-origin`)
        .then((result) => { if (active) { setOrigin(result.origin_address); setSavedOrigin(result.origin_address); setOriginReady(true); } })
        .catch((error: unknown) => { if (active) onError(message(error)); });
    }
    return () => { active = false; };
  }, [onError, propertyId, property?.address, revision, year]);
  useEffect(() => {
    let active = true;
    if (!evidenceFor) { setEvidenceDocuments([]); return () => { active = false; }; }
    api<{ documents: TripDocument[] }>(`/documents?property_id=${evidenceFor.property_id}`)
      .then((result) => { if (active) setEvidenceDocuments(result.documents); })
      .catch((error: unknown) => { if (active) onError(message(error)); });
    return () => { active = false; };
  }, [evidenceFor?.property_id, onError]);
  const saveOrigin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setRoute(null);
    try {
      await api(`/properties/${propertyId}/travel-origin`, 'PUT', { origin_address: origin });
      setSavedOrigin(origin.trim());
    } catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const calculate = async () => {
    setBusy(true); setCalculatingRoute(true); setRouteError(''); setRoute(null);
    try {
      const calculated = await api<{ outbound_km: number; return_km: number }>('/trips/route', 'POST', { property_id: Number(propertyId), provider: routeProvider });
      setRoute({ ...calculated, propertyId, address: property?.address ?? '', provider: routeProvider });
    }
    catch (error) { setRouteError(message(error)); }
    finally { setBusy(false); setCalculatingRoute(false); }
  };
  const saveTrip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget); const element = event.currentTarget;
    setBusy(true);
    try {
      await api('/trips', 'POST', {
        property_id: Number(propertyId), trip_date: form.get('trip_date'), return_date: form.get('return_date'), purpose: form.get('purpose'),
        distance_source: source, route_provider: source === 'route' ? routeProvider : null, trip_type: tripType, outbound_km: Number(form.get('outbound_km') ?? 0),
        return_km: Number(form.get('return_km') ?? 0), distance_note: form.get('distance_note') ?? '',
        ...(tripTemplate ? { copy_trip_id: tripTemplate.id } : {}),
      });
      element.reset(); closeTripForm(); setRevision((value) => value + 1); onRefresh();
    } catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const removeTrip = async (trip: Trip) => {
    setBusy(true);
    try { await api(`/trips/${trip.id}`, 'DELETE'); setSelectedTripId(null); setRevision((value) => value + 1); onRefresh(); if (focusedOnly) onBack?.(); }
    catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const startEditingTrip = (trip: Trip) => {
    setEditTripType(Number(trip.outbound_km) === 0 ? 'return' : Number(trip.return_km) === 0 ? 'outbound' : 'round_trip');
    setEditingTrip(true);
  };
  const saveTripEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTrip) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api(`/trips/${selectedTrip.id}`, 'PUT', {
        trip_date: form.get('trip_date'),
        return_date: form.get('return_date'),
        purpose: form.get('purpose'),
        trip_type: editTripType,
        distance_source: 'manual',
        outbound_km: Number(form.get('outbound_km') ?? 0),
        return_km: Number(form.get('return_km') ?? 0),
        distance_note: form.get('distance_note'),
      });
      setEditingTrip(false); setRevision((value) => value + 1); onRefresh();
    } catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const saveEvidence = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!evidenceFor) return;
    const form = new FormData(event.currentTarget);
    const selectedFile = form.get('new_document');
    const file = selectedFile instanceof File && selectedFile.size > 0 ? selectedFile : droppedEvidenceFile;
    if (file && file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return;
    }
    if (file && !/\.(pdf|jpe?g|png|xlsx|docx)$/i.test(file.name)) {
      onError('Erlaubt sind PDF, JPG, PNG, XLSX und DOCX.');
      return;
    }
    setBusy(true);
    try {
      const selectedDocument = form.get('document_id');
      let documentId: string | number | null = typeof selectedDocument === 'string' && selectedDocument !== ''
        ? selectedDocument : uploadedEvidenceDocumentId;
      if (file && uploadedEvidenceDocumentId === null) {
        const upload = new FormData();
        upload.set('property_id', String(evidenceFor.property_id));
        upload.set('document_type', form.get('evidence_type') === 'receipt' ? 'Rechnung' : 'Sonstiges');
        upload.set('document_date', String(form.get('evidence_date') ?? ''));
        upload.set('description', String(form.get('description') ?? ''));
        upload.set('file', file);
        const uploaded = await api<{ id: number; duplicate?: boolean }>('/documents', 'POST', upload);
        documentId = uploaded.id;
      }
      const input = {
        evidence_type: form.get('evidence_type'),
        evidence_date: form.get('evidence_date'),
        description: form.get('description'),
        amount: form.get('amount') || null,
        document_id: documentId,
      };
      await api(`/trips/${evidenceFor.id}/evidence${editingEvidence ? `/${editingEvidence.id}` : ''}`, editingEvidence ? 'PUT' : 'POST', input);
      closeEvidence(); setRevision((value) => value + 1); onRefresh();
    } catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const closeEvidence = () => {
    if (analyzingEvidence) return;
    setEvidenceFor(null);
    setEditingEvidence(null);
    setDroppedEvidenceFile(null);
    setUploadedEvidenceDocumentId(null);
    setEvidencePrefill(null);
    setAnalyzingEvidence(false);
  };
  const openEvidence = (trip: Trip, evidence: TripEvidence | null = null) => {
    setEvidenceFor(trip);
    setEditingEvidence(evidence);
    setDroppedEvidenceFile(null);
    setUploadedEvidenceDocumentId(null);
    setEvidencePrefill(null);
    setEvidenceFormRevision((revision) => revision + 1);
  };
  const analyzeDroppedEvidence = async () => {
    if (!evidenceFor || !droppedEvidenceFile || busy || analyzingEvidence) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(droppedEvidenceFile.name)) {
      onError('Die automatische Belegerkennung unterstützt PDF, JPG und PNG.');
      return;
    }
    setAnalyzingEvidence(true);
    setBusy(true);
    try {
      let documentId = uploadedEvidenceDocumentId;
      if (documentId === null) {
        const upload = new FormData();
        upload.set('property_id', String(evidenceFor.property_id));
        upload.set('document_type', 'Rechnung');
        upload.set('document_date', evidencePrefill?.date ?? evidenceFor.trip_date);
        upload.set('description', evidencePrefill?.description ?? '');
        upload.set('file', droppedEvidenceFile);
        const uploaded = await api<{ id: number }>('/documents', 'POST', upload);
        documentId = uploaded.id;
        setUploadedEvidenceDocumentId(documentId);
      }
      const { suggestion } = await api<{ suggestion: EvidenceSuggestion }>(`/documents/${documentId}/extract`, 'POST');
      setEvidencePrefill({
        date: suggestion.date ?? evidencePrefill?.date ?? evidenceFor.trip_date,
        description: suggestion.description ?? evidencePrefill?.description ?? '',
        amount: suggestion.amount ?? evidencePrefill?.amount ?? '',
      });
      setEvidenceFormRevision((revision) => revision + 1);
    } catch (error) { onError(message(error)); }
    finally { setAnalyzingEvidence(false); setBusy(false); }
  };
  const handleEvidenceDrop = (event: DragEvent<HTMLDivElement>, trip: Trip) => {
    event.preventDefault();
    setEvidenceDragging(false);
    if (busy) return;
    const file = event.dataTransfer.files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      onError('Die Datei ist zu groß. Erlaubt sind maximal 10 MB.');
      return;
    }
    if (!/\.(pdf|jpe?g|png|xlsx|docx)$/i.test(file.name)) {
      onError('Erlaubt sind PDF, JPG, PNG, XLSX und DOCX.');
      return;
    }
    setDroppedEvidenceFile(file);
    setUploadedEvidenceDocumentId(null);
    setEvidencePrefill({ date: trip.trip_date, description: '', amount: '' });
    setEvidenceFormRevision((revision) => revision + 1);
    setEvidenceFor(trip);
    setEditingEvidence(null);
  };
  const removeEvidence = async (trip: Trip, evidence: TripEvidence) => {
    setBusy(true);
    try {
      await api(`/trips/${trip.id}/evidence/${evidence.id}`, 'DELETE');
      setRevision((value) => value + 1); onRefresh();
    } catch (error) { onError(message(error)); }
    finally { setBusy(false); }
  };
  const canEditTrip = (trip: Trip) => properties.some((item) => item.id === trip.property_id && item.can_edit);
  const canCopyTrip = (trip: Trip) => canEditTrip(trip) && !!trip.origin_address && !!trip.destination_address;
  const createTripFrom = (trip: Trip) => {
    if (!trip.origin_address || !trip.destination_address) return;
    setPropertyId(String(trip.property_id));
    setTripTemplate(trip);
    setSource(trip.distance_source === 'route' ? 'route' : 'manual');
    setRouteProvider(trip.route_provider === 'openrouteservice' ? 'openrouteservice' : 'google');
    setTripType(Number(trip.outbound_km) === 0 ? 'return' : Number(trip.return_km) === 0 ? 'outbound' : 'round_trip');
    setRoute(null);
    setShowTripForm(true);
  };
  const startNewTrip = () => {
    setPropertyId(preferredPropertyId(editableProperties.map((item) => item.id), selectedProperty));
    setTripTemplate(null);
    setSource('auto');
    setTripType('round_trip');
    setRoute(null);
    setRouteError('');
    setTripFormValid(false);
    setShowTripForm(true);
  };
  const closeTripForm = () => {
    setShowTripForm(false);
    if (tripTemplate) { setSource('auto'); setTripType('round_trip'); }
    setTripTemplate(null);
  };
  useEffect(() => {
    if (!showTripForm && !evidenceFor) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (evidenceFor) closeEvidence(); else closeTripForm();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  });
  const ready = originReady && origin.trim() === savedOrigin && savedOrigin !== '' && property?.address;
  const validRoute = source === 'route' && route && route.propertyId === propertyId && route.address === property?.address && route.provider === routeProvider ? route : null;
  return <>
    <article className="panel feature-card">
    {selectedTrip ? <>
      <div className="panel-heading"><div><span className="eyebrow">VERWALTUNGSREISE</span><h2>{selectedTrip.purpose}</h2></div><button className="button button-light" onClick={() => { setSelectedTripId(null); setEditingTrip(false); if (focusedOnly) onBack?.(); }}>← Alle Fahrten</button></div>
      <p className="feature-note">{selectedTrip.property_name} · Hinfahrt {germanDate(selectedTrip.trip_date)} · Rückfahrt {selectedTrip.return_date ? germanDate(selectedTrip.return_date) : 'keine'} · {selectedTrip.distance_source === 'route' ? routeProviderName(selectedTrip.route_provider) : selectedTrip.distance_note}</p>
      {!editingTrip && canEditTrip(selectedTrip) && <div className={`trip-evidence-dropzone${evidenceDragging ? ' is-dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setEvidenceDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEvidenceDragging(false); }} onDrop={(event) => handleEvidenceDrop(event, selectedTrip)}>
      <strong>{evidenceDragging ? 'Datei hier ablegen' : 'Beleg oder Nachweis hier ablegen'}</strong>
      <span>PDF, JPG, PNG, XLSX oder DOCX · maximal 10 MB</span>
      </div>}
      {!editingTrip ? <>
        <div className="finance-totals"><span><small>Hin (km)</small><strong>{taxMoney(Number(selectedTrip.outbound_km))}</strong></span><span><small>Zurück (km)</small><strong>{taxMoney(Number(selectedTrip.return_km))}</strong></span><span><small>Gesamt (km)</small><strong>{taxMoney(Number(selectedTrip.outbound_km) + Number(selectedTrip.return_km))}</strong></span></div>
        <div className="panel-heading"><div><span className="eyebrow">REISEUNTERLAGEN</span><h3>{selectedTrip.evidence.length} Belege / Nachweise</h3></div>{canEditTrip(selectedTrip) && <button className="button button-dark" disabled={busy} onClick={() => openEvidence(selectedTrip)}>+ Beleg/Nachweis</button>}</div>
        {selectedTrip.evidence.length === 0 ? <p className="feature-note">Zu dieser Verwaltungsreise gibt es noch keine Belege oder Nachweise.</p> : <div className="document-list">{selectedTrip.evidence.map((item) => <div className="document-row" key={item.id}>
          <span className="document-icon">{item.evidence_type === 'receipt' ? 'EUR' : 'INFO'}</span>
          <div className="document-copy"><strong>{item.evidence_type === 'receipt' ? 'Rechnung' : 'Nachweis'} · {item.description}</strong><small>{germanDate(item.evidence_date)}{item.amount !== null ? ` · ${taxMoney(item.amount)} €` : ''}{item.document_name ? ` · ${item.document_name}` : ''}</small></div>
          {item.document_id && <a className="text-button" href={apiUrl(`/documents/${item.document_id}/download`)}>Datei öffnen</a>}
          {canEditTrip(selectedTrip) && <span className="travel-evidence-actions"><button type="button" className="icon-button travel-icon-button" disabled={busy} aria-label={`Beleg/Nachweis ${item.description} bearbeiten`} title="Bearbeiten" onClick={() => openEvidence(selectedTrip, item)}><Icon name="edit" /></button><button type="button" className="icon-button travel-icon-button travel-delete" disabled={busy} aria-label={`Beleg/Nachweis ${item.description} löschen`} title="Löschen" onClick={() => void removeEvidence(selectedTrip, item)}><Icon name="trash" /></button></span>}
        </div>)}</div>}
        <div className="feature-actions">{canCopyTrip(selectedTrip) && <button className="button button-light" disabled={busy} onClick={() => createTripFrom(selectedTrip)}>Neue Fahrt aus dieser Fahrt erstellen</button>}{canEditTrip(selectedTrip) && <button className="button button-light" disabled={busy} onClick={() => startEditingTrip(selectedTrip)}>Fahrt bearbeiten</button>}{canEditTrip(selectedTrip) && <button className="button button-danger" disabled={busy} onClick={() => void removeTrip(selectedTrip)}>Fahrt löschen</button>}</div>
      </> : <form className="modal-form" onSubmit={saveTripEdit}>
        <div className="form-row"><label>Datum Hinfahrt<input name="trip_date" type="date" defaultValue={selectedTrip.trip_date} required /></label><label>Fahrtart<select value={editTripType} onChange={(event) => setEditTripType(event.target.value as TripType)}><option value="round_trip">Hin- und Rückfahrt</option><option value="outbound">Nur Hinfahrt</option><option value="return">Nur Rückfahrt</option></select></label></div>
        {editTripType !== 'outbound' && <label>Datum Rückfahrt<input name="return_date" type="date" min={selectedTrip.trip_date} defaultValue={selectedTrip.return_date ?? selectedTrip.trip_date} required /></label>}
        <label>Zweck<input name="purpose" maxLength={500} defaultValue={selectedTrip.purpose} required /></label>
        <div className="form-row">{editTripType !== 'return' && <label>Hinfahrt (km)<DecimalInput name="outbound_km" min="0.01" max="10000" defaultValue={selectedTrip.outbound_km} required /></label>}{editTripType !== 'outbound' && <label>Rückfahrt (km)<DecimalInput name="return_km" min="0.01" max="10000" defaultValue={selectedTrip.return_km} required /></label>}</div>
        <label>Streckenquelle<input value={selectedTrip.distance_source === 'route' ? routeProviderName(selectedTrip.route_provider) : 'Manuell'} readOnly /></label>
        <label>Quelle / Begründung (bei manuellen Kilometern erforderlich)<input name="distance_note" maxLength={500} defaultValue={selectedTrip.distance_note} /></label>
        <div className="feature-actions"><button className="button button-dark" disabled={busy}>Änderungen speichern</button><button type="button" className="button button-light" disabled={busy} onClick={() => setEditingTrip(false)}>Abbrechen</button></div>
      </form>}
    </> : focusedOnly ? <>
      <div className="panel-heading"><div><span className="eyebrow">VERWALTUNGSREISE</span><h2>Fahrt wird geladen …</h2></div><button className="button button-light" onClick={onBack}>← Alle Fahrten</button></div>
    </> : <>
      <div className="panel-heading travel-overview-heading"><div><span className="eyebrow">WOHNUNGSEINSTELLUNGEN &amp; FAHRTEN</span><h2>Fahrten zum Objekt · {year}</h2></div>{editableProperties.length > 0 && <button className="button button-dark" disabled={busy} onClick={startNewTrip}>＋ Fahrt erfassen</button>}</div>
      <label>Ferienwohnung<select disabled={busy} value={propertyId} onChange={(event) => setPropertyId(event.target.value)}><option value="">Alle Fahrten / Wohnung wählen</option>{properties.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {property && <p className="feature-note">Ziel: {property.address || 'Bitte Wohnungsadresse unter Ferienwohnungen → Bearbeiten ergänzen.'}</p>}
      <p className="feature-note">Zum Erfassen einer Fahrt oben „Fahrt erfassen“ wählen. Startadressen werden je Benutzer und Wohnung privat gespeichert; Fahrten dienen als Nachweis, nicht als automatisch gebuchte Ausgabe.</p>
      <p className="feature-note">Im Jahresreport stehen alle Fahrten und die Monats-/Jahressummen.</p>
      <ScrollableTable className="travel-table-scroll" label="Fahrtenliste"><table className="travel-table"><thead><tr><th>Hinfahrt</th><th>Rückfahrt</th><th>Wohnung</th><th>Zweck</th><th>Hin (km)</th><th>Zurück (km)</th><th>Gesamt (km)</th><th>Quelle</th><th>Belege / Nachweise</th><th /></tr></thead><tbody>{trips.slice(page * 50, page * 50 + 50).map((trip) => <tr key={trip.id}><td>{germanDate(trip.trip_date)}</td><td>{trip.return_date ? germanDate(trip.return_date) : '—'}</td><td>{trip.property_name}</td><td>{trip.purpose}</td><td>{taxMoney(Number(trip.outbound_km))}</td><td>{taxMoney(Number(trip.return_km))}</td><td>{taxMoney(Number(trip.outbound_km) + Number(trip.return_km))}</td><td>{trip.distance_source === 'route' ? (trip.route_provider === 'openrouteservice' ? 'OpenRouteService' : 'Google Maps') : trip.distance_note}</td><td>{trip.evidence.length > 0 && <ul>{trip.evidence.map((item) => <li key={item.id}>{item.evidence_type === 'receipt' ? 'Rechnung' : 'Nachweis'} · {germanDate(item.evidence_date)} · {item.description}{item.amount !== null ? ` · ${taxMoney(item.amount)} €` : ''}{item.document_name && item.document_id ? <> · <a className="travel-file-link" href={apiUrl(`/documents/${item.document_id}/download`)} title={item.document_name} aria-label={`Datei öffnen: ${item.document_name}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z M14 3v4h4 M9 13h6 M9 17h6" /></svg></a></> : ''} {canEditTrip(trip) && <span className="travel-evidence-actions"><button type="button" disabled={busy} className="icon-button travel-icon-button" aria-label={`Beleg/Nachweis ${item.description} bearbeiten`} title="Bearbeiten" onClick={() => { setEvidenceFor(trip); setEditingEvidence(item); }}><Icon name="edit" /></button><button type="button" disabled={busy} className="icon-button travel-icon-button travel-delete" aria-label={`Beleg/Nachweis ${item.description} löschen`} title="Löschen" onClick={() => void removeEvidence(trip, item)}><Icon name="trash" /></button></span>}</li>)}</ul>}{canEditTrip(trip) && <button type="button" disabled={busy} className="icon-button travel-icon-button" aria-label="Beleg/Nachweis hinzufügen" title="Beleg/Nachweis hinzufügen" onClick={() => { setEvidenceFor(trip); setEditingEvidence(null); }}><Icon name="plus" /></button>}</td><td className="travel-actions"><span className="travel-action-buttons"><button type="button" className="icon-button" aria-label={`Fahrt ${germanDate(trip.trip_date)} verwalten`} title="Verwalten" onClick={() => onOpenTrip ? onOpenTrip(trip) : setSelectedTripId(trip.id)}><Icon name="settings" /></button>{canCopyTrip(trip) && <button type="button" disabled={busy} className="icon-button" aria-label={`Fahrt ${germanDate(trip.trip_date)} duplizieren`} title="Duplizieren" onClick={() => createTripFrom(trip)}><Icon name="copy" /></button>}</span></td></tr>)}{!tripsLoaded ? <tr><td colSpan={10}>Fahrten werden geladen …</td></tr> : trips.length === 0 && <tr><td colSpan={10}>Keine Fahrten in diesem Jahr erfasst.</td></tr>}</tbody></table></ScrollableTable>
      {trips.length > 50 && <div className="feature-actions"><button disabled={!page} onClick={() => setPage((value) => value - 1)}>Zurück</button><span>Seite {page + 1} / {Math.ceil(trips.length / 50)}</span><button disabled={(page + 1) * 50 >= trips.length} onClick={() => setPage((value) => value + 1)}>Weiter</button></div>}
    </>}
    </article>
    {showTripForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeTripForm(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="trip-modal-title">
      <button type="button" className="modal-close" onClick={closeTripForm} aria-label="Schließen">×</button>
      <span className="eyebrow">WOHNUNGSEINSTELLUNGEN &amp; FAHRTEN</span><h2 id="trip-modal-title">{tripTemplate ? 'Neue Fahrt aus bestehender Fahrt' : 'Fahrt zum Objekt erfassen'}</h2>
      <label>Ferienwohnung<select disabled={busy} required value={propertyId} onChange={(event) => { setPropertyId(event.target.value); storeLastPropertyId(event.target.value); setRouteError(''); }}><option value="">Bitte wählen</option>{editableProperties.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {property && !tripTemplate && <p className="feature-note">Ziel: {property.address || 'Bitte zuerst die Wohnungsadresse ergänzen.'}</p>}
      {tripTemplate && <p className="feature-note">Startadresse: {tripTemplate.origin_address} · Zieladresse: {tripTemplate.destination_address}</p>}
      {property?.can_edit && <>
        <form className="modal-form" onSubmit={saveOrigin}>
          <label>Meine Startadresse für diese Wohnung{source === 'manual' ? ' (bei manuellen Kilometern optional)' : '' }<input name="origin_address" required={source !== 'manual'} maxLength={255} value={origin} disabled={busy || !originReady} onChange={(event) => { setOrigin(event.target.value); setRoute(null); setRouteError(''); }} placeholder="Straße, Hausnummer, PLZ, Ort" /></label>
          <button type="submit" className="button button-light" disabled={busy || !originReady}>Startadresse speichern</button>
        </form>
        <p className="feature-note">Die Startadresse wird je Benutzer und Wohnung gespeichert. Für eine Straßenstrecke werden Start- und Zieladresse an den gewählten Routenanbieter übermittelt. Routen sind Vorschläge; abweichende tatsächliche Kilometer bitte manuell belegen.</p>
      {!providersReady ? <p className="feature-note" role="status">Routenanbieter werden geladen …</p> : <form ref={tripFormRef} key={`${propertyId}-${year}-${tripTemplate?.id ?? ''}`} className="modal-form" onSubmit={saveTrip} onInput={(event) => setTripFormValid(event.currentTarget.checkValidity())}>
        <div className="form-row"><label>Datum Hinfahrt<input name="trip_date" type="date" min={`${year}-01-01`} max={`${year}-12-31`} defaultValue={new Date().getFullYear() === year ? new Date().toISOString().slice(0, 10) : `${year}-01-01`} required /></label>{tripType !== 'outbound' && <label>Datum Rückfahrt<input name="return_date" type="date" min={`${year}-01-01`} max={`${Math.min(year + 1, 2100)}-12-31`} defaultValue={new Date().getFullYear() === year ? new Date().toISOString().slice(0, 10) : `${year}-01-01`} required /></label>}<label>Zweck<input name="purpose" required maxLength={500} defaultValue={tripTemplate?.purpose ?? ''} placeholder="z. B. Reparatur, Übergabe, Kontrolle" /></label></div>
        <label>Strecke<select value={source === 'manual' ? 'manual' : routeProvider} disabled={busy || !!tripTemplate} onChange={(event) => {
          const value = event.target.value;
          setRouteError('');
          if (value === 'manual') { setSource('manual'); setRoute(null); }
          else if (value === 'google' || value === 'openrouteservice') { setSource('route'); setRouteProvider(value); setRoute(null); }
        }}><option value="manual">Tatsächliche Kilometer manuell mit Quelle</option>{(routeProviders.google || tripTemplate?.distance_source === 'route' && (!tripTemplate.route_provider || tripTemplate.route_provider === 'google')) && <option value="google">Google Maps: Straßenroute berechnen</option>}{(routeProviders.openrouteservice || tripTemplate?.route_provider === 'openrouteservice') && <option value="openrouteservice">OpenRouteService: Straßenroute berechnen</option>}</select></label>
        {(source === 'route' && routeProvider === 'openrouteservice' || tripTemplate?.route_provider === 'openrouteservice') && <p className="feature-note">Kartendaten: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap-Mitwirkende</a>.</p>}
        <label>Fahrtart<select value={tripType} disabled={busy || !!tripTemplate} onChange={(event) => setTripType(event.target.value as TripType)}><option value="round_trip">Hin- und Rückfahrt</option><option value="outbound">Nur Hinfahrt</option><option value="return">Nur Rückfahrt</option></select></label>
        {source === 'route' ? tripTemplate ? <p className="success-message">Hin: {taxMoney(Number(tripTemplate.outbound_km))} km · Zurück: {taxMoney(Number(tripTemplate.return_km))} km · Gesamt: {taxMoney(Number(tripTemplate.outbound_km) + Number(tripTemplate.return_km))} km</p> : <>
          <button type="button" className="button button-light" disabled={busy || !ready} onClick={() => void calculate()}>{calculatingRoute ? 'Straßenstrecke wird berechnet …' : 'Straßenstrecke berechnen'}</button>
          {calculatingRoute && <div className="route-loading" role="status" aria-busy="true"><span className="route-spinner" aria-hidden="true" /><span className="route-loading-copy"><strong>Straßenstrecke wird berechnet</strong><small>Die Route wird beim Anbieter angefragt. Das kann einen Moment dauern.</small></span></div>}
          {routeError && <p className="form-error" role="alert">{routeError}</p>}
          {validRoute && <div className="route-result" role="status" aria-label="Ergebnis der Routenberechnung">
            <div className="route-result-heading"><strong>Berechnete Straßenstrecke</strong><small>{routeProviderName(routeProvider)}</small></div>
            <div className="route-result-distances">
              <span><small>Hinfahrt</small><strong>{taxMoney(tripType === 'return' ? 0 : validRoute.outbound_km)} km</strong></span>
              <span><small>Rückfahrt</small><strong>{taxMoney(tripType === 'outbound' ? 0 : validRoute.return_km)} km</strong></span>
              <span className="route-result-total"><small>Gesamt</small><strong>{taxMoney((tripType === 'return' ? 0 : validRoute.outbound_km) + (tripType === 'outbound' ? 0 : validRoute.return_km))} km</strong></span>
            </div>
          </div>}
        </> : <>
          <div className="form-row">{tripType !== 'return' && <label>Hinfahrt (km)<DecimalInput name="outbound_km" min="0.01" max="10000" defaultValue={tripTemplate?.outbound_km ?? ''} required /></label>}{tripType !== 'outbound' && <label>Rückfahrt (km)<DecimalInput name="return_km" min="0.01" max="10000" defaultValue={tripTemplate?.return_km ?? ''} required /></label>}</div>
          <label>Quelle / Begründung<input name="distance_note" required maxLength={500} defaultValue={tripTemplate?.distance_note ?? ''} placeholder="z. B. Kilometerzähler, abweichende tatsächliche Route" /></label>
        </>}
        {source === 'route' && !ready && !tripTemplate && <p className="feature-note">{!property?.address ? 'Bitte zuerst die Zieladresse der Ferienwohnung ergänzen (Ferienwohnungen → Bearbeiten).' : savedOrigin === '' ? 'Bitte zuerst eine Startadresse speichern.' : origin.trim() !== savedOrigin ? 'Die Startadresse wurde geändert – bitte erst speichern, dann die Strecke berechnen.' : 'Bitte zuerst eine Startadresse speichern.'}</p>}
        <button className="button button-dark" disabled={busy || (!tripFormValid && !tripTemplate) || (source === 'route' && !tripTemplate && !validRoute)}>Fahrt speichern</button>
      </form>}
        </>}
        {!property ? <p className="feature-note">Bitte zuerst eine Ferienwohnung wählen.</p> : !property.can_edit && <p className="feature-note">Für diese Wohnung hast du keine Bearbeitungsrechte.</p>}
      </section>
    </div>}
    {evidenceFor && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEvidence(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="evidence-modal-title">
        <button type="button" className="modal-close" onClick={closeEvidence} disabled={busy} aria-label="Schließen">×</button>
        <span className="eyebrow">FAHRTBELEGE</span><h2 id="evidence-modal-title">{editingEvidence ? 'Beleg/Nachweis bearbeiten' : 'Beleg/Nachweis hinzufügen'}</h2>
        <p className="feature-note">{germanDate(evidenceFor.trip_date)}{evidenceFor.return_date ? ` – ${germanDate(evidenceFor.return_date)}` : ''} · {evidenceFor.purpose}</p>
        {droppedEvidenceFile && <p className="success-message" role="status">Datei ausgewählt: {droppedEvidenceFile.name}</p>}
        {droppedEvidenceFile && <div className="feature-actions"><button type="button" className="button button-light" onClick={() => void analyzeDroppedEvidence()} disabled={busy || !/\.(pdf|jpe?g|png)$/i.test(droppedEvidenceFile.name)}>{analyzingEvidence ? 'Analysiert …' : 'Mit KI analysieren & Felder ausfüllen'}</button></div>}
        <form key={evidenceFormRevision} className="modal-form" onSubmit={saveEvidence}>
          <div className="form-row"><label>Art<select name="evidence_type" defaultValue={editingEvidence?.evidence_type ?? 'receipt'}><option value="receipt">Rechnung / Kostenpunkt</option><option value="proof">Nachweis / Begründung</option></select></label><label>Datum<input name="evidence_date" type="date" defaultValue={evidencePrefill?.date ?? editingEvidence?.evidence_date ?? evidenceFor.trip_date} required /></label></div>
          <label>Beschreibung<input name="description" maxLength={500} defaultValue={evidencePrefill?.description ?? editingEvidence?.description ?? ''} required placeholder="z. B. Baumarktbeleg, Handwerkertermin" /></label>
          <label>Betrag in € (bei Rechnung erforderlich)<CurrencyInput name="amount" min="0.01" max="10000000" defaultValue={evidencePrefill?.amount ?? editingEvidence?.amount ?? ''} /></label>
          <label>Vorhandenes Dokument verknüpfen (optional)<select name="document_id" defaultValue={editingEvidence?.document_id ?? ''} disabled={busy || !!droppedEvidenceFile}><option value="">Kein vorhandenes Dokument</option>{evidenceDocuments.map((document) => <option key={document.id} value={document.id}>{document.original_name}</option>)}</select></label>
          <label>Neues Dokument direkt hochladen (optional)<input name="new_document" type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" disabled={busy || !!droppedEvidenceFile} /></label>
          <p className="feature-note">Wähle ein vorhandenes Dokument oder lade eine neue Datei hoch (max. 10 MB; PDF, JPG, PNG, XLSX, DOCX). Die neue Datei wird im Dokumentenarchiv gespeichert und mit diesem Nachweis verknüpft. Belegbeträge werden nicht automatisch als Ausgabe gebucht.</p>
          <button className="button button-dark" disabled={busy}>{editingEvidence ? 'Änderungen speichern' : 'Beleg/Nachweis speichern'}</button>
        </form>
      </section>
    </div>}
  </>;
}

function message(error: unknown): string { return error instanceof Error ? error.message : 'Fahrt konnte nicht verarbeitet werden.'; }
function routeProviderName(provider: string | null): string { return provider === 'openrouteservice' ? 'OpenRouteService · © OpenStreetMap-Mitwirkende' : 'Google Maps'; }

function germanDate(value: string): string { return new Intl.DateTimeFormat('de-DE').format(new Date(`${value}T12:00:00`)); }
