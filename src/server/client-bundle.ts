import tailwind from "bun-plugin-tailwind";
import { BASE_SECURITY_HEADERS } from "./http";

const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

export interface ClientBundle {
  indexHtml: Uint8Array<ArrayBuffer>;
  /** Hashed assets by URL path, ready to serve with a long cache. */
  assets: Record<string, Response>;
  /** Assets the page loads at start; the offline shell caches them on install. */
  startupPaths: string[];
  /** Code split off for `import()`; it loads only when a feature needs it. */
  lazyPaths: string[];
  /** SHA-256 over every output, so any change in the client gives a new value. */
  contentHash: string;
}

/**
 * Builds the client once at start in production, so the server controls every header
 * (CSP and the other security headers cannot be set on Bun's HTML import routes).
 */
export async function buildClientBundle(entry: string): Promise<ClientBundle> {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    minify: true,
    // The NSFW check (tfjs) loads only when somebody uploads a video.
    splitting: true,
    // tfjs registers its backends and kernels in side-effect modules that Bun would drop.
    ignoreDCEAnnotations: true,
    publicPath: "/",
    plugins: [tailwind],
    env: "PUBLIC_*",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  if (!result.success) {
    console.error("Failed to build client:", result.logs);
    throw new Error("Client build failed");
  }

  let indexHtml: Uint8Array<ArrayBuffer> | null = null;
  const assets: Record<string, Response> = {};
  const startupPaths: string[] = [];
  const lazyPaths: string[] = [];
  const hasher = new Bun.CryptoHasher("sha256");
  const outputs = [...result.outputs].sort((a, b) => a.path.localeCompare(b.path));

  for (const output of outputs) {
    const bytes = new Uint8Array(await output.arrayBuffer());
    hasher.update(output.path).update(bytes);
    if (output.path.endsWith(".html")) {
      indexHtml = bytes;
      continue;
    }
    const urlPath = output.path.replace(/^\.\//, "/");
    (output.kind === "chunk" ? lazyPaths : startupPaths).push(urlPath);
    assets[urlPath] = new Response(bytes, {
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Content-Type": output.type,
        "Cache-Control": IMMUTABLE_CACHE,
      },
    });
  }
  if (!indexHtml) throw new Error("Client build produced no index.html");
  return { indexHtml, assets, startupPaths, lazyPaths, contentHash: hasher.digest("hex") };
}
