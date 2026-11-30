import type { ModerationTemplates, ReportReason } from "../../shared/types";
import type { translate } from "../i18n/translate";

export function reportReasonLabels(t: typeof translate): Record<ReportReason, string> {
  return {
    illegal: t.reportReasonIllegal,
    copyright: t.reportReasonCopyright,
    violence: t.reportReasonViolence,
    spam: t.reportReasonSpam,
    other: t.reportReasonOther,
  };
}

function defaultRemovalTemplates(t: typeof translate): Record<ReportReason, string> {
  return {
    illegal: t.adminTemplateIllegal,
    copyright: t.adminTemplateCopyright,
    violence: t.adminTemplateViolence,
    spam: t.adminTemplateSpam,
    other: t.adminTemplateOther,
  };
}

/** The saved template of the reason, or the built-in text when the admin saved none. */
export function removalTemplateFor(
  reason: ReportReason,
  saved: ModerationTemplates,
  t: typeof translate,
): string {
  return saved[reason] ?? defaultRemovalTemplates(t)[reason];
}
