import { Film, Radio, Search, SlidersHorizontal, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { type PublicOrUnlistedVideo, compareBySeedersThenNewest } from "../../shared/types";
import { GalleryPagination } from "../components/GalleryPagination";
import { VideoCard } from "../components/VideoCard";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { useI18n } from "../i18n/context";
import { paginate } from "../lib/pagination";

type SortMode = "newest" | "seeders" | "size";

/** Divides evenly into the 1-, 2- and 3-column grid layouts. */
const VIDEOS_PER_PAGE = 12;

const SORT_COMPARATORS: Record<
  SortMode,
  (a: PublicOrUnlistedVideo, b: PublicOrUnlistedVideo) => number
> = {
  seeders: compareBySeedersThenNewest,
  size: (a, b) => b.fileSize - a.fileSize,
  newest: (a, b) => b.createdAt - a.createdAt,
};

interface GalleryPageProps {
  videos: PublicOrUnlistedVideo[];
  loading: boolean;
  activeSeedIds: string[];
  onSelectVideo: (videoId: string) => void;
  onOpenUpload: () => void;
  onOpenMySeeds: () => void;
}

export function GalleryPage({
  videos,
  loading,
  activeSeedIds,
  onSelectVideo,
  onOpenUpload,
  onOpenMySeeds,
}: GalleryPageProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortMode>("seeders");
  const [requestedPage, setRequestedPage] = useState(1);
  const gridSectionRef = useRef<HTMLElement>(null);

  const changeQuery = (value: string) => {
    setQuery(value);
    setRequestedPage(1);
  };
  const changeOnlineOnly = (value: boolean) => {
    setOnlineOnly(value);
    setRequestedPage(1);
  };
  const changeSortBy = (value: SortMode) => {
    setSortBy(value);
    setRequestedPage(1);
  };
  const changePage = (value: number) => {
    setRequestedPage(value);
    gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (onlineOnly && v.seederCount === 0 && !activeSeedIds.includes(v.id)) {
        return false;
      }
      if (q && !v.title.toLowerCase().includes(q) && !v.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return list.sort(SORT_COMPARATORS[sortBy]);
  }, [videos, query, onlineOnly, sortBy, activeSeedIds]);

  // Live deletions can shrink the list, so paginate() clamps the requested page.
  const { items: pageVideos, page, pageCount } = paginate(filtered, requestedPage, VIDEOS_PER_PAGE);

  return (
    <div>
      <section className="cinema-grid relative overflow-hidden border-b border-border/70">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="max-w-3xl space-y-5">
            <Badge variant="default" className="border-primary/30 px-3 py-1 font-mono text-[11px]">
              <span className="size-1.5 rounded-full bg-primary animate-live-dot" />
              {t.heroBadge}
            </Badge>

            <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-normal text-foreground sm:text-5xl lg:text-6xl">
              {t.heroTitle}
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t.heroSubtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                size="lg"
                onClick={onOpenUpload}
                className="font-semibold shadow-lg shadow-primary/20"
              >
                <Upload className="size-4" />
                {t.heroCtaUpload}
              </Button>
              <Button size="lg" variant="outline" onClick={onOpenMySeeds}>
                <Radio className="size-4 text-emerald-500" />
                {t.heroCtaHow}
                {activeSeedIds.length > 0 && (
                  <span className="ml-1 font-mono text-xs text-emerald-500">
                    ({activeSeedIds.length})
                  </span>
                )}
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Gallery controls & grid */}
      <section ref={gridSectionRef} className="mx-auto max-w-7xl scroll-mt-20 px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium">
              <Switch id="filter-online" checked={onlineOnly} onCheckedChange={changeOnlineOnly} />
              <label htmlFor="filter-online" className="cursor-pointer">
                {t.filterOnlineOnly}
              </label>
            </div>

            <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs">
              <SlidersHorizontal className="size-3.5 text-muted-foreground" />
              <select
                value={sortBy}
                onChange={(e) => changeSortBy(e.target.value as SortMode)}
                className="bg-transparent font-medium text-foreground focus:outline-none cursor-pointer"
              >
                <option value="seeders" className="bg-card text-foreground">
                  {t.sortSeeders}
                </option>
                <option value="newest" className="bg-card text-foreground">
                  {t.sortNewest}
                </option>
                <option value="size" className="bg-card text-foreground">
                  {t.sortSize}
                </option>
              </select>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="aspect-video animate-pulse rounded-xl border border-border bg-secondary/40"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 py-20 text-center">
            <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
              <Film className="size-7" />
            </div>
            <h2 className="font-display text-lg font-bold text-foreground">
              {videos.length === 0 ? t.emptyGalleryTitle : t.emptySearchTitle}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {videos.length === 0 ? t.emptyGalleryDesc : t.emptySearchDesc}
            </p>
            {videos.length === 0 && (
              <Button className="mt-5" onClick={onOpenUpload}>
                <Upload className="size-4" />
                {t.heroCtaUpload}
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {pageVideos.map((video) => (
                <VideoCard
                  key={video.id}
                  video={video}
                  isLocalSeeder={activeSeedIds.includes(video.id)}
                  onSelect={onSelectVideo}
                />
              ))}
            </div>
            <GalleryPagination page={page} pageCount={pageCount} onPageChange={changePage} />
          </>
        )}
      </section>
    </div>
  );
}
