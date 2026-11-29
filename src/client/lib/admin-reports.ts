import type { AdminReport, ReportReason, VideoVisibility } from "../../shared/types";

export interface ReportedVideo {
  videoId: string;
  title: string | null;
  /** Null when the video was already deleted. */
  visibility: VideoVisibility | null;
  seederCount: number;
  /** Newest first. */
  reports: AdminReport[];
  reasons: ReportReason[];
  latestReportAt: number;
}

function isDeleted(video: ReportedVideo): boolean {
  return video.visibility === null;
}

/** Videos that still exist come first; inside each group the newest report wins. */
function compareReportedVideos(a: ReportedVideo, b: ReportedVideo): number {
  return Number(isDeleted(a)) - Number(isDeleted(b)) || b.latestReportAt - a.latestReportAt;
}

function toReportedVideo(reports: AdminReport[]): ReportedVideo {
  const newestFirst = [...reports].sort((a, b) => b.createdAt - a.createdAt);
  const [latest] = newestFirst;
  return {
    videoId: latest.videoId,
    title: latest.videoTitle,
    visibility: latest.videoVisibility,
    seederCount: latest.seederCount,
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
