import { type AppShellBuild, WEB_MANIFEST_URL, buildIdMetaTag } from "../shared/app-shell";
import type { ClientBundle } from "./client-bundle";
import { FONT_STYLESHEET_URL, type SelfHostedFonts } from "./fonts";
import { WEB_MANIFEST_ICON_URLS, WEB_MANIFEST_JSON } from "./web-manifest";

const BUILD_ID_LENGTH = 16;
const HEAD_END = "</head>";

interface AppShell {
  build: AppShellBuild;
  /** The page with the build id and the manifest link in its head. */
  indexHtml: string;
}

interface AppShellSources {
  bundle: ClientBundle;
  fonts: SelfHostedFonts;
}

/** Same files give the same id, so a deploy without client changes does not update browsers. */
function computeBuildId({ bundle, fonts }: AppShellSources): string {
  return new Bun.CryptoHasher("sha256")
    .update(bundle.contentHash)
    .update(fonts.stylesheet)
    .update(WEB_MANIFEST_JSON)
    .digest("hex")
    .slice(0, BUILD_ID_LENGTH);
}

function injectIntoHead(html: string, tags: string): string {
  if (!html.includes(HEAD_END)) throw new Error("index.html has no </head>");
  return html.replace(HEAD_END, `${tags}${HEAD_END}`);
}

/** Describes what the Service Worker caches for this build, so the site opens offline. */
export function createAppShell(sources: AppShellSources): AppShell {
  const { bundle, fonts } = sources;
  const buildId = computeBuildId(sources);
  const headTags = `${buildIdMetaTag(buildId)}<link rel="manifest" href="${WEB_MANIFEST_URL}">`;
  return {
    build: {
      buildId,
      shellUrls: [FONT_STYLESHEET_URL, WEB_MANIFEST_URL, ...WEB_MANIFEST_ICON_URLS],
      immutableUrls: [...bundle.startupPaths, ...fonts.offlineUrls],
      lazyUrls: bundle.lazyPaths,
    },
    indexHtml: injectIntoHead(new TextDecoder().decode(bundle.indexHtml), headTags),
  };
}
