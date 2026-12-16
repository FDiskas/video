import { RefreshCw } from "lucide-react";
import { useI18n } from "../i18n/context";
import { useAppUpdateReady } from "../lib/app-update";
import { Button } from "./ui/button";

/**
 * Shown when a new version of the site is installed. The page reloads only on a click,
 * because a reload stops an upload and restarts the video.
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const isUpdateReady = useAppUpdateReady();
  if (!isUpdateReady) return null;

  return (
    <output className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-primary/40 bg-background/95 px-4 py-3 text-sm shadow-lg backdrop-blur sm:inset-x-auto sm:right-4">
      <span className="flex items-center gap-2 text-foreground">
        <RefreshCw className="size-4 shrink-0 text-primary" />
        {t.updateReadyText}
      </span>
      <Button size="sm" onClick={() => window.location.reload()}>
        {t.updateReadyReload}
      </Button>
    </output>
  );
}
