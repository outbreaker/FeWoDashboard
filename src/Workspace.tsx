import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, apiUrl, AuditNotification, DashboardData, NotificationPreference, euro, incomeCategories, Property, selectTenant, Tenant, tenantRoleLabels, Transaction, User } from './api';
import { categorySymbol } from './categoryIcons';
import AnalyticsChart from './AnalyticsChart';
import FeatureViews, { FinanceDocumentDrop } from './FeatureViews';
import TravelPanel from './TravelPanel';
import AdminPanel from './AdminPanel';
import SettingsPanel from './SettingsPanel';
import AccountSettings from './AccountSettings';
import { downloadWorkbook } from './xlsx';
import RecurringExpenses from './RecurringExpenses';
import logo from './logo.svg';
import DeploymentTimestamp from './DeploymentTimestamp';
import TenantPanel from './TenantPanel';
import CurrencyInput from './CurrencyInput';
import DecimalInput from './DecimalInput';
import PropertyAllocationFields from './PropertyAllocationFields';
import Icon from './Icon';
import { LegalLinks } from './LegalPages';
import { findHelpPages, HelpDestination } from './helpSearch';
import LabelInput from './LabelInput';
import PushNotificationControl from './PushNotificationControl';
import { clearTenantPushNotifications, syncPushSubscriptionTenant } from './pushNotifications';
import TransactionTable from './TransactionTable';
import { currentPeriod, loadStoredFilter, nextPeriod, parseFilterParams, storeFilter } from './filterState';
import Modal from './WorkspaceModal';

type View = 'overview' | 'properties' | 'finances' | 'loans' | 'bookings' | 'documents' | 'tax' | 'trip' | 'admin' | 'settings' | 'tenants';
type LabelTotal = { label: string; year: number; total: string; income: string; expense: string };

const urlViews: View[] = ['overview', 'properties', 'finances', 'loans', 'bookings', 'documents', 'tax', 'admin', 'settings', 'tenants'];
const getUrlView = (): View => {
  const view = new URLSearchParams(window.location.search).get('view');
  return urlViews.includes(view as View) ? view as View : 'overview';
};

const expenseCategories = ['Kreditrate', 'Zinsen', 'Tilgung', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Provisionen', 'Plattformgebühren', 'Sonstige Kosten'];
export default function Workspace({ user, onLogout, invitationCode }: { user: User; onLogout: () => Promise<void>; invitationCode: string }) {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantReady, setTenantReady] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState<number | null>(null);
  const [requestedView, setRequestedView] = useState<View>(getUrlView);
  const [focusedTrip, setFocusedTrip] = useState<{ id: number; year: number; propertyId: number } | null>(null);
  const [tripReturnView, setTripReturnView] = useState<'bookings' | 'tax'>('bookings');
  const [taxTripReturnRevision, setTaxTripReturnRevision] = useState(0);
  const currentTenant = tenants.find((tenant) => tenant.id === selectedTenant);
  const canAccessTenantData = !!currentTenant?.role && currentTenant.status === 'active';
  const normalizeView = useCallback((candidate: View): View => {
    const fallbackView = tenantReady && !canAccessTenantData ? 'tenants' : 'overview';
    if (candidate === 'admin' && user.role !== 'admin') return fallbackView;
    if (tenantReady && !canAccessTenantData && !['settings', 'admin', 'tenants'].includes(candidate)) return 'tenants';
    return candidate;
  }, [canAccessTenantData, tenantReady, user.role]);
  const view = normalizeView(requestedView);
  const setView = (nextView: View) => {
    const normalizedView = normalizeView(nextView);
    setRequestedView(normalizedView);
    if (normalizedView === 'trip') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('view') === normalizedView) return;
    url.searchParams.set('view', normalizedView);
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
  };
  const [properties, setProperties] = useState<Property[]>([]);
  // Erst wenn die Wohnungen des Mandanten geladen sind, ist die gewählte
  // Wohnung validiert; vorher dürfen Kind-Ansichten (Buchungen, Steuer, …)
  // nicht mit einer evtl. ungültigen persistierten Wohnung fetchen (#212).
  const [propertiesReady, setPropertiesReady] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [labelTotals, setLabelTotals] = useState<LabelTotal[]>([]);
  const [availableLabels, setAvailableLabels] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<AuditNotification[]>([]);
  const [notificationsTenant, setNotificationsTenant] = useState<number | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [notificationFilter, setNotificationFilter] = useState<'all' | 'transaction' | 'document'>('all');
  const [filteredNotifications, setFilteredNotifications] = useState<{ type: string; items: AuditNotification[] } | null>(null);
  const [filteredNotificationsError, setFilteredNotificationsError] = useState<{ type: string; message: string } | null>(null);
  const [filteredNotificationsRetry, setFilteredNotificationsRetry] = useState(0);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreference[]>([]);
  const [notificationPrefsOpen, setNotificationPrefsOpen] = useState(false);
  const [notificationDocumentId, setNotificationDocumentId] = useState<number | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dataRevision, setDataRevision] = useState(0);
  const [labelRefresh, setLabelRefresh] = useState(0);
  const [initialUrlFilter] = useState(() => parseFilterParams(window.location.search));
  const urlFilterConsumed = useRef(false);
  const [selectedProperty, setSelectedProperty] = useState(initialUrlFilter?.property ?? 'all');
  const [selectedMonth, setSelectedMonth] = useState(initialUrlFilter?.month ?? currentPeriod().month);
  const [selectedYear, setSelectedYear] = useState(initialUrlFilter?.year ?? currentPeriod().year);
  const [selectedLabel, setSelectedLabel] = useState(initialUrlFilter?.label ?? '');
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [showTransactionForm, setShowTransactionForm] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [detailTransaction, setDetailTransaction] = useState<Transaction | null>(null);
  const [transactionKind, setTransactionKind] = useState<'income' | 'expense'>('income');
  const [bookingAction, setBookingAction] = useState<{ type: 'booking' | 'trip'; id: number } | null>(null);
  const bookingActionSequence = useRef(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('fewo-theme') === 'dark');
  const [headerHidden, setHeaderHidden] = useState(false);
  const [headerPinned, setHeaderPinned] = useState(() => localStorage.getItem('fewo-header-pinned') === 'true');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const notificationRevision = useRef(0);
  const [helpQuery, setHelpQuery] = useState('');
  const [contentHits, setContentHits] = useState<{ label: string; detail: string; destination: HelpDestination }[]>([]);
  const [contentSearching, setContentSearching] = useState(false);
  const [helpSearchOpen, setHelpSearchOpen] = useState(false);
  const [taxPageRequest, setTaxPageRequest] = useState<{ page: 'overview' | 'travel'; revision: number }>({ page: 'overview', revision: 0 });
  const [avatarKey, setAvatarKey] = useState(user.avatar_key);
  const invitationAttempted = useRef(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const helpSearchRef = useRef<HTMLDivElement>(null);
  const helpSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const lastScrollY = useRef(0);
  const loadRevision = useRef(0);
  const tenantScope = useRef<number | null>(null);
  const reportError = useCallback((message: string) => setError(message), []);
  const acknowledgeNotificationDocument = useCallback(() => setNotificationDocumentId(null), []);

  useEffect(() => {
    const handlePopState = () => {
      setRequestedView(normalizeView(getUrlView()));
      // Popstate spiegelt die URL exakt: Ohne Filter-Parameter gilt der
      // Standard (Alle Ferienwohnungen, aktueller Monat, kein Label), statt
      // die neuere Auswahl stehen zu lassen (Copilot-Review #212).
      const filter = parseFilterParams(window.location.search);
      const period = currentPeriod();
      setSelectedProperty(filter?.property ?? 'all');
      setSelectedMonth(filter?.month ?? period.month);
      setSelectedYear(filter?.year ?? period.year);
      setSelectedLabel(filter?.label ?? '');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [normalizeView]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [view]);
  useEffect(() => {
    if (view !== requestedView) setRequestedView(view);
    const urlView = view === 'trip' ? tripReturnView : view;
    const url = new URL(window.location.href);
    if (url.searchParams.get('view') === urlView) return;
    url.searchParams.set('view', urlView);
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [requestedView, tripReturnView, view]);

  useEffect(() => {
    lastScrollY.current = window.scrollY;
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (headerPinned || currentScrollY <= 0 || currentScrollY < lastScrollY.current) setHeaderHidden(false);
      else if (currentScrollY > lastScrollY.current) setHeaderHidden(true);
      lastScrollY.current = currentScrollY;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [headerPinned]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
        accountMenuTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!notificationsRef.current?.contains(event.target as Node)) setNotificationsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [notificationsOpen]);

  useEffect(() => {
    if (!helpSearchOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!helpSearchRef.current?.contains(event.target as Node)) setHelpSearchOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHelpSearchOpen(false);
        helpSearchTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [helpSearchOpen]);

  const resetWorkspace = (tenantId: number | null = null, useUrlFilter = false) => {
    loadRevision.current++;
    notificationRevision.current++;
    // Persistenz (#199): URL-Filter nur beim ersten Laden, sonst die
    // mandantenbezogen gespeicherte Auswahl, sonst aktueller Monat.
    const stored = useUrlFilter && initialUrlFilter && !urlFilterConsumed.current ? initialUrlFilter : loadStoredFilter(tenantId);
    urlFilterConsumed.current = true;
    setSelectedProperty(stored?.property ?? 'all');
    setSelectedMonth(stored?.month ?? currentPeriod().month);
    setSelectedYear(stored?.year ?? currentPeriod().year);
    setSelectedLabel(stored?.label ?? '');
    setProperties([]);
    setPropertiesReady(false);
    setTransactions([]);
    setLabelTotals([]);
    setAvailableLabels([]);
    setDashboard(null);
    setLoading(true);
    setShowPropertyForm(false);
    setEditingProperty(null);
    setShowTransactionForm(false);
    setEditingTransaction(null);
    setDetailTransaction(null);
    setNotifications([]);
    setNotificationsTenant(null);
    setNotificationsOpen(false);
    setNotificationsBusy(false);
    setNotificationDocumentId(null);
    setNotice('');
  };
  const refreshTenants = async () => {
    const data = await api<{ tenants: Tenant[] }>('/tenants');
    const requestedTenantId = Number(new URLSearchParams(window.location.search).get('tenant_id'));
    const requestedTenant = Number.isSafeInteger(requestedTenantId) && requestedTenantId > 0
      ? requestedTenantId
      : null;
    const next = data.tenants.find((tenant) => tenant.id === requestedTenant && tenant.status === 'active' && tenant.role)
      ?? data.tenants.find((tenant) => tenant.id === selectedTenant && tenant.status === 'active' && tenant.role)
      ?? data.tenants.find((tenant) => tenant.status === 'active' && tenant.role);
    const id = next?.id ?? null;
    selectTenant(id);
    const url = new URL(window.location.href);
    if (id === null) url.searchParams.delete('tenant_id');
    else url.searchParams.set('tenant_id', String(id));
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    tenantScope.current = id;
    resetWorkspace(id, true);
    setSelectedTenant(id);
    setTenants(data.tenants);
    setTenantReady(true);
  };
  useEffect(() => {
    const initializeTenants = async () => {
      if (invitationCode && !invitationAttempted.current) {
        invitationAttempted.current = true;
        try {
          await api('/tenants/join', 'POST', { invitation_code: invitationCode });
          sessionStorage.removeItem('fewo-invitation');
          setView('tenants');
        } catch (issue) {
          if (!(issue instanceof Error) || !issue.message.startsWith('Server nicht erreichbar')) sessionStorage.removeItem('fewo-invitation');
          reportError(issue instanceof Error ? issue.message : 'Die Einladung konnte nicht angenommen werden.');
        }
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
      await refreshTenants();
    };
    void initializeTenants().catch((issue) => reportError(issue instanceof Error ? issue.message : 'Mandanten konnten nicht geladen werden.'));
  }, [invitationCode]);

  const loadData = useCallback(async () => {
    if (!tenantReady || !canAccessTenantData || selectedTenant === null || selectedTenant !== tenantScope.current) return;
    const revision = ++loadRevision.current;
    setLoading(true);
    setError('');
    try {
      // Wohnung zuerst validieren: Eine gelöschte/nicht mehr zugängliche
      // persistierte Wohnung darf nicht erst in gefilterte Requests laufen,
      // die dann fehlschlagen, bevor der „Alle“-Fallback greift
      // (Copilot-Review #212). Mit der effektiven Wohnung lädt dieser
      // Durchlauf direkt korrekt weiter.
      const propertyData = await api<{ properties: Property[] }>('/properties');
      if (revision !== loadRevision.current) return;
      const propertyKnown = selectedProperty === 'all' || propertyData.properties.some((property) => String(property.id) === selectedProperty);
      const effectiveProperty = propertyKnown ? selectedProperty : 'all';
      if (!propertyKnown) setSelectedProperty('all');
      // Wohnungen sofort veröffentlichen (gleicher Render wie die
      // „Alle“-Korrektur), damit Buchungen/Steuer erst mit der
      // normalisierten Wohnung mounten statt mit der ungültigen zu
      // fetchen und einen Fehlerbanner stehen zu lassen (#212).
      setProperties(propertyData.properties);
      setPropertiesReady(true);
      const filters = new URLSearchParams({ month: selectedMonth, year: selectedYear });
      if (effectiveProperty !== 'all') filters.set('property_id', effectiveProperty);
      if (selectedLabel) filters.set('label', selectedLabel);
      const filterQuery = `?${filters.toString()}`;
      const [transactionData, summary] = await Promise.all([
        api<{ transactions: Transaction[]; label_totals: LabelTotal[]; available_labels: string[] }>(`/transactions${filterQuery}`),
        api<DashboardData>(`/dashboard${filterQuery}`),
      ]);
      if (revision !== loadRevision.current) return;
      // Label erst gegen die frisch geladenen Totals verwerfen, nie gegen
      // die anfangs leere Liste: Sonst geht ein persistiertes Label aus
      // URL/localStorage bei jedem Reload verloren (#199).
      if (selectedLabel && !transactionData.label_totals.some((row) => row.label === selectedLabel)) setSelectedLabel('');
      setTransactions(transactionData.transactions);
      setLabelTotals(transactionData.label_totals);
      setAvailableLabels(transactionData.available_labels);
      setDashboard(summary);
      setDataRevision((revision) => revision + 1);
    } catch (issue) {
      if (revision === loadRevision.current) setError(issue instanceof Error ? issue.message : 'Daten konnten nicht geladen werden.');
    } finally {
      if (revision === loadRevision.current) setLoading(false);
    }
  }, [selectedMonth, selectedProperty, selectedYear, selectedLabel, selectedTenant, tenantReady, tenants, canAccessTenantData]);

  useEffect(() => { void loadData(); }, [loadData, labelRefresh]);

  // Filter in URL + localStorage spiegeln, damit Reload/Link die Auswahl behält.
  useEffect(() => {
    if (!tenantReady || selectedTenant === null) return;
    storeFilter(selectedTenant, { property: selectedProperty, month: selectedMonth, year: selectedYear, label: selectedLabel });
    const url = new URL(window.location.href);
    if (selectedProperty === 'all') url.searchParams.delete('property'); else url.searchParams.set('property', selectedProperty);
    url.searchParams.set('month', selectedMonth);
    url.searchParams.set('year', selectedYear);
    if (selectedLabel) url.searchParams.set('label', selectedLabel); else url.searchParams.delete('label');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [selectedLabel, selectedMonth, selectedProperty, selectedTenant, selectedYear, tenantReady]);

  useEffect(() => {
    if (!tenantReady || !canAccessTenantData || selectedTenant === null) {
      setNotifications([]);
      setNotificationsTenant(null);
      return;
    }
    let active = true;
    const refresh = () => {
      const revision = notificationRevision.current;
      api<{ notifications: AuditNotification[] }>('/notifications')
        .then((result) => {
          if (active && revision === notificationRevision.current) {
            setNotifications(result.notifications);
            setNotificationsTenant(selectedTenant);
          }
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [canAccessTenantData, selectedTenant, tenantReady]);

  useEffect(() => { setNotificationPrefs([]); setNotificationPrefsOpen(false); setNotificationFilter('all'); setFilteredNotifications(null); setFilteredNotificationsError(null); }, [selectedTenant]);
  useEffect(() => {
    if (notificationFilter === 'all' || selectedTenant === null || !notificationsOpen) return;
    const tenantId = selectedTenant; const type = notificationFilter; let active = true;
    api<{ notifications: AuditNotification[] }>(`/notifications?type=${type}`)
      .then((result) => { if (active && tenantScope.current === tenantId) { setFilteredNotifications({ type, items: result.notifications }); setFilteredNotificationsError(null); } })
      .catch((issue) => { if (active && tenantScope.current === tenantId) setFilteredNotificationsError({ type, message: issue instanceof Error ? issue.message : 'Benachrichtigungen konnten nicht geladen werden.' }); });
    return () => { active = false; };
  }, [filteredNotificationsRetry, notificationFilter, notifications, notificationsOpen, selectedTenant]);
  const visibleNotifications = notificationFilter === 'all' ? notifications : (filteredNotifications?.type === notificationFilter ? filteredNotifications.items : []);
  const filteredNotificationsLoading = notificationFilter !== 'all' && filteredNotifications?.type !== notificationFilter && filteredNotificationsError?.type !== notificationFilter;
  const unreadNotifications = notifications.filter((notification) => notification.read_at === null).length;
  useEffect(() => {
    if (!tenantReady || !canAccessTenantData || selectedTenant === null || notificationsTenant !== selectedTenant) return;
    const badgeNavigator = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    let active = true;
    const updateAppBadge = () => {
      if (unreadNotifications > 0) void badgeNavigator.setAppBadge?.(unreadNotifications).catch(() => undefined);
      else {
        void badgeNavigator.clearAppBadge?.().catch(() => undefined);
        void clearTenantPushNotifications(selectedTenant, () => active).catch(() => undefined);
      }
    };
    updateAppBadge();
    document.addEventListener('visibilitychange', updateAppBadge);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', updateAppBadge);
    };
  }, [canAccessTenantData, notificationsTenant, selectedTenant, tenantReady, unreadNotifications]);

  useEffect(() => {
    if (!tenantReady) return;
    void syncPushSubscriptionTenant(selectedTenant).catch(() => undefined);
  }, [selectedTenant, tenantReady]);

  const updateNotifications = async (action: 'read' | 'delete') => {
    if (notificationsBusy || selectedTenant === null) return;
    const tenantId = selectedTenant;
    setNotificationsBusy(true);
    notificationRevision.current++;
    try {
      await api(action === 'read' ? '/notifications/read-all' : '/notifications', action === 'read' ? 'POST' : 'DELETE', {});
      if (tenantScope.current !== tenantId) return;
      const revision = ++notificationRevision.current;
      const result = await api<{ notifications: AuditNotification[] }>('/notifications');
      if (tenantScope.current === tenantId && revision === notificationRevision.current) setNotifications(result.notifications);
    } catch (issue) {
      if (tenantScope.current === tenantId) reportError(issue instanceof Error ? issue.message : 'Benachrichtigungen konnten nicht aktualisiert werden.');
    } finally {
      if (tenantScope.current === tenantId) setNotificationsBusy(false);
    }
  };

  const updateNotificationRead = async (notification: AuditNotification, read: boolean) => {
    if (notificationsBusy || selectedTenant === null) return;
    const tenantId = selectedTenant;
    setNotificationsBusy(true);
    let revision = ++notificationRevision.current;
    try {
      for (const id of notification.ids) await api(`/notifications/${id}/read`, read ? 'POST' : 'DELETE', {});
      if (tenantScope.current !== tenantId || notificationRevision.current !== revision) return;
      revision = ++notificationRevision.current;
      const mark = (current: AuditNotification[]) => current.map((item) => item.id === notification.id ? { ...item, read_at: read ? new Date().toISOString() : null } : item);
      setNotifications(mark); setFilteredNotifications((current) => current === null ? null : { ...current, items: mark(current.items) });
    } catch (issue) {
      if (tenantScope.current === tenantId && notificationRevision.current === revision) reportError(issue instanceof Error ? issue.message : 'Benachrichtigung konnte nicht aktualisiert werden.');
    } finally {
      if (tenantScope.current === tenantId && notificationRevision.current === revision) setNotificationsBusy(false);
    }
  };

  const toggleNotificationPrefs = async () => {
    const next = !notificationPrefsOpen;
    setNotificationPrefsOpen(next);
    if (next && notificationPrefs.length === 0 && selectedTenant !== null) {
      const tenantId = selectedTenant;
      try { const result = await api<{ preferences: NotificationPreference[] }>('/notifications/preferences'); if (tenantScope.current === tenantId) setNotificationPrefs(result.preferences); }
      catch (issue) { if (tenantScope.current === tenantId) reportError(issue instanceof Error ? issue.message : 'Einstellungen konnten nicht geladen werden.'); }
    }
  };
  const saveNotificationPref = async (entityType: 'transaction' | 'document', channel: 'push_enabled' | 'email_enabled', value: boolean) => {
    if (notificationsBusy || selectedTenant === null) return;
    const tenantId = selectedTenant;
    const previous = notificationPrefs;
    const next = previous.map((pref) => pref.entity_type === entityType ? { ...pref, [channel]: value } : pref);
    setNotificationPrefs(next); setNotificationsBusy(true);
    try { const result = await api<{ preferences: NotificationPreference[] }>('/notifications/preferences', 'PUT', { preferences: next }); if (tenantScope.current === tenantId) setNotificationPrefs(result.preferences); }
    catch (issue) { if (tenantScope.current === tenantId) { setNotificationPrefs(previous); reportError(issue instanceof Error ? issue.message : 'Einstellung konnte nicht gespeichert werden.'); } }
    finally { if (tenantScope.current === tenantId) setNotificationsBusy(false); }
  };
  const openNotification = async (notification: AuditNotification) => {
    if (notification.read_at === null) void updateNotificationRead(notification, true);
    setNotificationsOpen(false);
    setSelectedProperty(String(notification.property_id));
    setView(notification.entity_type === 'document' ? 'documents' : 'finances');
    if (notification.entity_type === 'document') {
      setNotificationDocumentId(notification.entity_id);
    } else {
      setNotificationDocumentId(null);
      try {
        const result = await api<{ transactions: Transaction[] }>(`/transactions?transaction_id=${notification.entity_id}`);
        if (result.transactions[0]) setDetailTransaction(result.transactions[0]);
      } catch (issue) {
        reportError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht geöffnet werden.');
      }
    }
  };

  const saveProperty = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (document.activeElement instanceof HTMLInputElement && formElement.contains(document.activeElement)) {
      flushSync(() => (document.activeElement as HTMLInputElement).blur());
    }
    if (!formElement.reportValidity()) return;
    const form = new FormData(formElement);
    const propertyData = {
      name: form.get('name'), address: form.get('address'), purchase_price: Number(form.get('purchase_price') || 0),
      building_price: Number(form.get('building_price') || 0),
      purchase_date: form.get('purchase_date') || null, living_area: Number(form.get('living_area') || 0) || null,
      inventory_price: Number(form.get('inventory_price') || 0), building_share: Number(form.get('building_share') || 80),
      depreciation_rate: Number(form.get('depreciation_rate') || 2),
    };

    try {
      await api(editingProperty ? `/properties/${editingProperty.id}` : '/properties', editingProperty ? 'PUT' : 'POST', propertyData);
      setShowPropertyForm(false);
      setEditingProperty(null);
      setNotice(editingProperty ? 'Ferienwohnung gespeichert.' : 'Ferienwohnung angelegt.');
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Ferienwohnung konnte nicht gespeichert werden.'); }
  };

  const saveTransaction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api(editingTransaction ? `/transactions/${editingTransaction.id}` : '/transactions', editingTransaction ? 'PUT' : 'POST', {
        property_id: Number(form.get('property_id')), kind: transactionKind, category: form.get('category'),
        labels: form.getAll('labels'), amount: Number(form.get('amount')), transaction_date: form.get('transaction_date'), description: form.get('description'),
      });
      setShowTransactionForm(false);
      setEditingTransaction(null);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht gespeichert werden.'); }
  };

  const deleteTransaction = async (transaction: Transaction) => {
    if (!window.confirm(`Soll der Eintrag „${transaction.category}“ wirklich gelöscht werden?`)) return;
    try {
      await api(`/transactions/${transaction.id}`, 'DELETE');
      if (detailTransaction?.id === transaction.id) setDetailTransaction(null);
      await loadData();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Eintrag konnte nicht gelöscht werden.'); }
  };

  const editTransaction = (transaction: Transaction) => {
    setDetailTransaction(null);
    setEditingTransaction(transaction);
    setTransactionKind(transaction.kind);
    setShowTransactionForm(true);
  };

  const exportFinances = async () => {
    try {
      const filters = new URLSearchParams({ month: selectedMonth, year: selectedYear, export: '1' });
      if (selectedProperty !== 'all') filters.set('property_id', selectedProperty);
      if (selectedLabel) filters.set('label', selectedLabel);
      const data = await api<{ transactions: Transaction[] }>(`/transactions?${filters}`);
      await downloadWorkbook(`finanzen-${selectedYear}-${selectedMonth.padStart(2, '0')}.xlsx`, [
        { name: 'Bewegungen', rows: [['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Labels', 'Betrag (EUR)', 'Beschreibung'], ...data.transactions.map((transaction) => [transaction.transaction_date, transaction.property_name, transaction.kind === 'income' ? 'Einnahme' : 'Ausgabe', transaction.category, transaction.labels.join(', '), Number(transaction.amount), transaction.description])] },
        { name: 'Monatsübersicht', rows: [['Monat', 'Art', 'Betrag (EUR)'], ...(dashboard?.monthly ?? []).map((row) => [row.month, row.kind === 'income' ? 'Einnahme' : 'Ausgabe', Number(row.total)])] },
        { name: 'Jahresübersicht', rows: [['Kennzahl', 'Betrag (EUR)'], ['Einnahmen', Number(dashboard?.totals.income_year ?? 0)], ['Ausgaben', Number(dashboard?.totals.expense_year ?? 0)], ['Gewinn', Number(dashboard?.totals.income_year ?? 0) - Number(dashboard?.totals.expense_year ?? 0)], ['Kreditsumme', Number(dashboard?.totals.loan_balance ?? 0)]] },
      ]);
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'XLSX-Export fehlgeschlagen.'); }
  };

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    localStorage.setItem('fewo-theme', next ? 'dark' : 'light');
  };

  const toggleHeaderPin = () => {
    const next = !headerPinned;
    setHeaderPinned(next);
    setHeaderHidden(false);
    localStorage.setItem('fewo-header-pinned', String(next));
  };

  const totals = dashboard?.totals ?? {};
  const selectedLabelTotals = selectedLabel ? labelTotals.filter((row) => row.label === selectedLabel) : [];
  const selectedLabelYear = selectedLabelTotals.find((row) => row.year === Number(selectedYear));
  const monthlySum = Number(totals.income_month ?? 0) - Number(totals.expense_month ?? 0);
  const yearlySum = Number(totals.income_year ?? 0) - Number(totals.expense_year ?? 0);
  // Konsistente Normalisierung für alle Bereiche: Eine nicht (mehr)
  // existierende Wohnung (URL, localStorage, Popstate, Mandantenwechsel)
  // gilt überall als „Alle“, nicht nur in Überblick/Finanzen (#212).
  const normalizedSelectedProperty = propertiesReady && selectedProperty !== 'all' && !properties.some((item) => String(item.id) === selectedProperty) ? 'all' : selectedProperty;
  const activeProperties = normalizedSelectedProperty === 'all' ? properties : properties.filter((item) => String(item.id) === normalizedSelectedProperty);
  const currentYear = new Date().getFullYear();
  const yearOptions = [...Array.from({ length: 7 }, (_, index) => currentYear - 1 + index), Number(selectedYear)];
  const propertyCount = properties.length;
  const greetingName = user.name.split(' ')[0];
  const selectedPeriodLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(Number(selectedYear), Number(selectedMonth) - 1, 1));
  const titles: Record<View, string> = { overview: 'Überblick', properties: 'Ferienwohnungen', finances: 'Finanzen', loans: 'Kredite', bookings: 'Buchung', documents: 'Dokumente', tax: 'Steuern & EÜR', trip: 'Verwaltungsreise', admin: 'Nutzerverwaltung', settings: 'Einstellungen', tenants: 'Mandanten & Mitglieder' };
  const canCreateProperties = canAccessTenantData && currentTenant?.role === 'owner';
  const managementView = ['settings', 'admin', 'tenants', 'trip'].includes(view);
  const editableProperties = properties.filter((property) => property.can_edit);
  const canWriteSelectedProperty = normalizedSelectedProperty === 'all'
    ? editableProperties.length > 0
    : editableProperties.some((property) => String(property.id) === normalizedSelectedProperty);
  const triggerBookingAction = (type: 'booking' | 'trip') => {
    setBookingAction({ type, id: ++bookingActionSequence.current });
  };
  const openTrip = (trip: { id: number; trip_date: string; property_id: number }) => {
    setFocusedTrip({ id: trip.id, year: Number(trip.trip_date.slice(0, 4)), propertyId: trip.property_id });
    setTripReturnView(view === 'tax' ? 'tax' : 'bookings');
    setView('trip');
  };
  const closeTrip = () => {
    setFocusedTrip(null);
    if (tripReturnView === 'tax') setTaxTripReturnRevision((revision) => revision + 1);
    setView(tripReturnView);
  };
  useEffect(() => {
    const query = helpQuery.trim().toLowerCase();
    if (!helpSearchOpen || selectedTenant === null || query.length < 2) { setContentHits([]); setContentSearching(false); return; }
    let active = true;
    setContentSearching(true);
    const timer = window.setTimeout(() => { if (active) void loadContentHits(); }, 300);
    const loadContentHits = async () => {
    const local: { label: string; detail: string; destination: HelpDestination }[] = [
      ...properties.filter((property) => property.name.toLowerCase().includes(query)).slice(0, 3)
        .map((property) => ({ label: property.name, detail: 'Ferienwohnung', destination: 'properties' as HelpDestination })),
    ];
    setContentHits(local);
    Promise.all([
      api<{ transactions: { description: string; category: string; labels?: string[] }[] }>('/transactions?export=1').catch(() => ({ transactions: [] })),
      api<{ bookings: { guest_name: string; booking_number: string; property_name: string }[] }>('/bookings').catch(() => ({ bookings: [] })),
      api<{ documents: { original_name: string; description: string | null }[] }>('/documents').catch(() => ({ documents: [] })),
      api<{ loans: { bank: string; property_name: string }[] }>('/loans').catch(() => ({ loans: [] })),
      api<{ trips: { purpose: string; property_name: string; trip_date: string }[] }>(`/trips?year=${new Date().getFullYear()}`).catch(() => ({ trips: [] })),
      api<{ recurring_expenses: { category: string; description: string | null; property_name: string }[] }>('/recurring-expenses').catch(() => ({ recurring_expenses: [] })),
      api<{ payments: { description: string; payment_date: string }[] }>('/property-tax').catch(() => ({ payments: [] })),
    ]).then(([transactionData, bookingData, documentData, loanData, tripData, recurringData, taxData]) => {
      if (!active) return;
      setContentSearching(false);
      setContentHits([...local,
        ...transactionData.transactions.filter((t) => `${t.description} ${t.category} ${(t.labels ?? []).join(' ')}`.toLowerCase().includes(query)).slice(0, 4)
          .map((t) => ({ label: t.description || t.category, detail: `Finanzeintrag · ${t.category}`, destination: 'finances' as HelpDestination })),
        ...bookingData.bookings.filter((b) => `${b.guest_name} ${b.booking_number}`.toLowerCase().includes(query)).slice(0, 4)
          .map((b) => ({ label: b.guest_name || b.booking_number, detail: `Buchung · ${b.booking_number} · ${b.property_name}`, destination: 'bookings' as HelpDestination })),
        ...documentData.documents.filter((d) => `${d.original_name} ${d.description ?? ''}`.toLowerCase().includes(query)).slice(0, 4)
          .map((d) => ({ label: d.original_name, detail: 'Dokument', destination: 'documents' as HelpDestination })),
        ...loanData.loans.filter((l) => `${l.bank} ${l.property_name}`.toLowerCase().includes(query)).slice(0, 4)
          .map((l) => ({ label: l.bank, detail: `Kredit · ${l.property_name}`, destination: 'loans' as HelpDestination })),
        ...tripData.trips.filter((t) => `${t.purpose} ${t.property_name}`.toLowerCase().includes(query)).slice(0, 4)
          .map((t) => ({ label: t.purpose, detail: `Fahrt · ${t.trip_date} · ${t.property_name}`, destination: 'tax-travel' as HelpDestination })),
        ...recurringData.recurring_expenses.filter((r) => `${r.category} ${r.description ?? ''} ${r.property_name}`.toLowerCase().includes(query)).slice(0, 4)
          .map((r) => ({ label: r.description || r.category, detail: `Regelmäßige Ausgabe · ${r.category}`, destination: 'finances' as HelpDestination })),
        ...taxData.payments.filter((p) => p.description.toLowerCase().includes(query)).slice(0, 4)
          .map((p) => ({ label: p.description, detail: `Grundsteuerzahlung · ${p.payment_date}`, destination: 'tax' as HelpDestination })),
      ]);
    });
    };
    return () => { active = false; window.clearTimeout(timer); };
  }, [helpQuery, helpSearchOpen, properties, selectedTenant]);
  const navigateFromHelp = (destination: HelpDestination) => {
    if (destination === 'tax' || destination === 'tax-travel') {
      setTaxPageRequest((current) => ({ page: destination === 'tax-travel' ? 'travel' : 'overview', revision: current.revision + 1 }));
      setView('tax');
    } else {
      setView(destination);
    }
    setHelpQuery('');
    setHelpSearchOpen(false);
  };
  const acknowledgeBookingAction = useCallback(() => setBookingAction(null), []);

  return (
    <div className={`app-shell${darkMode ? ' dark' : ''}${headerPinned ? ' header-pinned' : ''}`}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setView('overview'); }}><img className="brand-logo" src={logo} alt="" /><span>SALZ &amp; KIEFER<small>FEWO MANAGEMENT</small></span></a>
        <div className="workspace-label">DEIN ARBEITSBEREICH</div>
        <nav className="main-nav" aria-label="Hauptnavigation">
          {canAccessTenantData && <>
          <button className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}><Icon name="grid" /> Überblick</button>
          <button className={view === 'finances' ? 'active' : ''} onClick={() => setView('finances')}><Icon name="receipt" /> Einnahmen &amp; Ausgaben</button>
          <button className={view === 'bookings' ? 'active' : ''} onClick={() => setView('bookings')}><Icon name="booking" /> Buchungen</button>
          <button className={view === 'documents' ? 'active' : ''} onClick={() => setView('documents')}><Icon name="document" /> Dokumente</button>
          <button className={view === 'loans' ? 'active' : ''} onClick={() => setView('loans')}><Icon name="bank" /> Kredite</button>
          <button className={view === 'tax' ? 'active' : ''} onClick={() => setView('tax')}><Icon name="tax" /> Steuerübersicht</button>
          </>}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><strong>Alles im grünen Bereich?</strong><p>Deine Zahlen helfen dir, den Überblick zu behalten.</p></div>
        </div>
      </aside>

      <main className="main-content">
        <header className={`topbar${headerHidden ? ' topbar-hidden' : ''}`}>
          <label className="tenant-selector"><select aria-label="Mandant auswählen" value={selectedTenant ?? ''} onChange={(event) => {
            const id = Number(event.target.value) || null;
            selectTenant(id); tenantScope.current = id; const url = new URL(window.location.href); url.searchParams.set('tenant_id', String(id)); window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`); resetWorkspace(id); setSelectedTenant(id); setError('');
          }}><option value="" disabled>Mandant mit Datenzugriff wählen</option>{tenants.filter((tenant) => tenant.status === 'active' && tenant.role).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name} ({tenant.role ? tenantRoleLabels[tenant.role] : ''})</option>)}</select></label>
          {selectedTenant !== null && <div className="header-filters">
            <select aria-label="Ferienwohnung filtern" value={normalizedSelectedProperty} onChange={(event) => setSelectedProperty(event.target.value)}><option value="all">Alle Ferienwohnungen</option>{properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select>
            <select aria-label="Monat filtern" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Intl.DateTimeFormat('de-DE', { month: 'long' }).format(new Date(2026, index, 1))}</option>)}</select>
            <select aria-label="Jahr filtern" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>{[...new Set(yearOptions)].sort((a, b) => a - b).map((year) => <option key={year}>{year}</option>)}</select>
          </div>}
          <div className="help-search" ref={helpSearchRef}>
            <button ref={helpSearchTriggerRef} type="button" className="icon-button" aria-label="Hilfe und Suche öffnen" aria-expanded={helpSearchOpen} aria-controls="help-search-panel" onClick={() => setHelpSearchOpen((open) => !open)}><Icon name="search" /></button>
            {helpSearchOpen && <div className="help-search-panel" id="help-search-panel">
              <input autoFocus type="search" aria-label="Hilfe und Seiten suchen" placeholder="z. B. Buchung, Fahrt, Rechnung" value={helpQuery} onChange={(event) => setHelpQuery(event.target.value)} />
              {helpQuery.trim() && <div className="help-search-results" role="group" aria-label="Passende Seiten">
                {contentHits.map((hit, index) => <button key={`${hit.destination}-${index}`} type="button" onClick={() => navigateFromHelp(hit.destination)}><strong>{hit.label}</strong><small>{hit.detail}</small></button>)}{findHelpPages(helpQuery).map((page) => <button key={page.destination} type="button" onClick={() => navigateFromHelp(page.destination)}><strong>{page.label}</strong><small>{page.description}</small></button>)}{contentSearching && <p role="status">Inhalte werden gesucht …</p>}{!contentSearching && contentHits.length === 0 && findHelpPages(helpQuery).length === 0 && <p>Keine passende Seite oder Inhalt gefunden.</p>}
              </div>}
            </div>}
          </div>
          <div className="topbar-actions"><div className="notification-menu" ref={notificationsRef}><button type="button" className="icon-button notification-trigger" aria-label={`Benachrichtigungen${unreadNotifications ? `, ${unreadNotifications} ungelesen` : ''}`} aria-expanded={notificationsOpen} aria-controls="notifications-panel" onClick={() => setNotificationsOpen((open) => !open)}><Icon name="bell" />{unreadNotifications > 0 && <span className="notification-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>{notificationsOpen && <div className="notifications-panel" id="notifications-panel"><div className="notifications-heading"><strong>Benachrichtigungen</strong><div className="notifications-actions"><PushNotificationControl key={selectedTenant} tenantId={selectedTenant} /><button type="button" className="icon-button" title="Alle als gelesen markieren" aria-label="Alle als gelesen markieren" disabled={notificationsBusy || notifications.length === 0} onClick={() => void updateNotifications('read')}><Icon name="checkAll" /></button><button type="button" className="icon-button" title="Alle Benachrichtigungen löschen" aria-label="Alle Benachrichtigungen löschen" disabled={notificationsBusy || notifications.length === 0} onClick={() => void updateNotifications('delete')}><Icon name="trash" /></button></div></div><div className="notification-filter" role="group" aria-label="Benachrichtigungen filtern">{(['all', 'transaction', 'document'] as const).map((type) => <button key={type} type="button" aria-pressed={notificationFilter === type} onClick={() => setNotificationFilter(type)}>{type === 'all' ? 'Alle' : type === 'transaction' ? 'Finanzen' : 'Dokumente'}</button>)}<button type="button" aria-expanded={notificationPrefsOpen} onClick={() => void toggleNotificationPrefs()}>Kanäle</button></div>{notificationPrefsOpen && <div className="notification-prefs">{notificationPrefs.map((pref) => <fieldset key={pref.entity_type}><legend>{pref.entity_type === 'transaction' ? 'Finanzen' : 'Dokumente'}</legend><label><input type="checkbox" checked={pref.push_enabled} onChange={(e) => void saveNotificationPref(pref.entity_type, 'push_enabled', e.target.checked)} /> Push</label><label><input type="checkbox" checked={pref.email_enabled} onChange={(e) => void saveNotificationPref(pref.entity_type, 'email_enabled', e.target.checked)} /> E-Mail</label></fieldset>)}</div>}{filteredNotificationsLoading ? <p>Benachrichtigungen werden geladen …</p> : filteredNotificationsError?.type === notificationFilter && filteredNotifications?.type !== notificationFilter ? <div className="notification-error"><p role="alert">{filteredNotificationsError.message}</p><button type="button" onClick={() => { setFilteredNotificationsError(null); setFilteredNotificationsRetry((retry) => retry + 1); }}>Erneut versuchen</button></div> : visibleNotifications.length === 0 ? <p>Keine neuen Änderungen.</p> : visibleNotifications.map((notification) => <div key={notification.id} className={`notification-row${notification.read_at === null ? ' unread' : ''}`}><button type="button" className="icon-button notification-read-toggle" title={notification.read_at === null ? 'Als gelesen markieren' : 'Als ungelesen markieren'} aria-label={notification.read_at === null ? 'Als gelesen markieren' : 'Als ungelesen markieren'} disabled={notificationsBusy} onClick={() => void updateNotificationRead(notification, notification.read_at === null)}><Icon name={notification.read_at === null ? 'eyeOff' : 'eye'} /></button><button type="button" className="notification-item" disabled={notificationsBusy} onClick={() => void openNotification(notification)}><span className="notification-copy"><strong>{notification.actor_name}</strong><small>{notification.action === 'created' ? 'hat einen Eintrag angelegt' : notification.action === 'updated' ? 'hat einen Eintrag geändert' : 'hat einen Eintrag gelöscht'}{notification.count > 1 ? ` (${notification.count}×)` : ''} · {notification.entity_type === 'document' ? 'Dokument' : 'Finanzen'} · {notification.property_name}</small><small>{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(`${notification.created_at.replace(' ', 'T')}Z`))}</small></span></button></div>)}</div>}</div><button type="button" className="icon-button header-pin" aria-label="Kopfzeile fixieren" aria-pressed={headerPinned} title={headerPinned ? 'Kopfzeilen-Fixierung lösen' : 'Kopfzeile fixieren'} onClick={toggleHeaderPin}><Icon name="pin" /></button><button className="icon-button" aria-label={darkMode ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'} onClick={toggleTheme}><Icon name={darkMode ? 'sun' : 'moon'} /></button><span className="topbar-date">{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(new Date())}</span><div className="account-menu" ref={accountMenuRef}><button ref={accountMenuTriggerRef} className="account-menu-trigger" type="button" aria-label="Konto und Einstellungen öffnen" aria-expanded={accountMenuOpen} aria-controls="account-menu-panel" onClick={() => setAccountMenuOpen((open) => !open)}>{avatarKey ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(avatarKey)}`)} alt="" /> : <span className="avatar avatar-small">{user.name.slice(0, 1).toUpperCase()}</span>}</button>{accountMenuOpen && <nav className="account-menu-panel" id="account-menu-panel" aria-label="Konto"><div className="account-menu-identity"><strong>{user.name}</strong><small>{user.email}</small></div><button type="button" onClick={() => { setView('settings'); setAccountMenuOpen(false); }}><Icon name="settings" /> Einstellungen</button><button type="button" onClick={() => { setView('tenants'); setAccountMenuOpen(false); }}><Icon name="users" /> Mandanten &amp; Mitglieder</button>{user.role === 'admin' && <button type="button" onClick={() => { setView('admin'); setAccountMenuOpen(false); }}><Icon name="users" /> Nutzerverwaltung</button>}<button className="account-menu-logout" type="button" onClick={() => { setAccountMenuOpen(false); void onLogout(); }}><Icon name="logout" /> Abmelden</button></nav>}</div></div>
        </header>

        <div className="page-content" key={selectedTenant ?? 'none'}>
          {error && <div className="alert" role="alert">{error}<button onClick={() => setError('')} aria-label="Meldung schließen">×</button></div>}
          {notice && <div className="alert alert-success" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Meldung schließen">×</button></div>}
          {(tenantReady && canAccessTenantData) || ['settings', 'admin', 'tenants'].includes(view) ? <>
          {!managementView && canAccessTenantData && <div className="active-filter-bar" aria-label="Aktiver Filter">
            <span className="active-filter-label">Filter:</span>
            <span className="filter-chip">{normalizedSelectedProperty === 'all' ? 'Alle Ferienwohnungen' : properties.find((property) => String(property.id) === normalizedSelectedProperty)?.name ?? 'Alle Ferienwohnungen'}</span>
            <span className="filter-chip">{selectedPeriodLabel}</span>
            {selectedLabel && <span className="filter-chip">Label: {selectedLabel}</span>}
            <span className="filter-quick-actions">
              <button type="button" className="text-button" onClick={() => { const period = currentPeriod(); setSelectedMonth(period.month); setSelectedYear(period.year); }}>Aktueller Monat</button>
              <button type="button" className="text-button" onClick={() => { const period = nextPeriod(); setSelectedMonth(period.month); setSelectedYear(period.year); }}>Nächster Monat</button>
              <button type="button" className="text-button" onClick={() => { const period = currentPeriod(); setSelectedProperty('all'); setSelectedLabel(''); setSelectedMonth(period.month); setSelectedYear(period.year); }}>Filter zurücksetzen</button>
            </span>
          </div>}
          <section className="page-heading">
            {!['loans', 'bookings', 'documents', 'tax'].includes(view) && <div><span className="eyebrow">{view === 'overview' ? 'DEIN FINANZÜBERBLICK' : view === 'properties' ? 'DEINE OBJEKTE' : view === 'finances' ? 'DEINE BUCHHALTUNG' : view === 'settings' ? 'MEIN KONTO' : view === 'trip' ? 'FAHRT & BELEGE' : 'DEIN ÜBERBLICK'}</span><h1>{view === 'overview' ? <>Moin, {greetingName}<span className="heading-period">.</span></> : titles[view]}</h1><p>{view === 'overview' ? 'Hier ist, was bei deinen Ferienwohnungen gerade passiert.' : view === 'properties' ? 'Alle deine Lieblingsorte auf einen Blick.' : view === 'finances' ? 'Behalte deine Einnahmen und Ausgaben im Blick.' : view === 'settings' ? 'Deine Kontoeinstellungen und Anmeldung.' : view === 'trip' ? 'Hier kannst du diese Verwaltungsreise und ihre Belege bearbeiten.' : 'Alle relevanten Informationen zu deinen Ferienwohnungen.'}</p></div>}
            {!managementView && <div className="heading-actions">
              {view === 'finances' && canWriteSelectedProperty && <button className="button button-dark" onClick={() => { setEditingTransaction(null); setTransactionKind('income'); setShowTransactionForm(true); }}><Icon name="plus" /> Eintrag hinzufügen</button>}
              {view === 'bookings' && editableProperties.length > 0 && <>
                <button className="button button-dark booking-heading-action" onClick={() => triggerBookingAction('trip')}>＋ Fahrt erfassen</button>
                <button className="button button-dark booking-heading-action" onClick={() => triggerBookingAction('booking')}>＋ Buchung erfassen</button>
              </>}
            </div>}
          </section>

          {!managementView && propertyCount === 0 && !loading && canCreateProperties && (
            <section className="welcome-card">
              <div className="welcome-copy"><span className="eyebrow">DEIN START</span><h2>Ein guter Überblick<br />beginnt mit einem Zuhause.</h2><p>Lege deine erste Ferienwohnung an und bringe deine Finanzen an einen Ort.</p><button className="button button-dark" onClick={() => setShowPropertyForm(true)}>Erste Ferienwohnung anlegen <Icon name="arrow" /></button></div><div className="welcome-illustration"><div className="sun-disc" /><div className="house-roof" /><div className="house" /><div className="plant plant-one" /><div className="plant plant-two" /></div>
            </section>
          )}
          {!managementView && propertyCount === 0 && !loading && !canCreateProperties && <section className="panel no-access-panel"><h2>Noch keine Ferienwohnung vorhanden</h2><p>Unter Mandanten &amp; Mitglieder kannst du einen Mandanten erstellen oder eine Einladung annehmen. Bestehende Wohnungen werden durch einen Eigentümer angelegt.</p><button className="button button-dark" onClick={() => setView('tenants')}>Mandanten &amp; Mitglieder</button></section>}

          {view === 'overview' && propertyCount > 0 && <>
            <section className="metric-grid" aria-label="Kennzahlen" aria-busy={loading}>{loading && <p role="status" className="feature-note">Kennzahlen werden geladen …</p>}
              <article className="metric-card"><div className="metric-top"><span>Einnahmen im Monat</span><span className="metric-icon green">↗</span></div><strong>{loading ? '…' : euro(totals.income_month)}</strong><small>{selectedPeriodLabel}</small></article>
              <article className="metric-card"><div className="metric-top"><span>Ausgaben im Monat</span><span className="metric-icon rose">↘</span></div><strong>{loading ? '…' : euro(totals.expense_month)}</strong><small>{selectedPeriodLabel} · inkl. Kreditraten {euro(totals.expense_loans_month)} und regelmäßige Ausgaben {euro(totals.expense_recurring_month)}</small></article>
              <article className="metric-card"><div className="metric-top"><span>Summe Monat</span><span className="metric-icon pale">✳</span></div><strong>{loading ? '…' : euro(monthlySum)}</strong><small>{selectedPeriodLabel} · Einnahmen abzüglich Ausgaben</small></article>
              <article className="metric-card metric-highlight"><div className="metric-top"><span>Summe Jahr</span><span className="metric-icon pale">✳</span></div><strong>{loading ? '…' : euro(yearlySum)}</strong><small>{selectedYear} · Einnahmen abzüglich Ausgaben · inkl. Kreditraten {euro(totals.expense_loans_year)} und regelmäßige Ausgaben {euro(totals.expense_recurring_year)} im Jahr</small></article>
            </section>
            <section className="overview-grid">
              <AnalyticsChart propertyId={normalizedSelectedProperty} dataRevision={dataRevision} />
              <article className="panel property-panel"><div className="panel-heading"><div><span className="eyebrow">DEINE OBJEKTE</span><h2>Ferienwohnungen</h2></div><button className="text-button" onClick={() => setView('properties')}>Alle ansehen <Icon name="arrow" /></button></div>{activeProperties.slice(0, 3).map((property, index) => <div className="property-row" key={property.id}><div className={`property-thumb thumb-${index % 3}`}><span>{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-row-copy"><strong>{property.name}</strong><small>{property.address || 'Adresse hinzufügen'}</small></div><span className={`status-dot${property.active ? '' : ' inactive'}`} title={property.active ? 'Aktiv' : 'Inaktiv'} /></div>)}{loading && activeProperties.length === 0 ? <div className="chart-empty" role="status" aria-busy="true">Ferienwohnungen werden geladen …</div> : activeProperties.length === 0 && <div className="chart-empty">Keine Treffer für diesen Filter.</div>}{canCreateProperties && <button className="add-property-link" onClick={() => setShowPropertyForm(true)}><Icon name="plus" /> Ferienwohnung hinzufügen</button>}</article>
            </section>
            <section className="panel transactions-panel"><div className="panel-heading"><div><span className="eyebrow">DIE LETZTEN BEWEGUNGEN</span><h2>Deine Finanzen</h2></div><button className="text-button" onClick={() => setView('finances')}>Alle Einträge <Icon name="arrow" /></button></div><TransactionTable transactions={transactions.slice(0, 5)} loading={loading} emptyText="Keine Einträge für diese Auswahl" onOpen={setDetailTransaction} /></section>
          </>}

          {view === 'properties' && <section className="property-grid">{properties.map((property, index) => <article className="property-card" key={property.id}><div className={`property-cover thumb-${index % 3}`}><div className="cover-label">DEIN ZUHAUSE</div><span className="cover-initial">{property.name.slice(0, 1).toUpperCase()}</span></div><div className="property-card-body"><div className="property-card-title"><h2>{property.name}</h2><span className={`status-pill${property.active ? '' : ' inactive'}`}>{property.active ? 'Aktiv' : 'Inaktiv'}</span></div><p>{property.address || 'Noch keine Adresse hinterlegt'}</p><div className="property-facts"><span><small>Kaufpreis</small><strong>{euro(property.purchase_price)}</strong></span><span><small>Wohnfläche</small><strong>{property.living_area ? `${property.living_area} m²` : '–'}</strong></span></div><div className="property-card-actions"><button className="text-button" onClick={() => { setSelectedProperty(String(property.id)); setView('overview'); }}>Finanzübersicht ansehen <Icon name="arrow" /></button>{property.can_edit && <button className="text-button" onClick={() => { setEditingProperty(property); setShowPropertyForm(true); }}>Bearbeiten</button>}</div></div></article>)}{canCreateProperties && <button className="property-add-card" onClick={() => setShowPropertyForm(true)}><span className="add-circle"><Icon name="plus" /></span><strong>Ferienwohnung hinzufügen</strong><small>Ergänze dein Portfolio</small></button>}</section>}

          {view === 'finances' && <>
            <FinanceDocumentDrop properties={properties} selectedProperty={normalizedSelectedProperty} availableLabels={availableLabels} onError={reportError} onRefresh={() => { void loadData(); }} />
            <section className="panel transactions-panel finance-view">
              <div className="panel-heading">
                <div><span className="eyebrow">ALLE BEWEGUNGEN</span><h2>Finanzübersicht</h2></div>
                <div className="feature-actions finance-actions"><select className="finance-label-filter" aria-label="Label filtern" value={selectedLabel} onChange={(event) => setSelectedLabel(event.target.value)}><option value="">Alle Labels</option>{[...new Set(labelTotals.map((row) => row.label))].sort().map((label) => <option key={label}>{label}</option>)}</select><a className="button button-light" href={apiUrl('/export.csv')}><span>↓</span> CSV</a><button className="button button-dark" onClick={() => void exportFinances()}>XLSX ↓</button></div>
              </div>
              <div className="finance-totals">
                <span><small>Einnahmen {selectedYear}</small><strong>{euro(selectedLabel ? selectedLabelYear?.income ?? 0 : totals.income_year)}</strong></span>
                <span><small>Ausgaben {selectedYear}</small><strong>{euro(selectedLabel ? selectedLabelYear?.expense ?? 0 : totals.expense_year)}</strong></span>
                {selectedLabel && <span><small>Summe gesamt (alle Jahre)</small><strong>{euro(selectedLabelTotals.reduce((sum, row) => sum + Number(row.total), 0))}</strong></span>}
                <span><small>Aktuelle Kreditbeträge</small><strong>{euro(totals.loan_balance)}</strong></span>
              </div>
              <TransactionTable transactions={transactions} loading={loading} emptyText="Keine Einträge für diese Auswahl" onOpen={setDetailTransaction} canEdit={(transaction) => editableProperties.some((property) => property.id === transaction.property_id)} onEdit={editTransaction} onDelete={(transaction) => void deleteTransaction(transaction)} />
            </section>
            {propertiesReady ? <RecurringExpenses properties={properties} selectedProperty={normalizedSelectedProperty} onError={reportError} /> : loading ? <p role="status">Regelmäßige Ausgaben werden geladen …</p> : null}
          </>}

          {view === 'tenants' && <TenantPanel tenants={tenants} user={user} onChange={refreshTenants} onError={reportError} onLabelChanged={(tenantId, label, newLabel) => {
            if (tenantScope.current !== tenantId) return;
            setSelectedLabel((current) => current === label ? (newLabel ?? '') : current);
            setLabelRefresh((current) => current + 1);
          }} />}
          {view === 'admin' && user.role === 'admin' && <AdminPanel userId={user.id} onError={reportError} />}
          {view === 'settings' && <AccountSettings onError={reportError} avatarKey={avatarKey} userName={user.name} onAvatarChange={setAvatarKey} />}
          {view === 'settings' && user.role === 'admin' && <SettingsPanel onError={reportError} />}
          {view === 'trip' && focusedTrip && <TravelPanel focusedOnly focusedTripId={focusedTrip.id} properties={properties} selectedProperty={String(focusedTrip.propertyId)} year={focusedTrip.year} onBack={closeTrip} onError={reportError} onRefresh={() => { void loadData(); }} />}
          {(['loans', 'bookings', 'documents'] as const).includes(view as 'loans' | 'bookings' | 'documents') && (propertiesReady ? <FeatureViews tenantId={selectedTenant} view={view as 'loans' | 'bookings' | 'documents'} properties={properties} selectedProperty={normalizedSelectedProperty} selectedMonth={selectedMonth} selectedYear={selectedYear} bookingAction={view === 'bookings' ? bookingAction : null} onBookingActionHandled={acknowledgeBookingAction} onPeriodChange={(month, year) => { setSelectedMonth(month); setSelectedYear(year); }} dataRevision={dataRevision} onError={reportError} onRefresh={() => { void loadData(); }} onOpenTrip={openTrip} notificationDocumentId={notificationDocumentId} onNotificationDocumentOpened={acknowledgeNotificationDocument} /> : loading ? <p role="status">Daten werden geladen …</p> : null)}
          {(view === 'tax' || (view === 'trip' && tripReturnView === 'tax')) && <div hidden={view !== 'tax'}>{propertiesReady ? <FeatureViews tenantId={selectedTenant} view="tax" properties={properties} selectedProperty={normalizedSelectedProperty} selectedMonth={selectedMonth} selectedYear={selectedYear} bookingAction={null} onBookingActionHandled={acknowledgeBookingAction} onPeriodChange={(month, year) => { setSelectedMonth(month); setSelectedYear(year); }} dataRevision={dataRevision} taxTripReturnRevision={taxTripReturnRevision} taxPageRequest={taxPageRequest} onError={reportError} onRefresh={() => { void loadData(); }} onOpenTrip={openTrip} notificationDocumentId={null} onNotificationDocumentOpened={acknowledgeNotificationDocument} /> : loading ? <p role="status">Steuerdaten werden geladen …</p> : null}</div>}

          <div className="page-footnote"><span>✳</span> Deine Daten sehen nur du und von dir freigegebene Nutzer.</div>
          <footer><LegalLinks /><DeploymentTimestamp /></footer>
          </> : !error && <p role="status">Mandanten werden geladen …</p>}
        </div>
      </main>

      {showPropertyForm && <Modal title={editingProperty ? 'Ferienwohnung bearbeiten' : 'Ferienwohnung anlegen'} subtitle={editingProperty ? 'Aktualisiere die Objektdaten.' : 'Ein neues Zuhause für deine Zahlen.'} onClose={() => { setShowPropertyForm(false); setEditingProperty(null); }}><form className="modal-form" onSubmit={saveProperty}><label>Name der Ferienwohnung<input name="name" placeholder="z. B. Küstenkiefer" required maxLength={160} defaultValue={editingProperty?.name ?? ''} /></label><label>Adresse<input name="address" placeholder="Straße, PLZ, Ort" maxLength={255} defaultValue={editingProperty?.address ?? ''} /></label><PropertyAllocationFields property={editingProperty} /><label>AfA-Satz pro Jahr (%)<DecimalInput name="depreciation_rate" min="0.01" max="100" defaultValue={editingProperty?.depreciation_rate ?? '2'} /></label><button className="button button-dark full-width" type="submit">Ferienwohnung speichern <Icon name="arrow" /></button></form></Modal>}
      {showTransactionForm && <Modal title={editingTransaction ? 'Eintrag bearbeiten' : transactionKind === 'income' ? 'Einnahme erfassen' : 'Ausgabe erfassen'} subtitle={editingTransaction ? 'Passe die Angaben zur Finanzbewegung an.' : 'Trage eine neue Finanzbewegung ein.'} onClose={() => { setShowTransactionForm(false); setEditingTransaction(null); }}><form className="modal-form" onSubmit={saveTransaction}><div className="segmented-control"><button type="button" className={transactionKind === 'income' ? 'selected' : ''} onClick={() => setTransactionKind('income')}>Einnahme</button><button type="button" className={transactionKind === 'expense' ? 'selected' : ''} onClick={() => setTransactionKind('expense')}>Ausgabe</button></div><label>Ferienwohnung<select name="property_id" required defaultValue={editingTransaction?.property_id ?? (normalizedSelectedProperty === 'all' ? '' : normalizedSelectedProperty)}><option value="" disabled>Ferienwohnung wählen</option>{editableProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label><div className="form-row"><label>Kategorie<select name="category" required defaultValue={editingTransaction?.category}>{editingTransaction && !(transactionKind === 'income' ? incomeCategories : expenseCategories).includes(editingTransaction.category) && <option value={editingTransaction.category}>{categorySymbol(editingTransaction.category)} {editingTransaction.category}</option>}{(transactionKind === 'income' ? incomeCategories : expenseCategories).map((category) => <option key={category} value={category}>{categorySymbol(category)} {category}</option>)}</select></label><label>Betrag in €<CurrencyInput name="amount" min="0.01" placeholder="0,00" required defaultValue={editingTransaction?.amount} /></label></div><div className="form-row"><label>Datum<input name="transaction_date" type="date" defaultValue={editingTransaction?.transaction_date ?? new Date().toISOString().slice(0, 10)} required /></label><label>Beschreibung<input name="description" maxLength={500} placeholder="Optional" defaultValue={editingTransaction?.description ?? ''} /></label></div><LabelInput initialLabels={editingTransaction?.labels ?? []} suggestions={availableLabels} /><button className="button button-dark full-width" type="submit">{editingTransaction ? 'Änderungen speichern' : 'Eintrag speichern'} <Icon name="arrow" /></button></form></Modal>}
      {detailTransaction && <Modal title="Finanzbewegung" subtitle={detailTransaction.kind === 'income' ? 'Einnahme' : 'Ausgabe'} onClose={() => setDetailTransaction(null)}><dl className="transaction-details"><dt>Ferienwohnung</dt><dd>{detailTransaction.property_name}</dd><dt>Kategorie</dt><dd><span aria-hidden="true">{categorySymbol(detailTransaction.category)}</span> {detailTransaction.category}</dd>{detailTransaction.labels.length > 0 && <><dt>Labels</dt><dd>{detailTransaction.labels.map((label) => <span className="label-chip" key={label}>{label}</span>)}</dd></>}<dt>Datum</dt><dd>{new Intl.DateTimeFormat('de-DE').format(new Date(`${detailTransaction.transaction_date}T12:00:00`))}</dd><dt>Betrag</dt><dd>{new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(detailTransaction.amount))}</dd><dt>Beschreibung</dt><dd>{detailTransaction.description || 'Keine Beschreibung'}</dd><dt>Angelegt von</dt><dd><span className="audit-user">{detailTransaction.created_by_avatar_key ? <img className="avatar avatar-small avatar-image" src={apiUrl(`/account/avatar?v=${encodeURIComponent(detailTransaction.created_by_avatar_key)}`)} alt="" /> : <span className="avatar avatar-small">{detailTransaction.created_by_name.slice(0, 1).toUpperCase()}</span>}{detailTransaction.created_by_name}</span></dd><dt>Dokument</dt><dd>{detailTransaction.document_id ? <a className="button button-dark" href={apiUrl(`/documents/${detailTransaction.document_id}/download`)}>Herunterladen</a> : 'Kein Dokument hinterlegt'}</dd></dl>{editableProperties.some((property) => property.id === detailTransaction.property_id) && <div className="feature-actions transaction-detail-actions"><button type="button" className="button button-light" onClick={() => editTransaction(detailTransaction)}><Icon name="edit" /> Bearbeiten</button><button type="button" className="button transaction-detail-delete" onClick={() => void deleteTransaction(detailTransaction)}><Icon name="trash" /> Löschen</button></div>}</Modal>}
    </div>
  );
}
