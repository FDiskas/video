import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import indexHtml from "../client/index.html";
import type { AppShellBuild } from "../shared/app-shell";
import { createApiRoutes } from "./api-routes";
import { createAppShell } from "./app-shell";
import { buildClientBundle } from "./client-bundle";
import { clientIpKey, resolveClientIp } from "./client-ip";
import { loadServerConfig } from "./config";
import { createCrawlerRoutes } from "./crawler-routes";
import { VideoDatabase } from "./db";
import { createSelfHostedFonts } from "./fonts";
import { BASE_SECURITY_HEADERS, documentHeaders, errorResponse, textResponse } from "./http";
import { warnAboutStaticTurnCredentials } from "./ice-config";
import { formatServerListenLines } from "./network";
import { createNsfwModelRoutes } from "./nsfw-model";
import { PreviewImageFiles } from "./preview-image-files";
import { ConnectionCounter } from "./rate-limit";
import { createSiteIconRoutes } from "./site-icons";
import { SwarmTracker, type WsConnectionData, createConnectionData } from "./tracker";
import { VideoExpiry } from "./video-expiry";
import { createWatchPageHandler } from "./watch-page";
import { createWebManifestRoutes } from "./web-manifest";

const ONE_HOUR_MS = 60 * 60 * 1000;
const SEEDER_RECORD_INTERVAL_MS = 5 * 60 * 1000;
/** The first sweep runs one interval after start, so seeders have time to reconnect. */
const EXPIRY_SWEEP_INTERVAL_MS = ONE_HOUR_MS;
const RATE_LIMIT_PRUNE_INTERVAL_MS = 10 * 60 * 1000;
const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const WS_IDLE_TIMEOUT_SECONDS = 120;
const MAX_WS_CONNECTIONS_PER_CLIENT = 20;
const SPA_PATHS = ["/", "/v/*", "/privacy"] as const;
const ADMIN_PATH = "/admin";

const config = loadServerConfig();
const db = new VideoDatabase(config.dbPath);
const tracker = new SwarmTracker({ lookupVideo: (videoId) => db.getAccess(videoId) });
const previewImages = new PreviewImageFiles(config.spritesDir, config.spritesQuotaBytes);
const expiry = new VideoExpiry({ db, tracker, previewImages });
const wsConnections = new ConnectionCounter(MAX_WS_CONNECTIONS_PER_CLIENT);
warnAboutStaticTurnCredentials(config.turn);

function clientKeyOf(req: Request): string {
  const socketIp = server.requestIP(req)?.address ?? "unknown";
  const forwardedFor = req.headers.get("x-forwarded-for");
  return clientIpKey(
    resolveClientIp({ socketIp, forwardedFor, trustedHops: config.trustProxyHops }),
  );
}

/** Browsers always send `Origin` on WebSocket upgrades; other sites may not use the tracker. */
function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin || config.allowedOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

const api = createApiRoutes({ config, db, tracker, previewImages, clientKeyOf });

async function sweepExpiredVideos(): Promise<void> {
  try {
    const expiredIds = await expiry.sweep();
    if (expiredIds.length > 0) console.info(`[expiry] deleted ${expiredIds.length} videos`);
  } catch (err) {
    console.error("[expiry] sweep failed", err);
  }
}

/** `bun --hot` runs this module again on each change: stop the timers of the previous run. */
const hotState = globalThis as typeof globalThis & {
  videoServerTimers?: ReturnType<typeof setInterval>[];
};
for (const timer of hotState.videoServerTimers ?? []) clearInterval(timer);
hotState.videoServerTimers = [
  setInterval(() => expiry.recordSeeders(), SEEDER_RECORD_INTERVAL_MS),
  setInterval(() => void sweepExpiredVideos(), EXPIRY_SWEEP_INTERVAL_MS),
  setInterval(() => api.pruneRateLimits(), RATE_LIMIT_PRUNE_INTERVAL_MS),
];

/**
 * Every deploy that changes the client changes the build in the worker code, so browsers see
 * a new `/sw.js` and update it. Dev passes no build: the worker then caches nothing.
 */
async function buildServiceWorker(appShellBuild: AppShellBuild | null): Promise<string> {
  const result = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../sw/stream-sw.ts")],
    target: "browser",
    minify: !config.isDev,
    define: { APP_SHELL_BUILD: JSON.stringify(appShellBuild) },
  });
  if (!result.success) {
    console.error("Failed to build service worker:", result.logs);
    throw new Error("Service worker build failed");
  }
  return await result.outputs[0].text();
}

const fonts = await createSelfHostedFonts();

/**
 * Production serves a bundle built here, so every page gets the CSP and security headers,
 * and `/v/:id` gets the link preview of its video. Dev serves Bun's HTML import (no preview,
 * no offline shell).
 */
async function buildPageRoutes() {
  if (config.isDev) {
    return {
      appShellBuild: null,
      routes: Object.fromEntries([...SPA_PATHS, ADMIN_PATH].map((path) => [path, indexHtml])),
    };
  }
  const bundle = await buildClientBundle(resolve(import.meta.dir, "../client/index.html"));
  const appShell = createAppShell({ bundle, fonts });
  const serveIndex = () => new Response(appShell.indexHtml, { headers: documentHeaders() });
  const serveAdminPage = () =>
    new Response(appShell.indexHtml, {
      headers: { ...documentHeaders(), "X-Robots-Tag": "noindex, nofollow" },
    });
  const serveWatchPage = createWatchPageHandler({
    indexHtml: appShell.indexHtml,
    db,
    previewImages,
    publicUrl: config.publicUrl,
  });
  return {
    appShellBuild: appShell.build,
    routes: {
      ...bundle.assets,
      ...Object.fromEntries(SPA_PATHS.map((path) => [path, serveIndex])),
      "/v/:id": serveWatchPage,
      [ADMIN_PATH]: serveAdminPage,
    },
  };
}

const pages = await buildPageRoutes();
let cachedSwCode = await buildServiceWorker(pages.appShellBuild);

const server: Bun.Server<WsConnectionData> = Bun.serve<WsConnectionData>({
  hostname: config.host,
  port: config.port,
  maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
  development: config.isDev ? { hmr: true, console: true } : false,
  routes: {
    ...pages.routes,

    "/sw.js": async () => {
      if (config.isDev) cachedSwCode = await buildServiceWorker(null);
      return new Response(cachedSwCode, {
        headers: {
          ...BASE_SECURITY_HEADERS,
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Service-Worker-Allowed": "/",
        },
      });
    },

    ...fonts.routes,
    ...(await createSiteIconRoutes()),
    ...createWebManifestRoutes(),
    ...createCrawlerRoutes({ db, publicUrl: config.publicUrl }),
    ...createNsfwModelRoutes(),
    ...api.routes,
  },

  fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname !== "/ws") return textResponse("Not found", 404);

    if (!isAllowedOrigin(req)) return textResponse("Origin not allowed", 403);
    const ipKey = clientKeyOf(req);
    if (!wsConnections.tryOpen(ipKey)) return textResponse("Too many connections", 429);

    const upgraded = srv.upgrade(req, {
      data: createConnectionData(randomBytes(6).toString("hex"), ipKey),
    });
    if (upgraded) return undefined;
    wsConnections.close(ipKey);
    return textResponse("WebSocket upgrade failed", 400);
  },

  error(err) {
    console.error("[http] unhandled error", err);
    return errorResponse(500, "Internal server error");
  },

  websocket: {
    maxPayloadLength: MAX_WS_PAYLOAD_BYTES,
    idleTimeout: WS_IDLE_TIMEOUT_SECONDS,
    message(ws, message) {
      tracker.handleMessage(ws, message);
    },
    close(ws) {
      wsConnections.close(ws.data.ipKey);
      tracker.handleDisconnect(ws);
    },
  },
});

const listenLines = formatServerListenLines(
  server.hostname ?? config.host,
  server.port ?? config.port,
);
console.log(
  `Server listening (${config.isDev ? "development" : "production"}):\n${listenLines.join("\n")}`,
);
