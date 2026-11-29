import { Film } from "lucide-react";
import { useEffect, useState } from "react";
import type { SpriteMeta } from "../../shared/types";
import { cn } from "../lib/utils";

const PREVIEW_CYCLE_MS = 12000;
const MIN_FRAME_INTERVAL_MS = 800;
const MAX_FRAME_INTERVAL_MS = 1100;

interface SpritePreviewProps {
  sprite: SpriteMeta | null;
  className?: string;
  animateOnHover?: boolean;
  forcedFrameIndex?: number;
}

interface FrameLayer {
  frame: number;
  key: number;
}

interface FrameTransition {
  current: FrameLayer;
  previous: FrameLayer | null;
}

function initialTransition(frame: number): FrameTransition {
  return { current: { frame, key: 0 }, previous: null };
}

function transitionTo(state: FrameTransition, frame: number): FrameTransition {
  if (state.current.frame === frame) return state;
  return { previous: state.current, current: { frame, key: state.current.key + 1 } };
}

function frameIntervalMs(frameCount: number): number {
  return Math.max(
    MIN_FRAME_INTERVAL_MS,
    Math.min(MAX_FRAME_INTERVAL_MS, Math.floor(PREVIEW_CYCLE_MS / frameCount)),
  );
}

function backgroundPositionOf(sprite: SpriteMeta, frame: number): string {
  const col = frame % sprite.columns;
  const row = Math.floor(frame / sprite.columns);
  const posX = sprite.columns > 1 ? (col / (sprite.columns - 1)) * 100 : 0;
  const posY = sprite.rows > 1 ? (row / (sprite.rows - 1)) * 100 : 0;
  return `${posX}% ${posY}%`;
}

export function SpritePreview({
  sprite,
  className,
  animateOnHover = true,
  forcedFrameIndex,
}: SpritePreviewProps) {
  const posterFrame = sprite?.posterIndex ?? 0;
  const [hovering, setHovering] = useState(false);
  const [transition, setTransition] = useState(() => initialTransition(posterFrame));

  useEffect(() => {
    if (!hovering) {
      setTransition((state) => transitionTo(state, posterFrame));
    }
  }, [posterFrame, hovering]);

  useEffect(() => {
    if (!animateOnHover || !hovering || !sprite || sprite.frameCount <= 1) return;

    setTransition((state) => transitionTo(state, 0));
    const timer = setInterval(() => {
      setTransition((state) => transitionTo(state, (state.current.frame + 1) % sprite.frameCount));
    }, frameIntervalMs(sprite.frameCount));

    return () => clearInterval(timer);
  }, [animateOnHover, hovering, sprite]);

  if (!sprite) {
    return (
      <div
        className={cn(
          "relative flex aspect-video w-full items-center justify-center overflow-hidden bg-gradient-to-br from-secondary via-card to-background",
          className,
        )}
      >
        <Film className="size-10 text-muted-foreground/40" />
      </div>
    );
  }

  const isForced = forcedFrameIndex !== undefined;
  const activeFrame = forcedFrameIndex ?? transition.current.frame;
  const layers = isForced
    ? [{ frame: forcedFrameIndex, key: 0 }]
    : [transition.previous, transition.current].filter((layer) => layer !== null);

  return (
    <div
      className={cn("relative aspect-video w-full overflow-hidden bg-black", className)}
      onMouseEnter={() => animateOnHover && setHovering(true)}
      onMouseLeave={() => animateOnHover && setHovering(false)}
    >
      {layers.map((layer) => (
        <div
          key={layer.key}
          className="animate-sprite-crossfade absolute inset-0 bg-no-repeat"
          style={{
            backgroundImage: `url(${sprite.imageUrl})`,
            backgroundSize: `${sprite.columns * 100}% ${sprite.rows * 100}%`,
            backgroundPosition: backgroundPositionOf(sprite, layer.frame),
          }}
        />
      ))}
      {hovering && animateOnHover && sprite.frameCount > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/50">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${((activeFrame + 1) / sprite.frameCount) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
