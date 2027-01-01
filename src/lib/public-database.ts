import "server-only";
import { unstable_cache } from "next/cache";
import { listFolder } from "@/lib/drive";

// Isi halaman /database: cermin baca-saja dari folder Google Drive "Database PPIT NJ".
// Berkas dan folder baru di Drive muncul sendiri; yang tidak boleh tampil ada di DATABASE_HIDDEN_IDS.

const ROOT_ID = "1FiE_SwtfqFU4fYmUSxWUAhhY2yElUNq2";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const MAX_DEPTH = 10;

// Urutan kartu utama. Folder lain, termasuk yang baru dibuat, masuk bagian "Lainnya".
const FEATURED_IDS = [
  "1mpA5cChqcu2eb9NAAlW_r76yPt7hdDjq", // Kebendaharaan
  "1azA5i5yXle-lAuknCvze1VTAiQ93X0tj", // Format Sekben
  "1rYNgS__2bYvsiTECtyd6xls0pR34DuWa", // Kesekretariatan
  "1t7Kph5CZ-1peohOcr6SOhVHZpv1MIvAh", // LPJ
  "18qWuJN1WMQhG0Wc6sCs5WOfi9cOhKvXg", // Peraturan Organisasi
  "1_Y35K1w2JrTgYTQ6UeFQgYhBV8qjMbnp", // Info for Nanjingers
  "1OpabKt2KJD1i9Tg6JZCsbMaCCxshL6_g", // Layanan Atdikbud
  "1MmkQqUuw2kp7oQ7xr2vDqz1_iyhkYF4G", // SOP Permohonan Surkom
];

// ID folder dan berkas yang tidak ditampilkan di website, beserta semua isinya. Disimpan di
// environment, bukan di sini, karena repo ini publik. Ini hanya menyembunyikan; izin membuka
// berkas tetap diatur di Google Drive.
function readHiddenIds(): Set<string> {
  const ids = (process.env.DATABASE_HIDDEN_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  // Tanpa daftar ini halaman akan menampilkan folder internal, jadi lebih baik tidak tampil sama sekali.
  if (ids.length === 0) throw new Error("DATABASE_HIDDEN_IDS belum diisi");
  return new Set(ids);
}

export type PublicFile = {
  id: string;
  name: string;
  mimeType: string;
  url: string;
  modifiedTime: string | null;
};
export type PublicFolder = {
  id: string;
  name: string;
  folders: PublicFolder[];
  files: PublicFile[];
  /** Semua berkas di dalamnya, termasuk di subfolder. */
  fileCount: number;
};

const ACRONYMS = new Set(["PPIT", "PPI", "LPJ", "SOP", "PPT", "ART", "INA", "JIA", "BPH", "DPO"]);

/** "[DATABASE] RAPAT BESAR" jadi "Rapat Besar"; singkatan tetap kapital. */
export function tidyFolderName(name: string): string {
  return name
    .replace(/^\[dat(?:ab)?ase\]\s*/i, "")
    .replace(/^\[([A-Z]+)\]/, "$1")
    .replace(/[A-Z]{3,}/g, (word) => (ACRONYMS.has(word) ? word : word[0] + word.slice(1).toLowerCase()))
    .replace(/ For /g, " for ")
    .trim();
}

/** Nama berawalan tahun ("[2026-2027] ...") lebih dulu, terbaru di atas; sisanya menurut abjad. */
export function compareNames(a: string, b: string): number {
  const dated = /^\[20\d\d/;
  if (dated.test(a) !== dated.test(b)) return dated.test(a) ? -1 : 1;
  const order = a.localeCompare(b, "id", { numeric: true });
  return dated.test(a) ? -order : order;
}

async function readFolder(id: string, name: string, depth: number, hidden: Set<string>): Promise<PublicFolder> {
  const items = (await listFolder(id)).filter((i) => !hidden.has(i.id));
  const subfolders = depth < MAX_DEPTH ? items.filter((i) => i.mimeType === FOLDER_MIME) : [];
  const folders = (await Promise.all(subfolders.map((f) => readFolder(f.id, tidyFolderName(f.name), depth + 1, hidden))))
    // Folder kosong atau terkunci tidak berguna untuk pengunjung.
    .filter((f) => f.fileCount > 0)
    .sort((a, b) => compareNames(a.name, b.name));
  const files = items
    .filter((i) => i.mimeType !== FOLDER_MIME)
    .map((i) => ({
      id: i.id,
      name: i.name,
      mimeType: i.mimeType,
      url: i.webViewLink ?? `https://drive.google.com/open?id=${i.id}`,
      modifiedTime: i.modifiedTime ?? null,
    }))
    .sort((a, b) => compareNames(a.name, b.name));
  return { id, name, folders, files, fileCount: files.length + folders.reduce((n, f) => n + f.fileCount, 0) };
}

const readTree = unstable_cache(
  async () => {
    const root = await readFolder(ROOT_ID, "Database", 0, readHiddenIds());
    // Akses ke folder akar hilang terbaca sebagai folder kosong; jangan simpan hasil itu di cache.
    if (root.fileCount === 0) throw new Error("Folder Database kosong atau tidak bisa dibaca");
    return root;
  },
  // Mengubah daftar tersembunyi langsung membuang cache lama.
  ["public-database", process.env.DATABASE_HIDDEN_IDS ?? ""],
  { revalidate: 300 },
);

/** Seluruh isi Database, atau null kalau Google Drive tidak bisa dibaca. */
export async function getPublicDatabase(): Promise<PublicFolder | null> {
  try {
    return await readTree();
  } catch (error) {
    console.error("[database] gagal membaca Google Drive:", error);
    return null;
  }
}

export function splitFeatured(root: PublicFolder) {
  return {
    featured: FEATURED_IDS.flatMap((id) => root.folders.find((f) => f.id === id) ?? []),
    others: root.folders.filter((f) => !FEATURED_IDS.includes(f.id)),
  };
}

/** Jalur folder dari akar sampai `id`, tanpa akarnya; null kalau tidak ada di Database. */
export function findPath(root: PublicFolder, id: string): PublicFolder[] | null {
  for (const folder of root.folders) {
    if (folder.id === id) return [folder];
    const rest = findPath(folder, id);
    if (rest) return [folder, ...rest];
  }
  return null;
}

export type SearchHit = { file: PublicFile; path: string };

/** Berkas yang namanya, atau nama folder di atasnya, memuat semua kata pencarian. */
export function searchFiles(root: PublicFolder, query: string): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const walk = (folder: PublicFolder, trail: string[]): SearchHit[] => [
    ...folder.files
      .filter((file) => {
        const text = [...trail, file.name].join(" ").toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .map((file) => ({ file, path: trail.join(" / ") })),
    ...folder.folders.flatMap((f) => walk(f, [...trail, f.name])),
  ];
  return walk(root, []);
}
