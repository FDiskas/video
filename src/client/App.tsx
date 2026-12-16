import { useCallback, useEffect, useState } from "react";
import type { PublicOrUnlistedVideo, ServerWsMessage } from "../shared/types";
import { Footer, type PrivacySection } from "./components/Footer";
import { Header } from "./components/Header";
import { MySeedsDrawer } from "./components/MySeedsDrawer";
import { OfflineNotice } from "./components/OfflineNotice";
import { PrivacyNotice } from "./components/PrivacyNotice";
import { RemovedSeedsNotice } from "./components/RemovedSeedsNotice";
import { SeedResumeBanner } from "./components/SeedResumeBanner";
import { UpdateBanner } from "./components/UpdateBanner";
import { UploadDialog } from "./components/UploadDialog";
import { I18nProvider } from "./i18n/context";
import { startOwnerHeartbeat } from "./lib/owner-heartbeat";
import { swarmManager } from "./lib/p2p-engine";
import { ensureServiceWorker } from "./lib/sw-bridge";
import { useTheme } from "./lib/use-theme";
import { trackerWs } from "./lib/ws-client";
import { AdminPage } from "./pages/AdminPage";
import { GalleryPage } from "./pages/GalleryPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { WatchPage } from "./pages/WatchPage";

const PRIVACY_PATH = "/privacy";
const ADMIN_PATH = "/admin";

type Route = { page: "gallery" } | { page: "watch"; videoId: string } | { page: "privacy" };

function routeFromPath(pathname: string): Route {
  if (pathname === PRIVACY_PATH) return { page: "privacy" };
  const match = /^\/v\/([^/]+)$/.exec(pathname);
  return match ? { page: "watch", videoId: decodeURIComponent(match[1]) } : { page: "gallery" };
}

function VideoAppInner() {
  const { theme, toggleTheme } = useTheme();
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));
  const [videos, setVideos] = useState<PublicOrUnlistedVideo[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(true);
  const [activeSeedIds, setActiveSeedIds] = useState<string[]>(swarmManager.listActiveIds());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mySeedsOpen, setMySeedsOpen] = useState(false);
  const activeVideoId = route.page === "watch" ? route.videoId : null;

  useEffect(() => {
    void ensureServiceWorker();
    startOwnerHeartbeat();
  }, []);

  useEffect(() => {
    return swarmManager.subscribe(() => {
      setActiveSeedIds(swarmManager.listActiveIds());
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(routeFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname + window.location.hash !== path) {
      window.history.pushState({}, "", path);
    }
    const [cleanPath, sectionId] = path.split("#");
    setRoute(routeFromPath(cleanPath));
    // The next frame sees the new page, so the section element exists.
    requestAnimationFrame(() => {
      const section = sectionId ? document.getElementById(sectionId) : null;
      if (section) section.scrollIntoView({ behavior: "smooth" });
      else window.scrollTo({ top: 0, behavior: "smooth" });
    });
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
      } catch {
        // Offline with no saved list: the gallery stays empty and the offline notice explains it.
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

  const openPrivacy = (section?: PrivacySection) =>
    navigate(section ? `${PRIVACY_PATH}#${section}` : PRIVACY_PATH);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Header
        activeSeedCount={activeSeedIds.length}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigateHome={() => navigate("/")}
        onOpenUpload={() => setUploadOpen(true)}
        onOpenMySeeds={() => setMySeedsOpen(true)}
      />

      <OfflineNotice />
      {route.page !== "privacy" && <PrivacyNotice onOpenPrivacy={() => openPrivacy()} />}
      <RemovedSeedsNotice />
      <SeedResumeBanner />

      <main className="flex-1">
        {route.page === "watch" && (
          <WatchPage
            videoId={route.videoId}
            onBack={() => navigate("/")}
            onDeleted={handleVideoDeleted}
          />
        )}
        {route.page === "privacy" && <PrivacyPage onBack={() => navigate("/")} />}
        {route.page === "gallery" && (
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

      <Footer onOpenPrivacy={openPrivacy} />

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

/** The admin page runs alone: no gallery socket, no seeding, no app chrome. */
export function App() {
  const isAdminPage = window.location.pathname === ADMIN_PATH;
  return (
    <I18nProvider>
      {isAdminPage ? <AdminPage /> : <VideoAppInner />}
      <UpdateBanner />
    </I18nProvider>
  );
}
