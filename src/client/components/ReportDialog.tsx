import { Flag } from "lucide-react";
import { type FormEvent, useState } from "react";
import { REPORT_REASONS, type ReportPayload, type ReportReason } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { reportReasonLabels } from "../lib/report-reasons";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

const MAX_DETAILS_LENGTH = 1000;
const MAX_CONTACT_LENGTH = 200;

type SendState = "idle" | "sending" | "sent" | "failed";

interface ReportDialogProps {
  videoId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ReportDialog({ videoId, open, onOpenChange }: ReportDialogProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState<ReportReason>("illegal");
  const [details, setDetails] = useState("");
  const [contact, setContact] = useState("");
  const [goodFaith, setGoodFaith] = useState(false);
  const [state, setState] = useState<SendState>("idle");

  const reasonLabels = reportReasonLabels(t);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setDetails("");
      setContact("");
      setGoodFaith(false);
      setState("idle");
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!goodFaith) return;
    setState("sending");
    const payload: ReportPayload = {
      reason,
      details: details.trim(),
      contact: contact.trim(),
      goodFaith: true,
    };
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setState(res.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Flag className="size-5 text-destructive" />
            {t.reportTitle}
          </DialogTitle>
          <DialogDescription>{t.reportDesc}</DialogDescription>
        </DialogHeader>

        {state === "sent" ? (
          <div className="space-y-4">
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400">
              {t.reportSent}
            </p>
            <div className="flex justify-end">
              <Button onClick={() => handleOpenChange(false)}>{t.removedSeedDismiss}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-medium text-muted-foreground">
                {t.reportReasonLabel}
              </legend>
              {REPORT_REASONS.map((option) => (
                <label key={option} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="report-reason"
                    value={option}
                    checked={reason === option}
                    onChange={() => setReason(option)}
                    className="accent-primary"
                  />
                  {reasonLabels[option]}
                </label>
              ))}
            </fieldset>

            <div>
              <label
                htmlFor="report-details"
                className="mb-1 block text-xs font-medium text-muted-foreground"
              >
                {t.reportDetails}
              </label>
              <Textarea
                id="report-details"
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                maxLength={MAX_DETAILS_LENGTH}
                className="min-h-[80px]"
              />
            </div>

            <div>
              <label
                htmlFor="report-contact"
                className="mb-1 block text-xs font-medium text-muted-foreground"
              >
                {t.reportContact}
              </label>
              <Input
                id="report-contact"
                type="email"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={MAX_CONTACT_LENGTH}
                autoComplete="email"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={goodFaith}
                onChange={(e) => setGoodFaith(e.target.checked)}
                className="mt-1 accent-primary"
                required
              />
              {t.reportGoodFaith}
            </label>

            {state === "failed" && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {t.reportFailed}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                {t.btnCancel}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={state === "sending" || !goodFaith}
              >
                {t.btnSendReport}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
