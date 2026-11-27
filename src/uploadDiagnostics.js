const knownErrors = ['AbortError', 'NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError', 'TypeError'];

function errorName(error) {
  return error && typeof error === 'object' && knownErrors.includes(error.name) ? error.name : 'unbekannt';
}

export async function documentUploadFailure(file, error, elapsedMs, online) {
  let fileStatus = 'nicht geprüft';
  if (file && file.size <= 10 * 1024 * 1024 && typeof file.arrayBuffer === 'function') {
    let timer;
    try {
      const contents = await Promise.race([
        file.arrayBuffer(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 3000); }),
      ]);
      fileStatus = contents.byteLength === file.size ? 'vollständig lesbar' : 'unvollständig gelesen';
    } catch (readError) {
      fileStatus = readError instanceof Error && readError.message === 'timeout'
        ? 'Leseprüfung zeitüberschritten'
        : `nicht lesbar (${errorName(readError)})`;
    } finally {
      clearTimeout(timer);
    }
  }
  const connection = online === true ? 'online' : online === false ? 'offline' : 'unbekannt';
  return `Upload fehlgeschlagen: Der Browser hat keine Serverantwort erhalten. Diagnose: Anfragefehler ${errorName(error)}; Dauer ${Math.max(0, Math.round(elapsedMs))} ms; Verbindung ${connection}; Datei ${fileStatus}. Bei Dateien aus Google Drive bitte zunächst unter Downloads speichern und erneut auswählen.`;
}
