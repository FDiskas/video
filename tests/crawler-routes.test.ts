import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createCrawlerRoutes } from "../src/server/crawler-routes";
import { VideoDatabase } from "../src/server/db";
import { publicVideo } from "./fixtures";

const PUBLIC_URL = "https://video.example";

describe("crawler routes", () => {
  let db: VideoDatabase;
  let routes: ReturnType<typeof createCrawlerRoutes>;

  const robotsTxt = () => routes["/robots.txt"]().text();
  const sitemapXml = () => routes["/sitemap.xml"]().text();

  beforeEach(() => {
    db = new VideoDatabase(":memory:");
    routes = createCrawlerRoutes({ db, publicUrl: PUBLIC_URL });
    db.createVideo("pub", publicVideo());
    db.createVideo("hidden", { ...publicVideo(), visibility: "unlisted" });
  });

  afterEach(() => db.close());

  test("robots.txt points at the sitemap", async () => {
    expect(await robotsTxt()).toContain(`Sitemap: ${PUBLIC_URL}/sitemap.xml`);
  });

  test("robots.txt closes the admin page", async () => {
    expect(await robotsTxt()).toContain("Disallow: /admin");
  });

  test("robots.txt keeps poster images open for link preview bots", async () => {
    expect(await robotsTxt()).toContain("Allow: /api/videos/*/poster.jpg");
  });

  test("sitemap is served as XML", () => {
    expect(routes["/sitemap.xml"]().headers.get("Content-Type")).toStartWith("application/xml");
  });

  test("sitemap lists the home page", async () => {
    expect(await sitemapXml()).toContain(`<loc>${PUBLIC_URL}/</loc>`);
  });

  test("sitemap lists a public video", async () => {
    expect(await sitemapXml()).toContain(`<loc>${PUBLIC_URL}/v/pub</loc>`);
  });

  test("sitemap leaves out an unlisted video", async () => {
    expect(await sitemapXml()).not.toContain("/v/hidden");
  });

  test("sitemap shows the upload date of a video", async () => {
    const createdAt = new Date(db.getById("pub")?.createdAt ?? 0).toISOString();
    expect(await sitemapXml()).toContain(`<lastmod>${createdAt}</lastmod>`);
  });

  test("sitemap is well-formed with no videos", async () => {
    const emptyDb = new VideoDatabase(":memory:");
    const xml = await createCrawlerRoutes({ db: emptyDb, publicUrl: PUBLIC_URL })
      ["/sitemap.xml"]()
      .text();
    emptyDb.close();
    expect(xml).toEndWith("</urlset>\n");
  });
});
