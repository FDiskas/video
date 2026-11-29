import { ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n/context";
import { Button } from "./ui/button";

const NOTICE_SEEN_KEY = "video.privacyNoticeSeen";

function wasNoticeSeen(): boolean {
  try {
    return localStorage.getItem(NOTICE_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

interface PrivacyNoticeProps {
  onOpenPrivacy: () => void;
}

/** One-time notice: peers see each other's IP address, and the site uses no trackers. */
export function PrivacyNotice({ onOpenPrivacy }: PrivacyNoticeProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(() => !wasNoticeSeen());

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(NOTICE_SEEN_KEY, "1");
    } catch {
      // Storage blocked: the notice shows again on the next visit.
    }
  };

  return (
    <section className="border-b border-primary/30 bg-primary/10" aria-label={t.privacyLink}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
        <p className="flex items-start gap-2 text-foreground">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>{t.privacyNoticeText}</span>
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onOpenPrivacy}>
            {t.privacyNoticeMore}
          </Button>
          <Button size="sm" onClick={dismiss}>
            {t.privacyNoticeDismiss}
          </Button>
        </div>
      </div>
    </section>
  );
}
