import { Check, ExternalLink, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { VideoRemoval } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import type { ReportedVideo } from "../lib/admin-reports";
import { reportReasonLabels } from "../lib/report-reasons";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

interface AdminReportedVideoCardProps {
  video: ReportedVideo;
  busy: boolean;
  /** Opens the removal dialog. */
  onRemove: (video: ReportedVideo) => void;
  /** Deletes the reports only: rejects them for a live video, or clears a removed one. */
  onDismiss: (video: ReportedVideo) => void;
}

function watchUrl(videoId: string): string {
  return `/v/${encodeURIComponent(videoId)}`;
}

function RemovalDecision({ removal }: { removal: VideoRemoval }) {
  const { t, language } = useI18n();
  return (
    <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
      <p className="text-xs text-muted-foreground">
        {withParams(t.adminRemovedOn, {
          date: new Date(removal.removedAt).toLocaleString(language),
        })}{" "}
        · {reportReasonLabels(t)[removal.reason]}
      </p>
      <p className="whitespace-pre-wrap wrap-break-word">{removal.message}</p>
    </div>
  );
}

/** Encrypted videos keep their poster inside the encrypted metadata, so only clear ones have one. */
function Poster({ video }: { video: ReportedVideo }) {
  const [failed, setFailed] = useState(false);
  const hasPoster =
    video.removal === null && (video.visibility === "public" || video.visibility === "unlisted");
  if (!hasPoster || failed) {
    return <div className="aspect-video w-32 shrink-0 rounded-md bg-muted" />;
  }
  return (
    <img
      src={`/api/videos/${encodeURIComponent(video.videoId)}/poster.jpg`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="aspect-video w-32 shrink-0 rounded-md bg-muted object-cover"
    />
  );
}

export function AdminReportedVideoCard({
  video,
  busy,
  onRemove,
  onDismiss,
}: AdminReportedVideoCardProps) {
  const { t, language } = useI18n();
  const reasonLabels = reportReasonLabels(t);
  const isRemoved = video.removal !== null;
  const title =
    video.visibility === "encrypted" ? t.adminEncryptedTitle : video.title || t.adminUntitled;

  return (
    <Card className={isRemoved ? "p-4 opacity-75" : "p-4"}>
      <div className="flex flex-col gap-4 sm:flex-row">
        <Poster video={video} />

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={watchUrl(video.videoId)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold hover:underline"
            >
              {title}
            </a>
            <code className="text-xs text-muted-foreground">{video.videoId}</code>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {isRemoved && <Badge variant="offline">{t.adminVideoRemoved}</Badge>}
            <Badge variant={video.visibility === "encrypted" ? "encrypted" : "secondary"}>
              {video.visibility}
            </Badge>
            <Badge>
              {withParams(t.adminReportCount(video.reports.length), {
                count: video.reports.length,
              })}
            </Badge>
            {video.reasons.map((reason) => (
              <Badge key={reason} variant="outline">
                {reasonLabels[reason]}
              </Badge>
            ))}
            {!isRemoved && (
              <Badge variant={video.seederCount > 0 ? "live" : "offline"}>
                {withParams(t.adminSeeders, { count: video.seederCount })}
              </Badge>
            )}
          </div>

          {video.removal && <RemovalDecision removal={video.removal} />}

          {!isRemoved && video.visibility === "encrypted" && (
            <p className="text-xs text-muted-foreground">{t.adminEncryptedHint}</p>
          )}

          <ul className="space-y-1.5 border-l-2 border-border pl-3 text-sm">
            {video.reports.map((report) => (
              <li key={report.id}>
                <span className="text-xs text-muted-foreground">
                  {new Date(report.createdAt).toLocaleString(language)} ·{" "}
                  {reasonLabels[report.reason]}
                </span>
                {report.details && (
                  <p className="whitespace-pre-wrap break-words">{report.details}</p>
                )}
                {report.contact && (
                  <p className="text-xs text-muted-foreground">
                    {t.adminContact}: <span className="break-all">{report.contact}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex shrink-0 gap-2 sm:flex-col">
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <a href={watchUrl(video.videoId)} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3.5" />
              {t.adminOpenVideo}
            </a>
          </Button>
          {isRemoved ? (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={busy}
              onClick={() => onDismiss(video)}
            >
              <X className="size-3.5" />
              {t.adminRemoveRecord}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={busy}
                onClick={() => onDismiss(video)}
              >
                <Check className="size-3.5" />
                {t.adminDismissReports}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="gap-1.5"
                disabled={busy}
                onClick={() => onRemove(video)}
              >
                <Trash2 className="size-3.5" />
                {t.adminDeleteVideo}
              </Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
