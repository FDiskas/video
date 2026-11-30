import { Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  MAX_REMOVAL_MESSAGE_LENGTH,
  type ModerationDecision,
  type ModerationTemplates,
  REPORT_REASONS,
  type ReportReason,
} from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import type { ReportedVideo } from "../lib/admin-reports";
import { removalTemplateFor, reportReasonLabels } from "../lib/report-reasons";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

export interface RemovalRequest {
  decision: ModerationDecision;
  saveAsTemplate: boolean;
}

interface AdminRemoveVideoDialogProps {
  /** The dialog is open while a video is set. */
  video: ReportedVideo | null;
  templates: ModerationTemplates;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (request: RemovalRequest) => void;
}

interface RemovalFormProps extends Omit<AdminRemoveVideoDialogProps, "video"> {
  video: ReportedVideo;
}

/** Starts with the reason of the newest report and the template of that reason. */
function RemovalForm({ video, templates, busy, onCancel, onConfirm }: RemovalFormProps) {
  const { t } = useI18n();
  const reasonLabels = reportReasonLabels(t);
  const [reason, setReason] = useState<ReportReason>(video.reasons[0] ?? "other");
  const [message, setMessage] = useState(() => removalTemplateFor(reason, templates, t));
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);

  const chooseReason = (next: ReportReason) => {
    setReason(next);
    setMessage(removalTemplateFor(next, templates, t));
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (trimmed) onConfirm({ decision: { reason, message: trimmed }, saveAsTemplate });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="removal-reason" className="text-xs font-medium text-muted-foreground">
          {t.adminRemoveReason}
        </label>
        <select
          id="removal-reason"
          value={reason}
          onChange={(event) => chooseReason(event.target.value as ReportReason)}
          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {REPORT_REASONS.map((option) => (
            <option key={option} value={option}>
              {reasonLabels[option]}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="removal-message" className="text-xs font-medium text-muted-foreground">
          {t.adminRemoveMessage}
        </label>
        <Textarea
          id="removal-message"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={MAX_REMOVAL_MESSAGE_LENGTH}
          className="min-h-[110px]"
          required
        />
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={saveAsTemplate}
          onChange={(event) => setSaveAsTemplate(event.target.checked)}
          className="accent-primary"
        />
        {t.adminSaveTemplate}
      </label>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          {t.btnCancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={busy || !message.trim()}>
          <Trash2 className="size-4" />
          {t.adminRemoveConfirm}
        </Button>
      </div>
    </form>
  );
}

export function AdminRemoveVideoDialog({ video, ...formProps }: AdminRemoveVideoDialogProps) {
  const { t } = useI18n();
  const title = video?.title || video?.videoId || "";

  return (
    <Dialog open={video !== null} onOpenChange={(open) => !open && formProps.onCancel()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{withParams(t.adminRemoveTitle, { title })}</DialogTitle>
          <DialogDescription>{t.adminRemoveDesc}</DialogDescription>
        </DialogHeader>
        {video && <RemovalForm key={video.videoId} video={video} {...formProps} />}
      </DialogContent>
    </Dialog>
  );
}
