/// <reference lib="webworker" />

import { removeVideoFromOfflineCache } from "../client/lib/offline-cache";
import { getSeedRecord } from "../client/lib/seed-store";
import {
  APP_SHELL_URL,
  type AppShellBuild,
  DATA_CACHE,
  MEDIA_CACHE,
  SHELL_CACHE_PREFIX,
  buildIdMetaTag,
  isAppShellPath,
} from "../shared/app-shell";

/** Set by the server when it builds the worker (`buildServiceWorker`); null in dev. */
declare const APP_SHELL_BUILD: AppShellBuild | null;

const sw = globalThis as unknown as ServiceWorkerGlobalScope;
const build = APP_SHELL_BUILD;
const shellCacheName = build ? `${SHELL_CACHE_PREFIX}${build.buildId}` : null;
const shellAssetUrls = new Set(build ? [...build.shellUrls, ...build.immutableUrls] : []);
const lazyAssetUrls = new Set(build?.lazyUrls ?? []);

/** After this wait a cached answer is shown; the network answer still refreshes the cache. */
const NETWORK_WAIT_MS = 4000;
const MAX_DATA_ENTRIES = 300;
const MAX_MEDIA_ENTRIES = 600;
const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;

const VIDEO_RECORD_PATH = /^\/api\/videos\/([^/]+)$/;
const VIDEO_MEDIA_PATH = /^\/api\/videos\/[^/]+\/(piece-hashes|sprite\.webp|poster\.jpg)$/;
const CACHED_DATA_PATHS = new Set(["/api/videos", "/api/site-info"]);

export const workerBuildId = build?.buildId ?? null;

async function precacheShellPage(cache: Cache, buildId: string): Promise<void> {
  const response = await fetch(APP_SHELL_URL, { cache: "reload" });
  const html = await response.clone().text();
  // A deploy during the install serves a page of another build: its files would not match.
  if (!response.ok || !html.includes(buildIdMetaTag(buildId))) {
    throw new Error("The server sent a page of another build");
  }
  await cache.put(APP_SHELL_URL, response);
}

async function precacheUrl(cache: Cache, url: string, reuseCachedCopy: boolean): Promise<void> {
  const cachedCopy = reuseCachedCopy ? await caches.match(url) : undefined;
  const response = cachedCopy ?? (await fetch(url, { cache: "reload" }));
  if (!response.ok) throw new Error(`Precache of ${url} failed: ${response.status}`);
  await cache.put(url, response);
}

/**
 * Caches every file the site needs to open offline. A failed install keeps no partial shell:
 * pages then load from the network, and video streaming works as before.
 */
export async function installAppShell(): Promise<void> {
  if (!build || !shellCacheName) return;
  try {
    const cache = await caches.open(shellCacheName);
    await precacheShellPage(cache, build.buildId);
    await Promise.all([
      ...build.shellUrls.map((url) => precacheUrl(cache, url, false)),
      ...build.immutableUrls.map((url) => precacheUrl(cache, url, true)),
    ]);
  } catch (err) {
    console.warn("[sw] offline shell not cached:", err);
    await caches.delete(shellCacheName);
  }
}

/** Deletes the shells of older builds; the data and media caches stay. */
export async function removeOldAppShells(): Promise<void> {
  const names = await caches.keys();
  const oldShells = names.filter(
    (name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== shellCacheName,
  );
  await Promise.all(oldShells.map((name) => caches.delete(name)));
}

/** Keeps the newest entries; `cache.put` moves a replaced entry to the end. */
async function trimCache(cache: Cache, maxEntries: number): Promise<void> {
  const keys = await cache.keys();
  const excess = keys.slice(0, Math.max(0, keys.length - maxEntries));
  await Promise.all(excess.map((key) => cache.delete(key)));
}

function waitFor<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Network is slow")), timeoutMs);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

type StoreAnswer = (cache: Cache, key: string, response: Response) => Promise<void>;

async function storeIfOk(cache: Cache, key: string, response: Response): Promise<void> {
  if (!response.ok) return;
  await cache.put(key, response);
  await trimCache(cache, MAX_DATA_ENTRIES);
}

/** Fresh data when the network answers; the last saved answer when it does not. */
async function networkFirst(
  event: FetchEvent,
  key: string,
  storeAnswer: StoreAnswer,
): Promise<Response> {
  const cache = await caches.open(DATA_CACHE);
  const network = fetch(event.request).then(async (response) => {
    await storeAnswer(cache, key, response.clone()).catch(() => {});
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  try {
    return await waitFor(network, NETWORK_WAIT_MS);
  } catch {
    return (await cache.match(key)) ?? network;
  }
}

async function isSavedInThisBrowser(videoId: string): Promise<boolean> {
  return Boolean(await getSeedRecord(videoId).catch(() => null));
}

/**
 * The server marks unlisted and encrypted records "no-store", so they are kept only for videos
 * saved in this browser ("My Seeds"), which must play offline. Public records are kept always.
 */
function storeVideoRecord(videoId: string): StoreAnswer {
  return async (cache, key, response) => {
    if (response.status === HTTP_NOT_FOUND || response.status === HTTP_GONE) {
      await removeVideoFromOfflineCache(videoId);
      return;
    }
    if (!response.ok) return;
    const { video } = (await response.clone().json()) as { video?: { visibility?: string } };
    if (video?.visibility === "public" || (await isSavedInThisBrowser(videoId))) {
      await storeIfOk(cache, key, response);
    }
  };
}

/** For files that never change at their URL. */
async function cacheFirst(
  request: Request,
  key: string,
  cacheName: string,
  maxEntries?: number,
): Promise<Response> {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(key);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(key, response.clone());
    if (maxEntries) await trimCache(cache, maxEntries);
  }
  return response;
}

async function serveAppShell(request: Request, cacheName: string): Promise<Response> {
  const cached = await caches.open(cacheName).then((cache) => cache.match(APP_SHELL_URL));
  return cached ?? fetch(request);
}

function offlineAnswer(event: FetchEvent, url: URL): Promise<Response> | null {
  if (!shellCacheName) return null;
  const { request } = event;
  const path = url.pathname;
  if (request.mode === "navigate") {
    return isAppShellPath(path) ? serveAppShell(request, shellCacheName) : null;
  }

  if (shellAssetUrls.has(path) || lazyAssetUrls.has(path) || path.startsWith("/fonts/")) {
    return cacheFirst(request, path, shellCacheName);
  }
  if (CACHED_DATA_PATHS.has(path)) return networkFirst(event, path, storeIfOk);
  const recordMatch = VIDEO_RECORD_PATH.exec(path);
  if (recordMatch) {
    return networkFirst(event, path, storeVideoRecord(decodeURIComponent(recordMatch[1])));
  }
  if (VIDEO_MEDIA_PATH.test(path)) return cacheFirst(request, path, MEDIA_CACHE, MAX_MEDIA_ENTRIES);
  return null;
}

/**
 * Offline-first: the shell and the hashed files come from the cache, data from the network
 * with the cache as fallback. Other requests (WebSocket, uploads, admin) go to the network.
 */
export function respondFromOfflineCache(event: FetchEvent): void {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== sw.location.origin) return;
  const answer = offlineAnswer(event, url);
  if (answer) event.respondWith(answer);
}
