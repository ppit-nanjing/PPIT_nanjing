import type { MetadataRoute } from "next";
import { eq, and, isNull } from "drizzle-orm";
import { db } from "@/db";
import { events, newsArticles, galleryAlbums, jobPostings } from "@/db/schema";
import { isJobExpired } from "@/lib/job-application";

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://ppit-nanjing.vercel.app";

/**
 * Static public pages that are always indexable. Excludes auth flows, admin
 * console, user-specific pages, success pages, and the link shortener.
 */
const STATIC_PAGES: { url: string; priority: number; changeFrequency?: MetadataRoute.Sitemap[0]["changeFrequency"] }[] = [
  { url: "/", priority: 1.0, changeFrequency: "daily" },
  { url: "/about", priority: 0.8, changeFrequency: "monthly" },
  { url: "/events", priority: 0.9, changeFrequency: "daily" },
  { url: "/news", priority: 0.8, changeFrequency: "daily" },
  { url: "/gallery", priority: 0.7, changeFrequency: "weekly" },
  { url: "/gallery/archive", priority: 0.5, changeFrequency: "monthly" },
  { url: "/jobs", priority: 0.7, changeFrequency: "daily" },
  { url: "/career/mentorship", priority: 0.5, changeFrequency: "monthly" },
  { url: "/catalogue", priority: 0.6, changeFrequency: "monthly" },
  { url: "/catalogue/donasi", priority: 0.5, changeFrequency: "monthly" },
  { url: "/catalogue/sponsorship", priority: 0.5, changeFrequency: "monthly" },
  { url: "/organization", priority: 0.7, changeFrequency: "monthly" },
  { url: "/organization/branches", priority: 0.5, changeFrequency: "monthly" },
  { url: "/organization/map", priority: 0.5, changeFrequency: "monthly" },
  { url: "/organization/ad-art", priority: 0.4, changeFrequency: "yearly" },
  { url: "/inventory", priority: 0.5, changeFrequency: "weekly" },
  { url: "/inventory/contribute", priority: 0.4, changeFrequency: "monthly" },
  { url: "/inventory/request-new", priority: 0.3, changeFrequency: "monthly" },
  { url: "/database", priority: 0.6, changeFrequency: "weekly" },
  { url: "/places", priority: 0.6, changeFrequency: "weekly" },
  { url: "/map", priority: 0.5, changeFrequency: "weekly" },
  { url: "/coverage", priority: 0.5, changeFrequency: "monthly" },
  { url: "/universities", priority: 0.5, changeFrequency: "monthly" },
  { url: "/join-us", priority: 0.7, changeFrequency: "monthly" },
  { url: "/search", priority: 0.3, changeFrequency: "daily" },
  { url: "/privacy", priority: 0.2, changeFrequency: "yearly" },
  { url: "/terms", priority: 0.2, changeFrequency: "yearly" },
];

// Dibaca dari database. Tanpa ini Next membekukan sitemap saat build: acara dan
// berita yang terbit sesudah deploy tidak muncul sampai deploy berikutnya.
// Diperbarui tiap jam (ISR): tidak ada query per permintaan, dan kalau
// pembaruannya gagal Next tetap menyajikan versi lama yang baik.
export const revalidate = 3600;

async function loadRows() {
  return Promise.all([
    db
      .select({ slug: events.slug, startAt: events.startAt })
      .from(events)
      .where(and(eq(events.status, "published"), isNull(events.deletedAt))),
    db
      .select({ slug: newsArticles.slug, publishedAt: newsArticles.publishedAt })
      .from(newsArticles)
      .where(eq(newsArticles.status, "published")),
    db.select({ id: galleryAlbums.id, createdAt: galleryAlbums.createdAt }).from(galleryAlbums),
    db
      .select({ id: jobPostings.id, createdAt: jobPostings.createdAt, applicationDeadline: jobPostings.applicationDeadline })
      .from(jobPostings)
      .where(eq(jobPostings.status, "open")),
  ]);
}
type Rows = Awaited<ReturnType<typeof loadRows>>;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = STATIC_PAGES.map((p) => ({
    url: `${SITE_URL}${p.url}`,
    lastModified: new Date(),
    changeFrequency: p.changeFrequency ?? "monthly" as const,
    priority: p.priority,
  }));

  // Fetch dynamic routes in parallel
  let rows: Rows = [[], [], [], []];
  try {
    rows = await loadRows();
  } catch (error) {
    // Build tanpa database (CI memakai DATABASE_URL palsu): cukup halaman statis.
    // Saat runtime galat dibiarkan naik, supaya ISR mempertahankan sitemap lama
    // yang lengkap, bukan menyimpan yang kosong selama satu jam.
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    console.warn("[sitemap] database tidak terjangkau saat build, memakai halaman statis saja:", error instanceof Error ? error.message : error);
  }
  const [publishedEvents, publishedNews, albums, openJobs] = rows;

  const eventEntries: MetadataRoute.Sitemap = publishedEvents.map((e) => ({
    url: `${SITE_URL}/events/${e.slug}`,
    lastModified: e.startAt ?? new Date(),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  const newsEntries: MetadataRoute.Sitemap = publishedNews.map((n) => ({
    url: `${SITE_URL}/news/${n.slug}`,
    lastModified: n.publishedAt ?? new Date(),
    changeFrequency: "monthly",
    priority: 0.6,
  }));

  const albumEntries: MetadataRoute.Sitemap = albums.map((a) => ({
    url: `${SITE_URL}/gallery/${a.id}`,
    lastModified: a.createdAt,
    changeFrequency: "monthly",
    priority: 0.5,
  }));

  // Lowongan yang lewat batas lamaran tidak lagi bisa dilamar - tidak masuk sitemap.
  const jobEntries: MetadataRoute.Sitemap = openJobs
    .filter((j) => !isJobExpired(j.applicationDeadline))
    .map((j) => ({
    url: `${SITE_URL}/jobs/${j.id}`,
    lastModified: j.createdAt,
    changeFrequency: "daily",
    priority: 0.5,
  }));

  return [
    ...base,
    ...eventEntries,
    ...newsEntries,
    ...albumEntries,
    ...jobEntries,
  ];
}
