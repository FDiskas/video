import { useCallback, useEffect, useState } from "react";
import type { PublicOrUnlistedVideo, ServerWsMessage } from "../shared/types";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { MySeedsDrawer } from "./components/MySeedsDrawer";
import { RemovedSeedsNotice } from "./components/RemovedSeedsNotice";
import { SeedResumeBanner } from "./components/SeedResumeBanner";
import { UploadDialog } from "./components/UploadDialog";
import { I18nProvider } from "./i18n/context";
import { swarmManager } from "./lib/p2p-engine";
import { ensureServiceWorker } from "./lib/sw-bridge";
import { trackerWs } from "./lib/ws-client";
import { GalleryPage } from "./pages/GalleryPage";
import { WatchPage } from "./pages/WatchPage";

const THEME_KEY = "video.theme";

type Theme = "dark" | "light";

function getVideoIdFromPath(pathname: string): string | null {
  const match = /^\/v\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  return "dark";
}

function VideoAppInner() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(() =>
    getVideoIdFromPath(window.location.pathname),
  );
  const [videos, setVideos] = useState<PublicOrUnlistedVideo[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(true);
  const [activeSeedIds, setActiveSeedIds] = useState<string[]>(swarmManager.listActiveIds());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mySeedsOpen, setMySeedsOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    void ensureServiceWorker();
  }, []);

  useEffect(() => {
    return swarmManager.subscribe(() => {
      setActiveSeedIds(swarmManager.listActiveIds());
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveVideoId(getVideoIdFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname + window.location.hash !== path) {
      window.history.pushState({}, "", path);
    }
    const cleanPath = path.split("#")[0];
    setActiveVideoId(getVideoIdFromPath(cleanPath));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleVideoDeleted = useCallback(
    (deletedId: string) => {
      setVideos((prev) => prev.filter((v) => v.id !== deletedId));
      if (deletedId === activeVideoId) navigate("/");
    },
    [activeVideoId, navigate],
  );

  // Fetch public gallery + subscribe to live WebSocket stats/events
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/videos");
        if (!res.ok) return;
        const json = (await res.json()) as { videos: PublicOrUnlistedVideo[] };
        if (!cancelled) {
          setVideos(json.videos);
        }
      } finally {
        if (!cancelled) setLoadingGallery(false);
      }
    })();

    const handleWs = (msg: ServerWsMessage) => {
      if (msg.type === "gallery-stats") {
        setVideos((prev) =>
          prev.map((v) => {
            const st = msg.stats[v.id];
            return {
              ...v,
              seederCount: st?.seeders ?? 0,
              peerCount: st?.peers ?? 0,
            };
          }),
        );
      } else if (msg.type === "video-stats") {
        setVideos((prev) =>
          prev.map((v) =>
            v.id === msg.videoId ? { ...v, seederCount: msg.seeders, peerCount: msg.peers } : v,
          ),
        );
      } else if (msg.type === "video-created") {
        setVideos((prev) => {
          if (prev.some((v) => v.id === msg.video.id)) return prev;
          return [msg.video, ...prev];
        });
      } else if (msg.type === "video-deleted") {
        setVideos((prev) => prev.filter((v) => v.id !== msg.videoId));
      }
    };

    const unsub = trackerWs.subscribe(handleWs);
    const unsubOpen = trackerWs.onOpen(() => {
      trackerWs.send({ type: "subscribe-gallery" });
    });
    trackerWs.send({ type: "subscribe-gallery" });

    return () => {
      cancelled = true;
      unsub();
      unsubOpen();
      trackerWs.send({ type: "unsubscribe-gallery" });
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Header
        activeSeedCount={activeSeedIds.length}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
        onNavigateHome={() => navigate("/")}
        onOpenUpload={() => setUploadOpen(true)}
        onOpenMySeeds={() => setMySeedsOpen(true)}
      />

      <RemovedSeedsNotice />
      <SeedResumeBanner />

      <main className="flex-1">
        {activeVideoId ? (
          <WatchPage
            videoId={activeVideoId}
            onBack={() => navigate("/")}
            onDeleted={handleVideoDeleted}
          />
        ) : (
          <GalleryPage
            videos={videos}
            loading={loadingGallery}
            activeSeedIds={activeSeedIds}
            onSelectVideo={(id) => navigate(`/v/${encodeURIComponent(id)}`)}
            onOpenUpload={() => setUploadOpen(true)}
            onOpenMySeeds={() => setMySeedsOpen(true)}
          />
        )}
      </main>

      <Footer />

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onPublished={(videoId) => navigate(`/v/${encodeURIComponent(videoId)}`)}
      />

      <MySeedsDrawer
        open={mySeedsOpen}
        onOpenChange={setMySeedsOpen}
        onNavigateVideo={(videoId) => navigate(`/v/${encodeURIComponent(videoId)}`)}
        onDeletedVideo={handleVideoDeleted}
      />
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <VideoAppInner />
    </I18nProvider>
  );
}
