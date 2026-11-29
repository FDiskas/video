import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import indexHtml from "../client/index.html";
import type { IceConfigResponse, PublicOrUnlistedVideo } from "../shared/types";
import { VideoDatabase } from "./db";
import { formatServerListenLines } from "./network";
import { SlidingWindowRateLimiter, validateCreateVideoPayload } from "./rate-limit";
import { SwarmTracker, type WsConnectionData } from "./tracker";

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_DB_PATH = "./data/video.sqlite";
const MAX_UPLOADS_PER_HOUR = 30;
const ONE_HOUR_MS = 60 * 60 * 1000;

const PORT = Number(process.env.PORT ?? DEFAULT_PORT);
const HOST = process.env.HOST?.trim() || DEFAULT_HOST;
const DB_PATH = process.env.DB_PATH ?? DEFAULT_DB_PATH;
const IS_DEV = process.env.NODE_ENV !== "production";

const db = new VideoDatabase(DB_PATH);
const tracker = new SwarmTracker();
const createVideoLimiter = new SlidingWindowRateLimiter(MAX_UPLOADS_PER_HOUR, ONE_HOUR_MS);

async function buildServiceWorker(): Promise<string> {
  const swEntry = resolve(import.meta.dir, "../sw/stream-sw.ts");
  const result = await Bun.build({
    entrypoints: [swEntry],
    target: "browser",
    minify: !IS_DEV,
  });

  if (!result.success) {
    console.error("Failed to build service worker:", result.logs);
    throw new Error("Service worker build failed");
  }

  return await result.outputs[0].text();
}

let cachedSwCode = await buildServiceWorker();

function generateVideoId(): string {
  return randomBytes(8).toString("base64url");
}

function getIceServers(): IceConfigResponse {
  const iceServers: RTCIceServer[] = [
    {
      urls: [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
        "stun:stun.cloudflare.com:3478",
      ],
    },
  ];

  const turnUrlsRaw = process.env.TURN_URLS?.trim();
  if (turnUrlsRaw) {
    const urls = turnUrlsRaw
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      iceServers.push({
        urls,
        username: process.env.TURN_USERNAME || undefined,
        credential: process.env.TURN_CREDENTIAL || undefined,
      });
    }
  }

  return { iceServers };
}

function getClientIp(req: Request, server: Bun.Server<WsConnectionData>): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return server.requestIP(req)?.address ?? "unknown";
}

function withLiveStats<T extends { id: string; seederCount: number; peerCount: number }>(
  video: T,
): T {
  const stats = tracker.getRoomStats(video.id);
  return {
    ...video,
    seederCount: stats.seeders,
    peerCount: stats.peers,
  };
}

const server = Bun.serve<WsConnectionData>({
  hostname: HOST,
  port: PORT,
  development: IS_DEV
    ? {
        hmr: true,
        console: true,
      }
    : false,
  routes: {
    "/": indexHtml,
    "/v/*": indexHtml,

    "/sw.js": async () => {
      if (IS_DEV) {
        cachedSwCode = await buildServiceWorker();
      }
      return new Response(cachedSwCode, {
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Service-Worker-Allowed": "/",
        },
      });
    },

    "/api/ice-config": {
      GET: () => Response.json(getIceServers()),
    },

    "/api/videos": {
      GET: () => {
        const list = db.listPublicVideos(120).map(withLiveStats);
        return Response.json({ videos: list });
      },
      POST: async (req: Request) => {
        const ip = getClientIp(req, server);
        if (!createVideoLimiter.allow(ip)) {
          return Response.json(
            { error: "Too many uploads from this IP. Please try again later." },
            { status: 429 },
          );
        }

        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return Response.json({ error: "Invalid JSON body" }, { status: 400 });
        }

        const validation = validateCreateVideoPayload(body);
        if (!validation.ok) {
          return Response.json({ error: validation.error }, { status: 400 });
        }

        const id = generateVideoId();
        const created = withLiveStats(db.createVideo(id, validation.payload));

        if (created.visibility === "public") {
          tracker.broadcastPublicVideoCreated(created as PublicOrUnlistedVideo);
        }

        return Response.json({ video: created }, { status: 201 });
      },
    },

    "/api/videos/:id": {
      GET: (req: Request & { params: { id: string } }) => {
        const video = db.getById(req.params.id);
        if (!video) {
          return Response.json({ error: "Video not found" }, { status: 404 });
        }
        return Response.json({ video: withLiveStats(video) });
      },
      DELETE: async (req: Request & { params: { id: string } }) => {
        const ownerToken = req.headers.get("x-owner-token")?.trim();
        if (!ownerToken) {
          return Response.json({ error: "Missing owner token" }, { status: 401 });
        }
        const hasher = new Bun.CryptoHasher("sha256");
        hasher.update(ownerToken);
        const ownerTokenHash = hasher.digest("hex");
        const deleted = db.deleteByOwner(req.params.id, ownerTokenHash);
        if (!deleted) {
          return Response.json({ error: "Video not found or unauthorized" }, { status: 403 });
        }
        tracker.broadcastVideoDeleted(req.params.id);
        return Response.json({ ok: true });
      },
    },
  },

  fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const upgraded = srv.upgrade(req, {
        data: {
          id: randomBytes(6).toString("hex"),
          gallerySubscribed: false,
          rooms: new Map(),
        },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    return new Response("Not found", { status: 404 });
  },

  websocket: {
    maxPayloadLength: 64 * 1024,
    idleTimeout: 120,
    message(ws, message) {
      tracker.handleMessage(ws, message);
    },
    close(ws) {
      tracker.handleDisconnect(ws);
    },
  },
});

const listenLines = formatServerListenLines(server.hostname ?? HOST, server.port ?? PORT);
console.log(`Server listening:\n${listenLines.join("\n")}`);
