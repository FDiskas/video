import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { VideoDatabase } from "../src/server/db";
import { PreviewImageFiles } from "../src/server/preview-image-files";
import type { NewVideo } from "../src/server/video-payload";
import { createWatchPageHandler } from "../src/server/watch-page";
import { JPEG_DATA_URL, publicVideo } from "./fixtures";

const PUBLIC_URL = "https://video.example";
const INDEX_HTML = await Bun.file(resolve(import.meta.dir, "../src/client/index.html")).text();

function videoWith(overrides: Partial<NewVideo>): NewVideo {
  return { ...publicVideo(), ...overrides };
}

function metaContent(html: string, attribute: string, key: string): string | null {
  const match = new RegExp(`<meta\\s+${attribute}="${key}"\\s+content="([^"]*)"`).exec(html);
  return match ? match[1] : null;
}

describe("watch page link preview", () => {
  let dir: string;
  let db: VideoDatabase;
  let previewImages: PreviewImageFiles;
  let serve: ReturnType<typeof createWatchPageHandler>;

  async function pageOf(videoId: string): Promise<Response> {
    const req = Object.assign(new Request(`${PUBLIC_URL}/v/${videoId}`), {
      params: { id: videoId },
    });
    return serve(req);
  }

  async function htmlOf(videoId: string): Promise<string> {
    return (await pageOf(videoId)).text();
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "video-watch-page-"));
    db = new VideoDatabase(":memory:");
    previewImages = new PreviewImageFiles(dir);
    serve = createWatchPageHandler({
      indexHtml: INDEX_HTML,
      db,
      previewImages,
      publicUrl: PUBLIC_URL,
    });

    db.createVideo("pub", videoWith({ title: 'Cats & "dogs"', description: "Funny\n\npets" }));
    await previewImages.save("pub", "poster", JPEG_DATA_URL);
    db.createVideo("plain", videoWith({ title: "No poster", description: "" }));
    db.createVideo("hidden", videoWith({ visibility: "unlisted", title: "Unlisted one" }));
    db.createVideo("secret", {
      ...publicVideo(),
      visibility: "encrypted",
      salt: "c2FsdHNhbHRzYWx0c2FsdA",
      encryptedMeta: "Y2lwaGVydGV4dA",
      encryptedMetaIv: "aXZpdml2aXZpdml2",
    });
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("puts the video title into the page title", async () => {
    expect(await htmlOf("pub")).toContain('<title>Cats &amp; "dogs" — video</title>');
  });

  test("puts the video title into og:title, escaped", async () => {
    expect(metaContent(await htmlOf("pub"), "property", "og:title")).toBe(
      "Cats &amp; &quot;dogs&quot;",
    );
  });

  test("keeps an HTML entity in the title as text", async () => {
    db.createVideo("entity", videoWith({ title: "a&lt;b" }));
    expect(metaContent(await htmlOf("entity"), "property", "og:title")).toBe("a&amp;lt;b");
  });

  test("cannot break out of an attribute with the title", async () => {
    db.createVideo("attack", videoWith({ title: '"><script>alert(1)</script>' }));
    expect(await htmlOf("attack")).not.toContain("<script>alert(1)");
  });

  test("puts the description on one line into og:description", async () => {
    expect(metaContent(await htmlOf("pub"), "property", "og:description")).toBe("Funny pets");
  });

  test("points og:image at the poster", async () => {
    expect(metaContent(await htmlOf("pub"), "property", "og:image")).toBe(
      `${PUBLIC_URL}/api/videos/pub/poster.jpg`,
    );
  });

  test("asks for a large image card when there is a poster", async () => {
    expect(metaContent(await htmlOf("pub"), "name", "twitter:card")).toBe("summary_large_image");
  });

  test("points og:url at the video page", async () => {
    expect(metaContent(await htmlOf("pub"), "property", "og:url")).toBe(`${PUBLIC_URL}/v/pub`);
  });

  test("keeps the site image when the video has no poster", async () => {
    expect(metaContent(await htmlOf("plain"), "property", "og:image")).toBe(
      metaContent(INDEX_HTML, "property", "og:image"),
    );
  });

  test("keeps the site description when the video has none", async () => {
    expect(metaContent(await htmlOf("plain"), "property", "og:description")).toBe(
      metaContent(INDEX_HTML, "property", "og:description"),
    );
  });

  test("shows the title of an unlisted video", async () => {
    expect(metaContent(await htmlOf("hidden"), "property", "og:title")).toBe("Unlisted one");
  });

  test("asks search engines not to index an unlisted video", async () => {
    expect((await pageOf("hidden")).headers.get("X-Robots-Tag")).toBe("noindex");
  });

  test("lets search engines index a public video", async () => {
    expect((await pageOf("pub")).headers.get("X-Robots-Tag")).toBeNull();
  });

  test("serves the plain page for an encrypted video", async () => {
    expect(await htmlOf("secret")).toBe(INDEX_HTML);
  });

  test("serves the plain page for an unknown video", async () => {
    expect(await htmlOf("missing")).toBe(INDEX_HTML);
  });

  test("keeps the security headers", async () => {
    expect((await pageOf("pub")).headers.get("Content-Security-Policy")).toContain(
      "script-src 'self'",
    );
  });
});
