import type { TKey } from "@/lib/i18n/dictionaries/id";
import type { T } from "@/lib/i18n/translate";

/**
 * Batas aman unggahan lewat Serverless Function Vercel (~4,5 MB termasuk
 * overhead multipart form-data). Dicek di browser sebelum request dikirim
 * supaya pengguna tidak menunggu lama lalu ditolak 413 oleh edge Vercel.
 */
export const MAX_CLIENT_UPLOAD_MB = 4;
export const MAX_CLIENT_UPLOAD_BYTES = MAX_CLIENT_UPLOAD_MB * 1024 * 1024;

/** Error unggahan yang pesannya sudah dilokalisasi dan siap tampil ke pengguna. */
export class UploadClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadClientError";
  }
}

/**
 * Validasi dasar di browser sebelum mengirim ke /api/upload: tolak berkas
 * kosong (0 byte) atau melebihi batas ukuran aman Vercel.
 */
export function validateUploadBlob(blob: Blob, t: T): void {
  if (blob.size <= 0) {
    throw new UploadClientError(t("upload.errEmpty"));
  }
  if (blob.size > MAX_CLIENT_UPLOAD_BYTES) {
    throw new UploadClientError(t("upload.errTooLarge", { mb: MAX_CLIENT_UPLOAD_MB }));
  }
}

/**
 * /api/upload answers failures with `{ errorKey, vars? }` instead of a finished
 * sentence - the route runs before any locale is resolved for the response, so
 * the caller (always a client component, always inside <LocaleProvider>) is the
 * only place that knows which language to render it in.
 *
 * Falls back to the generic key rather than showing the raw envelope if a
 * future route ever answers with something unexpected.
 */
export function uploadErrorMessage(t: T, data: unknown): string {
  const d = data as { errorKey?: string; vars?: Record<string, string | number> } | null;
  return d?.errorKey ? t(d.errorKey as TKey, d.vars) : t("upload.errFailed");
}

/**
 * Read the /api/upload response and return the stored URL, or throw a
 * localized UploadClientError.
 *
 * The response body is not always our JSON envelope: Vercel's ~4.5 MB request
 * ceiling replies 413 with plain text ("Request Entity Too Large") or no body,
 * a crashed function replies with an HTML error page, an edge timeout replies
 * 504/empty. Calling `res.json()` directly on any of those throws raw
 * SyntaxError ("Unexpected token ...") and buries the real problem - so parse
 * defensively and map by status.
 */
export async function readUploadResult(res: Response, t: T): Promise<string> {
  const raw = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // non-JSON error body - handled below by status
  }

  if (!res.ok) {
    const hasEnvelope = !!data && typeof data === "object" && "errorKey" in data;
    if (hasEnvelope) throw new UploadClientError(uploadErrorMessage(t, data));
    if (res.status === 413) throw new UploadClientError(t("upload.errTooLarge", { mb: MAX_CLIENT_UPLOAD_MB }));
    if (res.status === 401) throw new UploadClientError(t("upload.errUnauthorized"));
    if (res.status === 403) throw new UploadClientError(t("upload.errForbidden"));
    if (res.status === 415) throw new UploadClientError(t("upload.errType"));
    if (res.status === 429) throw new UploadClientError(t("upload.errRateLimited"));
    if (res.status === 408 || res.status === 504) throw new UploadClientError(t("upload.errTimeout"));
    throw new UploadClientError(t("upload.errServer"));
  }

  const url = (data as { url?: string } | null)?.url;
  if (!url) throw new UploadClientError(t("upload.errServer"));
  return url;
}

const NETWORK_ERROR_RE = /failed to fetch|networkerror|load failed|network request failed|abort/i;

/**
 * Pastikan pengguna selalu menerima pesan terlokalisasi, bukan error teknis
 * browser seperti "Failed to fetch", "Load failed", atau SyntaxError JSON.
 */
export function formatUploadError(err: unknown, t: T): string {
  if (err instanceof UploadClientError) return err.message;
  if (err instanceof SyntaxError) return t("upload.errServer");
  if (err instanceof TypeError || (err instanceof Error && NETWORK_ERROR_RE.test(err.message))) {
    return t("upload.errNetwork");
  }
  if (err instanceof Error && err.message) return err.message;
  return t("upload.errFailed");
}
