import { ArrowLeft, ShieldX } from "lucide-react";
import type { VideoRemoval } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { reportReasonLabels } from "../lib/report-reasons";
import { useSiteInfo } from "../lib/use-site-info";
import { Button } from "./ui/button";

interface RemovedVideoNoticeProps {
  removal: VideoRemoval;
  onBack: () => void;
}

/** Statement of reasons (DSA Art. 17) for everybody who opens the link of a removed video. */
export function RemovedVideoNotice({ removal, onBack }: RemovedVideoNoticeProps) {
  const { t, language } = useI18n();
  const { operatorEmail } = useSiteInfo();
  const removedOn = withParams(t.videoRemovedOn, {
    date: new Date(removal.removedAt).toLocaleDateString(language),
    reason: reportReasonLabels(t)[removal.reason],
  });

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-24 text-center">
      <ShieldX className="mb-3 size-10 text-destructive" />
      <h2 className="font-display text-xl font-bold">{t.videoRemovedTitle}</h2>
      <p className="mt-4 whitespace-pre-wrap text-foreground">{removal.message}</p>
      <p className="mt-3 text-sm text-muted-foreground">{removedOn}</p>
      {operatorEmail && (
        <p className="mt-1 text-sm text-muted-foreground">
          {withParams(t.videoRemovedAppeal, { email: operatorEmail })}
        </p>
      )}
      <Button variant="outline" className="mt-6" onClick={onBack}>
        <ArrowLeft className="size-4" />
        {t.backToGallery}
      </Button>
    </div>
  );
}
