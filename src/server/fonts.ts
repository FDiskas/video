import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BASE_SECURITY_HEADERS, binaryResponse, errorResponse } from "./http";

/** Font families and weights the UI uses (see `--font-*` in src/client/index.css). */
const FONT_SHEETS: ReadonlyArray<readonly [packageName: string, weights: readonly number[]]> = [
  ["barlow", [400, 500, 600, 700]],
  ["barlow-semi-condensed", [500, 600, 700]],
  ["jetbrains-mono", [400, 500, 600]],
];
const FONT_FILE_URL = /url\(\.\/files\/([A-Za-z0-9._-]+)\)/g;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const STYLESHEET_CACHE = "public, max-age=86400";

type FileRequest = Request & { params: { file: string } };

/**
 * Serves the fonts from our own origin instead of a font CDN, so no visitor IP goes to a third
 * party. Bun's CSS bundler would inline every font as a data URL (over 1 MB of CSS), so the
 * server builds one stylesheet from the @fontsource packages and serves the files itself.
 * Only files named in that stylesheet can be requested.
 */
export async function createFontRoutes() {
  const files = new Map<string, string>();
  const sheets: string[] = [];

  for (const [packageName, weights] of FONT_SHEETS) {
    const packageDir = dirname(
      Bun.resolveSync(`@fontsource/${packageName}/package.json`, import.meta.dir),
    );
    for (const weight of weights) {
      const css = await readFile(join(packageDir, `${weight}.css`), "utf8");
      sheets.push(
        css.replace(FONT_FILE_URL, (_match, fileName: string) => {
          files.set(fileName, join(packageDir, "files", fileName));
          return `url(/fonts/${fileName})`;
        }),
      );
    }
  }
  const stylesheet = sheets.join("\n");

  return {
    "/fonts.css": () =>
      new Response(stylesheet, {
        headers: {
          ...BASE_SECURITY_HEADERS,
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": STYLESHEET_CACHE,
        },
      }),
    "/fonts/:file": (req: FileRequest) => {
      const path = files.get(req.params.file);
      if (!path) return errorResponse(404, "Not found");
      const type = path.endsWith(".woff2") ? "font/woff2" : "font/woff";
      return binaryResponse(Bun.file(path), type, { "Cache-Control": IMMUTABLE_CACHE });
    },
  };
}
