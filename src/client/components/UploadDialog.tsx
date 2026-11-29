import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  FileVideo,
  Globe,
  KeyRound,
  Lock,
  Sparkles,
  Upload,
} from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import {
  type ClearVideoMeta,
  type CreateVideoPayload,
  type SpriteMeta,
  type VideoRecord,
  type VideoVisibility,
  choosePieceSize,
  computePieceCount,
} from "../../shared/types";
import { useI18n } from "../i18n/context";
import {
  deriveKeyFromPassword,
  encryptMetadata,
  exportKeyToBase64Url,
  generateOwnerToken,
  randomBytes,
  sha256Hex,
  toBase64Url,
} from "../lib/crypto";
import { computeFileFingerprint } from "../lib/fingerprint";
import { VideoSwarmSession, swarmManager } from "../lib/p2p-engine";
import {
  pickVideoFileWithHandle,
  saveSeedRecord,
  supportsFileSystemPicker,
} from "../lib/seed-store";
import { type AnalyzedVideo, analyzeVideoAndBuildSprite } from "../lib/sprite";
import { formatBytes, formatDuration } from "../lib/utils";
import { SpritePreview } from "./SpritePreview";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Progress } from "./ui/progress";
import { Textarea } from "./ui/textarea";

interface UploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPublished: (videoId: string) => void;
}

interface PublishedResult {
  videoId: string;
  visibility: VideoVisibility;
  shareUrl: string;
  oneClickUrl?: string;
}

function cleanFileTitle(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[._-]+/g, " ")
    .trim()
    .slice(0, 120);
}

export function UploadDialog({ open, onOpenChange, onPublished }: UploadDialogProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [fileHandle, setFileHandle] = useState<FileSystemFileHandle | undefined>(undefined);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState(0);
  const [analyzed, setAnalyzed] = useState<AnalyzedVideo | null>(null);
  const [fingerprint, setFingerprint] = useState<string>("");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [posterIndex, setPosterIndex] = useState(0);
  const [visibility, setVisibility] = useState<VideoVisibility>("public");
  const [password, setPassword] = useState("");

  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedResult | null>(null);
  const [copiedField, setCopiedField] = useState<"share" | "oneclick" | null>(null);

  const resetState = () => {
    setFile(null);
    setFileHandle(undefined);
    setAnalyzing(false);
    setAnalyzeProgress(0);
    setAnalyzed(null);
    setFingerprint("");
    setTitle("");
    setDescription("");
    setPosterIndex(0);
    setVisibility("public");
    setPassword("");
    setPublishing(false);
    setError(null);
    setPublished(null);
    setCopiedField(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetState();
    }
    onOpenChange(nextOpen);
  };

  const processFile = async (selected: File, handle?: FileSystemFileHandle) => {
    setError(null);
    setFile(selected);
    setFileHandle(handle);
    setTitle(cleanFileTitle(selected.name));
    setAnalyzing(true);
    setAnalyzeProgress(5);

    try {
      const [fp, info] = await Promise.all([
        computeFileFingerprint(selected),
        analyzeVideoAndBuildSprite(selected, (pct) => setAnalyzeProgress(pct)),
      ]);
      setFingerprint(fp);
      setAnalyzed(info);
      setPosterIndex(info.sprite?.posterIndex ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect file");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files[0];
    if (dropped) {
      void processFile(dropped);
    }
  };

  const handlePickWithHandle = async () => {
    const res = await pickVideoFileWithHandle();
    if (res) {
      await processFile(res.file, res.handle);
    }
  };

  const handlePublish = async () => {
    if (!file || !fingerprint) return;
    if (!title.trim()) {
      setError(t.fieldTitlePlaceholder);
      return;
    }
    if (visibility === "encrypted" && password.length < 4) {
      setError(t.fieldPasswordPlaceholder);
      return;
    }

    setPublishing(true);
    setError(null);

    try {
      const pieceSize = choosePieceSize(file.size);
      const pieceCount = computePieceCount(file.size, pieceSize);
      const ownerToken = generateOwnerToken();
      const ownerTokenHash = await sha256Hex(ownerToken);

      const spriteWithPoster: SpriteMeta | null = analyzed?.sprite
        ? { ...analyzed.sprite, posterIndex }
        : null;

      const clearMeta: ClearVideoMeta = {
        title: title.trim(),
        description: description.trim(),
        fileName: file.name,
        mimeType: file.type || "video/mp4",
        duration: analyzed?.duration ?? 0,
        width: analyzed?.width ?? 0,
        height: analyzed?.height ?? 0,
        sprite: spriteWithPoster,
      };

      let payload: CreateVideoPayload;
      let encryptionKey: CryptoKey | null = null;
      let saltBytes: Uint8Array<ArrayBuffer> | null = null;
      let keyBase64Url: string | undefined;

      if (visibility === "encrypted") {
        saltBytes = randomBytes(16);
        encryptionKey = await deriveKeyFromPassword(password, saltBytes);
        keyBase64Url = await exportKeyToBase64Url(encryptionKey);
        const enc = await encryptMetadata(encryptionKey, clearMeta);
        payload = {
          visibility: "encrypted",
          fileSize: file.size,
          pieceSize,
          pieceCount,
          fingerprint,
          ownerTokenHash,
          salt: toBase64Url(saltBytes),
          encryptedMeta: enc.encryptedMeta,
          encryptedMetaIv: enc.encryptedMetaIv,
        };
      } else {
        payload = {
          visibility,
          fileSize: file.size,
          pieceSize,
          pieceCount,
          fingerprint,
          ownerTokenHash,
          ...clearMeta,
        };
      }

      const res = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json()) as { video?: VideoRecord; error?: string };
      if (!res.ok || !json.video) {
        throw new Error(json.error || "Failed to create video entry");
      }

      const videoId = json.video.id;

      // Start P2P seeding session immediately
      const session = new VideoSwarmSession({
        videoId,
        fileSize: file.size,
        pieceSize,
        pieceCount,
        fileName: file.name,
        mimeType: file.type || "video/mp4",
        encryption: encryptionKey && saltBytes ? { key: encryptionKey, salt: saltBytes } : null,
        localFile: file,
      });
      swarmManager.register(session);
      await session.start();

      // Persist to IndexedDB "My Seeds"
      await saveSeedRecord({
        videoId,
        title: clearMeta.title,
        visibility,
        fileSize: file.size,
        pieceSize,
        pieceCount,
        fingerprint,
        fileName: file.name,
        mimeType: file.type || "video/mp4",
        ownerToken,
        salt: saltBytes ? toBase64Url(saltBytes) : undefined,
        keyBase64Url,
        createdAt: Date.now(),
        fileHandle,
      });

      const origin = window.location.origin;
      const shareUrl = `${origin}/v/${videoId}`;
      const oneClickUrl = keyBase64Url ? `${shareUrl}#key=${keyBase64Url}` : undefined;

      setPublished({ videoId, visibility, shareUrl, oneClickUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setPublishing(false);
    }
  };

  const copyText = async (text: string, field: "share" | "oneclick") => {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const previewSprite: SpriteMeta | null = analyzed?.sprite
    ? { ...analyzed.sprite, posterIndex }
    : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="size-5 text-primary" />
            {published ? t.publishSuccessTitle : t.uploadDialogTitle}
          </DialogTitle>
          <DialogDescription>
            {published ? t.publishSuccessNote : t.uploadDialogDesc}
          </DialogDescription>
        </DialogHeader>

        {published ? (
          <div className="space-y-4 pt-2">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="share-url-input"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t.copyShareLink}
                </label>
                <div className="flex gap-2">
                  <Input
                    id="share-url-input"
                    value={published.shareUrl}
                    readOnly
                    className="font-mono text-xs"
                  />
                  <Button variant="secondary" onClick={() => copyText(published.shareUrl, "share")}>
                    {copiedField === "share" ? (
                      <>
                        <Check className="size-4 text-emerald-500" />
                        {t.copied}
                      </>
                    ) : (
                      <>
                        <Copy className="size-4" />
                        {t.copyShareLink}
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {published.oneClickUrl && (
                <div className="space-y-1.5 border-t border-border/50 pt-3">
                  <label
                    htmlFor="oneclick-url-input"
                    className="flex items-center gap-1.5 text-xs font-medium text-rose-400"
                  >
                    <KeyRound className="size-3.5" />
                    {t.copyOneClickLink}
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="oneclick-url-input"
                      value={published.oneClickUrl}
                      readOnly
                      className="font-mono text-xs"
                    />
                    <Button
                      variant="outline"
                      onClick={() => {
                        if (published.oneClickUrl) {
                          void copyText(published.oneClickUrl, "oneclick");
                        }
                      }}
                    >
                      {copiedField === "oneclick" ? (
                        <>
                          <Check className="size-4 text-emerald-500" />
                          {t.copied}
                        </>
                      ) : (
                        <>
                          <Copy className="size-4" />
                          1-click
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{t.oneClickHint}</p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                {t.backToGallery}
              </Button>
              <Button
                onClick={() => {
                  const id = published.videoId;
                  handleOpenChange(false);
                  onPublished(id);
                }}
              >
                <ExternalLink className="size-4" />
                {t.openVideoPage}
              </Button>
            </div>
          </div>
        ) : !file ? (
          <div className="space-y-3 pt-2">
            <button
              type="button"
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border bg-secondary/30 px-6 py-12 text-center transition-colors hover:border-primary/60 hover:bg-secondary/50 cursor-pointer"
            >
              <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                <FileVideo className="size-7" />
              </div>
              <div className="space-y-1">
                <p className="font-medium text-foreground">{t.dropzonePrompt}</p>
                <p className="font-mono text-xs text-muted-foreground">{t.dropzoneHint}</p>
              </div>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,.mkv,.mov,.mp4,.webm"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void processFile(f);
              }}
            />

            {supportsFileSystemPicker() && (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => void handlePickWithHandle()}
              >
                <Sparkles className="size-4 text-primary" />
                {t.pickWithHandle}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4 pt-1">
            {analyzing ? (
              <div className="space-y-2 rounded-xl border border-border bg-secondary/40 p-5">
                <div className="flex items-center justify-between text-sm">
                  <span>{t.analyzingVideo}</span>
                  <span className="font-mono text-xs text-primary">{analyzeProgress}%</span>
                </div>
                <Progress value={analyzeProgress} />
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-5">
                <div className="sm:col-span-2 space-y-2">
                  <div className="overflow-hidden rounded-lg border border-border">
                    <SpritePreview sprite={previewSprite} animateOnHover />
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                    <span>{formatBytes(file.size)}</span>
                    {analyzed && analyzed.duration > 0 && (
                      <span>{formatDuration(analyzed.duration)}</span>
                    )}
                    {analyzed && analyzed.height > 0 && (
                      <span>
                        {analyzed.width}×{analyzed.height}
                      </span>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-3 space-y-3">
                  <div>
                    <label
                      htmlFor="upload-title"
                      className="mb-1 block text-xs font-medium text-muted-foreground"
                    >
                      {t.fieldTitle}
                    </label>
                    <Input
                      id="upload-title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={t.fieldTitlePlaceholder}
                      maxLength={140}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="upload-desc"
                      className="mb-1 block text-xs font-medium text-muted-foreground"
                    >
                      {t.fieldDescription}
                    </label>
                    <Textarea
                      id="upload-desc"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={t.fieldDescriptionPlaceholder}
                      maxLength={2000}
                      className="min-h-[64px]"
                    />
                  </div>
                </div>
              </div>
            )}

            {!analyzing && analyzed && !analyzed.canPlayNatively && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
                <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                <span>{t.codecWarning}</span>
              </div>
            )}

            {/* Frame picker strip */}
            {!analyzing && analyzed?.sprite && analyzed.sprite.frameCount > 1 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{t.fieldPosterFrame}</p>
                <div className="grid grid-cols-8 gap-1.5">
                  {Array.from({ length: analyzed.sprite.frameCount }).map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPosterIndex(idx)}
                      className={`overflow-hidden rounded border-2 transition-all cursor-pointer ${
                        posterIndex === idx
                          ? "border-primary ring-2 ring-primary/40"
                          : "border-transparent opacity-70 hover:opacity-100"
                      }`}
                    >
                      <SpritePreview
                        sprite={analyzed.sprite}
                        animateOnHover={false}
                        forcedFrameIndex={idx}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 3 Visibility Modes */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">{t.fieldVisibility}</p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: "public",
                      icon: Globe,
                      label: t.visPublicTitle,
                      desc: t.visPublicDesc,
                    },
                    {
                      id: "unlisted",
                      icon: EyeOff,
                      label: t.visUnlistedTitle,
                      desc: t.visUnlistedDesc,
                    },
                    {
                      id: "encrypted",
                      icon: Lock,
                      label: t.visEncryptedTitle,
                      desc: t.visEncryptedDesc,
                    },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = visibility === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVisibility(opt.id)}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all cursor-pointer ${
                        active
                          ? opt.id === "encrypted"
                            ? "border-rose-500/70 bg-rose-500/10"
                            : "border-primary bg-primary/10"
                          : "border-border bg-secondary/20 hover:bg-secondary/50"
                      }`}
                    >
                      <Icon
                        className={`size-4 ${
                          active
                            ? opt.id === "encrypted"
                              ? "text-rose-400"
                              : "text-primary"
                            : "text-muted-foreground"
                        }`}
                      />
                      <span className="text-xs font-semibold text-foreground">{opt.label}</span>
                      <span className="text-[11px] leading-tight text-muted-foreground">
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {visibility === "encrypted" && (
              <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <label
                  htmlFor="upload-password"
                  className="flex items-center gap-1.5 text-xs font-semibold text-rose-400"
                >
                  <Lock className="size-3.5" />
                  {t.fieldPassword}
                </label>
                <Input
                  id="upload-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.fieldPasswordPlaceholder}
                  autoComplete="new-password"
                />
                <p className="text-[11px] text-muted-foreground">{t.passwordInfo}</p>
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            <div className="flex items-center justify-between pt-1">
              <Button variant="ghost" size="sm" onClick={resetState} disabled={publishing}>
                {t.btnRemoveSeed}
              </Button>
              <Button onClick={() => void handlePublish()} disabled={analyzing || publishing}>
                {publishing ? t.btnPublishing : t.btnPublish}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
