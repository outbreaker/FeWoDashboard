import { useEffect, useRef, useState } from 'react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Android Chrome has no inline PDF viewer, so pages are rendered to canvas
// with PDF.js instead of relying on an <object> element. This module is
// loaded lazily (see DocumentPreview) so PDF.js stays out of the main bundle.
// The worker is a same-origin build asset; the CSP allows it via
// worker-src 'self'.
GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfPreviewProps {
  blob: Blob;
  documentName: string;
  onError: () => void;
}

const MAX_PAGES = 20;
// Total canvas backing-store budget (~40 MB at 4 bytes/pixel) so a
// 20-page PDF cannot exhaust Android Chrome tab memory.
const MAX_CANVAS_PIXELS = 10_000_000;
const ZOOM_STEPS = [1, 1.5, 2, 3];

export default function PdfPreview({ blob, documentName, onError }: PdfPreviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  const renderedBlobRef = useRef<Blob | null>(null);
  onErrorRef.current = onError;
  const [zoomIndex, setZoomIndex] = useState(0);
  const [progress, setProgress] = useState<{ page: number; shown: number; total: number } | null>(null);
  const [ready, setReady] = useState(false);
  const zoom = ZOOM_STEPS[zoomIndex];

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let renderTask: RenderTask | null = null;
    setReady(false);
    // Keep the previous zoom level visible while re-rendering the same
    // document; each page is swapped (and the old canvas freed) as soon
    // as its replacement is ready, so retained memory stays within the
    // budget plus one page instead of doubling. A different document
    // starts blank.
    const keepPrevious = renderedBlobRef.current === blob;
    renderedBlobRef.current = blob;
    const previousCanvases = keepPrevious
      ? Array.from(pagesRef.current?.querySelectorAll('canvas') ?? [])
      : [];
    if (!keepPrevious) {
      pagesRef.current?.querySelectorAll('canvas').forEach((canvas) => { canvas.width = 0; canvas.height = 0; });
      pagesRef.current?.replaceChildren();
    }
    (async () => {
      const data = new Uint8Array(await blob.arrayBuffer());
      if (cancelled) return;
      loadingTask = getDocument({
        data,
        // The CSP has no 'wasm-unsafe-eval'; use the non-wasm code
        // paths instead of failing on them. No annotation layer or
        // scripting is used, pages are only drawn to canvas.
        useWasm: false,
      });
      const pdf = await loadingTask.promise;
      const total = pdf.numPages;
      if (total < 1) throw new Error('PDF has no pages');
      const shown = Math.min(total, MAX_PAGES);
      const containerWidth = scrollRef.current?.clientWidth || 800;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const widthCap = shown <= 3 ? 1800 : shown <= 10 ? 1300 : 1000;
      // Measure all pages first, then pick one width that keeps the
      // retained canvases within the pixel budget (pixels grow with
      // width squared times each page's height/width ratio).
      const viewports = [];
      let aspectSum = 0;
      for (let pageNumber = 1; pageNumber <= shown; pageNumber += 1) {
        if (cancelled) return;
        const page = await pdf.getPage(pageNumber);
        const baseViewport = page.getViewport({ scale: 1 });
        viewports.push(baseViewport);
        aspectSum += baseViewport.height / baseViewport.width;
        page.cleanup();
      }
      const budgetWidth = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(aspectSum, 0.01));
      const targetWidth = Math.min(containerWidth * zoom * pixelRatio, widthCap, budgetWidth);
      for (let pageNumber = 1; pageNumber <= shown; pageNumber += 1) {
        if (cancelled) return;
        setProgress({ page: pageNumber, shown, total });
        const page = await pdf.getPage(pageNumber);
        const baseViewport = viewports[pageNumber - 1];
        let scale = targetWidth / baseViewport.width;
        if (baseViewport.height * scale > 2600) scale = 2600 / baseViewport.height;
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.className = 'document-preview-page';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `Seite ${pageNumber} von ${total}: ${documentName}`);
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) throw new Error('Canvas 2D context unavailable');
        renderTask = page.render({ canvas, canvasContext, viewport });
        await renderTask.promise;
        renderTask = null;
        page.cleanup();
        if (cancelled) { canvas.width = 0; canvas.height = 0; return; }
        const previous = previousCanvases[pageNumber - 1];
        if (previous?.isConnected) {
          previous.replaceWith(canvas);
          previous.width = 0;
          previous.height = 0;
        } else {
          pagesRef.current?.append(canvas);
        }
      }
      if (cancelled) return;
      // Drop pages the new render no longer has.
      previousCanvases.slice(shown).forEach((canvas) => {
        canvas.remove();
        canvas.width = 0;
        canvas.height = 0;
      });
      setProgress({ page: shown, shown, total });
      setReady(true);
    })().catch(() => {
      if (!cancelled) onErrorRef.current();
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
    };
  }, [blob, documentName, zoom]);

  const truncated = progress !== null && progress.total > progress.shown;
  return <>
    <div className="document-preview-toolbar">
      <span role="status">
        {!ready
          ? progress
            ? `PDF wird geladen … Seite ${progress.page} von ${progress.shown}`
            : 'PDF wird geladen …'
          : progress
            ? `${progress.shown} von ${progress.total} ${progress.total === 1 ? 'Seite' : 'Seiten'}`
            : ''}
      </span>
      <span className="document-preview-zoom">
        <button type="button" aria-label="PDF-Vorschau verkleinern" disabled={zoomIndex === 0} onClick={() => setZoomIndex(zoomIndex - 1)}>−</button>
        <span aria-hidden="true">{Math.round(zoom * 100)} %</span>
        <button type="button" aria-label="PDF-Vorschau vergrößern" disabled={zoomIndex === ZOOM_STEPS.length - 1} onClick={() => setZoomIndex(zoomIndex + 1)}>+</button>
      </span>
    </div>
    <div className="document-preview" ref={scrollRef} role="region" aria-label={`Vorschau: ${documentName}`} tabIndex={0}>
      <div className="document-preview-pages" ref={pagesRef} style={{ width: `${zoom * 100}%` }} />
    </div>
    {truncated && <p className="feature-note">Es werden die ersten {progress.shown} von {progress.total} Seiten gezeigt – für das vollständige Dokument bitte öffnen oder herunterladen.</p>}
  </>;
}
