import { resolve } from "node:path";
import { BASE_SECURITY_HEADERS } from "./http";

const ICONS_DIR = resolve(import.meta.dir, "../client/icons");
/** The URLs are fixed (browsers and link preview bots ask for `/favicon.ico`), so no immutable cache. */
const ICON_CACHE = "public, max-age=604800";

const SITE_ICONS: Readonly<Record<string, string>> = {
  "favicon.ico": "image/x-icon",
  "favicon.svg": "image/svg+xml",
  "apple-touch-icon.png": "image/png",
  "icon-512.png": "image/png",
};

/** Serves the site icons at the root, where browsers and link preview bots look for them. */
export async function createSiteIconRoutes(): Promise<Record<string, Response>> {
  const entries = await Promise.all(
    Object.entries(SITE_ICONS).map(async ([fileName, contentType]) => {
      const bytes = await Bun.file(resolve(ICONS_DIR, fileName)).bytes();
      const response = new Response(bytes, {
        headers: {
          ...BASE_SECURITY_HEADERS,
          "Content-Type": contentType,
          "Cache-Control": ICON_CACHE,
        },
      });
      return [`/${fileName}`, response] as const;
    }),
  );
  return Object.fromEntries(entries);
}
