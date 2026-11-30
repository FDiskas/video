import { AlertTriangle, LogOut, Moon, RefreshCw, ShieldCheck, Sun } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { AdminRemoveVideoDialog, type RemovalRequest } from "../components/AdminRemoveVideoDialog";
import { AdminReportedVideoCard } from "../components/AdminReportedVideoCard";
import { AdminStatsGrid } from "../components/AdminStatsGrid";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import {
  AdminAccessDeniedError,
  type AdminData,
  dismissReportsAsAdmin,
  forgetAdminToken,
  loadAdminData,
  readSavedAdminToken,
  removeVideoAsAdmin,
  saveAdminToken,
  saveModerationTemplate,
} from "../lib/admin-api";
import { type ReportedVideo, groupReportsByVideo } from "../lib/admin-reports";
import { useTheme } from "../lib/use-theme";

interface AdminLoginFormProps {
  error: string | null;
  onSubmit: (token: string) => void;
}

function AdminLoginForm({ error, onSubmit }: AdminLoginFormProps) {
  const { t } = useI18n();
  const [token, setToken] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = token.trim();
    if (trimmed) onSubmit(trimmed);
  };

  return (
    <Card className="mx-auto mt-24 w-full max-w-sm p-6">
      <form onSubmit={handleSubmit} className="space-y-4">
        <h1 className="flex items-center gap-2 font-display text-xl font-bold">
          <ShieldCheck className="size-5 text-primary" />
          {t.adminTitle}
        </h1>
        <div className="space-y-1.5">
          <label htmlFor="admin-token" className="text-sm font-medium">
            {t.adminTokenLabel}
          </label>
          <Input
            id="admin-token"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t.adminTokenHint}</p>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={!token.trim()}>
          {t.adminLogin}
        </Button>
      </form>
    </Card>
  );
}

interface AdminDashboardProps {
  token: string;
  onLogout: () => void;
  onAccessDenied: () => void;
}

function AdminDashboard({ token, onLogout, onAccessDenied }: AdminDashboardProps) {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReportedVideo | null>(null);
  const reportedVideos = useMemo(() => groupReportsByVideo(data?.reports ?? []), [data]);

  /** Returns true when the action worked; a failure is shown as `failureMessage`. */
  const runAdminAction = useCallback(
    async (action: () => Promise<void>, failureMessage: string): Promise<boolean> => {
      try {
        await action();
        setError(null);
        return true;
      } catch (err) {
        if (err instanceof AdminAccessDeniedError) onAccessDenied();
        else setError(failureMessage);
        return false;
      }
    },
    [onAccessDenied],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    await runAdminAction(async () => setData(await loadAdminData(token)), t.adminLoadFailed);
    setLoading(false);
  }, [runAdminAction, token, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const runOnVideo = async (videoId: string, action: () => Promise<unknown>) => {
    setBusyId(videoId);
    await action();
    setBusyId(null);
    await reload();
  };

  const handleRemove = async (
    video: ReportedVideo,
    { decision, saveAsTemplate }: RemovalRequest,
  ) => {
    await runOnVideo(video.videoId, async () => {
      const removed = await runAdminAction(
        () => removeVideoAsAdmin(token, video.videoId, decision),
        t.adminDeleteFailed,
      );
      if (removed && saveAsTemplate) {
        await runAdminAction(
          () => saveModerationTemplate(token, decision.reason, decision.message),
          t.adminTemplateSaveFailed,
        );
      }
    });
    setRemoving(null);
  };

  const handleDismiss = async (video: ReportedVideo) => {
    const title = video.title || video.videoId;
    const question = video.removal ? t.adminConfirmRemoveRecord : t.adminConfirmDismiss;
    if (!window.confirm(withParams(question, { title }))) return;
    await runOnVideo(video.videoId, () =>
      runAdminAction(() => dismissReportsAsAdmin(token, video.videoId), t.adminDismissFailed),
    );
  };

  const themeToggleLabel = theme === "dark" ? t.themeLight : t.themeDark;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 font-display text-2xl font-bold">
          <ShieldCheck className="size-6 text-primary" />
          {t.adminTitle}
        </h1>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => void reload()}
            disabled={loading}
          >
            <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
            {t.adminRefresh}
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={onLogout}>
            <LogOut className="size-3.5" />
            {t.adminLogout}
          </Button>
          <LanguageSwitcher />
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            title={themeToggleLabel}
            aria-label={themeToggleLabel}
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {data && <AdminStatsGrid stats={data.stats} />}

      <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
        {t.adminUrgentNotice}
      </p>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold">{t.adminReportedVideos}</h2>
        {data && reportedVideos.length === 0 && (
          <p className="text-sm text-muted-foreground">{t.adminNoReports}</p>
        )}
        {reportedVideos.map((video) => (
          <AdminReportedVideoCard
            key={video.videoId}
            video={video}
            busy={busyId === video.videoId}
            onRemove={setRemoving}
            onDismiss={(target) => void handleDismiss(target)}
          />
        ))}
      </section>

      <AdminRemoveVideoDialog
        video={removing}
        templates={data?.templates ?? {}}
        busy={busyId !== null}
        onCancel={() => setRemoving(null)}
        onConfirm={(request) => removing && void handleRemove(removing, request)}
      />
    </div>
  );
}

/** Moderation page. The token stays in this browser; the server checks it on every call. */
export function AdminPage() {
  const { t } = useI18n();
  const [token, setToken] = useState<string | null>(readSavedAdminToken);
  const [loginError, setLoginError] = useState<string | null>(null);

  const pageTitle = t.adminTitle;
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);

  const signIn = (newToken: string) => {
    saveAdminToken(newToken);
    setLoginError(null);
    setToken(newToken);
  };

  const signOut = useCallback(() => {
    forgetAdminToken();
    setToken(null);
  }, []);

  const rejectToken = useCallback(() => {
    signOut();
    setLoginError(t.adminAccessDenied);
  }, [signOut, t]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {token ? (
        <AdminDashboard token={token} onLogout={signOut} onAccessDenied={rejectToken} />
      ) : (
        <AdminLoginForm error={loginError} onSubmit={signIn} />
      )}
    </div>
  );
}
