import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileVideo,
  Globe,
  KeyRound,
  Lock,
  ShieldAlert,
  Upload,
  Wand2,
} from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { uploadMimeTypeOf } from "../../shared/media";
import {
  type ClearVideoMeta,
  type CreateVideoPayload,
  type SpriteMeta,
  type VideoRecord,
  type VideoVisibility,
  choosePieceSize,
  computePieceCount,
} from "../../shared/types";
import { MAX_FILE_SIZE } from "../../shared/video-limits";
import { useI18n } from "../i18n/context";
import { type translate, withParams } from "../i18n/translate";
import {
  type EncryptionContext,
  deriveKeyFromPassword,
  deriveRoomToken,
  encryptMetadata,
  exportKeyToBase64Url,
  generateOwnerToken,
  generateStrongPassword,
  randomBytes,
  sha256Hex,
  toBase64Url,
} from "../lib/crypto";
import { computeFileFingerprint } from "../lib/fingerprint";
import { isStrongEnoughPassword } from "../lib/password-policy";
import { computePieceHashes } from "../lib/piece-hashes";
import { startNewSeed } from "../lib/seed-resume";
import { getDroppedFileHandle, pickVideoFile } from "../lib/seed-store";
import { type AnalyzedVideo, analyzeVideoAndBuildSprite, buildPosterDataUrl } from "../lib/sprite";
import { type SpriteSafety, checkSpriteSafety } from "../lib/sprite-safety";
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

const RULES_URL = "/privacy#rules";

/** Only public videos are checked: adult content and unchecked thumbnails stay out of the gallery. */
function publicSafetyErrorOf(safety: SpriteSafety, t: typeof translate): string | null {
  if (safety === "explicit") return t.nsfwBlocked;
  if (safety === "unchecked") return t.nsfwUncheckedPublic;
  return null;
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
  const [showPassword, setShowPassword] = useState(false);
  const [passwordGenerated, setPasswordGenerated] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const spriteSafety = useRef<Promise<SpriteSafety> | null>(null);
  const [checkingSafety, setCheckingSafety] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [hashProgress, setHashProgress] = useState<number | null>(null);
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
    setShowPassword(false);
    setPasswordGenerated(false);
    setConsentGiven(false);
    spriteSafety.current = null;
    setCheckingSafety(false);
    setPublishing(false);
    setHashProgress(null);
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
      spriteSafety.current = checkSpriteSafety(info.sprite);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect file");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files[0];
    if (!dropped) return;
    const pendingHandle = getDroppedFileHandle(e.dataTransfer);
    void pendingHandle.then((handle) => processFile(dropped, handle ?? undefined));
  };

  const handleBrowse = async () => {
    const picked = await pickVideoFile();
    if (picked) {
      await processFile(picked.file, picked.handle);
    }
  };

  const handleGeneratePassword = () => {
    setPassword(generateStrongPassword());
    setShowPassword(true);
    setPasswordGenerated(true);
  };

  /** Returns an error message, or null when the form can be published. */
  const validateForm = (selected: File): string | null => {
    if (selected.size > MAX_FILE_SIZE) return t.fileTooLarge;
    if (!title.trim()) return t.fieldTitlePlaceholder;
    if (visibility === "encrypted" && !isStrongEnoughPassword(password)) return t.passwordTooWeak;
    if (!consentGiven) return t.uploadConsentRequired;
    return null;
  };

  /** Waits for the thumbnail check that started when the file was picked. Skipped unless public. */
  const checkThumbnails = async (): Promise<string | null> => {
    if (visibility !== "public") return null;
    setCheckingSafety(true);
    try {
      const safety = await (spriteSafety.current ?? checkSpriteSafety(analyzed?.sprite ?? null));
      return publicSafetyErrorOf(safety, t);
    } finally {
      setCheckingSafety(false);
    }
  };

  const handlePublish = async () => {
    if (!file || !fingerprint) return;
    const formError = validateForm(file);
    if (formError) {
      setError(formError);
      return;
    }

    setPublishing(true);
    setError(null);

    try {
      const safetyError = await checkThumbnails();
      if (safetyError) {
        setError(safetyError);
        return;
      }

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
        mimeType: uploadMimeTypeOf(file.type),
        duration: analyzed?.duration ?? 0,
        width: analyzed?.width ?? 0,
        height: analyzed?.height ?? 0,
        sprite: spriteWithPoster,
      };

      const saltBytes = visibility === "encrypted" ? randomBytes(16) : null;
      const encryption: EncryptionContext | null = saltBytes
        ? { key: await deriveKeyFromPassword(password, saltBytes), salt: saltBytes }
        : null;

      setHashProgress(0);
      const pieceHashes = toBase64Url(
        await computePieceHashes({
          file,
          fileSize: file.size,
          pieceSize,
          pieceCount,
          encryption,
          onProgress: setHashProgress,
        }),
      );
      setHashProgress(null);

      const layout = {
        fileSize: file.size,
        pieceSize,
        pieceCount,
        fingerprint,
        ownerTokenHash,
        pieceHashes,
      };
      let payload: CreateVideoPayload;
      let keyBase64Url: string | undefined;

      if (encryption && saltBytes) {
        const salt = toBase64Url(saltBytes);
        keyBase64Url = await exportKeyToBase64Url(encryption.key);
        const enc = await encryptMetadata(encryption.key, clearMeta);
        payload = {
          visibility: "encrypted",
          ...layout,
          salt,
          encryptedMeta: enc.encryptedMeta,
          encryptedMetaIv: enc.encryptedMetaIv,
          roomVerifier: await sha256Hex(await deriveRoomToken(encryption.key, salt)),
        };
      } else {
        const poster = analyzed?.sprite ? await buildPosterDataUrl(file, posterIndex) : null;
        payload = { visibility, ...layout, ...clearMeta, poster };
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

      await startNewSeed(
        {
          videoId,
          title: clearMeta.title,
          visibility,
          fileSize: file.size,
          pieceSize,
          pieceCount,
          fingerprint,
          fileName: clearMeta.fileName,
          mimeType: clearMeta.mimeType,
          ownerToken,
          salt: saltBytes ? toBase64Url(saltBytes) : undefined,
          keyBase64Url,
          createdAt: Date.now(),
          fileHandle,
        },
        file,
      );

      const origin = window.location.origin;
      const shareUrl = `${origin}/v/${videoId}`;
      const oneClickUrl = keyBase64Url ? `${shareUrl}#key=${keyBase64Url}` : undefined;

      setPublished({ videoId, visibility, shareUrl, oneClickUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setPublishing(false);
      setHashProgress(null);
    }
  };

  const publishLabel = checkingSafety
    ? t.nsfwChecking
    : hashProgress !== null
      ? withParams(t.hashingPieces, { percent: hashProgress })
      : publishing
        ? t.btnPublishing
        : t.btnPublish;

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
                <div className="flex flex-col gap-2 sm:flex-row">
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
                  <div className="flex flex-col gap-2 sm:flex-row">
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

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
              onClick={() => void handleBrowse()}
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
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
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
              <div className="grid gap-2 sm:grid-cols-3">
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
                <div className="flex flex-wrap gap-2">
                  <Input
                    id="upload-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setPasswordGenerated(false);
                    }}
                    placeholder={t.fieldPasswordPlaceholder}
                    autoComplete="new-password"
                    className="w-auto min-w-48 flex-1 font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={showPassword ? t.btnHidePassword : t.btnShowPassword}
                    onClick={() => setShowPassword((shown) => !shown)}
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                  <Button type="button" variant="secondary" onClick={handleGeneratePassword}>
                    <Wand2 className="size-4" />
                    {t.btnGeneratePassword}
                  </Button>
                </div>
                {passwordGenerated && (
                  <p className="text-[11px] font-medium text-amber-400">
                    {t.passwordGeneratedHint}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">{t.passwordInfo}</p>
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-secondary/20 p-3 text-xs">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                className="mt-0.5 accent-primary"
                required
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-foreground">{t.uploadConsentIntro}</span>
                <span className="block text-muted-foreground">{t.uploadConsentAge}</span>
                <span className="block text-muted-foreground">{t.uploadConsentRights}</span>
                <a
                  href={RULES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  {t.uploadConsentRules}
                </a>
              </span>
            </label>

            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <ShieldAlert className="mt-px size-3.5 shrink-0" />
              <span>
                {t.ipNotice}{" "}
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

            {error && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={resetState} disabled={publishing}>
                {t.btnRemoveSeed}
              </Button>
              <Button onClick={() => void handlePublish()} disabled={analyzing || publishing}>
                {publishLabel}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
