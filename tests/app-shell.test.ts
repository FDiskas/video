import { describe, expect, test } from "bun:test";
import { createAppShell } from "../src/server/app-shell";
import type { ClientBundle } from "../src/server/client-bundle";
import { type SelfHostedFonts, createSelfHostedFonts } from "../src/server/fonts";
import {
  WEB_MANIFEST_URL,
  buildIdMetaTag,
  isAppShellPath,
  offlineVideoUrls,
} from "../src/shared/app-shell";

const INDEX_HTML = "<!doctype html><html><head><title>video</title></head><body></body></html>";

function bundleWith(overrides: Partial<ClientBundle> = {}): ClientBundle {
  return {
    indexHtml: new TextEncoder().encode(INDEX_HTML),
    assets: {},
    startupPaths: ["/chunk-main.js", "/chunk-style.css"],
    lazyPaths: ["/chunk-nsfw.js"],
    contentHash: "hash-a",
    ...overrides,
  };
}

function fontsWith(overrides: Partial<SelfHostedFonts> = {}): SelfHostedFonts {
  return {
    routes: {} as SelfHostedFonts["routes"],
    stylesheet: "@font-face{}",
    offlineUrls: ["/fonts/barlow-latin-400-normal.woff2"],
    ...overrides,
  };
}

describe("isAppShellPath", () => {
  test.each(["/", "/privacy", "/v/abc123"])("%s is a page of the app", (path) => {
    expect(isAppShellPath(path)).toBe(true);
  });

  test.each(["/admin", "/v/", "/v/abc/def", "/api/videos", "/robots.txt", "/privacy/x"])(
    "%s is not a page of the app",
    (path) => {
      expect(isAppShellPath(path)).toBe(false);
    },
  );
});

describe("offlineVideoUrls", () => {
  test("covers the record, piece hashes and both images of the video", () => {
    expect(offlineVideoUrls("a b")).toEqual([
      "/api/videos/a%20b",
      "/api/videos/a%20b/piece-hashes",
      "/api/videos/a%20b/sprite.webp",
      "/api/videos/a%20b/poster.jpg",
    ]);
  });
});

describe("createAppShell", () => {
  test("puts the build id tag that the worker looks for into the page", () => {
    const shell = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    expect(shell.indexHtml).toContain(buildIdMetaTag(shell.build.buildId));
  });

  test("links the web manifest from the page head", () => {
    const shell = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    expect(shell.indexHtml).toContain(`<link rel="manifest" href="${WEB_MANIFEST_URL}"></head>`);
  });

  test("gives the same build id for the same files", () => {
    const first = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    const second = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    expect(second.build.buildId).toBe(first.build.buildId);
  });

  test("gives a new build id when the client changes", () => {
    const before = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    const after = createAppShell({
      bundle: bundleWith({ contentHash: "hash-b" }),
      fonts: fontsWith(),
    });
    expect(after.build.buildId).not.toBe(before.build.buildId);
  });

  test("gives a new build id when the font stylesheet changes", () => {
    const before = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    const after = createAppShell({
      bundle: bundleWith(),
      fonts: fontsWith({ stylesheet: "@font-face{font-display:swap}" }),
    });
    expect(after.build.buildId).not.toBe(before.build.buildId);
  });

  test("precaches the startup files and the offline fonts as immutable files", () => {
    const shell = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    expect(shell.build.immutableUrls).toEqual([
      "/chunk-main.js",
      "/chunk-style.css",
      "/fonts/barlow-latin-400-normal.woff2",
    ]);
  });

  test("leaves the lazy code out of the precache", () => {
    const shell = createAppShell({ bundle: bundleWith(), fonts: fontsWith() });
    expect(shell.build.immutableUrls).not.toContain("/chunk-nsfw.js");
  });

  test("rejects a page without a head end tag", () => {
    const bundle = bundleWith({
      indexHtml: new TextEncoder().encode("<html><body></body></html>"),
    });
    expect(() => createAppShell({ bundle, fonts: fontsWith() })).toThrow("</head>");
  });
});

describe("createSelfHostedFonts", () => {
  test("caches only the latin and latin-ext woff2 files for offline use", async () => {
    const fonts = await createSelfHostedFonts();
    const unexpected = fonts.offlineUrls.filter(
      (url) => !/^\/fonts\/[a-z-]+-latin(-ext)?-\d+-normal\.woff2$/.test(url),
    );
    expect(unexpected).toEqual([]);
  });

  test("caches the latin-ext subset that Lithuanian text needs", async () => {
    const fonts = await createSelfHostedFonts();
    expect(fonts.offlineUrls).toContain("/fonts/barlow-latin-ext-400-normal.woff2");
  });
});
