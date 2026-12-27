import { useCallback, useEffect, useId, useState } from 'react';
import type { ComponentType } from 'react';
import { apiUrl } from '../api';
import type { PdfPreviewProps } from './PdfPreview';

// Vorschau erst auf Klick laden, nicht automatisch beim Öffnen des Dialogs.
// Anzeige über Blob: Die App verbietet Framing per X-Frame-Options/CSP,
// ein direktes iframe auf die API würde blockiert. Fetch + Blob umgeht das,
// ohne die Header für andere Antworten aufzuweichen. PDFs rendert PDF.js
// auf Canvas (Android Chrome hat keinen Inline-PDF-Viewer); das Modul wird
// erst bei aufgeklappter PDF-Vorschau nachgeladen.
export default function DocumentPreview({ documentId, documentName, mimeType }: { documentId: number; documentName: string; mimeType: string | null }) {
  const isPdf = mimeType === 'application/pdf';
  const previewable = isPdf || mimeType === 'image/jpeg' || mimeType === 'image/png';
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState('');
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfComponent, setPdfComponent] = useState<ComponentType<PdfPreviewProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const previewId = useId();
  const onPdfError = useCallback(() => setFailed(true), []);

  useEffect(() => {
    if (!expanded || !previewable) return;
    const controller = new AbortController();
    let objectUrl = '';
    fetch(apiUrl(`/documents/${documentId}/download?inline=1`), { credentials: 'same-origin', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (isPdf) setPdfBlob(blob);
        else {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId, isPdf, previewable, expanded, retryCount]);

  useEffect(() => {
    if (!expanded || !isPdf || !pdfBlob || pdfComponent) return;
    let active = true;
    import('./PdfPreview')
      .then((module) => { if (active) setPdfComponent(() => module.default); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [expanded, isPdf, pdfBlob, pdfComponent, retryCount]);

  const reset = () => { setFailed(false); setUrl(''); setPdfBlob(null); };
  const PdfPreview = pdfComponent;
  const fallbackActions = <div className="document-preview-actions">
    <a className="button button-light" href={apiUrl(`/documents/${documentId}/download?inline=1`)} target="_blank" rel="noreferrer">Öffnen</a>
    <a className="button button-light" href={apiUrl(`/documents/${documentId}/download`)}>Herunterladen</a>
  </div>;

  return <>
    <button type="button" className="document-preview-toggle" aria-expanded={expanded} aria-controls={previewId} onClick={() => { setExpanded(!expanded); reset(); }}>
      <span>{expanded ? 'Dokument ausblenden' : 'Dokument anzeigen'}</span>
      <span className="document-preview-chevron" aria-hidden="true">{expanded ? '▴' : '▾'}</span>
    </button>
    {expanded && <div id={previewId}>
      {!previewable
        ? <p className="feature-note">Für dieses Format gibt es keine Vorschau – bitte herunterladen.</p>
        : failed
          ? <>
            <p className="feature-note" role="alert">Vorschau konnte nicht geladen werden – bitte erneut versuchen, öffnen oder herunterladen.</p>
            <div className="document-preview-actions">
              <button type="button" className="button button-light" onClick={() => { reset(); setRetryCount(retryCount + 1); }}>Erneut versuchen</button>
            </div>
            {fallbackActions}
          </>
          : isPdf
            ? pdfBlob && PdfPreview
              ? <>
                <PdfPreview blob={pdfBlob} documentName={documentName} onError={onPdfError} />
                {fallbackActions}
              </>
              : <p className="feature-note" role="status">Vorschau wird geladen …</p>
            : !url
              ? <p className="feature-note" role="status">Vorschau wird geladen …</p>
              : <img className="document-preview-image" src={url} alt={`Vorschau: ${documentName}`} onError={() => setFailed(true)} />}
    </div>}
  </>;
}
