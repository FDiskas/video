import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiRoutes } from "../src/server/api-routes";
import { loadServerConfig } from "../src/server/config";
import { VideoDatabase } from "../src/server/db";
import { PreviewImageFiles } from "../src/server/preview-image-files";
import { createTracker, publicVideo } from "./fixtures";

const HASHED_ID = "hashed1";
const LEGACY_ID = "legacy1";
const previewDir = mkdtempSync(join(tmpdir(), "video-piece-hashes-test-"));
afterAll(() => rmSync(previewDir, { recursive: true, force: true }));

type Routes = ReturnType<typeof createApiRoutes>["routes"];
let routes: Routes;

beforeEach(() => {
  const db = new VideoDatabase(":memory:");
  db.createVideo(HASHED_ID, publicVideo());
  db.createVideo(LEGACY_ID, { ...publicVideo(), pieceHashes: null });
  routes = createApiRoutes({
    config: loadServerConfig({}),
    db,
    tracker: createTracker({}),
    previewImages: new PreviewImageFiles(previewDir),
    clientKeyOf: () => "10.0.0.1",
  }).routes;
});

function getPieceHashes(id: string) {
  const req = Object.assign(new Request(`http://localhost/api/videos/${id}/piece-hashes`), {
    params: { id },
  });
  return routes["/api/videos/:id/piece-hashes"].GET(req);
}

describe("GET /api/videos/:id/piece-hashes", () => {
  test("sends the hashes of a video that has them", async () => {
    const res = getPieceHashes(HASHED_ID);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  test("answers 204 for an old video without hashes, so the browser logs no error", () => {
    expect(getPieceHashes(LEGACY_ID).status).toBe(204);
  });

  test("answers 404 for an unknown video", () => {
    expect(getPieceHashes("missing1").status).toBe(404);
  });
});
