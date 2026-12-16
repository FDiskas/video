import { WifiOff } from "lucide-react";
import { useI18n } from "../i18n/context";
import { useOnlineStatus } from "../lib/use-online-status";

/** Tells the user what still works without a network connection. */
export function OfflineNotice() {
  const { t } = useI18n();
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <output className="block border-b border-amber-500/30 bg-amber-500/10">
      <p className="mx-auto flex max-w-7xl items-start gap-2 px-4 py-2.5 text-sm text-foreground sm:px-6">
        <WifiOff className="mt-0.5 size-4 shrink-0 text-amber-400" />
        <span>{t.offlineNoticeText}</span>
      </p>
    </output>
  );
}
