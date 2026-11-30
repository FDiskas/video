import type { AdminReport, ReportReason, VideoRemoval, VideoVisibility } from "../../shared/types";

export interface ReportedVideo {
  videoId: string;
  title: string | null;
  visibility: VideoVisibility;
  seederCount: number;
  /** Set when the administrator removed the video; its reports stay as the record. */
  removal: VideoRemoval | null;
  /** Newest first. */
  reports: AdminReport[];
  reasons: ReportReason[];
  latestReportAt: number;
}

function isRemoved(video: ReportedVideo): boolean {
  return video.removal !== null;
}

/** Videos that still wait for a decision come first; inside each group the newest report wins. */
function compareReportedVideos(a: ReportedVideo, b: ReportedVideo): number {
  return Number(isRemoved(a)) - Number(isRemoved(b)) || b.latestReportAt - a.latestReportAt;
}

function toReportedVideo(reports: AdminReport[]): ReportedVideo {
  const newestFirst = [...reports].sort((a, b) => b.createdAt - a.createdAt);
  const [latest] = newestFirst;
  return {
    videoId: latest.videoId,
    title: latest.videoTitle,
    visibility: latest.videoVisibility,
    seederCount: latest.seederCount,
    removal: latest.removal,
    reports: newestFirst,
    reasons: [...new Set(newestFirst.map((report) => report.reason))],
    latestReportAt: latest.createdAt,
  };
}

export function groupReportsByVideo(reports: readonly AdminReport[]): ReportedVideo[] {
  const byVideo = new Map<string, AdminReport[]>();
  for (const report of reports) {
    const group = byVideo.get(report.videoId);
    if (group) group.push(report);
    else byVideo.set(report.videoId, [report]);
  }
  return [...byVideo.values()].map(toReportedVideo).sort(compareReportedVideos);
}
