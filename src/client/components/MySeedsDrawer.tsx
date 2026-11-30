import {
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  Globe,
  Lock,
  Play,
  Radio,
  Square,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n/context";
import { swarmManager } from "../lib/p2p-engine";
import {
  type ResumeOutcome,
  forgetSeed,
  pauseSeed,
  resumeSeedFromPickedFile,
  resumeSeedWithPrompt,
} from "../lib/seed-resume";
import { type SavedSeedRecord, listSeedRecords, pickVideoFile } from "../lib/seed-store";
import { formatBytes } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

interface MySeedsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigateVideo: (videoId: string) => void;
  onDeletedVideo?: (videoId: string) => void;
}

export function MySeedsDrawer({
  open,
  onOpenChange,
  onNavigateVideo,
  onDeletedVideo,
}: MySeedsDrawerProps) {
  const { t } = useI18n();
  const [seeds, setSeeds] = useState<SavedSeedRecord[]>([]);
  const [activeIds, setActiveIds] = useState<string[]>(swarmManager.listActiveIds());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSeeds = useCallback(async () => {
    const items = await listSeedRecords();
    setSeeds(items);
  }, []);

  useEffect(() => {
    if (open) {
      setError(null);
      void loadSeeds();
      setActiveIds(swarmManager.listActiveIds());
    }
  }, [open, loadSeeds]);

  useEffect(() => {
    return swarmManager.subscribe(() => {
      setActiveIds(swarmManager.listActiveIds());
    });
  }, []);

  const resumeWithNewPick = async (seed: SavedSeedRecord): Promise<ResumeOutcome | null> => {
    const picked = await pickVideoFile(seed.fileHandle);
    return picked ? resumeSeedFromPickedFile(seed, picked) : null;
  };

  const handleResume = async (seed: SavedSeedRecord) => {
    setError(null);
    const outcome = await resumeSeedWithPrompt(seed);
    if (outcome === "started") {
      await loadSeeds();
      return;
    }
    if (seed.isDownloadedCopy) {
      setError(t.downloadedCopyGone);
    } else if ((await resumeWithNewPick(seed)) === "fingerprint-mismatch") {
      setError(t.fingerprintMismatch);
    }
    await loadSeeds();
  };

  const handleStop = async (seed: SavedSeedRecord) => {
    await pauseSeed(seed);
    await loadSeeds();
  };

  const handleDelete = async (seed: SavedSeedRecord) => {
    if (seed.ownerToken) {
      const ok = window.confirm(t.confirmDelete);
      if (!ok) return;
      await fetch(`/api/videos/${encodeURIComponent(seed.videoId)}`, {
        method: "DELETE",
        headers: { "x-owner-token": seed.ownerToken },
      }).catch(() => {});
      onDeletedVideo?.(seed.videoId);
    }
    await forgetSeed(seed.videoId);
    await loadSeeds();
  };

  const handleCopyLink = async (seed: SavedSeedRecord) => {
    const base = `${window.location.origin}/v/${seed.videoId}`;
    const url = seed.keyBase64Url ? `${base}#key=${seed.keyBase64Url}` : base;
    await navigator.clipboard.writeText(url);
    setCopiedId(seed.videoId);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Radio className="size-5 text-emerald-500" />
            {t.mySeedsTitle}
          </DialogTitle>
          <DialogDescription>{t.mySeedsDesc}</DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {seeds.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
            {t.mySeedsEmpty}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-1">
            {seeds.map((seed) => {
              const isActive = activeIds.includes(seed.videoId);
              return (
                <div
                  key={seed.videoId}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-secondary/25 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenChange(false);
                          onNavigateVideo(seed.videoId);
                        }}
                        className="truncate font-display text-sm font-bold text-foreground hover:text-primary cursor-pointer inline-flex items-center gap-1"
                      >
                        <span className="truncate">{seed.title}</span>
                        <ExternalLink className="size-3 shrink-0" />
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                        <span>{formatBytes(seed.fileSize)}</span>
                        {seed.isDownloadedCopy && (
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            {t.badgeDownloadedCopy}
                          </Badge>
                        )}
                        {seed.visibility === "encrypted" ? (
                          <Badge variant="encrypted" className="px-1.5 py-0 text-[10px]">
                            <Lock className="size-2.5" />
                            {t.badgeEncrypted}
                          </Badge>
                        ) : seed.visibility === "unlisted" ? (
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            <EyeOff className="size-2.5" />
                            {t.badgeUnlisted}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                            <Globe className="size-2.5" />
                            {t.badgePublic}
                          </Badge>
                        )}
                      </div>
                    </div>

                    <Badge variant={isActive ? "live" : "offline"}>
                      {isActive && (
                        <span className="size-1.5 rounded-full bg-emerald-400 animate-live-dot" />
                      )}
                      {isActive ? t.seedStatusActive : t.seedStatusPaused}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {isActive ? (
                        <Button size="sm" variant="secondary" onClick={() => void handleStop(seed)}>
                          <Square className="size-3" />
                          {t.btnStopSeed}
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => void handleResume(seed)}>
                          <Play className="size-3" />
                          {t.btnResumeSeed}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => void handleCopyLink(seed)}>
                        {copiedId === seed.videoId ? (
                          <Check className="size-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        {copiedId === seed.videoId ? t.copied : t.copyShareLink}
                      </Button>
                    </div>

                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void handleDelete(seed)}
                    >
                      <Trash2 className="size-3.5" />
                      {seed.ownerToken ? t.btnDeleteVideo : t.btnRemoveSeed}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
