CREATE TABLE tax_export_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    export_format TEXT NOT NULL CHECK (export_format IN ('pdf', 'xlsx', 'csv')),
    tax_year INTEGER NOT NULL CHECK (tax_year BETWEEN 2000 AND 2100),
    property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL,
    property_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX tax_export_history_tenant_idx ON tax_export_history (tenant_id, created_at);
