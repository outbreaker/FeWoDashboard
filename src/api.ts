import { copyDocumentUpload, documentUploadFailure } from './uploadDiagnostics.js';

export const incomeCategories = ['Mieteinnahmen', 'Reinigungspauschale', 'Airbnb', 'Booking.com', 'Direktbuchung', 'Sonstige Einnahmen'];
export const expenseCategories = ['Kreditrate', 'Zinsen', 'Tilgung', 'Strom', 'Wasser', 'Internet', 'Versicherungen', 'Hausgeld', 'Grundsteuer', 'Reparaturen', 'Renovierungen', 'Anschaffungen', 'Reinigung', 'Marketing', 'Provisionen', 'Plattformgebühren', 'Sonstige Kosten'];

export interface User {
  id: number;
  name: string;
  email: string;
  avatar_key: string | null;
  role: 'admin' | 'user';
  account_status: 'pending' | 'active' | 'disabled';
  can_create_properties: boolean;
}

export interface Property {
  id: number;
  tenant_id: number;
  name: string;
  address: string;
  purchase_price: string;
  building_price: string | null;
  purchase_date: string | null;
  living_area: string | null;
  inventory_price: string;
  building_share: string;
  land_share: string;
  depreciation_rate: string;
  active: boolean;
  can_edit: boolean;
}

export interface Transaction {
  id: number;
  property_id: number;
  property_name: string;
  kind: 'income' | 'expense';
  category: string;
  label: string;
  labels: string[];
  amount: string;
  transaction_date: string;
  description: string;
  document_id: number | null;
  document_name: string | null;
  created_by_name: string;
  created_by_avatar_key: string | null;
}

export interface AuditNotification {
  id: number;
  entity_type: 'transaction' | 'document';
  entity_id: number;
  action: 'created' | 'updated' | 'deleted';
  property_id: number;
  property_name: string;
  created_at: string;
  actor_name: string;
  actor_avatar_key: string | null;
  read_at: string | null;
}

export interface DashboardData {
  totals: Record<string, string>;
  monthly: Array<{ month: string; kind: 'income' | 'expense'; total: string }>;
}

let csrfToken = '';
let tenantId: number | null = null;
const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api`;

export type TenantRole = 'owner' | 'user' | 'viewer';
export interface ApiError extends Error {
  fields?: Record<string, string>;
  status?: number;
}
export const tenantRoleLabels: Record<TenantRole, string> = { viewer: 'Betrachter', user: 'Bearbeiter', owner: 'Eigentümer' };
export interface Tenant {
  id: number;
  name: string;
  status: 'active' | 'suspended';
  role: TenantRole | null;
}

export function selectTenant(id: number | null): void {
  tenantId = id;
}

export const apiUrl = (path: string) => `${apiBase}${path}${tenantId === null ? '' : `${path.includes('?') ? '&' : '?'}tenant_id=${tenantId}`}`;

export async function initializeSession(): Promise<User | null> {
  const response = await fetch(apiUrl('/session'), { credentials: 'same-origin' });
  const data = (await response.json()) as { csrf: string; user: User | null };
  csrfToken = data.csrf;
  return data.user;
}

export async function api<T>(path: string, method = 'GET', body?: unknown, retried = false): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const upload = path === '/documents' && method === 'POST' && isFormData && body instanceof FormData
    ? await copyDocumentUpload(body) : null;
  const startedAt = Date.now();
  const response = await fetch(apiUrl(path), {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body === undefined || isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrfToken }),
    },
    body: body === undefined ? undefined : upload ? upload.form : isFormData ? body : JSON.stringify(body),
  }).catch(async (error: unknown) => {
    if (upload) {
      const file = upload.form.get('file');
      throw new Error(await documentUploadFailure(
        file instanceof File ? file : null, error, Date.now() - startedAt,
        typeof navigator === 'undefined' ? undefined : navigator.onLine, upload.copied,
      ));
    }
    throw new Error('Server nicht erreichbar oder Zeitüberschreitung. Bitte erneut versuchen.');
  });
  const data = (await response.json().catch(() => { throw new Error(`Unerwartete Serverantwort (HTTP ${response.status}).`); })) as T & { error?: string; fields?: Record<string, string> };
  if (response.status === 403 && method !== 'GET' && !retried && (data as { code?: string }).code === 'csrf_invalid') {
    // Die Sitzung wurde serverseitig per Remember-Me-Cookie wiederhergestellt: neues CSRF-Token holen und einmal wiederholen.
    await initializeSession();
    return api<T>(path, method, body, true);
  }
  if (!response.ok) {
    const error = new Error(data.error ?? 'Die Anfrage ist fehlgeschlagen.') as ApiError;
    error.status = response.status;
    if (data.fields && typeof data.fields === 'object') error.fields = data.fields;
    throw error;
  }
  return data;
}

export function euro(value: string | number | undefined): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
    .format(Number(value ?? 0));
}

export function euroCents(value: string | number | undefined): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(Number(value ?? 0));
}
