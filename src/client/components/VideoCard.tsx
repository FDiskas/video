import { HardDrive, Radio, Users } from "lucide-react";
import type { PublicOrUnlistedVideo } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { formatBytes, formatDuration, formatRelativeTime } from "../lib/utils";
import { SpritePreview } from "./SpritePreview";
import { Badge } from "./ui/badge";

interface VideoCardProps {
  video: PublicOrUnlistedVideo;
  isLocalSeeder: boolean;
  onSelect: (videoId: string) => void;
}

export function VideoCard({ video, isLocalSeeder, onSelect }: VideoCardProps) {
  const { t, language } = useI18n();
  const isOnline = video.seederCount > 0 || isLocalSeeder;

  return (
    <button
      type="button"
      onClick={() => onSelect(video.id)}
      className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/5 cursor-pointer"
    >
      <div className="relative w-full overflow-hidden">
        <SpritePreview sprite={video.sprite} />

        {/* Top-left live/offline pill */}
        <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5">
          {isOnline ? (
            <Badge variant="live" className="bg-black/70 backdrop-blur-md">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-live-dot" />
              {withParams(t.seederCount(Math.max(video.seederCount, isLocalSeeder ? 1 : 0)), {
                count: Math.max(video.seederCount, isLocalSeeder ? 1 : 0),
              })}
            </Badge>
          ) : (
            <Badge variant="offline" className="bg-black/70 text-zinc-300 backdrop-blur-md">
              {t.statusOffline}
            </Badge>
          )}
          {isLocalSeeder && (
            <Badge variant="default" className="bg-primary text-primary-foreground">
              <Radio className="size-3" />
              {t.badgeSeedingYou}
            </Badge>
          )}
        </div>

        {/* Bottom-right duration & resolution */}
        <div className="pointer-events-none absolute bottom-2.5 right-2.5 flex items-center gap-1.5 font-mono text-[11px] font-medium text-white">
          {video.height > 0 && (
            <span className="rounded bg-black/75 px-1.5 py-0.5 backdrop-blur-sm">
              {video.height}p
            </span>
          )}
          {video.duration > 0 && (
            <span className="rounded bg-black/75 px-1.5 py-0.5 backdrop-blur-sm">
              {formatDuration(video.duration)}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2.5 p-4">
        <div>
          <h3 className="line-clamp-2 font-display text-base font-bold leading-snug text-foreground group-hover:text-primary transition-colors">
            {video.title}
          </h3>
          {video.description && (
            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{video.description}</p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 font-mono text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <HardDrive className="size-3.5 text-primary/80" />
            {formatBytes(video.fileSize)}
          </span>
          <div className="flex items-center gap-2.5">
            {video.peerCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <Users className="size-3" />
                {video.peerCount}
              </span>
            )}
            <span>{formatRelativeTime(video.createdAt, language)}</span>
          </div>
        </div>
      </div>
    </button>
  );
}
