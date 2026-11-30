import type { AdminStats } from "../../shared/types";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { formatBytes } from "../lib/utils";
import { Card } from "./ui/card";

interface StatTileProps {
  label: string;
  value: string | number;
  detail?: string;
}

function StatTile({ label, value, detail }: StatTileProps) {
  return (
    <Card className="p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</div>
      {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
    </Card>
  );
}

export function AdminStatsGrid({ stats }: { stats: AdminStats }) {
  const { t } = useI18n();
  const { videos, swarm } = stats;
  const totalVideos = videos.public + videos.unlisted + videos.encrypted;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
      <StatTile
        label={t.adminStatVideos}
        value={totalVideos}
        detail={withParams(t.adminStatVideosDetail, videos)}
      />
      <StatTile label={t.adminStatSize} value={formatBytes(stats.totalVideoBytes)} />
      <StatTile
        label={t.adminStatSwarm}
        value={swarm.activeVideos}
        detail={withParams(t.adminStatSwarmDetail, {
          seeded: swarm.seededVideos,
          peers: swarm.peers,
        })}
      />
      <StatTile
        label={t.adminStatReports}
        value={stats.reports}
        detail={withParams(t.adminStatReportsDetail, {
          lastDay: stats.reportsLastDay,
          videos: stats.reportedVideos,
        })}
      />
      <StatTile label={t.adminStatExpired} value={stats.expiredVideos} />
      <StatTile label={t.adminStatRemoved} value={stats.removedVideos} />
    </div>
  );
}
