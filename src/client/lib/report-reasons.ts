import type { ReportReason } from "../../shared/types";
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
