/**
 * Runs the nsfwjs MobileNetV2 model in the browser. Import this module only with a dynamic
 * `import()`: tfjs is large and only the upload dialog needs it.
 */
import "@tensorflow/tfjs-backend-cpu";
import "@tensorflow/tfjs-backend-webgl";
import * as tf from "@tensorflow/tfjs-core";
import { type LayersModel, loadLayersModel } from "@tensorflow/tfjs-layers";
import type { SpriteLayout } from "../../shared/types";

const MODEL_URL = "/models/nsfw/model.json";
const INPUT_SIZE = 224;
const MAX_PIXEL_VALUE = 255;
/** Output order of the model: Drawing, Hentai, Neutral, Porn, Sexy. */
const HENTAI_CLASS = 1;
const PORN_CLASS = 3;

let modelPromise: Promise<LayersModel> | null = null;

async function createModel(): Promise<LayersModel> {
  if (!(await tf.setBackend("webgl"))) await tf.setBackend("cpu");
  return loadLayersModel(MODEL_URL);
}

function loadModel(): Promise<LayersModel> {
  modelPromise ??= createModel().catch((err: unknown) => {
    modelPromise = null;
    throw err;
  });
  return modelPromise;
}

/** Crop boxes `[y1, x1, y2, x2]` (0..1) of the captured frames in the sprite sheet. */
function frameBoxes(layout: SpriteLayout): number[][] {
  const sheetWidth = layout.columns * layout.frameWidth;
  const sheetHeight = layout.rows * layout.frameHeight;
  return Array.from({ length: layout.frameCount }, (_, index) => {
    const x = (index % layout.columns) * layout.frameWidth;
    const y = Math.floor(index / layout.columns) * layout.frameHeight;
    return [
      y / sheetHeight,
      x / sheetWidth,
      (y + layout.frameHeight) / sheetHeight,
      (x + layout.frameWidth) / sheetWidth,
    ];
  });
}

/** The highest "Porn + Hentai" probability (0..1) over all frames of the sprite. */
export async function maxExplicitScore(
  sheet: HTMLImageElement,
  layout: SpriteLayout,
): Promise<number> {
  const model = await loadModel();
  const boxes = frameBoxes(layout);
  const probabilities = tf.tidy(() => {
    const pixels = tf.div(tf.cast(tf.browser.fromPixels(sheet), "float32"), MAX_PIXEL_VALUE);
    const frames = tf.image.cropAndResize(
      tf.expandDims(pixels, 0) as tf.Tensor4D,
      boxes,
      boxes.map(() => 0),
      [INPUT_SIZE, INPUT_SIZE],
    );
    return model.predict(frames) as tf.Tensor2D;
  });
  const rows = (await probabilities.array()) as number[][];
  probabilities.dispose();
  return Math.max(...rows.map((row) => row[PORN_CLASS] + row[HENTAI_CLASS]));
}
