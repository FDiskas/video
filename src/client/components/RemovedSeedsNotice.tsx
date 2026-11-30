import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { OWNER_TTL_DAYS, VIDEO_TTL_DAYS } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { type RemovedSeed, autoResumeSeedsOnce } from "../lib/seed-resume";
import { Button } from "./ui/button";

/** Tells the user which of their seeds were deleted because the server no longer has the video. */
export function RemovedSeedsNotice() {
  const { t } = useI18n();
  const [removed, setRemoved] = useState<RemovedSeed[]>([]);

  useEffect(() => {
    let cancelled = false;
    void autoResumeSeedsOnce().then((result) => {
      if (!cancelled) setRemoved(result.removed);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (removed.length === 0) return null;

  const messageOf = ({ title, status }: RemovedSeed): string => {
    switch (status.kind) {
      case "expired":
        return withParams(t.removedSeedExpired, {
          title,
          days: VIDEO_TTL_DAYS,
          ownerDays: OWNER_TTL_DAYS,
        });
      case "removed":
        return withParams(t.removedSeedModerated, { title, message: status.removal.message });
      case "missing":
        return withParams(t.removedSeedMissing, { title });
    }
  };

  return (
    <div className="border-b border-destructive/30 bg-destructive/10">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
        <div className="flex items-start gap-2 text-foreground">
          <Trash2 className="mt-0.5 size-4 shrink-0 text-destructive" />
          <ul className="space-y-0.5">
            {removed.map((seed) => (
              <li key={seed.videoId}>{messageOf(seed)}</li>
            ))}
          </ul>
        </div>
        <Button size="sm" variant="outline" onClick={() => setRemoved([])}>
          {t.removedSeedDismiss}
        </Button>
      </div>
    </div>
  );
}
