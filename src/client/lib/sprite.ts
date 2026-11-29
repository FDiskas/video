import type { SpriteMeta } from "../../shared/types";
import { MAX_POSTER_DATA_URL_LENGTH } from "../../shared/video-limits";

export interface AnalyzedVideo {
  duration: number;
  width: number;
  height: number;
  canPlayNatively: boolean;
  sprite: SpriteMeta | null;
}

interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface EncodeOptions {
  mimeType: "image/webp" | "image/jpeg";
  quality: number;
  maxLength: number;
}

const COLUMNS = 4;
const ROWS = 4;
const FRAME_COUNT = COLUMNS * ROWS; // 16 frames (~8-10s animated hover sweep at ~0.55s/frame)
const FRAME_WIDTH = 320;
const FRAME_HEIGHT = 180;
const MAX_DATA_URL_LEN = 380 * 1024; // stay safely under server 450 KB limit
const SPRITE_QUALITY = 0.72;

/** 16:9 at the size that Facebook, Slack, and Discord show as a large link preview. */
const POSTER_WIDTH = 1280;
const POSTER_HEIGHT = 720;
const POSTER_QUALITY = 0.82;

const MIN_QUALITY = 0.3;
const QUALITY_STEP = 0.1;
const DEFAULT_POSTER_INDEX = 2;

const UNREADABLE_VIDEO: AnalyzedVideo = {
  duration: 0,
  width: 0,
  height: 0,
  canPlayNatively: false,
  sprite: null,
};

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

/** Opens a local file in a muted video element (no full read into memory) and cleans up after. */
async function withLoadedVideo<T>(
  file: File,
  use: (video: HTMLVideoElement) => Promise<T>,
): Promise<T> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;
  try {
    await waitForEvent(video, "loadedmetadata", 10_000);
    return await use(video);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function durationOf(video: HTMLVideoElement): number {
  return Number.isFinite(video.duration) ? video.duration : 0;
}

/** Frames are sampled evenly from 3% to 95% of the video. */
function spriteFrameTime(frameIndex: number, duration: number): number {
  const effectiveDuration = Math.max(duration, 0.5);
  const startT = effectiveDuration * 0.03;
  const endT = effectiveDuration * 0.95;
  const ratio = FRAME_COUNT === 1 ? 0 : frameIndex / (FRAME_COUNT - 1);
  return Math.min(
    Math.max(0, startT + (endT - startT) * ratio),
    Math.max(0, effectiveDuration - 0.05),
  );
}

async function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  video.currentTime = time;
  await waitForEvent(video, "seeked", 4000);
}

function drawCover(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, frame: FrameRect) {
  const vw = video.videoWidth || frame.width;
  const vh = video.videoHeight || frame.height;
  const scale = Math.max(frame.width / vw, frame.height / vh);
  const sw = frame.width / scale;
  const sh = frame.height / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, frame.x, frame.y, frame.width, frame.height);
}

/** Lowers the quality until the data URL fits; null when it never fits or the type is unsupported. */
function encodeWithinLimit(canvas: HTMLCanvasElement, options: EncodeOptions): string | null {
  const { mimeType, maxLength } = options;
  let quality = options.quality;
  let dataUrl = canvas.toDataURL(mimeType, quality);
  while (dataUrl.length > maxLength && quality > MIN_QUALITY) {
    quality -= QUALITY_STEP;
    dataUrl = canvas.toDataURL(mimeType, quality);
  }
  const isRequestedType = dataUrl.startsWith(`data:${mimeType};base64,`);
  return isRequestedType && dataUrl.length <= maxLength ? dataUrl : null;
}

async function buildSprite(video: HTMLVideoElement, onProgress?: (pct: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS * FRAME_WIDTH;
  canvas.height = ROWS * FRAME_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#08090d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const duration = durationOf(video);
  let capturedFrames = 0;
  for (let i = 0; i < FRAME_COUNT; i++) {
    try {
      await seekTo(video, spriteFrameTime(i, duration));
    } catch {
      if (i === 0) break;
    }
    const frame = {
      x: (i % COLUMNS) * FRAME_WIDTH,
      y: Math.floor(i / COLUMNS) * FRAME_HEIGHT,
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
    };
    drawCover(ctx, video, frame);
    capturedFrames++;
    onProgress?.(Math.round(((i + 1) / FRAME_COUNT) * 100));
  }
  if (capturedFrames === 0) return null;

  const imageUrl = encodeWithinLimit(canvas, {
    mimeType: "image/webp",
    quality: SPRITE_QUALITY,
    maxLength: MAX_DATA_URL_LEN,
  });
  if (!imageUrl) return null;

  const sprite: SpriteMeta = {
    imageUrl,
    frameCount: capturedFrames,
    columns: COLUMNS,
    rows: ROWS,
    frameWidth: FRAME_WIDTH,
    frameHeight: FRAME_HEIGHT,
    posterIndex: Math.min(DEFAULT_POSTER_INDEX, capturedFrames - 1),
  };
  return sprite;
}

/**
 * Inspects a local video file without reading it into memory (via Object URL)
 * and renders a 16-frame 24-bit WebP sprite-sheet for smooth hover previews.
 */
export async function analyzeVideoAndBuildSprite(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<AnalyzedVideo> {
  try {
    return await withLoadedVideo(file, async (video) => {
      const duration = durationOf(video);
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      if (width === 0 || height === 0) return { ...UNREADABLE_VIDEO, duration };

      const sprite = await buildSprite(video, onProgress);
      return { duration, width, height, canPlayNatively: true, sprite };
    });
  } catch {
    return UNREADABLE_VIDEO;
  }
}

/**
 * Captures the chosen sprite frame again at full size, as a JPEG data URL for link previews.
 * Returns null when the browser cannot decode the frame; the video is then published without it.
 */
export async function buildPosterDataUrl(file: File, frameIndex: number): Promise<string | null> {
  try {
    return await withLoadedVideo(file, async (video) => {
      await seekTo(video, spriteFrameTime(frameIndex, durationOf(video)));
      const canvas = document.createElement("canvas");
      canvas.width = POSTER_WIDTH;
      canvas.height = POSTER_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      drawCover(ctx, video, { x: 0, y: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT });
      return encodeWithinLimit(canvas, {
        mimeType: "image/jpeg",
        quality: POSTER_QUALITY,
        maxLength: MAX_POSTER_DATA_URL_LENGTH,
      });
    });
  } catch {
    return null;
  }
}
