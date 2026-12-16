/**
 * The offline app shell: what the server tells the Service Worker to cache for one build,
 * and the cache names that the worker and the page share.
 */

export interface AppShellBuild {
  /** Changes when any cached file changes; the page carries it in a meta tag. */
  buildId: string;
  /** Fixed URLs: fetched again on every install, because their content can change. */
  shellUrls: string[];
  /** Content-hashed URLs: an older cache can supply them without a download. */
  immutableUrls: string[];
  /** Content-hashed code that loads only on demand (the NSFW check); cached on first use. */
  lazyUrls: string[];
}

export const APP_SHELL_URL = "/";
export const WEB_MANIFEST_URL = "/manifest.webmanifest";
export const BUILD_ID_META_NAME = "app-build";

export const SHELL_CACHE_PREFIX = "video-shell-";
/** Gallery list, site info and video records. */
export const DATA_CACHE = "video-data-v1";
/** Thumbnails, posters and piece hashes. */
export const MEDIA_CACHE = "video-media-v1";

const WATCH_PATH = /^\/v\/[^/]+$/;

/** Pages that the single-page app renders; the worker answers them with the cached shell. */
export function isAppShellPath(pathname: string): boolean {
  return pathname === APP_SHELL_URL || pathname === "/privacy" || WATCH_PATH.test(pathname);
}

/** The tag the server puts into the page, and the worker looks for in the page it caches. */
export function buildIdMetaTag(buildId: string): string {
  return `<meta name="${BUILD_ID_META_NAME}" content="${buildId}">`;
}

export function videoRecordUrl(videoId: string): string {
  return `/api/videos/${encodeURIComponent(videoId)}`;
}

/** Every cached URL that belongs to one video. */
export function offlineVideoUrls(videoId: string): string[] {
  const recordUrl = videoRecordUrl(videoId);
  return [
    recordUrl,
    `${recordUrl}/piece-hashes`,
    `${recordUrl}/sprite.webp`,
    `${recordUrl}/poster.jpg`,
  ];
}
