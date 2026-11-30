export default function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="modal-close" onClick={onClose} aria-label="Schließen">×</button><span className="eyebrow">SALZ &amp; KIEFER</span><h2 id="modal-title">{title}</h2><p className="muted">{subtitle}</p>{children}</section></div>;
}
