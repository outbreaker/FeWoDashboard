import { ReactNode, useEffect, useRef, useState } from 'react';

// Issue #208: Tabellen behalten das seitliche Scrollen (Entscheidung
// 19.12.2026, keine Kartenansicht), zeigen aber einen Hinweis, solange
// rechts noch Spalten verborgen sind.
export default function ScrollableTable({ className = '', label, children }: { className?: string; label?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setMoreRight(element.scrollWidth - element.clientWidth - element.scrollLeft > 4);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('scroll', update, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener('scroll', update); };
  }, []);
  return <>
    <div ref={ref} className={`table-scroll ${className}`.trim()} role={label ? 'region' : undefined} aria-label={label} tabIndex={label ? 0 : undefined}>{children}</div>
    {moreRight && <p className="table-scroll-hint" aria-hidden="true">↔ Tabelle seitlich scrollen, weitere Spalten rechts</p>}
  </>;
}
