import { SPRITE_DATA_URL_PREFIX, type SpriteMeta } from "../../shared/types";

export interface AnalyzedVideo {
  duration: number;
  width: number;
  height: number;
  canPlayNatively: boolean;
  sprite: SpriteMeta | null;
}

const COLUMNS = 4;
const ROWS = 4;
const FRAME_COUNT = COLUMNS * ROWS; // 16 frames (~8-10s animated hover sweep at ~0.55s/frame)
const FRAME_WIDTH = 320;
const FRAME_HEIGHT = 180;
const MAX_DATA_URL_LEN = 380 * 1024; // stay safely under server 450 KB limit

function waitForEvent(target: EventTarget, event: string, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);

    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Video decode error"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
    };

    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const vw = video.videoWidth || dw;
  const vh = video.videoHeight || dh;
  const scale = Math.max(dw / vw, dh / vh);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

/**
 * Inspects a local video file without reading it into memory (via Object URL)
 * and renders a 16-frame 24-bit WebP sprite-sheet for smooth hover previews.
 */
export async function analyzeVideoAndBuildSprite(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<AnalyzedVideo> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;

  try {
    await waitForEvent(video, "loadedmetadata", 10_000);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const width = video.videoWidth || 0;
    const height = video.videoHeight || 0;

    if (width === 0 || height === 0) {
      return {
        duration,
        width: 0,
        height: 0,
        canPlayNatively: false,
        sprite: null,
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = COLUMNS * FRAME_WIDTH;
    canvas.height = ROWS * FRAME_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { duration, width, height, canPlayNatively: true, sprite: null };
    }

    ctx.fillStyle = "#08090d";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Sample 16 frames evenly across the video (from 3% to 95%)
    const effectiveDuration = Math.max(duration, 0.5);
    const startT = effectiveDuration * 0.03;
    const endT = effectiveDuration * 0.95;
    let capturedFrames = 0;

    for (let i = 0; i < FRAME_COUNT; i++) {
      const ratio = FRAME_COUNT === 1 ? 0 : i / (FRAME_COUNT - 1);
      const targetTime = Math.min(
        Math.max(0, startT + (endT - startT) * ratio),
        Math.max(0, effectiveDuration - 0.05),
      );

      try {
        video.currentTime = targetTime;
        await waitForEvent(video, "seeked", 4000);
      } catch {
        if (i === 0) break;
      }

      const col = i % COLUMNS;
      const row = Math.floor(i / COLUMNS);
      drawCover(ctx, video, col * FRAME_WIDTH, row * FRAME_HEIGHT, FRAME_WIDTH, FRAME_HEIGHT);
      capturedFrames++;
      onProgress?.(Math.round(((i + 1) / FRAME_COUNT) * 100));
    }

    if (capturedFrames === 0) {
      return { duration, width, height, canPlayNatively: true, sprite: null };
    }

    // Export as WebP, dynamically stepping down quality if needed to stay compact
    let quality = 0.72;
    let dataUrl = canvas.toDataURL("image/webp", quality);
    while (dataUrl.length > MAX_DATA_URL_LEN && quality > 0.3) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL("image/webp", quality);
    }

    if (!dataUrl.startsWith(SPRITE_DATA_URL_PREFIX) || dataUrl.length > MAX_DATA_URL_LEN) {
      return { duration, width, height, canPlayNatively: true, sprite: null };
    }

    return {
      duration,
      width,
      height,
      canPlayNatively: true,
      sprite: {
        imageUrl: dataUrl,
        frameCount: capturedFrames,
        columns: COLUMNS,
        rows: ROWS,
        frameWidth: FRAME_WIDTH,
        frameHeight: FRAME_HEIGHT,
        posterIndex: Math.min(2, capturedFrames - 1),
      },
    };
  } catch {
    return {
      duration: 0,
      width: 0,
      height: 0,
      canPlayNatively: false,
      sprite: null,
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
