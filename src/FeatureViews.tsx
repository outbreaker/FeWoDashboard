import { Property } from './api';
import LoansView from './features/LoansView';
import BookingsView from './features/BookingsView';
import DocumentsView from './features/DocumentsView';
import TaxView from './features/TaxView';

export { FinanceDocumentDrop } from './features/DocumentsView';

type View = 'loans' | 'bookings' | 'documents' | 'tax';

function FeatureViews({ tenantId, view, properties, selectedProperty, selectedMonth, selectedYear, bookingAction, onBookingActionHandled, onPeriodChange, dataRevision, taxTripReturnRevision, taxPageRequest, onError, onRefresh, onOpenTrip, notificationDocumentId, onNotificationDocumentOpened }: {
  tenantId: number | null;
  view: View; properties: Property[]; selectedProperty: string; selectedMonth: string; selectedYear: string;
  bookingAction: { type: 'booking' | 'trip'; id: number } | null; onBookingActionHandled: () => void;
  onPeriodChange: (month: string, year: string) => void; dataRevision: number; taxTripReturnRevision?: number; taxPageRequest?: { page: 'overview' | 'travel'; revision: number }; onError: (message: string) => void; onRefresh: () => void;
  onOpenTrip: (trip: { id: number; trip_date: string; property_id: number }) => void;
  notificationDocumentId: number | null;
  onNotificationDocumentOpened: () => void;
}) {
  if (view === 'loans') return <LoansView properties={properties} selectedProperty={selectedProperty} onError={onError} />;
  if (view === 'bookings') return <BookingsView properties={properties} selectedProperty={selectedProperty} month={selectedMonth} year={selectedYear} bookingAction={bookingAction} onBookingActionHandled={onBookingActionHandled} onPeriodChange={onPeriodChange} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />;
  if (view === 'documents') return <DocumentsView properties={properties} selectedProperty={selectedProperty} onError={onError} onRefresh={onRefresh} notificationDocumentId={notificationDocumentId} onNotificationDocumentOpened={onNotificationDocumentOpened} />;
  return <TaxView key={tenantId} tenantId={tenantId} properties={properties} selectedProperty={selectedProperty} selectedYear={selectedYear} selectedMonth={selectedMonth} onPeriodChange={onPeriodChange} dataRevision={dataRevision} taxTripReturnRevision={taxTripReturnRevision} pageRequest={taxPageRequest} onError={onError} onRefresh={onRefresh} onOpenTrip={onOpenTrip} />;
}

export default FeatureViews;
