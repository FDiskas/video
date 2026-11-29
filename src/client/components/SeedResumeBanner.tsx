import { Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { swarmManager } from "../lib/p2p-engine";
import {
  autoResumeSeedsOnce,
  resumeSeedFromPickedFile,
  resumeSeedWithPrompt,
} from "../lib/seed-resume";
import { type SavedSeedRecord, pickVideoFile } from "../lib/seed-store";
import { Button } from "./ui/button";

/** "permission": one click lets the browser reopen saved files. "pick": the user must pick a file again. */
type BannerStep = "permission" | "pick";

function isSeeding(seed: SavedSeedRecord): boolean {
  return Boolean(swarmManager.get(seed.videoId)?.isLocalSeeder);
}

/**
 * Restarts saved seeds when the app opens. Asks for a click only for seeds
 * that the browser does not let us restart on our own.
 */
export function SeedResumeBanner() {
  const { t } = useI18n();
  const [waiting, setWaiting] = useState<SavedSeedRecord[]>([]);
  const [step, setStep] = useState<BannerStep>("permission");
  const [busy, setBusy] = useState(false);
  const [mismatch, setMismatch] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void autoResumeSeedsOnce().then(({ needsUser }) => {
      if (!cancelled) setWaiting(needsUser.filter((seed) => !isSeeding(seed)));
    });
    const unsubscribe = swarmManager.subscribe(() => {
      setWaiting((prev) => prev.filter((seed) => !isSeeding(seed)));
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const runBusy = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const handleResumeAll = () =>
    runBusy(async () => {
      const stillWaiting: SavedSeedRecord[] = [];
      for (const seed of waiting) {
        if ((await resumeSeedWithPrompt(seed)) !== "started") stillWaiting.push(seed);
      }
      setWaiting(stillWaiting);
      setStep("pick");
    });

  const handlePickFile = (seed: SavedSeedRecord) =>
    runBusy(async () => {
      const picked = await pickVideoFile(seed.fileHandle);
      if (!picked) return;
      const outcome = await resumeSeedFromPickedFile(seed, picked);
      setMismatch(outcome === "fingerprint-mismatch");
      if (outcome === "started") {
        setWaiting((prev) => prev.filter((item) => item.videoId !== seed.videoId));
      }
    });

  const [current] = waiting;
  if (!current) return null;

  const message =
    step === "permission"
      ? withParams(t.seedResumeBannerText, { count: waiting.length })
      : withParams(t.seedResumePickText, { title: current.title });

  return (
    <div className="border-b border-amber-500/30 bg-amber-500/10">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
        <div className="flex items-center gap-2 text-foreground">
          <Radio className="size-4 shrink-0 text-amber-500" />
          <p>
            {message}
            {mismatch && (
              <span className="block text-xs text-destructive">{t.fingerprintMismatch}</span>
            )}
          </p>
        </div>
        {step === "permission" ? (
          <Button size="sm" disabled={busy} onClick={() => void handleResumeAll()}>
            {t.seedResumeBannerButton}
          </Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => void handlePickFile(current)}>
            {t.seedResumePickButton}
          </Button>
        )}
      </div>
    </div>
  );
}
