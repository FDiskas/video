import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Download,
  EyeOff,
  Flag,
  FolderUp,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  MessageSquare,
  Radio,
  ShieldAlert,
  Trash2,
  Users,
} from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { SITE_TITLE, videoPageTitle } from "../../shared/site";
import type {
  ChatMessage,
  ClearVideoMeta,
  EncryptedVideoRecord,
  VideoRecord,
  VideoRemoval,
} from "../../shared/types";
import { parseClearMeta } from "../../shared/video-validation";
import { P2PChat } from "../components/P2PChat";
import { RemovedVideoNotice } from "../components/RemovedVideoNotice";
import { ReportDialog } from "../components/ReportDialog";
import { StreamVideo } from "../components/StreamVideo";
import { ToolbarAction } from "../components/ToolbarAction";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { countUnreadMessages, formatUnreadBadge } from "../lib/chat-unread";
import {
  type EncryptionContext,
  decryptMetadata,
  deriveKeyFromPassword,
  exportKeyToBase64Url,
  fromBase64Url,
  importKeyFromBase64Url,
} from "../lib/crypto";
import { createDownloadedCopyRecord, planDownloadedCopySave } from "../lib/downloaded-copy";
import { computeFileFingerprint } from "../lib/fingerprint";
import { getIceConfig, isRelayOnlyPreferred, setRelayOnlyPreferred } from "../lib/network-privacy";
import { useP2pConsent } from "../lib/p2p-consent";
import { type SwarmTelemetry, VideoSwarmSession, swarmManager } from "../lib/p2p-engine";
import { fetchPieceHashes } from "../lib/piece-hashes";
import { forgetSeed } from "../lib/seed-resume";
import {
  type SavedSeedRecord,
  getSeedRecord,
  removeSeedRecord,
  saveSeedRecord,
} from "../lib/seed-store";
import { isServiceWorkerSupported } from "../lib/sw-bridge";
import { formatBytes, formatDuration, formatRelativeTime, formatSpeed } from "../lib/utils";
import { readRemoval } from "../lib/video-status";

interface WatchPageProps {
  videoId: string;
  onBack: () => void;
  onDeleted: (videoId: string) => void;
}

function parseKeyFromHash(): string | null {
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  return params.get("key");
}

/** Decrypts and checks the metadata; the server could not check it, so it may be hostile. */
async function openEncryptedMeta(
  key: CryptoKey,
  record: EncryptedVideoRecord,
): Promise<ClearVideoMeta> {
  const meta = parseClearMeta(
    await decryptMetadata(key, record.encryptedMeta, record.encryptedMetaIv),
  );
  if (!meta) throw new InvalidMetadataError();
  return meta;
}

class InvalidMetadataError extends Error {
  constructor() {
    super("Invalid video metadata");
  }
}

function useRelayOnlySetting(): {
  available: boolean;
  enabled: boolean;
  toggle: (on: boolean) => void;
} {
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(isRelayOnlyPreferred);
  useEffect(() => {
    let cancelled = false;
    void getIceConfig().then((config) => {
      if (!cancelled) setAvailable(config.relayOnlyAllowed);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const toggle = (on: boolean) => {
    setRelayOnlyPreferred(on);
    setEnabled(on);
  };
  return { available, enabled, toggle };
}

/** Shows the video title in the browser tab while the page is open. */
function useDocumentTitle(videoTitle: string | undefined): void {
  useEffect(() => {
    if (!videoTitle) return;
    document.title = videoPageTitle(videoTitle);
    return () => {
      document.title = SITE_TITLE;
    };
  }, [videoTitle]);
}

/** Counts peer messages that arrived while the chat panel was closed. */
function useUnreadChatCount(session: VideoSwarmSession | null, isChatOpen: boolean): number {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lastSeenId, setLastSeenId] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setMessages([]);
      return;
    }
    return session.subscribeChat(setMessages);
  }, [session]);

  const newestId = messages.at(-1)?.id ?? null;
  useEffect(() => {
    if (isChatOpen) setLastSeenId(newestId);
  }, [isChatOpen, newestId]);

  return isChatOpen ? 0 : countUnreadMessages(messages, lastSeenId);
}

/** Shown in the video stage until the viewer agrees to join the swarm. */
function P2pConsentPrompt({ onAccept }: { onAccept: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 p-6 text-center">
      <ShieldAlert className="size-8 text-primary" />
      <h2 className="font-display text-lg font-bold text-white">{t.p2pConsentTitle}</h2>
      <p className="max-w-lg text-sm text-white/75">{t.p2pConsentText}</p>
      <Button onClick={onAccept}>
        <Users className="size-4" />
        {t.p2pConsentButton}
      </Button>
      <p className="text-xs text-white/60">
        {t.p2pConsentRemembered}{" "}
        <a
          href="/privacy#peers"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-white"
        >
          {t.privacyLink}
        </a>
      </p>
    </div>
  );
}

/** Matches the Tailwind `lg` breakpoint, where the chat sits beside the video. */
const SIDE_BY_SIDE_LAYOUT_QUERY = "(min-width: 64rem)";

/** On narrow screens the chat opens below the video, so the page scrolls down to it. */
function useScrollToOpenedChat(isChatOpen: boolean): RefObject<HTMLDivElement | null> {
  const chatRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isChatOpen || window.matchMedia(SIDE_BY_SIDE_LAYOUT_QUERY).matches) return;
    chatRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [isChatOpen]);
  return chatRef;
}

export function WatchPage({ videoId, onBack, onDeleted }: WatchPageProps) {
  const { t, language } = useI18n();
  const localSeedInputRef = useRef<HTMLInputElement>(null);

  const [record, setRecord] = useState<VideoRecord | null>(null);
  const [meta, setMeta] = useState<ClearVideoMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [removal, setRemoval] = useState<VideoRemoval | null>(null);
  const p2pConsent = useP2pConsent();

  const [savedSeed, setSavedSeed] = useState<SavedSeedRecord | null>(null);
  const [encryptionCtx, setEncryptionCtx] = useState<EncryptionContext | null>(null);
  const [keyBase64Url, setKeyBase64Url] = useState<string | null>(null);

  const [passwordInput, setPasswordInput] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [session, setSession] = useState<VideoSwarmSession | null>(null);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<SwarmTelemetry | null>(null);

  const [copiedField, setCopiedField] = useState<"share" | "oneclick" | null>(null);
  const [seedFeedback, setSeedFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [pieceHashes, setPieceHashes] = useState<Uint8Array | null>(null);
  const [metadataInvalid, setMetadataInvalid] = useState(false);
  const relayOnly = useRelayOnlySetting();
  const unreadChatCount = useUnreadChatCount(session, isChatOpen);
  const chatRef = useScrollToOpenedChat(isChatOpen);
  useDocumentTitle(meta?.title);

  // 1. Load metadata from Bun server + local seed info from IndexedDB
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setRemoval(null);
    setRecord(null);
    setMeta(null);
    setEncryptionCtx(null);
    setKeyBase64Url(null);
    setUnlockError(null);
    setStreamUrl(null);
    setSession(null);
    setTelemetry(null);
    setPieceHashes(null);
    setMetadataInvalid(false);

    (async () => {
      try {
        const [res, localRecord] = await Promise.all([
          fetch(`/api/videos/${encodeURIComponent(videoId)}`),
          getSeedRecord(videoId).catch(() => null),
        ]);

        if (cancelled) return;
        setSavedSeed(localRecord);

        if (!res.ok) {
          const decision = await readRemoval(res);
          if (cancelled) return;
          setRemoval(decision);
          setNotFound(true);
          setLoading(false);
          return;
        }

        const json = (await res.json()) as { video: VideoRecord };
        const rec = json.video;
        if (rec.hasPieceHashes) {
          const hashes = await fetchPieceHashes(rec.id, rec.pieceCount);
          if (cancelled) return;
          if (!hashes) throw new Error("Piece hashes are missing");
          setPieceHashes(hashes);
        }
        setRecord(rec);

        if (rec.visibility !== "encrypted") {
          setMeta({
            title: rec.title,
            description: rec.description,
            fileName: rec.fileName,
            mimeType: rec.mimeType,
            duration: rec.duration,
            width: rec.width,
            height: rec.height,
            sprite: rec.sprite,
          });
        } else {
          // Try auto-unlock from #key= URL fragment or local saved seed key
          const candidateKeyB64 = parseKeyFromHash() ?? localRecord?.keyBase64Url ?? null;
          if (candidateKeyB64) {
            try {
              const key = await importKeyFromBase64Url(candidateKeyB64);
              const decrypted = await openEncryptedMeta(key, rec);
              if (!cancelled) {
                setMeta(decrypted);
                setEncryptionCtx({ key, salt: fromBase64Url(rec.salt) });
                setKeyBase64Url(candidateKeyB64);
              }
            } catch (err) {
              if (err instanceof InvalidMetadataError && !cancelled) setMetadataInvalid(true);
              // Otherwise the key is wrong; the user sees the password prompt.
            }
          }
        }
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [videoId]);

  // 2. Start or attach to WebRTC swarm session once metadata (+ key if encrypted) is ready
  useEffect(() => {
    if (!record || !meta) return;
    if (record.visibility === "encrypted" && !encryptionCtx) return;
    if (record.hasPieceHashes && !pieceHashes) return;

    const existing = swarmManager.get(record.id);
    if (!existing && !p2pConsent.given) return;

    let cancelled = false;
    let activeSession: VideoSwarmSession | null = null;

    if (existing) {
      activeSession = existing;
      if (encryptionCtx && !existing.isEncrypted) {
        existing.setEncryption(encryptionCtx);
      }
    } else {
      activeSession = new VideoSwarmSession({
        videoId: record.id,
        fileSize: record.fileSize,
        pieceSize: record.pieceSize,
        pieceCount: record.pieceCount,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        encryption: encryptionCtx,
        pieceHashes,
      });
      swarmManager.register(activeSession);
    }

    setSession(activeSession);
    setTelemetry(activeSession.getTelemetry());

    const unsub = activeSession.subscribe(() => {
      if (!cancelled && activeSession) {
        setTelemetry(activeSession.getTelemetry());
      }
    });

    (async () => {
      if (!activeSession) return;
      const url = activeSession.currentStreamUrl ?? (await activeSession.start());
      if (!cancelled) {
        setStreamUrl(url);
        setTelemetry(activeSession.getTelemetry());
      }
    })();

    return () => {
      cancelled = true;
      unsub();
      // A session that holds every piece keeps seeding in the background across SPA routes.
      // Viewer sessions that are still downloading, or have seeding off, end with the page.
      if (activeSession && !activeSession.isLocalSeeder && !activeSession.seedsInBackground) {
        swarmManager.stop(record.id);
      }
    };
  }, [record, meta, encryptionCtx, pieceHashes, p2pConsent.given]);

  // 3. A finished download is remembered, so the next visit seeds it again from the OPFS cache
  const isDownloadComplete = Boolean(
    telemetry && !telemetry.isLocalSeeder && telemetry.completedPieces === telemetry.pieceCount,
  );
  const seedingEnabled = telemetry?.seedingEnabled ?? false;
  useEffect(() => {
    if (!isDownloadComplete || !record || !meta) return;
    const next = planDownloadedCopySave(savedSeed, seedingEnabled, () =>
      createDownloadedCopyRecord({ record, meta, keyBase64Url }),
    );
    if (!next) return;
    void saveSeedRecord(next)
      .then(() => setSavedSeed(next))
      .catch(() => {});
  }, [isDownloadComplete, seedingEnabled, record, meta, keyBase64Url, savedSeed]);

  const clearDownloadedPieces = async () => {
    await session?.clearOpfsCache();
    if (!savedSeed?.isDownloadedCopy) return;
    await removeSeedRecord(savedSeed.videoId).catch(() => {});
    setSavedSeed(null);
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!record || record.visibility !== "encrypted" || !passwordInput) return;
    setUnlocking(true);
    setUnlockError(null);

    try {
      const saltBytes = fromBase64Url(record.salt);
      const key = await deriveKeyFromPassword(passwordInput, saltBytes);
      const decrypted = await openEncryptedMeta(key, record);
      const exportedKey = await exportKeyToBase64Url(key);
      setEncryptionCtx({ key, salt: saltBytes });
      setKeyBase64Url(exportedKey);
      setMeta(decrypted);
    } catch (err) {
      setUnlockError(err instanceof InvalidMetadataError ? t.metadataInvalid : t.wrongPassword);
    } finally {
      setUnlocking(false);
    }
  };

  const handleAttachLocalFile = async (file: File) => {
    if (!record || !session) return;
    setSeedFeedback(null);
    const fp = await computeFileFingerprint(file);
    if (fp !== record.fingerprint) {
      setSeedFeedback({ type: "err", text: t.fingerprintMismatch });
      return;
    }
    session.attachLocalFile(file);
    setSeedFeedback({ type: "ok", text: t.seedingMatched });
  };

  const handleCopy = async (kind: "share" | "oneclick") => {
    const base = `${window.location.origin}/v/${videoId}`;
    const url = kind === "oneclick" && keyBase64Url ? `${base}#key=${keyBase64Url}` : base;
    await navigator.clipboard.writeText(url);
    setCopiedField(kind);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleDownload = async () => {
    if (!session || downloadProgress !== null) return;
    setDownloadProgress(0);
    try {
      await session.downloadFullFile((pct) => setDownloadProgress(pct));
    } catch {
      // user may have cancelled save picker
    } finally {
      setDownloadProgress(null);
    }
  };

  const handleDelete = async () => {
    if (!savedSeed?.ownerToken) return;
    if (!window.confirm(t.confirmDelete)) return;
    await fetch(`/api/videos/${encodeURIComponent(videoId)}`, {
      method: "DELETE",
      headers: { "x-owner-token": savedSeed.ownerToken },
    });
    await forgetSeed(videoId);
    onDeleted(videoId);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div className="aspect-video w-full max-w-4xl animate-pulse rounded-2xl border border-border bg-secondary/40" />
      </div>
    );
  }

  if (removal) return <RemovedVideoNotice removal={removal} onBack={onBack} />;

  if (notFound || !record) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-24 text-center">
        <AlertCircle className="mb-3 size-10 text-muted-foreground" />
        <h2 className="font-display text-xl font-bold">{t.videoNotFound}</h2>
        <Button variant="outline" className="mt-5" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {t.backToGallery}
        </Button>
      </div>
    );
  }

  // Encrypted Password Gate
  if (record.visibility === "encrypted" && !meta) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <Button variant="ghost" size="sm" onClick={onBack} className="mb-4">
          <ArrowLeft className="size-4" />
          {t.backToGallery}
        </Button>

        <Card className="border-rose-500/30">
          <CardHeader>
            <div className="mb-2 flex size-12 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <Lock className="size-6" />
            </div>
            <CardTitle>{t.encryptedGateTitle}</CardTitle>
            <CardDescription>{t.encryptedGateDesc}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3">
              <Input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder={t.unlockPasswordPlaceholder}
                autoFocus
              />
              {(unlockError || metadataInvalid) && (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {unlockError ?? t.metadataInvalid}
                </p>
              )}
              <div className="flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span>{formatBytes(record.fileSize)}</span>
                <span>
                  {withParams(t.seederCount(record.seederCount), { count: record.seederCount })}
                </span>
              </div>
              <Button type="submit" className="w-full" disabled={unlocking || !passwordInput}>
                <KeyRound className="size-4" />
                {unlocking ? t.btnUnlocking : t.btnUnlock}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isOffline =
    telemetry &&
    telemetry.trackerSeeders === 0 &&
    !telemetry.isLocalSeeder &&
    telemetry.completedPieces < telemetry.pieceCount;
  const canClearCache = telemetry && !telemetry.isLocalSeeder && telemetry.cachedBytes > 0;
  const needsP2pConsent = !p2pConsent.given && !session;
  const completedPct = telemetry
    ? Math.round((telemetry.completedPieces / Math.max(1, telemetry.pieceCount)) * 100)
    : 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 sm:ml-0">
          <ArrowLeft className="size-4" />
          {t.backToGallery}
        </Button>

        <div className="flex items-center gap-1 sm:gap-2">
          <ToolbarAction
            variant={isChatOpen ? "secondary" : "outline"}
            aria-pressed={isChatOpen}
            onClick={() => setIsChatOpen((open) => !open)}
            className="relative"
            aria-label={
              unreadChatCount > 0
                ? `${t.chatTitle}, ${withParams(t.chatUnread, { count: unreadChatCount })}`
                : t.chatTitle
            }
            icon={
              <>
                <MessageSquare className="size-3.5" />
                {unreadChatCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold leading-none text-primary-foreground"
                  >
                    {formatUnreadBadge(unreadChatCount)}
                  </span>
                )}
              </>
            }
            label={t.chatTitle}
          />

          <ToolbarAction
            variant="outline"
            onClick={() => void handleCopy("share")}
            icon={
              copiedField === "share" ? (
                <Check className="size-3.5 text-emerald-500" />
              ) : (
                <Copy className="size-3.5" />
              )
            }
            label={copiedField === "share" ? t.copied : t.copyShareLink}
          />

          {record.visibility === "encrypted" && keyBase64Url && (
            <ToolbarAction
              variant="secondary"
              onClick={() => void handleCopy("oneclick")}
              icon={
                copiedField === "oneclick" ? (
                  <Check className="size-3.5 text-emerald-500" />
                ) : (
                  <KeyRound className="size-3.5 text-rose-400" />
                )
              }
              label={copiedField === "oneclick" ? t.copied : "1-click #key"}
            />
          )}

          {savedSeed?.ownerToken && (
            <ToolbarAction
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => void handleDelete()}
              icon={<Trash2 className="size-3.5" />}
              label={t.btnDeleteVideo}
            />
          )}

          <ToolbarAction
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => setIsReportOpen(true)}
            icon={<Flag className="size-3.5" />}
            label={t.btnReport}
          />
        </div>
      </div>

      <ReportDialog videoId={record.id} open={isReportOpen} onOpenChange={setIsReportOpen} />

      <div className="grid gap-6 lg:grid-cols-12">
        <div className={`space-y-4 ${isChatOpen ? "lg:col-span-8" : "lg:col-span-12"}`}>
          {!isServiceWorkerSupported() && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-300">
              {t.swUnsupported}
            </div>
          )}

          {/* Video stage */}
          <div className="relative overflow-hidden rounded-2xl border border-border bg-black shadow-2xl">
            {streamUrl ? (
              <StreamVideo key={streamUrl} src={streamUrl} />
            ) : needsP2pConsent ? (
              <P2pConsentPrompt onAccept={p2pConsent.give} />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center text-sm text-muted-foreground">
                {t.streamInitializing}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3.5 py-2.5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-1.5">
              <ShieldAlert className="mt-px size-3.5 shrink-0" />
              <span>
                {t.ipNotice}{" "}
                {!record.hasPieceHashes && (
                  <span className="text-amber-400">{t.legacyNoHashes} </span>
                )}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {t.privacyLink}
                </a>
              </span>
            </p>
            {relayOnly.available && (
              <div className="flex shrink-0 items-center gap-2" title={t.relayOnlyHint}>
                <Switch
                  id="toggle-relay-only"
                  checked={relayOnly.enabled}
                  onCheckedChange={relayOnly.toggle}
                />
                <label htmlFor="toggle-relay-only" className="cursor-pointer">
                  {t.relayOnlyLabel}
                </label>
              </div>
            )}
          </div>

          {/* Offline seeder notice + attach local file */}
          {isOffline && (
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-amber-300">{t.offlineBannerTitle}</p>
                <p className="text-xs text-muted-foreground">{t.offlineBannerDesc}</p>
              </div>
              <div className="shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => localSeedInputRef.current?.click()}
                >
                  <FolderUp className="size-4" />
                  {t.btnSeedLocalFile}
                </Button>
                <input
                  ref={localSeedInputRef}
                  type="file"
                  accept="video/*,.mkv,.mov,.mp4,.webm"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleAttachLocalFile(f);
                  }}
                />
              </div>
            </div>
          )}

          {seedFeedback && (
            <div
              className={`rounded-lg border px-3.5 py-2 text-xs ${
                seedFeedback.type === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }`}
            >
              {seedFeedback.text}
            </div>
          )}

          {/* Title, badges & download */}
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-start">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {record.visibility === "encrypted" ? (
                  <Badge variant="encrypted">
                    <Lock className="size-3" />
                    {t.badgeEncrypted}
                  </Badge>
                ) : record.visibility === "unlisted" ? (
                  <Badge variant="secondary">
                    <EyeOff className="size-3" />
                    {t.badgeUnlisted}
                  </Badge>
                ) : (
                  <Badge variant="outline">
                    <Globe className="size-3" />
                    {t.badgePublic}
                  </Badge>
                )}

                {telemetry && (telemetry.trackerSeeders > 0 || telemetry.isLocalSeeder) ? (
                  <Badge variant="live">
                    <span className="size-1.5 rounded-full bg-emerald-400 animate-live-dot" />
                    {withParams(
                      t.seederCount(
                        Math.max(telemetry.trackerSeeders, telemetry.isLocalSeeder ? 1 : 0),
                      ),
                      {
                        count: Math.max(telemetry.trackerSeeders, telemetry.isLocalSeeder ? 1 : 0),
                      },
                    )}
                  </Badge>
                ) : (
                  <Badge variant="offline">{t.statusOffline}</Badge>
                )}

                {telemetry?.isLocalSeeder && (
                  <Badge variant="default">
                    <Radio className="size-3" />
                    {t.badgeSeedingYou}
                  </Badge>
                )}
              </div>

              <h1 className="font-display text-2xl font-bold text-foreground wrap-break-word">
                {meta?.title}
              </h1>

              {meta?.description && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {meta.description}
                </p>
              )}

              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 font-mono text-xs text-muted-foreground">
                <span>
                  {t.videoMetaSize}:{" "}
                  <strong className="text-foreground">{formatBytes(record.fileSize)}</strong>
                </span>
                {meta && meta.duration > 0 && (
                  <span>
                    {t.videoMetaDuration}:{" "}
                    <strong className="text-foreground">{formatDuration(meta.duration)}</strong>
                  </span>
                )}
                <span>
                  {t.videoMetaPieces}:{" "}
                  <strong className="text-foreground">
                    {record.pieceCount} × {formatBytes(record.pieceSize)}
                  </strong>
                </span>
                <span>{formatRelativeTime(record.createdAt, language)}</span>
              </div>
            </div>

            <Button
              onClick={() => void handleDownload()}
              disabled={!session || downloadProgress !== null}
              className="shrink-0"
            >
              <Download className="size-4" />
              {downloadProgress !== null
                ? withParams(t.downloadingFile, { percent: downloadProgress })
                : t.btnDownloadFile}
            </Button>
          </div>

          {/* Live P2P Swarm Telemetry & Piece Map */}
          {telemetry && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Activity className="size-4 text-primary" />
                    {t.telemetryTitle}
                  </CardTitle>

                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Switch
                      id="toggle-seeding"
                      checked={telemetry.seedingEnabled}
                      onCheckedChange={(checked) => session?.setSeedingEnabled(checked)}
                    />
                    <label htmlFor="toggle-seeding" className="cursor-pointer">
                      {t.toggleSeeding}
                    </label>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Radio className="size-3 text-emerald-500" />
                      {t.telemetrySeeders}
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold">
                      {Math.max(telemetry.trackerSeeders, telemetry.isLocalSeeder ? 1 : 0)}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Users className="size-3 text-primary" />
                      {t.telemetryPeers}
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold">
                      {telemetry.connectedPeers}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <ArrowDown className="size-3 text-sky-400" />
                      {t.telemetryDownload}
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold">
                      {formatSpeed(telemetry.downloadSpeed)}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-secondary/30 p-3">
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <ArrowUp className="size-3 text-emerald-400" />
                      {t.telemetryUpload}
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold">
                      {formatSpeed(telemetry.uploadSpeed)}
                    </div>
                  </div>

                  <div className="col-span-2 flex items-start justify-between gap-2 rounded-lg border border-border bg-secondary/30 p-3 sm:col-span-1">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <HardDrive className="size-3 text-amber-400" />
                        {t.telemetryCached}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold">
                        {formatBytes(telemetry.cachedBytes)}
                      </div>
                    </div>

                    {canClearCache && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title={t.btnClearCache}
                        aria-label={t.btnClearCache}
                        className="-mr-1.5 -mt-1.5 size-7 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => void clearDownloadedPieces()}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Visual Piece Map */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                    <span>{t.telemetryPieceMap}</span>
                    <span>
                      {telemetry.completedPieces} / {telemetry.pieceCount} ({completedPct}%)
                    </span>
                  </div>
                  <div className="flex h-3 w-full gap-px overflow-hidden rounded-md bg-secondary p-0.5">
                    {telemetry.pieceMap.map((ratio, idx) => (
                      <div
                        key={idx}
                        className="h-full flex-1 rounded-[1px] transition-colors duration-300"
                        style={{
                          backgroundColor:
                            ratio >= 1
                              ? "#10b981"
                              : ratio > 0
                                ? "#f59e0b"
                                : "color-mix(in oklab, var(--muted-foreground) 18%, transparent)",
                        }}
                      />
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {isChatOpen && (
          <div ref={chatRef} className="scroll-mt-20 lg:col-span-4">
            <P2PChat
              session={session}
              connectedPeers={telemetry?.connectedPeers ?? 0}
              isEncrypted={record.visibility === "encrypted"}
            />
          </div>
        )}
      </div>
    </div>
  );
}
