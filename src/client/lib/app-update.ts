import { useEffect, useState } from "react";
import { BUILD_ID_META_NAME } from "../../shared/app-shell";
import type { BuildReply, PageToWorkerMessage } from "../../shared/stream-bridge";
import { isServiceWorkerSupported } from "./sw-bridge";

/** Browsers check `/sw.js` only on navigation; a single-page app stays open for hours. */
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const BUILD_REPLY_WAIT_MS = 3000;

/** Null in dev: the dev server does not put a build id into the page. */
function readPageBuildId(): string | null {
  const meta = document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_ID_META_NAME}"]`);
  return meta?.content || null;
}

function askWorkerBuildId(worker: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), BUILD_REPLY_WAIT_MS);
    channel.port1.onmessage = (event: MessageEvent<BuildReply>) => {
      clearTimeout(timer);
      resolve(event.data?.buildId ?? null);
    };
    worker.postMessage({ type: "get-build" } satisfies PageToWorkerMessage, [channel.port2]);
  });
}

function checkForWorkerUpdate(): void {
  void navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {
      // Offline or the server is down: the next check tries again.
    });
}

/**
 * Calls `onUpdateReady` when a worker of another build takes control of this page.
 * The worker installs itself; only the page code must reload, and the user decides when.
 */
function watchForAppUpdate(onUpdateReady: () => void): () => void {
  const pageBuildId = readPageBuildId();
  if (!pageBuildId || !isServiceWorkerSupported()) return () => {};
  const container = navigator.serviceWorker;
  // An uncontrolled page (first visit, hard reload) gets its first controller: not an update.
  let isFirstControl = !container.controller;

  const handleControllerChange = async () => {
    if (isFirstControl) {
      isFirstControl = false;
      return;
    }
    const controller = container.controller;
    const workerBuildId = controller ? await askWorkerBuildId(controller) : null;
    if (workerBuildId && workerBuildId !== pageBuildId) onUpdateReady();
  };
  const checkWhenVisible = () => {
    if (document.visibilityState === "visible") checkForWorkerUpdate();
  };

  container.addEventListener("controllerchange", handleControllerChange);
  document.addEventListener("visibilitychange", checkWhenVisible);
  window.addEventListener("online", checkForWorkerUpdate);
  const timer = setInterval(checkForWorkerUpdate, UPDATE_CHECK_INTERVAL_MS);
  return () => {
    container.removeEventListener("controllerchange", handleControllerChange);
    document.removeEventListener("visibilitychange", checkWhenVisible);
    window.removeEventListener("online", checkForWorkerUpdate);
    clearInterval(timer);
  };
}

/** True once a new version of the site is ready and the page should reload. */
export function useAppUpdateReady(): boolean {
  const [isUpdateReady, setUpdateReady] = useState(false);
  useEffect(() => watchForAppUpdate(() => setUpdateReady(true)), []);
  return isUpdateReady;
}
