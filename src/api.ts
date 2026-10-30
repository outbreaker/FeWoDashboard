export interface User {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
}

export interface Property {
  id: number;
  name: string;
  address: string;
  purchase_price: string;
  purchase_date: string | null;
  living_area: string | null;
  active: boolean;
}

export interface Transaction {
  id: number;
  property_id: number;
  property_name: string;
  kind: 'income' | 'expense';
  category: string;
  amount: string;
  transaction_date: string;
  description: string;
}

export interface DashboardData {
  totals: Record<string, string>;
  monthly: Array<{ month: string; kind: 'income' | 'expense'; total: string }>;
}

let csrfToken = '';

export async function initializeSession(): Promise<User | null> {
  const response = await fetch('/api/session', { credentials: 'same-origin' });
  const data = (await response.json()) as { csrf: string; user: User | null };
  csrfToken = data.csrf;
  return data.user;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body === undefined || isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrfToken }),
    },
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error ?? 'Die Anfrage ist fehlgeschlagen.');
  }
  return data;
}

export function euro(value: string | number | undefined): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
    .format(Number(value ?? 0));
}
