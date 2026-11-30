import type { SpriteMeta } from "../../shared/types";

/**
 * "explicit": a frame looks like adult content, so the video may not be published.
 * "unchecked": the check could not run (no model, no WebGL and CPU failed).
 */
export type SpriteSafety = "safe" | "explicit" | "unchecked";

/** A frame at or above this "Porn + Hentai" probability blocks publishing. */
const EXPLICIT_SCORE_LIMIT = 0.7;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Sprite image could not be decoded"));
    image.src = src;
  });
}

/**
 * Checks the thumbnail frames in this browser before they reach the server. Nothing is sent
 * anywhere: the model comes from our own server and runs locally.
 */
export async function checkSpriteSafety(sprite: SpriteMeta | null): Promise<SpriteSafety> {
  if (!sprite) return "safe";
  try {
    const [{ maxExplicitScore }, sheet] = await Promise.all([
      import("./nsfw-model"),
      loadImage(sprite.imageUrl),
    ]);
    const score = await maxExplicitScore(sheet, sprite);
    return score >= EXPLICIT_SCORE_LIMIT ? "explicit" : "safe";
  } catch (err) {
    console.warn("[nsfw] check failed", err);
    return "unchecked";
  }
}
