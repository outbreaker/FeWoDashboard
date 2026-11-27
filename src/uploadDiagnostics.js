const knownErrors = ['AbortError', 'NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError', 'TypeError'];

function errorName(error) {
  return error && typeof error === 'object' && knownErrors.includes(error.name) ? error.name : 'unbekannt';
}

export async function documentUploadFailure(file, error, elapsedMs, online, copied = false) {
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
  return `Upload fehlgeschlagen: Der Browser hat keine Serverantwort erhalten. Diagnose: Anfragefehler ${errorName(error)}; Dauer ${Math.max(0, Math.round(elapsedMs))} ms; Verbindung ${connection}; Datei ${fileStatus}${copied ? '; als Browser-Kopie gesendet' : ''}. Bei Dateien aus Google Drive bitte zunächst unter Downloads speichern und erneut auswählen.`;
}

const uploadLimit = 10 * 1024 * 1024;
const mimeTypes = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

function uploadMime(file) {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  return file.type || mimeTypes[extension] || 'application/octet-stream';
}

async function readCompletely(file, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      file.arrayBuffer(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function copyDocumentUpload(form, timeoutMs = 30000) {
  const copy = new FormData();
  let copied = false;
  for (const [name, value] of form.entries()) {
    if (name !== 'file' || typeof value === 'string' || value.size === 0 || value.size > uploadLimit) {
      copy.append(name, value);
      continue;
    }
    let contents;
    try {
      contents = await readCompletely(value, timeoutMs);
    } catch (readError) {
      const reason = readError instanceof Error && readError.message === 'timeout'
        ? 'Zeitüberschreitung beim Lesen' : errorName(readError);
      throw new Error(`Die ausgewählte Datei konnte vor dem Upload nicht vollständig gelesen werden (${reason}). Bei Dateien aus Google Drive bitte zunächst unter Downloads speichern und erneut auswählen.`);
    }
    if (contents.byteLength !== value.size) {
      throw new Error('Die ausgewählte Datei wurde vor dem Upload nur unvollständig gelesen. Bei Dateien aus Google Drive bitte zunächst unter Downloads speichern und erneut auswählen.');
    }
    copy.append(name, new File([contents], value.name, { type: uploadMime(value), lastModified: value.lastModified }));
    copied = true;
  }
  return { form: copy, copied };
}
