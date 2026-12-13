"use client";

import { useState, useRef, type DragEvent } from "react";
import { Upload, Loader2, ImageIcon, X, CheckCircle2 } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { readUploadResult } from "./upload-error";
import { compressImage, imageExtension } from "@/lib/image-compress";

type Props = {
  name: string;
  folder: "resume" | "news" | "gallery" | "album" | "inventory" | "payment-proof" | "event-doc" | "borrow-doc" | "sensus" | "form-qr";
  label?: string;
  placeholder?: string;
  required?: boolean;
  defaultValue?: string;
  accept?: string;
  // Show a plain text input too so a URL can be pasted instead of uploaded.
  allowPaste?: boolean;
  // Langsung unggah begitu file dipilih/drop - untuk alur peserta (bukti bayar)
  // yang tidak seharusnya diminta menekan dua tombol berurutan.
  autoUpload?: boolean;
  // Helper text shown under the label - recommended resolution/ratio guidance.
  hint?: string;
  // Default true: gambar di-downscale + re-encode WebP di browser sebelum
  // diunggah (hemat storage/bandwidth). Set false kalau berkas asli harus
  // dipertahankan apa adanya - mis. Pernyataan Peminjam bertanda tangan yang
  // jadi arsip bukti; pratinjau tetap ringan lewat next/image.
  compressImages?: boolean;
};

const NON_IMAGE_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip)(?:$|[?#])/i;

function canPreviewAsImage(url: string, accept: string): boolean {
  if (!url) return false;
  if (!/^https:\/\//i.test(url)) return false;
  if (NON_IMAGE_EXT_RE.test(url)) return false;
  return accept.includes("image");
}

export function FileUpload({
  name,
  folder,
  label,
  placeholder,
  required,
  defaultValue,
  accept = "image/*",
  allowPaste = true,
  autoUpload = false,
  hint,
  compressImages = true,
}: Props) {
  const t = useT();
  const [value, setValue] = useState(defaultValue ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [failedPreviewSrc, setFailedPreviewSrc] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Tampilkan pratinjau lokal (file baru) atau gambar yang sudah tersimpan di
  // `value` (mis. QR grup panitia / foto inventaris setelah disimpan).
  const candidatePreview = preview ?? (canPreviewAsImage(value, accept) ? value : null);
  const previewSrc = candidatePreview && candidatePreview !== failedPreviewSrc ? candidatePreview : null;

  function pickFile(f: File | null) {
    if (!f) return;
    setFile(f);
    setError(null);
    if (f.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = () => setPreview(reader.result as string);
      reader.readAsDataURL(f);
    } else {
      setPreview(null);
    }
    if (autoUpload) void upload(f);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    pickFile(e.dataTransfer.files?.[0] ?? null);
  }

  async function upload(target?: File | null) {
    const chosen = target ?? file;
    if (!chosen) return;
    setUploading(true);
    setError(null);
    try {
      // Site-wide image policy: images (except avatars and animated GIFs,
      // which would lose their animation through a canvas re-encode) are
      // re-encoded to WebP client-side. Non-images - resumes, PDFs - pass
      // through byte-for-byte.
      let payload = chosen as Blob;
      let name = chosen.name;
      if (compressImages && chosen.type.startsWith("image/") && chosen.type !== "image/gif") {
        payload = await compressImage(chosen);
        const base = name.replace(/\.[^.]+$/, "") || "image";
        name = `${base}.${imageExtension(payload.type)}`;
      }
      const fd = new FormData();
      fd.append("file", new File([payload], name, { type: payload.type }));
      fd.append("folder", folder);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      setValue(await readUploadResult(res, t));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("upload.errFailed"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {label && <span className="text-label-caps uppercase tracking-wide text-on-surface-variant">{label}</span>}
      {hint && <span className="text-body-sm text-on-surface-variant -mt-1">{hint}</span>}
      {allowPaste && (
        <input
          type="text"
          name={name}
          value={value}
          required={required && (autoUpload ? !value : !file)}
          onChange={(e) => {
            const v = e.target.value;
            // Field ini hanya boleh berisi URL hasil unggah (https) atau kosong.
            // Tolak file://, path lokal (C:\…, /Users/…), dan teks yang ter-drop
            // dari OS — nilai begitu tak bisa dibuka admin dan menyesatkan.
            if (v === "" || /^https:\/\//i.test(v.trim())) setValue(v.trim());
          }}
          onDrop={(e) => e.preventDefault()}
          placeholder={placeholder ?? t("upload.pasteOrFile")}
          className="bg-soft-gray rounded-md p-3 text-body-md focus:outline-none focus:ring-2 focus:ring-primary-container"
        />
      )}
      {!allowPaste && value && <input type="hidden" name={name} value={value} />}
      {/* Tanpa kolom tempel, `required` tak punya kontrol yang bisa divalidasi browser. Input tak
          terlihat ini kosong sampai unggahan SELESAI, jadi form tak bisa dikirim saat pratinjau sudah
          muncul tapi berkasnya masih terunggah. Sengaja tanpa setCustomValidity: form bertahap
          melepas `required` di langkah tersembunyi, dan pesan kustom akan tetap menahan form. */}
      {!allowPaste && required && (
        <input
          aria-hidden="true"
          tabIndex={-1}
          required
          value={value}
          onChange={() => {}}
          className="sr-only"
        />
      )}
      {allowPaste && autoUpload && <input type="hidden" name={name} value={value} />}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
          dragging
            ? "border-primary-container bg-primary-container/10"
            : "border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low"
        }`}
      >
        {previewSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewSrc}
            alt={t("upload.preview")}
            onError={() => setFailedPreviewSrc(previewSrc)}
            className="max-h-40 rounded-md object-contain bg-white/80 p-1"
          />
        ) : (
          <ImageIcon className="text-outline-variant" size={28} />
        )}
        <p className="text-body-sm text-on-surface-variant">
          {file ? file.name : previewSrc ? t("upload.replaceImage") : t("upload.dropImage")}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          className="hidden"
        />
      </div>

      {file && !autoUpload && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void upload()}
            disabled={uploading}
            className="flex items-center gap-2 bg-surface-container-low text-on-background text-body-sm font-medium px-4 py-2.5 rounded-md border border-outline-variant hover:bg-surface-container-lowest transition-colors disabled:opacity-60"
          >
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {t("upload.submit")}
          </button>
          <button
            type="button"
            onClick={() => {
              setFile(null);
              setPreview(null);
              if (inputRef.current) inputRef.current.value = "";
            }}
            className="flex items-center gap-1 text-body-sm text-on-surface-variant hover:text-error transition-colors"
          >
            <X size={14} /> {t("common.cancel")}
          </button>
        </div>
      )}
      {/* Umpan balik status unggah - terutama untuk alur autoUpload (mis. KTM
          di form WIF) yang tak punya tombol Unggah manual: tanpa ini pengguna
          tak tahu apakah unggahannya benar-benar selesai atau masih diam saja
          (kasus yang dilaporkan Pia - tak yakin KTM-nya kepasang atau tidak). */}
      {uploading && (
        <p className="flex items-center gap-1.5 text-body-sm text-on-surface-variant">
          <Loader2 size={14} className="animate-spin" /> {t("upload.uploading")}
        </p>
      )}
      {!uploading && value && !error && (
        <p className="flex items-center gap-1.5 text-body-sm text-primary-container">
          <CheckCircle2 size={14} /> {t("upload.uploaded")}
        </p>
      )}
      {error && <p className="text-body-sm text-error">{error}</p>}
    </div>
  );
}
