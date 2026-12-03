import { copyDocumentUpload, documentUploadFailure } from './uploadDiagnostics.js';

export const incomeCategories = ['Mieteinnahmen', 'Reinigungspauschale', 'Airbnb', 'Booking.com', 'Direktbuchung', 'Sonstige Einnahmen'];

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
let sessionGeneration = 0;
const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api`;

export type TenantRole = 'owner' | 'user' | 'viewer';
export interface ApiError extends Error {
  fields?: Record<string, string>;
  status?: number;
}
export const tenantRoleLabels: Record<TenantRole, string> = { viewer: 'Viewer', user: 'Editor', owner: 'Owner' };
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

export const currentSessionGeneration = () => sessionGeneration;

export async function initializeSession(): Promise<User | null> {
  const generation = sessionGeneration;
  const response = await fetch(apiUrl('/session'), { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Sitzung konnte nicht geprüft werden.');
  const data = (await response.json()) as { csrf: string; user: User | null };
  if (typeof data.csrf !== 'string' || !('user' in data)) throw new Error('Ungültige Sitzungsantwort.');
  if (generation === sessionGeneration) csrfToken = data.csrf;
  return data.user;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const generation = sessionGeneration;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const upload = path === '/documents' && method === 'POST' && isFormData && body instanceof FormData
    ? await copyDocumentUpload(body) : null;
  const startedAt = Date.now();
  const sendRequest = () => fetch(apiUrl(path), {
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
  const readResponse = async (response: Response): Promise<T & { error?: string; fields?: Record<string, string> }> => {
    const data = await response.json().catch(() => {
      throw new Error(`Unerwartete Serverantwort (HTTP ${response.status}).`);
    });
    return data as T & { error?: string; fields?: Record<string, string> };
  };
  let response = await sendRequest();
  let data = await readResponse(response);
  const csrfRejected = response.status === 403 && data.error === 'Sitzung abgelaufen. Bitte laden Sie die Seite neu.';
  const anonymousAuthRequest = ['/login', '/register', '/password-reset', '/password-reset/confirm', '/oauth/acknowledgements'].includes(path);
  if (anonymousAuthRequest && csrfRejected
    && generation === sessionGeneration) {
    const currentUser = await initializeSession();
    if (currentUser === null && generation === sessionGeneration) {
      response = await sendRequest();
      data = await readResponse(response);
    }
  }
  if (generation === sessionGeneration
    && ((response.status === 401 && (data.error === 'Bitte melden Sie sich an.' || data.error === 'Bitte melden Sie sich erneut an.'))
      || (!anonymousAuthRequest && csrfRejected))
    && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fewo-session-expired', { detail: generation }));
  }
  if (!response.ok) {
    const error = new Error(data.error ?? 'Die Anfrage ist fehlgeschlagen.') as ApiError;
    error.status = response.status;
    if (data.fields && typeof data.fields === 'object') error.fields = data.fields;
    throw error;
  }
  if ((path === '/login' || path === '/logout') && method === 'POST') sessionGeneration++;
  return data;
}

export function euro(value: string | number | undefined): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
    .format(Number(value ?? 0));
}
