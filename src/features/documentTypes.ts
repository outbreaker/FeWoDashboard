export interface DocumentRecord {
  id: number; property_id: number; document_type: string; description: string;
  document_date: string | null; original_name: string; mime_type: string; created_at: string;
  transaction_kind: 'income' | 'expense' | null;
  transaction_category: string | null; transaction_amount: string | null;
  created_by_name: string; created_by_avatar_key: string | null;
}
