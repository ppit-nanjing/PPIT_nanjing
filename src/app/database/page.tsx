import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Compass,
  ExternalLink,
  File as FileIcon,
  FilePen,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  GraduationCap,
  Image as ImageIcon,
  Lock,
  Mail,
  Presentation,
  Scale,
  Search,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHeader } from "@/components/page-header";
import { getT } from "@/lib/i18n/server";
import { INTL_LOCALE } from "@/lib/i18n/config";
import {
  findPath,
  getPublicDatabase,
  searchFiles,
  type PublicFile,
  type PublicFolder,
} from "@/lib/public-database";

// Folder di bagian "Dokumen utama", sesuai urutannya. Folder lain, termasuk yang baru
// dibuat di Drive, masuk bagian "Lainnya".
const FEATURED: [id: string, icon: LucideIcon][] = [
  ["1mpA5cChqcu2eb9NAAlW_r76yPt7hdDjq", Wallet], // Kebendaharaan
  ["1azA5i5yXle-lAuknCvze1VTAiQ93X0tj", ClipboardList], // Format Sekben
  ["1rYNgS__2bYvsiTECtyd6xls0pR34DuWa", Mail], // Kesekretariatan
  ["1t7Kph5CZ-1peohOcr6SOhVHZpv1MIvAh", ClipboardCheck], // LPJ
  ["18qWuJN1WMQhG0Wc6sCs5WOfi9cOhKvXg", Scale], // Peraturan Organisasi
  ["1_Y35K1w2JrTgYTQ6UeFQgYhBV8qjMbnp", Compass], // Info for Nanjingers
  ["1OpabKt2KJD1i9Tg6JZCsbMaCCxshL6_g", GraduationCap], // Layanan Atdikbud
  ["1MmkQqUuw2kp7oQ7xr2vDqz1_iyhkYF4G", FilePen], // SOP Permohonan Surkom
];

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const card = `group flex items-center gap-4 bg-surface-container-lowest border border-outline-variant rounded-lg transition-colors hover:border-muted-gold hover:bg-surface-container-low ${focusRing}`;

export async function generateMetadata() {
  const { t } = await getT();
  return { title: t("database.metaTitle"), description: t("database.metaDesc") };
}

function fileKind(mime: string): { icon: LucideIcon; label: string | null } {
  if (mime === "application/pdf") return { icon: FileText, label: "PDF" };
  if (/spreadsheet|excel|csv/.test(mime)) return { icon: FileSpreadsheet, label: "Spreadsheet" };
  if (/presentation|powerpoint/.test(mime)) return { icon: Presentation, label: "Slides" };
  if (/document|msword/.test(mime)) return { icon: BookOpen, label: "Docs" };
  if (mime.startsWith("image/")) return { icon: ImageIcon, label: mime.slice(6).replace(/\+.*/, "").toUpperCase() };
  if (mime.startsWith("video/")) return { icon: Film, label: "Video" };
  return { icon: FileIcon, label: null };
}

export default async function DatabasePage({
  searchParams,
}: {
  searchParams: Promise<{ folder?: string | string[]; q?: string | string[] }>;
}) {
  const params = await searchParams;
  const folderId = typeof params.folder === "string" ? params.folder : "";
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";

  const { t, locale } = await getT();
  const root = await getPublicDatabase();
  const path = root && folderId && !query ? findPath(root, folderId) : null;
  if (root && folderId && !query && !path) notFound();
  const folder = path?.at(-1);

  const dateFormat = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeZone: "Asia/Shanghai" });
  const count = (n: number) => t(n === 1 ? "database.countOne" : "database.count", { n });

  const folderCard = (f: PublicFolder) => (
    <li key={f.id}>
      <Link href={`/database?folder=${f.id}`} className={`${card} h-full px-4 py-3`}>
        <Folder size={20} className="shrink-0 text-gold-ink" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body-md font-medium text-on-background">{f.name}</span>
          <span className="block text-body-sm text-on-surface-variant">{count(f.fileCount)}</span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-on-surface-variant" aria-hidden="true" />
      </Link>
    </li>
  );

  const featuredCard = (f: PublicFolder, Icon: LucideIcon) => (
    <li key={f.id}>
      <Link href={`/database?folder=${f.id}`} className={`${card} h-full p-4 sm:flex-col sm:items-start sm:gap-5 sm:p-5`}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gold-ink/10 text-gold-ink transition-colors group-hover:bg-primary-container group-hover:text-on-primary">
          <Icon size={22} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body-lg font-semibold leading-snug text-on-background">{f.name}</span>
          <span className="mt-1 block text-body-sm text-on-surface-variant">{count(f.fileCount)}</span>
        </span>
      </Link>
    </li>
  );

  const fileRow = (file: PublicFile, location?: string) => {
    const { icon: Icon, label } = fileKind(file.mimeType);
    const meta = [location, label, file.modifiedTime && dateFormat.format(new Date(file.modifiedTime))].filter(Boolean);
    return (
      <li key={file.id}>
        <a href={file.url} target="_blank" rel="noopener noreferrer" className={`${card} px-4 py-3`}>
          <Icon size={20} className="shrink-0 text-primary-container" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block break-words text-body-md font-medium text-on-background">{file.name}</span>
            <span className="block text-body-sm text-on-surface-variant">{meta.join(" · ")}</span>
          </span>
          <ExternalLink size={16} className="shrink-0 text-on-surface-variant" aria-hidden="true" />
          <span className="sr-only">{t("database.newTab")}</span>
        </a>
      </li>
    );
  };

  const heading = "text-headline-md text-heading mb-5 pb-3 border-b border-[var(--deco-line)]";
  let content;
  if (!root) {
    content = <p className="py-16 text-center text-body-lg text-on-surface-variant">{t("database.unavailable")}</p>;
  } else if (query) {
    const hits = searchFiles(root, query);
    content = (
      <section>
        <h2 className={heading}>{t("database.results", { q: query })}</h2>
        {hits.length > 0 ? (
          <ul className="flex flex-col gap-3">{hits.map((h) => fileRow(h.file, h.path))}</ul>
        ) : (
          <p className="text-body-md text-on-surface-variant">{t("database.noResults")}</p>
        )}
      </section>
    );
  } else if (folder) {
    content = (
      <div className="flex flex-col gap-8">
        {folder.folders.length > 0 && (
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">{folder.folders.map((f) => folderCard(f))}</ul>
        )}
        {folder.files.length > 0 && <ul className="flex flex-col gap-3">{folder.files.map((f) => fileRow(f))}</ul>}
      </div>
    );
  } else {
    const featured = FEATURED.flatMap(([id, icon]) => {
      const f = root.folders.find((x) => x.id === id);
      return f ? [{ f, icon }] : [];
    });
    const others = root.folders.filter((f) => !FEATURED.some(([id]) => id === f.id));
    const readme = root.files.find((f) => /read.?me/i.test(f.name));
    const otherFiles = root.files.filter((f) => f !== readme);
    content = (
      <div className="flex flex-col gap-14">
        {readme && (
          <a
            href={readme.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`${card} border-l-4 border-l-muted-gold px-5 py-4`}
          >
            <BookOpen size={24} className="shrink-0 text-gold-ink" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-body-lg font-semibold text-on-background">{t("database.readmeTitle")}</span>
              <span className="block text-body-md text-on-surface-variant">{t("database.readmeDesc")}</span>
            </span>
            <ExternalLink size={16} className="shrink-0 text-on-surface-variant" aria-hidden="true" />
            <span className="sr-only">{t("database.newTab")}</span>
          </a>
        )}
        {featured.length > 0 && (
          <section>
            <h2 className={heading}>{t("database.featured")}</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {featured.map(({ f, icon }) => featuredCard(f, icon))}
            </ul>
          </section>
        )}
        {(others.length > 0 || otherFiles.length > 0) && (
          <section>
            <h2 className={heading}>{t("database.others")}</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {others.map((f) => folderCard(f))}
              {otherFiles.map((f) => fileRow(f))}
            </ul>
          </section>
        )}
        {root.lockedNames.length > 0 && (
          <section>
            <h2 className={heading}>{t("database.limited")}</h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {root.lockedNames.map((name) => (
                <li
                  key={name}
                  className="flex cursor-not-allowed items-center gap-4 rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-4 py-3"
                >
                  <Lock size={18} className="shrink-0 text-on-surface-variant" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-body-md font-medium text-on-surface-variant">{name}</span>
                    <span className="block text-body-sm text-on-surface-variant">{t("database.locked")}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-on-background">
      <SiteNav />

      <PageHeader
        key={folder?.id ?? "root"}
        title={folder?.name ?? t("database.title")}
        intro={folder || query ? undefined : t("database.intro")}
      >
        <Form action="/database" role="search" className="flex w-full max-w-xl gap-2">
          <input
            key={query}
            type="search"
            name="q"
            defaultValue={query}
            maxLength={100}
            aria-label={t("database.searchLabel")}
            placeholder={t("database.searchLabel")}
            className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-lg px-4 py-2.5 text-body-md text-on-background outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary-container"
          />
          <button
            type="submit"
            aria-label={t("database.searchButton")}
            className={`shrink-0 rounded-lg bg-primary-container px-4 text-on-primary transition-colors hover:bg-primary ${focusRing}`}
          >
            <Search size={18} aria-hidden="true" />
          </button>
        </Form>
      </PageHeader>

      <main className="max-w-[var(--container-max)] mx-auto px-[var(--spacing-container-padding)] pt-10 pb-24">
        {(path || query) && (
          <nav aria-label={t("database.breadcrumb")} className="mb-8">
            <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-md text-on-surface-variant">
              <li>
                <Link href="/database" className={`rounded text-primary-container hover:text-primary ${focusRing}`}>
                  {t("database.title")}
                </Link>
              </li>
              {path?.map((f, i) => (
                <li key={f.id} className="flex items-center gap-2">
                  <ChevronRight size={14} aria-hidden="true" />
                  {i === path.length - 1 ? (
                    <span aria-current="page">{f.name}</span>
                  ) : (
                    <Link href={`/database?folder=${f.id}`} className={`rounded text-primary-container hover:text-primary ${focusRing}`}>
                      {f.name}
                    </Link>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        {content}
      </main>

      <SiteFooter />
    </div>
  );
}
