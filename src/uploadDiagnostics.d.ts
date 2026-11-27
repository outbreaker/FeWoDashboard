export function documentUploadFailure(file: File | null, error: unknown, elapsedMs: number, online: boolean | undefined, copied?: boolean): Promise<string>;
export function copyDocumentUpload(form: FormData, timeoutMs?: number): Promise<{ form: FormData; copied: boolean }>;
