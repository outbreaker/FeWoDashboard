import { ReactNode, useEffect } from 'react';

export function FeatureHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="feature-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}
export function EmptyFeature({ text }: { text: string }) { return <div className="empty-table"><strong>{text}</strong></div>; }
export function LoadingFeature({ text }: { text: string }) { return <div className="empty-table" role="status" aria-busy="true"><strong>{text}</strong></div>; }
export function Modal({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className={className ? `modal ${className}` : 'modal'} role="dialog" aria-modal="true" aria-labelledby="feature-modal-title"><button type="button" className="modal-close" onClick={onClose} aria-label="Schließen">×</button><span className="eyebrow">SALZ &amp; KIEFER</span><h2 id="feature-modal-title">{title}</h2>{children}</section></div>;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Die Anfrage ist fehlgeschlagen.';
export const propertyParam = (propertyId: string) => propertyId === 'all' ? '' : `?property_id=${encodeURIComponent(propertyId)}`;
