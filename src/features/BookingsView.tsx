import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { api, euro, Property } from '../api';
import { parseFirstWorksheet } from '../xlsx';
import TravelPanel from '../TravelPanel';
import CurrencyInput from '../CurrencyInput';
import Icon from '../Icon';
import ScrollableTable from '../ScrollableTable';
import { parseCurrencyInput } from '../currency';
import { EmptyFeature, FeatureHeading, LoadingFeature, Modal, errorText, propertyParam } from './shared';

interface Booking {
  id: number; property_id: number; property_name: string; booking_number: string; guest_name: string;
  platform: string; arrival: string; departure: string; amount: string; fees: string; payout: string; status: 'active' | 'cancelled';
}

export default function BookingsView({ properties, selectedProperty, month, year, bookingAction, onBookingActionHandled, onPeriodChange, onError, onRefresh, onOpenTrip }: {
  properties: Property[]; selectedProperty: string; month: string; year: string;
  bookingAction: { type: 'booking' | 'trip'; id: number } | null; onBookingActionHandled: () => void;
  onPeriodChange: (month: string, year: string) => void; onError: (message: string) => void; onRefresh: () => void;
  onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void;
}) {
  const editableProperties = properties.filter((property) => property.can_edit);
  // Reservierungsübersicht ab eingestelltem Monat: Buchungen, die in diesem
  // Monat noch laufen oder später beginnen (Abreise nach Monatsanfang).
  const periodStart = `${year}-${String(Number(month)).padStart(2, '0')}-01`;
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingsLoaded, setBookingsLoaded] = useState(false);
  const overviewRef = useRef<HTMLElement>(null);
  const scrollToOverview = () => requestAnimationFrame(() => overviewRef.current?.scrollIntoView({ block: 'start' }));
  const [propertyId, setPropertyId] = useState(selectedProperty === 'all' ? '' : selectedProperty);
  const canImportToSelectedProperty = editableProperties.some((property) => String(property.id) === propertyId);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'cancelled'>('all');
  // In-App-Bestätigung statt nativem Dialog: native Dialoge werden in manchen
  // Browsern/WebViews unterdrückt, der Klick wirkte dann wirkungslos (#207).
  const [pendingAction, setPendingAction] = useState<{ type: 'toggle' | 'delete'; booking: Booking } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const toggleStatus = async (booking: Booking) => {
    const status = booking.status === 'cancelled' ? 'active' : 'cancelled';
    try {
      const updated = await api<{ booking: Booking }>(`/bookings/${booking.id}`, 'PUT', {
        property_id: booking.property_id, booking_number: booking.booking_number, arrival: booking.arrival, departure: booking.departure,
        guest_name: booking.guest_name, platform: booking.platform, amount: Number(booking.amount), fees: Number(booking.fees), payout: Number(booking.payout), status,
      });
      setBookings((current) => current.map((entry) => entry.id === updated.booking.id ? updated.booking : entry));
      setMessage(status === 'cancelled' ? `Buchung ${booking.booking_number} wurde storniert.` : `Buchung ${booking.booking_number} ist wieder aktiv.`);
      setRefresh((value) => value + 1);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
  };
  const [tripFormRequest, setTripFormRequest] = useState<number | null>(null);
  useEffect(() => {
    if (!bookingAction) return;
    if (bookingAction.type === 'booking') setShowForm(true);
    else setTripFormRequest(bookingAction.id);
    onBookingActionHandled();
  }, [bookingAction, onBookingActionHandled]);
  useEffect(() => {
    setPropertyId(selectedProperty === 'all' ? '' : selectedProperty);
  }, [selectedProperty]);
  useEffect(() => {
    let active = true;
    setBookingsLoaded(false);
    api<{ bookings: Booking[] }>(`/bookings${propertyParam(propertyId || 'all')}`).then((data) => { if (active) { setBookings(data.bookings); setBookingsLoaded(true); } }).catch((error: unknown) => { if (active) { setBookingsLoaded(true); onError(errorText(error)); } });
    return () => { active = false; };
  }, [onError, propertyId, refresh]);
  const deleteBooking = async (booking: Booking) => {
    try {
      await api(`/bookings/${booking.id}`, 'DELETE');
      setMessage(`Buchung ${booking.booking_number} wurde entfernt.`);
      setRefresh((value) => value + 1);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
  };
  const saveBooking = async (values: BookingFormValues): Promise<string | null> => {
    setLoading(true); setMessage('');
    try {
      const result = await api<{ inserted: number; duplicates: number }>('/bookings/import', 'POST', { bookings: [values] });
      setMessage(result.inserted ? 'Buchung wurde gespeichert.' : 'Diese Buchungsnummer ist bereits vorhanden.');
      if (result.inserted) {
        setShowForm(false);
        scrollToOverview();
        setRefresh((value) => value + 1);
        onRefresh();
        return null;
      }
      return 'Diese Buchungsnummer ist bereits vorhanden.';
    } catch (error) { return errorText(error); }
    finally { setLoading(false); }
  };
  const updateBooking = async (values: BookingFormValues): Promise<string | null> => {
    if (!editingBooking) return 'Keine Buchung ausgewählt.';
    setLoading(true); setMessage('');
    try {
      const updated = await api<{ booking: Booking }>(`/bookings/${editingBooking.id}`, 'PUT', values);
      setBookings((current) => current.map((booking) => booking.id === updated.booking.id ? updated.booking : booking));
      setMessage(`Buchung ${values.booking_number} wurde aktualisiert.`);
      setEditingBooking(null);
      scrollToOverview();
      setRefresh((value) => value + 1);
      onRefresh();
      return null;
    } catch (error) { return errorText(error); }
    finally { setLoading(false); }
  };
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!canImportToSelectedProperty) { onError('Bitte zuerst eine bearbeitbare Ferienwohnung für den Import auswählen.'); return; }
    if (!/\.(csv|xlsx)$/i.test(file.name)) { onError('Bitte eine CSV- oder XLSX-Datei auswählen.'); return; }
    setLoading(true); setMessage('');
    try {
      const rows = file.name.toLowerCase().endsWith('.xlsx') ? await parseFirstWorksheet(file) : parseCsv(await file.text());
      if (rows.length < 2) throw new Error('Die CSV-Datei enthält keine Buchungszeilen.');
      const header = rows[0].map((cell) => normalizeHeader(cell));
      const find = (names: string[]) => header.findIndex((column) => names.includes(column));
      const columns = {
        number: find(['buchungsnummer', 'bookingnumber', 'bookingid', 'reservationcode', 'reservierungsnummer']),
        arrival: find(['anreise', 'arrival', 'checkin']),
        departure: find(['abreise', 'departure', 'checkout']),
        guest: find(['gastname', 'guestname', 'guest']),
        platform: find(['plattform', 'platform', 'channel']),
        amount: find(['betrag', 'amount', 'total']),
        fees: find(['gebuehren', 'fees', 'servicegebuehr']),
        payout: find(['auszahlung', 'payout', 'netto']),
        status: find(['status', 'buchungsstatus', 'bookingstatus']),
      };
      if (columns.number < 0 || columns.arrival < 0 || columns.departure < 0) throw new Error('Erforderliche CSV-Spalten: Buchungsnummer, Anreise, Abreise.');
      const bookingsToImport = rows.slice(1).filter((row) => row.some((value) => value.trim() !== '')).map((row) => {
        const get = (index: number) => index < 0 ? '' : (row[index] ?? '').trim();
        const rawStatus = get(columns.status).toLowerCase();
        const status = rawStatus === '' || ['active', 'aktiv'].includes(rawStatus) ? 'active'
          : ['cancelled', 'canceled', 'storniert'].includes(rawStatus) ? 'cancelled' : null;
        if (!status) throw new Error(`Ungültiger Status „${get(columns.status)}“ – erlaubt sind aktiv oder storniert.`);
        return {
          property_id: Number(propertyId), booking_number: get(columns.number), arrival: normalizeDate(get(columns.arrival)),
          departure: normalizeDate(get(columns.departure)), guest_name: get(columns.guest), platform: get(columns.platform),
          amount: parseMoney(get(columns.amount)), fees: parseMoney(get(columns.fees)), payout: parseMoney(get(columns.payout)), status,
        };
      });
      // Eine Anfrage für die ganze Datei, damit der Import serverseitig atomar
      // bleibt: Bei einem Konflikt wird nichts aus der Datei gespeichert.
      const result = await api<{ inserted: number; duplicates: number }>('/bookings/import', 'POST', { bookings: bookingsToImport });
      setMessage(`${result.inserted} Buchungen importiert, ${result.duplicates} Dubletten übersprungen.`);
      setRefresh((value) => value + 1);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
    finally { setLoading(false); event.target.value = ''; }
  };
  const visibleBookings = bookings.filter((booking) => booking.departure > periodStart && (statusFilter === 'all' || booking.status === statusFilter)).sort((a, b) => a.arrival.localeCompare(b.arrival) || a.departure.localeCompare(b.departure));
  return <>
    <div className="bookings-layout">
      <CalendarView properties={properties} selectedProperty={selectedProperty} month={month} year={year} refreshKey={refresh} onPeriodChange={onPeriodChange} onError={onError} onRefresh={onRefresh} />
      <section className="feature-stack bookings-column">
    <FeatureHeading eyebrow="RESERVIERUNGEN" title="Buchungsliste" description="Reservierungen manuell erfassen oder per CSV/XLSX importieren. Die Liste zeigt Buchungen ab dem oben eingestellten Monat (laufende eingeschlossen), keine vergangenen." />
    <article className="panel feature-card"><div className="booking-import"><label>Ferienwohnung (Liste / Import)<select value={propertyId} onChange={(event) => setPropertyId(event.target.value)}><option value="">Alle anzeigen / Importziel wählen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>{canImportToSelectedProperty && <label className="upload-field">CSV / XLSX importieren<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importFile} disabled={loading} /><span className="button button-dark">{loading ? 'Import läuft …' : 'Datei auswählen'}</span></label>}</div><p className="feature-note">Spalten: Buchungsnummer, Anreise, Abreise, optional Gastname, Plattform, Betrag, Gebühren, Auszahlung und Status (aktiv/storniert). Datum: JJJJ-MM-TT oder TT.MM.JJJJ. Die Auswahl filtert auch die Reservierungsliste.</p>{message && <p className="success-message" role="status">{message}</p>}</article>
    <p className="feature-note">Hinweis: Diese Liste erfasst Reservierungen und Belegung. Bezahlte Mieteinnahmen bitte zusätzlich unter „Einnahmen &amp; Ausgaben“ als Finanzbuchung erfassen.</p>
    <article className="panel feature-card" ref={overviewRef}><div className="panel-heading"><div><span className="eyebrow">RESERVIERUNGSÜBERSICHT</span><h2>{bookingsLoaded ? `${visibleBookings.length} ${visibleBookings.length === 1 ? 'Buchung' : 'Buchungen'}` : 'Buchungen'}</h2></div><label>Status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">Alle</option><option value="active">Aktiv</option><option value="cancelled">Storniert</option></select></label></div>{!bookingsLoaded ? <LoadingFeature text="Buchungen werden geladen …" /> : <BookingTable bookings={visibleBookings} emptyText={bookings.length > 0 || statusFilter !== 'all' || propertyId !== '' ? 'Keine Treffer für diesen Filter.' : 'Noch keine Buchungen erfasst.'} canEdit={(booking) => editableProperties.some((property) => property.id === booking.property_id)} onEdit={setEditingBooking} onDelete={(booking) => setPendingAction({ type: 'delete', booking })} onToggleStatus={(booking) => setPendingAction({ type: 'toggle', booking })} />}</article>
    {showForm && <Modal title="Buchung erfassen" onClose={() => setShowForm(false)}><BookingForm editableProperties={editableProperties} initialPropertyId={editableProperties.some((property) => String(property.id) === propertyId) ? propertyId : ''} loading={loading} onSave={saveBooking} /></Modal>}
    {editingBooking && <Modal title="Buchung bearbeiten" onClose={() => setEditingBooking(null)}><BookingForm editableProperties={editableProperties} initialPropertyId={String(editingBooking.property_id)} initialBooking={editingBooking} loading={loading} onSave={updateBooking} /></Modal>}
    {pendingAction && <Modal title={pendingAction.type === 'delete' ? 'Buchung entfernen' : pendingAction.booking.status === 'cancelled' ? 'Buchung reaktivieren' : 'Buchung stornieren'} onClose={() => { if (!actionBusy) setPendingAction(null); }}>
      <p>{pendingAction.type === 'delete'
        ? `Buchung ${pendingAction.booking.booking_number} wirklich entfernen? Das kann nicht rückgängig gemacht werden.`
        : pendingAction.booking.status === 'cancelled'
          ? `Buchung ${pendingAction.booking.booking_number} wieder aktivieren? Sie belegt dann wieder ihre Tage.`
          : `Buchung ${pendingAction.booking.booking_number} stornieren? Sie bleibt erhalten, belegt aber keine Tage mehr.`}</p>
      <div className="feature-actions">
        <button type="button" className="button button-light" disabled={actionBusy} onClick={() => setPendingAction(null)}>Abbrechen</button>
        <button type="button" className={pendingAction.type === 'delete' ? 'button button-danger' : 'button button-dark'} disabled={actionBusy} onClick={() => { const action = pendingAction; setActionBusy(true); void (action.type === 'delete' ? deleteBooking(action.booking) : toggleStatus(action.booking)).finally(() => { setActionBusy(false); setPendingAction(null); }); }}>{actionBusy ? 'Bitte warten …' : pendingAction.type === 'delete' ? 'Entfernen' : pendingAction.booking.status === 'cancelled' ? 'Reaktivieren' : 'Stornieren'}</button>
      </div>
    </Modal>}
      </section>
    </div>
    <TravelPanel openTripRequest={tripFormRequest} properties={properties} selectedProperty={selectedProperty} year={Number(year)} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />
  </>;
}

type OccupiedRange = { start: string; end: string; label: string };
type BookingFormValues = { property_id: number; booking_number: string; arrival: string; departure: string; guest_name: string; platform: string; amount: number; fees: number; payout: number; status: 'active' | 'cancelled' };

function BookingForm({ editableProperties, initialPropertyId, initialBooking, loading, onSave }: {
  editableProperties: Property[]; initialPropertyId: string; initialBooking?: Booking; loading: boolean;
  onSave: (values: BookingFormValues) => Promise<string | null>;
}) {
  const [formPropertyId, setFormPropertyId] = useState(initialPropertyId);
  const [arrival, setArrival] = useState(initialBooking?.arrival ?? '');
  const [departure, setDeparture] = useState(initialBooking?.departure ?? '');
  const [occupied, setOccupied] = useState<OccupiedRange[]>([]);
  const [formError, setFormError] = useState('');
  const [formStatus, setFormStatus] = useState<'active' | 'cancelled'>(initialBooking?.status ?? 'active');
  const money = (value: string) => parseCurrencyInput(value);
  const [amountValue, setAmountValue] = useState(initialBooking ? String(initialBooking.amount).replace('.', ',') : '');
  const [feesValue, setFeesValue] = useState(initialBooking ? String(initialBooking.fees).replace('.', ',') : '0');
  const [payoutValue, setPayoutValue] = useState(initialBooking ? String(initialBooking.payout).replace('.', ',') : '');
  const payoutManual = useRef(Boolean(initialBooking && Math.abs(Number(initialBooking.payout) - (Number(initialBooking.amount) - Number(initialBooking.fees))) > 0.005));
  const syncPayout = (amount: string, fees: string) => {
    if (payoutManual.current) return;
    const a = money(amount); const f = money(fees);
    if (a !== null && f !== null) setPayoutValue(String(Math.max(0, a - f)).replace('.', ','));
  };
  const today = new Date();
  const [pickerMonth, setPickerMonth] = useState(() => initialBooking
    ? new Date(Number(initialBooking.arrival.slice(0, 4)), Number(initialBooking.arrival.slice(5, 7)) - 1, 1)
    : new Date(today.getFullYear(), today.getMonth(), 1));
  const previousPropertyId = useRef(formPropertyId);
  useEffect(() => {
    if (previousPropertyId.current === formPropertyId) return;
    previousPropertyId.current = formPropertyId;
    setArrival(''); setDeparture(''); setFormError(''); setOccupied([]);
  }, [formPropertyId]);
  useEffect(() => {
    if (!formPropertyId) return;
    let active = true;
    // Monatsweise aus dem Kalender-Endpunkt: liefert alle Buchungen und
    // Sperrungen des Monats ohne das 1000er-Limit der Buchungsliste.
    api<{ bookings: Booking[]; blocks: CalendarBlock[] }>(`/calendar?property_id=${formPropertyId}&year=${pickerMonth.getFullYear()}&month=${pickerMonth.getMonth() + 1}`)
      .then((data) => {
        if (!active) return;
        const ranges: OccupiedRange[] = [
          ...data.bookings.filter((booking) => booking.id !== initialBooking?.id).map((booking) => ({ start: booking.arrival, end: booking.departure, label: `Buchung „${booking.booking_number}“` })),
          ...data.blocks.map((block) => ({ start: block.start_date, end: block.end_date, label: block.usage_type === 'own_use' ? 'Eigennutzung' : 'Sperrung' })),
        ];
        setOccupied((current) => {
          const known = new Set(current.map((range) => `${range.start}|${range.end}|${range.label}`));
          return [...current, ...ranges.filter((range) => !known.has(`${range.start}|${range.end}|${range.label}`))];
        });
      })
      .catch(() => { /* Serverseitige Prüfung bleibt maßgeblich. */ });
    return () => { active = false; };
  }, [formPropertyId, initialBooking?.id, pickerMonth]);
  const nightOccupiedBy = (date: string) => occupied.find((range) => range.start <= date && range.end > date);
  const conflict = arrival && departure
    ? occupied.find((range) => range.start < departure && range.end > arrival)
    : undefined;
  const firstOccupiedNightFromArrival = arrival
    ? occupied.filter((range) => range.end > arrival).map((range) => range.start > arrival ? range.start : arrival).sort()[0]
    : undefined;
  const selectingDeparture = Boolean(arrival && !departure);
  const dayDisabled = (date: string) => {
    if (!formPropertyId) return true;
    if (formStatus === 'cancelled') return selectingDeparture && date <= arrival;
    if (selectingDeparture) {
      if (date <= arrival) return true;
      return Boolean(firstOccupiedNightFromArrival && date > firstOccupiedNightFromArrival);
    }
    return Boolean(nightOccupiedBy(date));
  };
  const pickDay = (date: string) => {
    setFormError('');
    if (selectingDeparture && date > arrival) setDeparture(date);
    else { setArrival(date); setDeparture(''); }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!arrival || !departure) { setFormError('Bitte Anreise und Abreise im Kalender auswählen.'); return; }
    if (conflict && formStatus === 'active') { setFormError(`Der Zeitraum überschneidet sich mit ${conflict.label} (${formatDate(conflict.start)} bis ${formatDate(conflict.end)}).`); return; }
    const form = new FormData(event.currentTarget);
    const amount = Number(form.get('amount'));
    const fees = Number(form.get('fees') || 0);
    const payout = form.get('payout') === '' ? amount - fees : Number(form.get('payout'));
    const error = await onSave({
      property_id: Number(formPropertyId), booking_number: String(form.get('booking_number') ?? ''),
      arrival, departure, guest_name: String(form.get('guest_name') ?? ''), platform: String(form.get('platform') ?? ''),
      amount, fees, payout, status: form.get('status') === 'cancelled' ? 'cancelled' : 'active',
    });
    if (error) setFormError(error);
  };
  const pickerYear = pickerMonth.getFullYear();
  const pickerMonthIndex = pickerMonth.getMonth();
  const offset = (new Date(pickerYear, pickerMonthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(pickerYear, pickerMonthIndex + 1, 0).getDate();
  const cells = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  const dateAt = (day: number) => `${pickerYear}-${String(pickerMonthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return <form className="modal-form" onSubmit={submit}>
    <label>Ferienwohnung<select name="property_id" required value={formPropertyId} onChange={(event) => setFormPropertyId(event.target.value)}><option value="" disabled>Bitte wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
    <label>Buchungsnummer / Referenz<input name="booking_number" required maxLength={160} defaultValue={initialBooking?.booking_number ?? ''} /></label>
    <div className="booking-date-picker">
      <div className="calendar-month"><button type="button" className="icon-button" aria-label="Vorheriger Monat" onClick={() => setPickerMonth(new Date(pickerYear, pickerMonthIndex - 1, 1))}>‹</button><strong>{new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(pickerMonth)}</strong><button type="button" className="icon-button" aria-label="Nächster Monat" onClick={() => setPickerMonth(new Date(pickerYear, pickerMonthIndex + 1, 1))}>›</button></div>
      <div className="booking-date-grid">{['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}{cells.map((day, index) => {
        if (!day) return <span key={`blank-${index}`} />;
        const date = dateAt(day);
        const occupiedBy = nightOccupiedBy(date);
        const selected = date === arrival || date === departure;
        const inRange = Boolean(arrival && departure && date > arrival && date < departure);
        return <button type="button" key={date} disabled={dayDisabled(date)} onClick={() => pickDay(date)}
          className={`booking-date-day${occupiedBy ? ' occupied' : ''}${selected ? ' selected' : ''}${inRange ? ' in-range' : ''}`}
          title={occupiedBy ? `Belegt: ${occupiedBy.label}` : undefined}
          aria-label={`${formatDate(date)}${occupiedBy ? `, belegt (${occupiedBy.label})` : ''}`}>{day}</button>;
      })}</div>
      <p className="feature-note">{!formPropertyId ? 'Bitte zuerst eine Ferienwohnung wählen, dann sind belegte Tage deaktiviert.'
        : !arrival ? (formStatus === 'cancelled' ? 'Anreisetag wählen – stornierte Buchungen dürfen belegte Tage überschneiden.' : 'Anreisetag wählen – belegte Tage sind deaktiviert.')
        : !departure ? `Anreise ${formatDate(arrival)} – jetzt Abreisetag wählen.`
        : `${formatDate(arrival)} bis ${formatDate(departure)} (${nightsBetween(arrival, departure)} Nächte)`}</p>
    </div>
    <div className="form-row"><label>Gastname<input name="guest_name" maxLength={160} defaultValue={initialBooking?.guest_name ?? ''} /></label><label>Plattform<input name="platform" defaultValue={initialBooking?.platform ?? 'Direktbuchung'} maxLength={80} /></label></div>
    <div className="form-row"><label>Gesamtbetrag (€)<CurrencyInput name="amount" min="0" required value={amountValue} onValueChange={(value) => { setAmountValue(value); syncPayout(value, feesValue); }} /></label><label>Gebühren (€)<CurrencyInput name="fees" min="0" value={feesValue} onValueChange={(value) => { setFeesValue(value); syncPayout(amountValue, value); }} /></label></div>
    <label>Status<select name="status" value={formStatus} onChange={(event) => setFormStatus(event.target.value as typeof formStatus)}><option value="active">Aktiv</option><option value="cancelled">Storniert</option></select></label>
    <label>Auszahlung (€), optional<CurrencyInput name="payout" min="0" value={payoutValue} onValueChange={(value) => { payoutManual.current = true; setPayoutValue(value); }} /></label>
    <p className="feature-note">Die Buchung wird in der Reservierungsliste erfasst. Eine bezahlte Einnahme muss separat unter „Einnahmen &amp; Ausgaben“ gebucht werden.</p>
    {(formError || (conflict && formStatus === 'active')) && <p className="form-error booking-form-error" role="alert">{formError || `Der Zeitraum überschneidet sich mit ${conflict!.label} (${formatDate(conflict!.start)} bis ${formatDate(conflict!.end)}).`}</p>}
    <button className="button button-dark full-width" disabled={loading || !arrival || !departure || (formStatus === 'active' && Boolean(conflict))}>{loading ? 'Speichern …' : initialBooking ? 'Änderungen speichern' : 'Buchung speichern'}</button>
  </form>;
}

function formatDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

function nightsBetween(arrival: string, departure: string): number {
  return Math.round((Date.parse(departure) - Date.parse(arrival)) / 86400000);
}

type CalendarBlock = { id: number; start_date: string; end_date: string; description: string; usage_type: 'own_use' | 'unavailable' };
type PropertyCalendarData = { property: Property; bookings: Booking[]; blocks: CalendarBlock[]; occupied_nights: number; days_in_month: number; occupancy_rate: number };

function CalendarView({ properties, selectedProperty, month: selectedMonth, year: selectedYear, refreshKey, onPeriodChange, onError, onRefresh }: {
  properties: Property[]; selectedProperty: string; month: string; year: string; refreshKey: number;
  onPeriodChange: (month: string, year: string) => void; onError: (message: string) => void; onRefresh: () => void;
}) {
  const month = Number(selectedMonth);
  const year = Number(selectedYear);
  const [calendarData, setCalendarData] = useState<PropertyCalendarData[] | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [calendarFailed, setCalendarFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setCalendarLoading(true);
    setCalendarFailed(false);
    const selectedProperties = selectedProperty === 'all'
      ? properties
      : properties.filter((property) => String(property.id) === selectedProperty);
    Promise.all(selectedProperties.map(async (property) => ({
      property,
      ...await api<Omit<PropertyCalendarData, 'property'>>(`/calendar?property_id=${property.id}&year=${year}&month=${month}`),
    })))
      .then((result) => { if (active) { setCalendarData(result); setCalendarFailed(false); setCalendarLoading(false); } })
      .catch((error: unknown) => { if (active) { setCalendarData(null); setCalendarFailed(true); setCalendarLoading(false); onError(errorText(error)); } });
    return () => { active = false; };
  }, [month, onError, properties, refresh, refreshKey, selectedProperty, year]);
  const firstDay = new Date(year, month - 1, 1);
  const selectedData = calendarData?.[0];
  const canEditSelected = selectedProperty !== 'all' && !!selectedData?.property.can_edit;
  const cells = useMemo(() => {
    const offset = (firstDay.getDay() + 6) % 7;
    return [...Array(offset).fill(null), ...Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => index + 1)];
  }, [month, year]);
  const changeMonth = (delta: number) => {
    const date = new Date(year, month - 1 + delta, 1);
    onPeriodChange(String(date.getMonth() + 1), String(date.getFullYear()));
  };
  const dateAt = (day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const bookingAt = (data: PropertyCalendarData, day: number) => data.bookings.find((booking) => booking.arrival <= dateAt(day) && booking.departure > dateAt(day));
  const blockAt = (data: PropertyCalendarData, day: number) => data.blocks.find((block) => block.start_date <= dateAt(day) && block.end_date > dateAt(day));
  const saveBlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api('/calendar/blocks', 'POST', { property_id: Number(selectedProperty), start_date: form.get('start_date'), end_date: form.get('end_date'), description: form.get('description'), usage_type: form.get('usage_type') });
      formElement.reset();
      setRefresh((value) => value + 1);
      onRefresh();
    } catch (error) { onError(errorText(error)); }
  };
  const occupiedNights = selectedData?.occupied_nights ?? 0;
  const changeBlock = async (id: number, method: 'PUT' | 'DELETE', usageType?: string) => {
    try { await api(`/calendar/blocks/${id}`, method, method === 'PUT' ? { usage_type: usageType } : undefined); setRefresh((value) => value + 1); onRefresh(); }
    catch (error) { onError(errorText(error)); }
  };
  const avgNightlyRate = occupiedNights ? selectedData!.bookings.reduce((sum, booking) => sum + Number(booking.payout || booking.amount), 0) / occupiedNights : 0;
  return <section className="feature-stack bookings-calendar-column">
    <FeatureHeading eyebrow="BELEGUNG" title="Belegungskalender" description="Anreise und Abreise aus importierten Reservierungen auf einen Blick." />
    <article className="panel feature-card"><div className="calendar-toolbar"><div className="calendar-month"><button className="icon-button" aria-label="Vorheriger Monat" onClick={() => changeMonth(-1)}>‹</button><strong>{new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(firstDay)}</strong><button className="icon-button" aria-label="Nächster Monat" onClick={() => changeMonth(1)}>›</button></div></div>
      {calendarData === null ? (calendarFailed ? <EmptyFeature text="Kalender konnte nicht geladen werden." /> : <LoadingFeature text="Kalender wird geladen …" />) : calendarData.length === 0 ? (calendarLoading ? <LoadingFeature text="Kalender wird geladen …" /> : <EmptyFeature text="Für diese Auswahl sind keine Ferienwohnungen vorhanden." />) : <>{calendarLoading && <p className="feature-note" role="status" aria-busy="true">Kalender wird aktualisiert …</p>}
        {selectedProperty !== 'all' && selectedData && <div className="calendar-kpis"><span><small>Belegte Nächte</small><strong>{occupiedNights} / {selectedData.days_in_month}</strong></span><span><small>Auslastung</small><strong>{selectedData.occupancy_rate.toLocaleString('de-DE')} %</strong></span><span><small>Ø Erlös pro belegter Nacht</small><strong>{euro(avgNightlyRate)}</strong></span></div>}
        <div className="calendar-grid">{['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}{cells.map((day, index) => {
          const events = day ? calendarData.flatMap((entry, propertyIndex) => {
            const booking = bookingAt(entry, day); const block = blockAt(entry, day);
            return booking || block ? [{ entry, propertyIndex, booking, block }] : [];
          }) : [];
          const booking = selectedProperty !== 'all' ? events[0]?.booking : undefined;
          const block = selectedProperty !== 'all' ? events[0]?.block : undefined;
          const title = events.map(({ entry, booking: eventBooking, block: eventBlock }) =>
            `${entry.property.name}: ${eventBooking ? `${eventBooking.guest_name || eventBooking.booking_number} · ${eventBooking.platform}` : `${eventBlock?.usage_type === 'own_use' ? 'Eigennutzung' : 'Sonstige Sperrung'} · ${eventBlock?.description ?? ''}`}`,
          ).join('\n') || 'Frei';
          return <div key={`${day ?? 'blank'}-${index}`} className={`calendar-day${booking ? ' occupied' : block ? ' blocked' : ''}`} title={title}><span>{day}</span>
            {selectedProperty === 'all' ? <div className="calendar-property-markers">{events.map(({ entry, propertyIndex, booking: eventBooking, block: eventBlock }) => <span key={entry.property.id} className={`calendar-property-marker property-color-${propertyIndex % 6}${eventBlock ? ' blocked' : ''}`} aria-label={`${entry.property.name}: ${eventBooking ? 'Gebucht' : eventBlock?.usage_type === 'own_use' ? 'Eigennutzung' : 'Gesperrt'}`}>{propertyIndex + 1}</span>)}</div>
              : booking && day && booking.arrival === dateAt(day) ? <small>{booking.guest_name || booking.platform}</small>
                : block && day && block.start_date === dateAt(day) ? <small>{block.usage_type === 'own_use' ? 'Eigennutzung' : block.description || 'Gesperrt'}</small> : null}
          </div>;
        })}</div>
        {selectedProperty === 'all' ? <div className="calendar-legend">{calendarData.map(({ property }, index) => <span key={property.id}><i className={`calendar-property-key property-color-${index % 6}`}>{index + 1}</i>{property.name}</span>)}</div>
          : <div className="calendar-legend"><span><i className="legend-dot income-dot" /> Gebucht</span><span><i className="calendar-blocked-dot" /> Gesperrt / Eigennutzung</span><span><i className="calendar-free-dot" /> Frei</span></div>}
        {canEditSelected && <form className="calendar-block-form" onSubmit={saveBlock}><label>Von<input name="start_date" type="date" required /></label><label>Bis (exklusiv)<input name="end_date" type="date" required /></label><label>Nutzungsart<select name="usage_type" required><option value="own_use">Eigennutzung</option><option value="unavailable">Sonstige Sperrung / ungeklärt</option></select></label><label>Grund<input name="description" maxLength={255} placeholder="z. B. privater Aufenthalt" /></label><button className="button button-light">Zeitraum speichern</button></form>}
        <p className="feature-note">Bestehende Sperrungen sind nicht automatisch Eigennutzung. Bitte für den Steuerreport zuordnen. Anreise zählt, Abreise nicht; sich überschneidende Vermietungen werden pro Kalendertag nur einmal gezählt.</p>
        {calendarData.flatMap(({ property, blocks }) => blocks.map((block) => <div className="document-row" key={block.id}><div className="document-copy"><strong>{property.name} · {block.start_date} bis {block.end_date} (exklusiv)</strong><small>{block.description} · {block.usage_type === 'own_use' ? 'Eigennutzung' : 'Sonstige Sperrung / ungeklärt'}</small></div>{property.can_edit && <><button className="text-button" onClick={() => void changeBlock(block.id, 'PUT', block.usage_type === 'own_use' ? 'unavailable' : 'own_use')}>{block.usage_type === 'own_use' ? 'Als sonstige Sperrung' : 'Als Eigennutzung'}</button><button className="text-button" onClick={() => void changeBlock(block.id, 'DELETE')}>Löschen</button></>}</div>))}
      </>}
    </article>
  </section>;
}


function BookingTable({ bookings, emptyText, canEdit, onEdit, onDelete, onToggleStatus }: { bookings: Booking[]; emptyText: string; canEdit: (booking: Booking) => boolean; onEdit: (booking: Booking) => void; onDelete: (booking: Booking) => void; onToggleStatus: (booking: Booking) => void }) {
  if (bookings.length === 0) return <EmptyFeature text={emptyText} />;
  const showActions = bookings.some(canEdit);
  return <ScrollableTable><table className="booking-table"><thead><tr><th>Buchung</th><th>Ferienwohnung</th><th>Anreise</th><th>Abreise</th><th>Status</th><th>Auszahlung</th>{showActions && <th className="booking-actions">Aktion</th>}</tr></thead><tbody>{bookings.map((booking) => <tr key={booking.id} className={booking.status === 'cancelled' ? 'booking-cancelled' : undefined}><td><span className="transaction-copy"><strong>{booking.guest_name || booking.booking_number}</strong><small>{booking.platform} · {booking.booking_number}</small></span></td><td>{booking.property_name}</td><td>{formatDate(booking.arrival)}</td><td>{formatDate(booking.departure)}</td><td>{booking.status === 'cancelled' ? <span className="booking-status-cancelled">Storniert</span> : 'Aktiv'}</td><td>{euro(booking.payout || booking.amount)}</td>{showActions && <td className="booking-actions">{canEdit(booking) && <span className="booking-action-buttons"><button type="button" className="icon-button" aria-label={`Buchung ${booking.booking_number} bearbeiten`} title="Bearbeiten" onClick={() => onEdit(booking)}><Icon name="edit" /></button><button type="button" className="icon-button" aria-label={`Buchung ${booking.booking_number} ${booking.status === 'cancelled' ? 'reaktivieren' : 'stornieren'}`} title={booking.status === 'cancelled' ? 'Reaktivieren' : 'Stornieren'} onClick={() => onToggleStatus(booking)}><Icon name={booking.status === 'cancelled' ? 'reactivate' : 'ban'} /></button><button type="button" className="icon-button booking-delete" aria-label={`Buchung ${booking.booking_number} entfernen`} title="Entfernen" onClick={() => onDelete(booking)}><Icon name="trash" /></button></span>}</td>}</tr>)}</tbody></table></ScrollableTable>;
}

function normalizeHeader(value: string) {
  return value.trim().toLocaleLowerCase('de-DE').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

function normalizeDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(value);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return value;
}

function parseMoney(value: string) {
  if (!value) return 0;
  const normalized = value.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const result = Number(normalized);
  return Number.isFinite(result) ? result : Number.NaN;
}

function parseCsv(input: string): string[][] {
  const delimiter = (input.split(/\r?\n/, 1)[0].match(/;/g) ?? []).length > (input.split(/\r?\n/, 1)[0].match(/,/g) ?? []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') { field += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && input[index + 1] === '\n') index++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.');
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length && rows[0][0]?.startsWith('\uFEFF')) rows[0][0] = rows[0][0].slice(1);
  return rows;
}
