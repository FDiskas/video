import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiRoutes } from "../src/server/api-routes";
import { loadServerConfig } from "../src/server/config";
import { VideoDatabase } from "../src/server/db";
import { PreviewImageFiles } from "../src/server/preview-image-files";
import type { GoneVideoResponse } from "../src/shared/types";
import { createTracker, publicVideo } from "./fixtures";

const ADMIN_TOKEN = "a".repeat(32);
const VIDEO_ID = "vid1";
const DECISION = { reason: "copyright", message: "Removed after a copyright notice." } as const;
const previewDir = mkdtempSync(join(tmpdir(), "video-moderation-test-"));
afterAll(() => rmSync(previewDir, { recursive: true, force: true }));

type Routes = ReturnType<typeof createApiRoutes>["routes"];

function request(path: string, init: RequestInit & { params: Record<string, string> }) {
  const { params, ...rest } = init;
  return Object.assign(new Request(`http://localhost${path}`, rest), { params });
}

function jsonBody(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...headers },
  };
}

const adminHeaders = { Authorization: `Bearer ${ADMIN_TOKEN}` };

let db: VideoDatabase;
let routes: Routes;

beforeEach(() => {
  db = new VideoDatabase(":memory:");
  db.createVideo(VIDEO_ID, publicVideo());
  routes = createApiRoutes({
    config: loadServerConfig({ ADMIN_TOKEN }),
    db,
    tracker: createTracker({}),
    previewImages: new PreviewImageFiles(previewDir),
    clientKeyOf: () => "10.0.0.1",
  }).routes;
});

function report(body: unknown) {
  return routes["/api/videos/:id/report"].POST(
    request(`/api/videos/${VIDEO_ID}/report`, {
      method: "POST",
      params: { id: VIDEO_ID },
      ...jsonBody(body),
    }),
  );
}

function adminRemove(body: unknown) {
  return routes["/api/admin/videos/:id"].DELETE(
    request(`/api/admin/videos/${VIDEO_ID}`, {
      method: "DELETE",
      params: { id: VIDEO_ID },
      ...jsonBody(body, adminHeaders),
    }),
  );
}

function getVideo() {
  return routes["/api/videos/:id"].GET(
    request(`/api/videos/${VIDEO_ID}`, { method: "GET", params: { id: VIDEO_ID } }),
  );
}

describe("POST /api/videos/:id/report", () => {
  test("a report without the good faith confirmation is refused", async () => {
    expect((await report({ reason: "spam" })).status).toBe(400);
  });

  test("a report with the good faith confirmation is stored", async () => {
    expect((await report({ reason: "spam", goodFaith: true })).status).toBe(201);
  });
});

describe("DELETE /api/admin/videos/:id", () => {
  test("a removal without a message is refused", async () => {
    expect((await adminRemove({ reason: "spam", message: "  " })).status).toBe(400);
  });

  test("a removal without a valid reason is refused", async () => {
    expect((await adminRemove({ reason: "nope", message: "Text." })).status).toBe(400);
  });

  test("a removal with a decision succeeds", async () => {
    expect((await adminRemove(DECISION)).status).toBe(200);
  });
});

describe("GET /api/videos/:id after a moderator removal", () => {
  test("answers 410", async () => {
    await adminRemove(DECISION);
    expect((await getVideo()).status).toBe(410);
  });

  test("the answer carries the decision", async () => {
    await adminRemove(DECISION);
    const body = (await (await getVideo()).json()) as GoneVideoResponse;
    expect(body.removal).toMatchObject(DECISION);
  });
});

describe("PUT /api/admin/templates/:reason", () => {
  function saveTemplate(reason: string, message: string) {
    return routes["/api/admin/templates/:reason"].PUT(
      request(`/api/admin/templates/${reason}`, {
        method: "PUT",
        params: { reason },
        ...jsonBody({ message }, adminHeaders),
      }),
    );
  }

  test("saves the template of a known reason", async () => {
    await saveTemplate("spam", "Spam.");
    expect(db.getModerationTemplates()).toEqual({ spam: "Spam." });
  });

  test("refuses an unknown reason", async () => {
    expect((await saveTemplate("nope", "Text.")).status).toBe(400);
  });
});

describe("admin routes without the token", () => {
  test("answer 404", async () => {
    const res = await routes["/api/admin/templates"].GET(
      request("/api/admin/templates", { method: "GET", params: {} }),
    );
    expect(res.status).toBe(404);
  });
});
