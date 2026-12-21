export interface GlobalFilter {
  property: string;
  month: string | null;
  year: string | null;
  label: string;
}
export function filterStorageKey(tenantId: number): string;
export function sanitizeFilter(raw: unknown): GlobalFilter | null;
export function parseFilterParams(search: string): GlobalFilter | null;
export function loadStoredFilter(tenantId: number | null): GlobalFilter | null;
export function storeFilter(tenantId: number | null, filter: { property: string; month: string; year: string; label: string }): void;
export function currentPeriod(now?: Date): { month: string; year: string };
export function nextPeriod(now?: Date): { month: string; year: string };
export function loadLastPropertyId(): string;
export function storeLastPropertyId(propertyId: string): void;
export function preferredPropertyId(editableIds: Array<number | string>, selectedProperty: string, lastPropertyId?: string): string;
