import { dirname, join } from "node:path";
import { BASE_SECURITY_HEADERS, errorResponse } from "./http";

/** The smallest nsfwjs model (MobileNetV2, uint8 weights, about 2.6 MB). */
const MODEL_DIR = "dist/models/mobilenet_v2";
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

type FileRequest = Request & { params: { file: string } };

interface WeightsGroup {
  paths: string[];
}

interface ModelFiles {
  modelJson: string;
  /** Weight shards by file name, as `model.json` names them. */
  shards: Map<string, Uint8Array<ArrayBuffer>>;
}

/**
 * nsfwjs ships its models only as JS modules with base64 weights. The browser NSFW check needs
 * `model.json` and binary shards from our own origin (CSP `connect-src 'self'`), so the server
 * converts them once, on the first request, and keeps them in memory.
 */
async function readModelFiles(): Promise<ModelFiles> {
  const packageDir = dirname(Bun.resolveSync("nsfwjs/package.json", import.meta.dir));
  const modelDir = join(packageDir, MODEL_DIR);
  const { default: model } = (await import(join(modelDir, "model.min.js"))) as {
    default: { weightsManifest: WeightsGroup[] };
  };
  const shards = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const path of model.weightsManifest.flatMap((group) => group.paths)) {
    const { default: base64 } = (await import(join(modelDir, `${path}.min.js`))) as {
      default: string;
    };
    shards.set(path, new Uint8Array(Buffer.from(base64, "base64")));
  }
  return { modelJson: JSON.stringify(model), shards };
}

function modelResponse(body: BodyInit, contentType: string): Response {
  return new Response(body, {
    headers: {
      ...BASE_SECURITY_HEADERS,
      "Content-Type": contentType,
      "Cache-Control": IMMUTABLE_CACHE,
    },
  });
}

export function createNsfwModelRoutes() {
  let files: Promise<ModelFiles> | null = null;
  const loadFiles = () => {
    files ??= readModelFiles();
    return files;
  };

  return {
    "/models/nsfw/model.json": async () =>
      modelResponse((await loadFiles()).modelJson, "application/json; charset=utf-8"),
    "/models/nsfw/:file": async (req: FileRequest) => {
      const shard = (await loadFiles()).shards.get(req.params.file);
      if (!shard) return errorResponse(404, "Not found");
      return modelResponse(shard, "application/octet-stream");
    },
  };
}
