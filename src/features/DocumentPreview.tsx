import { useEffect, useState } from 'react';
import { apiUrl } from '../api';

// Vorschau erst auf Klick laden, nicht automatisch beim Öffnen des Dialogs.
// Anzeige über Blob-URL: Die App verbietet Framing per X-Frame-Options/CSP,
// ein direktes iframe auf die API würde blockiert. Fetch + Blob umgeht das,
// ohne die Header für andere Antworten aufzuweichen.
export default function DocumentPreview({ documentId, documentName, mimeType }: { documentId: number; documentName: string; mimeType: string | null }) {
  const previewable = mimeType === 'application/pdf' || mimeType === 'image/jpeg' || mimeType === 'image/png';
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!expanded || !previewable) return;
    let active = true;
    let objectUrl = '';
    fetch(apiUrl(`/documents/${documentId}/download?inline=1`), { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        objectUrl = URL.createObjectURL(await response.blob());
        if (active) setUrl(objectUrl); else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [documentId, previewable, expanded]);
  return <>
    <button type="button" className="document-preview-toggle" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setFailed(false); setUrl(''); }}>
      <span>{expanded ? 'Dokument ausblenden' : 'Dokument anzeigen'}</span>
      <span className="document-preview-chevron" aria-hidden="true">{expanded ? '▴' : '▾'}</span>
    </button>
    {expanded && (!previewable
      ? <p className="feature-note">Für dieses Format gibt es keine Vorschau – bitte herunterladen.</p>
      : failed
        ? <p className="feature-note">Vorschau konnte nicht geladen werden – bitte herunterladen.</p>
        : !url
          ? <p className="feature-note" role="status">Vorschau wird geladen …</p>
          : mimeType === 'application/pdf'
            ? <object className="document-preview" data={url} type="application/pdf" aria-label={`Vorschau: ${documentName}`}><p className="feature-note">Vorschau wird hier nicht unterstützt – bitte herunterladen.</p></object>
            : <img className="document-preview-image" src={url} alt={`Vorschau: ${documentName}`} onError={() => setFailed(true)} />)}
  </>;
}
