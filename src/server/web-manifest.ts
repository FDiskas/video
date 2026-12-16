import { APP_SHELL_URL, WEB_MANIFEST_URL } from "../shared/app-shell";
import { BASE_SECURITY_HEADERS } from "./http";

const THEME_COLOR = "#08090d";

/** Root icon routes from `site-icons.ts`; the worker caches them for the installed app. */
export const WEB_MANIFEST_ICON_URLS = ["/icon-512.png", "/favicon.svg"] as const;

const WEB_MANIFEST = {
  id: APP_SHELL_URL,
  name: "video — P2P Video Sharing",
  short_name: "video",
  description:
    "Serverless P2P video sharing without accounts. Stream massive video files directly browser-to-browser.",
  lang: "lt",
  start_url: APP_SHELL_URL,
  scope: APP_SHELL_URL,
  display: "standalone",
  background_color: THEME_COLOR,
  theme_color: THEME_COLOR,
  icons: [
    { src: WEB_MANIFEST_ICON_URLS[0], sizes: "512x512", type: "image/png", purpose: "any" },
    { src: WEB_MANIFEST_ICON_URLS[1], sizes: "any", type: "image/svg+xml", purpose: "any" },
  ],
};

export const WEB_MANIFEST_JSON = JSON.stringify(WEB_MANIFEST);

/** The manifest makes the site installable as an app (PWA). */
export function createWebManifestRoutes(): Record<string, Response> {
  return {
    [WEB_MANIFEST_URL]: new Response(WEB_MANIFEST_JSON, {
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    }),
  };
}
