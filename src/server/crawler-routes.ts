import type { VideoDatabase } from "./db";
import { BASE_SECURITY_HEADERS } from "./http";

/** One sitemap file may list at most 50,000 URLs. */
const MAX_SITEMAP_URLS = 50_000;
const STATIC_PAGE_PATHS = ["/", "/privacy"] as const;
const MAX_SITEMAP_VIDEOS = MAX_SITEMAP_URLS - STATIC_PAGE_PATHS.length;
const CRAWLER_FILE_CACHE = "public, max-age=3600";

interface CrawlerRouteDeps {
  db: VideoDatabase;
  /** Origin for absolute links, without a trailing slash. */
  publicUrl: string;
}

interface SitemapEntry {
  url: string;
  lastModified?: Date;
}

/**
 * Link preview bots (Twitterbot) obey robots.txt, so the poster images stay allowed
 * while the rest of the API is closed.
 */
function buildRobotsTxt(publicUrl: string): string {
  return [
    "User-agent: *",
    "Allow: /api/videos/*/poster.jpg",
    "Disallow: /api/",
    "Disallow: /admin",
    "Disallow: /ws",
    "",
    `Sitemap: ${publicUrl}/sitemap.xml`,
    "",
  ].join("\n");
}

function escapeXmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function sitemapUrlElement({ url, lastModified }: SitemapEntry): string {
  const lastModifiedElement = lastModified
    ? `<lastmod>${lastModified.toISOString()}</lastmod>`
    : "";
  return `<url><loc>${escapeXmlText(url)}</loc>${lastModifiedElement}</url>`;
}

/** Lists the static pages and the newest public videos. Unlisted and encrypted videos stay out. */
function buildSitemapXml({ db, publicUrl }: CrawlerRouteDeps): string {
  const staticPages = STATIC_PAGE_PATHS.map(
    (path): SitemapEntry => ({ url: `${publicUrl}${path}` }),
  );
  const videoPages = db.listPublicVideos(MAX_SITEMAP_VIDEOS).map(
    (video): SitemapEntry => ({
      url: `${publicUrl}/v/${video.id}`,
      lastModified: new Date(video.createdAt),
    }),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...[...staticPages, ...videoPages].map(sitemapUrlElement),
    "</urlset>",
    "",
  ].join("\n");
}

function crawlerFileResponse(body: string, contentType: string): Response {
  return new Response(body, {
    headers: {
      ...BASE_SECURITY_HEADERS,
      "Content-Type": contentType,
      "Cache-Control": CRAWLER_FILE_CACHE,
    },
  });
}

/** Serves `/robots.txt` and `/sitemap.xml` for search engines. */
export function createCrawlerRoutes(deps: CrawlerRouteDeps) {
  const robotsTxt = buildRobotsTxt(deps.publicUrl);
  return {
    "/robots.txt": () => crawlerFileResponse(robotsTxt, "text/plain; charset=utf-8"),
    "/sitemap.xml": () =>
      crawlerFileResponse(buildSitemapXml(deps), "application/xml; charset=utf-8"),
  };
}
