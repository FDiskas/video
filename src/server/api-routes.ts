import { randomBytes, timingSafeEqual } from "node:crypto";
import { isSafeId } from "../shared/ids";
import {
  type AdminReport,
  type AdminReportsResponse,
  type AdminStats,
  type GoneVideoResponse,
  MAX_REMOVAL_MESSAGE_LENGTH,
  type ModerationDecision,
  type ModerationTemplatesResponse,
  type PublicOrUnlistedVideo,
  REPORT_REASONS,
  type ReportReason,
  type SiteInfoResponse,
  type VideoVisibility,
  compareBySeedersThenNewest,
} from "../shared/types";
import { sanitizeLine, sanitizeText } from "../shared/video-validation";
import type { ServerConfig } from "./config";
import type { VideoDatabase } from "./db";
import { BASE_SECURITY_HEADERS, binaryResponse, errorResponse, jsonResponse } from "./http";
import { buildIceConfig } from "./ice-config";
import {
  PREVIEW_IMAGE_FORMATS,
  type PreviewImageFiles,
  type PreviewImageKind,
  PreviewImageQuotaExceededError,
} from "./preview-image-files";
import { SlidingWindowRateLimiter } from "./rate-limit";
import type { SwarmTracker } from "./tracker";
import { type NewVideo, validateCreateVideoPayload } from "./video-payload";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const GALLERY_SIZE = 120;
/** The gallery picks the most seeded videos from this many of the newest ones. */
const GALLERY_CANDIDATES = 1000;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const NO_STORE = "no-store";
const MAX_REPORT_DETAILS_LENGTH = 1000;
const MAX_REPORT_CONTACT_LENGTH = 200;
const ADMIN_REPORT_LIMIT = 500;

type IdRequest = Request & { params: { id: string } };
type ReasonRequest = Request & { params: { reason: string } };

export interface ApiDeps {
  config: ServerConfig;
  db: VideoDatabase;
  tracker: SwarmTracker;
  previewImages: PreviewImageFiles;
  /** Returns the client address group of a request (see `clientIpKey`). */
  clientKeyOf: (req: Request) => string;
}

function sha256Hex(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function secretsMatch(given: string, expected: string): boolean {
  const a = new Bun.CryptoHasher("sha256").update(given).digest();
  const b = new Bun.CryptoHasher("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function ownerTokenHashOf(req: Request): string | null {
  const token = req.headers.get("x-owner-token")?.trim();
  return token ? sha256Hex(token) : null;
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && (REPORT_REASONS as readonly string[]).includes(value);
}

function tooManyRequests(): Response {
  return errorResponse(429, "Too many requests. Please try again later.");
}

/** Null when the value is not a string or has no text after cleaning. */
function cleanRemovalMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return sanitizeText(value, MAX_REMOVAL_MESSAGE_LENGTH).trim() || null;
}

async function readRemovalMessage(req: Request): Promise<string | null> {
  const body = (await readJson(req)) as Record<string, unknown> | undefined;
  return cleanRemovalMessage(body?.message);
}

async function readModerationDecision(req: Request): Promise<ModerationDecision | null> {
  const body = (await readJson(req)) as Record<string, unknown> | undefined;
  const message = cleanRemovalMessage(body?.message);
  if (!body || !isReportReason(body.reason) || !message) return null;
  return { reason: body.reason, message };
}

function goneResponse(body: GoneVideoResponse): Response {
  return jsonResponse(body, { status: 410, headers: { "Cache-Control": NO_STORE } });
}

export function createApiRoutes({ config, db, tracker, previewImages, clientKeyOf }: ApiDeps) {
  const uploadsPerClient = new SlidingWindowRateLimiter(30, HOUR_MS);
  const uploadsGlobal = new SlidingWindowRateLimiter(500, HOUR_MS);
  const iceRequests = new SlidingWindowRateLimiter(120, HOUR_MS / 6);
  const ownerActions = new SlidingWindowRateLimiter(300, HOUR_MS);
  const reports = new SlidingWindowRateLimiter(10, HOUR_MS);
  const allLimiters = [uploadsPerClient, uploadsGlobal, iceRequests, ownerActions, reports];

  function withLiveStats<T extends { id: string; seederCount: number; peerCount: number }>(
    video: T,
  ): T {
    const stats = tracker.getRoomStats(video.id);
    return { ...video, seederCount: stats.seeders, peerCount: stats.peers };
  }

  function isAdmin(req: Request): boolean {
    const header = req.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
    return Boolean(config.adminToken && token && secretsMatch(token, config.adminToken));
  }

  /** Encrypted videos keep their images inside the encrypted metadata, never as files. */
  async function savePreviewImages(videoId: string, video: NewVideo): Promise<void> {
    if (video.visibility === "encrypted") return;
    if (video.sprite) await previewImages.save(videoId, "sprite", video.sprite.imageUrl);
    if (video.poster) await previewImages.save(videoId, "poster", video.poster);
  }

  /** A removed or expired id keeps its tombstone, so a new video never gets it. */
  function newVideoId(): string {
    let id: string;
    do {
      id = randomBytes(8).toString("base64url");
    } while (db.getAccess(id) || db.getRemoval(id) || db.isExpired(id));
    return id;
  }

  async function createVideo(req: Request): Promise<Response> {
    const clientKey = clientKeyOf(req);
    if (!uploadsPerClient.allow(clientKey) || !uploadsGlobal.allow("global")) {
      return tooManyRequests();
    }

    const validation = validateCreateVideoPayload(await readJson(req));
    if (!validation.ok) return errorResponse(400, validation.error);

    const id = newVideoId();
    const { payload } = validation;
    try {
      await savePreviewImages(id, payload);
    } catch (err) {
      if (err instanceof PreviewImageQuotaExceededError) return errorResponse(507, err.message);
      throw err;
    }
    const created = withLiveStats(db.createVideo(id, payload));
    if (created.visibility === "public") {
      tracker.broadcastPublicVideoCreated(created as PublicOrUnlistedVideo);
    }
    return jsonResponse({ video: created }, { status: 201 });
  }

  function getVideo(req: IdRequest): Response {
    const video = db.getById(req.params.id);
    if (video) {
      const cache = video.visibility === "public" ? "no-cache" : NO_STORE;
      return jsonResponse({ video: withLiveStats(video) }, { headers: { "Cache-Control": cache } });
    }
    const removal = db.getRemoval(req.params.id);
    if (removal) return goneResponse({ error: "Video was removed by the administrator", removal });
    if (db.isExpired(req.params.id)) {
      return goneResponse({ error: "Video was removed because nobody seeded it" });
    }
    return errorResponse(404, "Video not found");
  }

  /** Rate-limits an owner action and reads the token hash; returns an error response on failure. */
  function readOwnerTokenHash(req: Request): string | Response {
    if (!ownerActions.allow(clientKeyOf(req))) return tooManyRequests();
    return ownerTokenHashOf(req) ?? errorResponse(401, "Missing owner token");
  }

  function unauthorizedOwner(): Response {
    return errorResponse(403, "Video not found or unauthorized");
  }

  async function deleteOwnVideo(req: IdRequest): Promise<Response> {
    const ownerTokenHash = readOwnerTokenHash(req);
    if (ownerTokenHash instanceof Response) return ownerTokenHash;

    const access = db.getAccess(req.params.id);
    if (!access || !db.deleteByOwner(req.params.id, ownerTokenHash)) return unauthorizedOwner();
    return finishDeletion(req.params.id, access.visibility);
  }

  /** Cleans up after a video row is gone: preview images, swarm room, gallery clients. */
  async function finishDeletion(videoId: string, visibility: VideoVisibility): Promise<Response> {
    await previewImages.remove(videoId);
    tracker.broadcastVideoDeleted(videoId, visibility);
    return jsonResponse({ ok: true });
  }

  function pingOwner(req: IdRequest): Response {
    const ownerTokenHash = readOwnerTokenHash(req);
    if (ownerTokenHash instanceof Response) return ownerTokenHash;
    if (!db.touchOwner(req.params.id, ownerTokenHash, Date.now())) return unauthorizedOwner();
    return jsonResponse({ ok: true });
  }

  async function reportVideo(req: IdRequest): Promise<Response> {
    if (!reports.allow(clientKeyOf(req))) return tooManyRequests();
    if (!db.getAccess(req.params.id)) return errorResponse(404, "Video not found");

    const body = (await readJson(req)) as Record<string, unknown> | undefined;
    if (!body || !isReportReason(body.reason)) return errorResponse(400, "Invalid report reason");
    if (body.goodFaith !== true) return errorResponse(400, "Good faith confirmation is required");
    const { details, contact } = body;
    if (details !== undefined && typeof details !== "string")
      return errorResponse(400, "Invalid details");
    if (contact !== undefined && typeof contact !== "string")
      return errorResponse(400, "Invalid contact");

    db.addReport({
      videoId: req.params.id,
      reason: body.reason,
      details: sanitizeText(details ?? "", MAX_REPORT_DETAILS_LENGTH),
      contact: sanitizeLine(contact ?? "", MAX_REPORT_CONTACT_LENGTH),
      createdAt: Date.now(),
    });
    return jsonResponse({ ok: true }, { status: 201 });
  }

  /** Admin routes answer 404 without a valid token, so they look like they do not exist. */
  function adminOnly<R extends Request>(handler: (req: R) => Response | Promise<Response>) {
    return (req: R) => (isAdmin(req) ? handler(req) : errorResponse(404, "Not found"));
  }

  function listReportsForAdmin(): Response {
    const reports: AdminReport[] = db.listReports(ADMIN_REPORT_LIMIT).map((report) => ({
      ...report,
      seederCount: tracker.getRoomStats(report.videoId).seeders,
    }));
    return jsonResponse({ reports } satisfies AdminReportsResponse, {
      headers: { "Cache-Control": NO_STORE },
    });
  }

  function getAdminStats(): Response {
    const stats: AdminStats = {
      ...db.getStats(Date.now() - DAY_MS),
      swarm: tracker.getTotals(),
    };
    return jsonResponse(stats, { headers: { "Cache-Control": NO_STORE } });
  }

  /** Removes the video, keeps its reports and shows the decision to everybody who opens its link. */
  async function adminRemoveVideo(req: IdRequest): Promise<Response> {
    const decision = await readModerationDecision(req);
    if (!decision) return errorResponse(400, "A reason and a message are required");
    const visibility = db.removeAsModerator(req.params.id, decision, Date.now());
    if (!visibility) return errorResponse(404, "Video not found");
    return finishDeletion(req.params.id, visibility);
  }

  function adminDismissReports(req: IdRequest): Response {
    if (db.deleteReports(req.params.id) === 0) return errorResponse(404, "No reports");
    return jsonResponse({ ok: true });
  }

  function getModerationTemplates(): Response {
    const body: ModerationTemplatesResponse = { templates: db.getModerationTemplates() };
    return jsonResponse(body, { headers: { "Cache-Control": NO_STORE } });
  }

  async function saveModerationTemplate(req: ReasonRequest): Promise<Response> {
    const { reason } = req.params;
    if (!isReportReason(reason)) return errorResponse(400, "Invalid report reason");
    const message = await readRemovalMessage(req);
    if (!message) return errorResponse(400, "A message is required");
    db.saveModerationTemplate(reason, message);
    return jsonResponse({ ok: true });
  }

  /**
   * A video published before piece hashes existed answers 204: that is a normal state, and a
   * 404 would show as an error in the browser console each time its copy resumes seeding.
   */
  function getPieceHashes(req: IdRequest): Response {
    const { id } = req.params;
    if (!isSafeId(id) || !db.getAccess(id)) return errorResponse(404, "Not found");
    const hashes = db.getPieceHashes(id);
    if (!hashes) {
      return new Response(null, {
        status: 204,
        headers: { ...BASE_SECURITY_HEADERS, "Cache-Control": IMMUTABLE_CACHE },
      });
    }
    return binaryResponse(hashes, "application/octet-stream", { "Cache-Control": IMMUTABLE_CACHE });
  }

  function previewImageRoute(kind: PreviewImageKind) {
    return {
      GET: async (req: IdRequest) => {
        const file = previewImages.file(req.params.id, kind);
        if (!file || !(await file.exists())) return errorResponse(404, "Not found");
        return binaryResponse(file, PREVIEW_IMAGE_FORMATS[kind].contentType, {
          "Cache-Control": IMMUTABLE_CACHE,
        });
      },
    };
  }

  const routes = {
    "/api/site-info": {
      GET: () => {
        const info: SiteInfoResponse = {
          operatorName: config.operator.name,
          operatorEmail: config.operator.email,
        };
        return jsonResponse(info);
      },
    },

    "/api/ice-config": {
      GET: (req: Request) => {
        if (!iceRequests.allow(clientKeyOf(req))) return tooManyRequests();
        return jsonResponse(buildIceConfig(config.turn), {
          headers: { "Cache-Control": NO_STORE },
        });
      },
    },

    "/api/videos": {
      GET: () => {
        const list = db
          .listPublicVideos(GALLERY_CANDIDATES)
          .map(withLiveStats)
          .sort(compareBySeedersThenNewest)
          .slice(0, GALLERY_SIZE);
        return jsonResponse({ videos: list });
      },
      POST: createVideo,
    },

    "/api/videos/:id": {
      GET: getVideo,
      DELETE: deleteOwnVideo,
    },

    "/api/videos/:id/sprite.webp": previewImageRoute("sprite"),
    "/api/videos/:id/poster.jpg": previewImageRoute("poster"),

    "/api/videos/:id/piece-hashes": { GET: getPieceHashes },

    "/api/videos/:id/owner-ping": { POST: pingOwner },
    "/api/videos/:id/report": { POST: reportVideo },

    "/api/admin/stats": { GET: adminOnly(getAdminStats) },
    "/api/admin/reports": { GET: adminOnly(listReportsForAdmin) },
    "/api/admin/videos/:id": { DELETE: adminOnly(adminRemoveVideo) },
    "/api/admin/reports/:id": { DELETE: adminOnly(adminDismissReports) },
    "/api/admin/templates": { GET: adminOnly(getModerationTemplates) },
    "/api/admin/templates/:reason": { PUT: adminOnly(saveModerationTemplate) },
  };

  return {
    routes,
    pruneRateLimits: (now = Date.now()) => {
      for (const limiter of allLimiters) limiter.prune(now);
    },
  };
}
