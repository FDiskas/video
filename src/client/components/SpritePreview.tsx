import { Film } from "lucide-react";
import { useEffect, useState } from "react";
import type { SpriteMeta } from "../../shared/types";
import { cn } from "../lib/utils";

interface SpritePreviewProps {
  sprite: SpriteMeta | null;
  className?: string;
  animateOnHover?: boolean;
  forcedFrameIndex?: number;
}

export function SpritePreview({
  sprite,
  className,
  animateOnHover = true,
  forcedFrameIndex,
}: SpritePreviewProps) {
  const [hovering, setHovering] = useState(false);
  const [frameIndex, setFrameIndex] = useState(sprite?.posterIndex ?? 0);

  useEffect(() => {
    if (!hovering) {
      setFrameIndex(sprite?.posterIndex ?? 0);
    }
  }, [sprite?.posterIndex, hovering]);

  useEffect(() => {
    if (!animateOnHover || !hovering || !sprite || sprite.frameCount <= 1) return;

    setFrameIndex(0);
    const intervalMs = Math.max(450, Math.min(650, Math.floor(9500 / sprite.frameCount)));
    const timer = setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % sprite.frameCount);
    }, intervalMs);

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

  const activeIdx = forcedFrameIndex ?? frameIndex;
  const col = activeIdx % sprite.columns;
  const row = Math.floor(activeIdx / sprite.columns);
  const posX = sprite.columns > 1 ? (col / (sprite.columns - 1)) * 100 : 0;
  const posY = sprite.rows > 1 ? (row / (sprite.rows - 1)) * 100 : 0;

  return (
    <div
      className={cn("relative aspect-video w-full overflow-hidden bg-black", className)}
      onMouseEnter={() => animateOnHover && setHovering(true)}
      onMouseLeave={() => animateOnHover && setHovering(false)}
    >
      <div
        className="h-full w-full bg-no-repeat transition-[background-position] duration-75"
        style={{
          backgroundImage: `url(${sprite.dataUrl})`,
          backgroundSize: `${sprite.columns * 100}% ${sprite.rows * 100}%`,
          backgroundPosition: `${posX}% ${posY}%`,
        }}
      />
      {hovering && animateOnHover && sprite.frameCount > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/50">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${((activeIdx + 1) / sprite.frameCount) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
