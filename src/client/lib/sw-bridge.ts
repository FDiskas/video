export interface StreamRangeProvider {
  fileSize: number;
  mimeType: string;
  fileName: string;
  readRange: (start: number, end: number) => Promise<Uint8Array>;
}

const providers = new Map<string, StreamRangeProvider>();
let swReadyPromise: Promise<ServiceWorker | null> | null = null;
let listenerAttached = false;

export function isServiceWorkerSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

function attachSwMessageListener(): void {
  if (listenerAttached || !isServiceWorkerSupported()) return;
  listenerAttached = true;

  navigator.serviceWorker.addEventListener("message", async (event) => {
    const data = event.data as
      | { type: "read-range"; videoId: string; start: number; end: number }
      | undefined;
    if (!data || data.type !== "read-range") return;

    const port = event.ports[0];
    if (!port) return;

    const provider = providers.get(data.videoId);
    if (!provider) {
      port.postMessage({ ok: false, error: "Provider not registered" });
      return;
    }

    try {
      const bytes = await provider.readRange(data.start, data.end);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      port.postMessage({ ok: true, data: copy.buffer }, [copy.buffer]);
    } catch (err) {
      port.postMessage({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to read range",
      });
    }
  });
}

export async function ensureServiceWorker(): Promise<ServiceWorker | null> {
  if (!isServiceWorkerSupported()) return null;
  attachSwMessageListener();

  if (!swReadyPromise) {
    swReadyPromise = (async () => {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;

      // Ensure the page is controlled by the SW (clients.claim handles first load)
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          const onChange = () => {
            navigator.serviceWorker.removeEventListener("controllerchange", onChange);
            resolve();
          };
          navigator.serviceWorker.addEventListener("controllerchange", onChange);
          setTimeout(resolve, 1500);
        });
      }

      return navigator.serviceWorker.controller ?? reg.active;
    })().catch((err) => {
      console.error("SW registration failed:", err);
      swReadyPromise = null;
      return null;
    });
  }

  return swReadyPromise;
}

export async function registerVideoStream(
  videoId: string,
  provider: StreamRangeProvider,
): Promise<string | null> {
  const sw = await ensureServiceWorker();
  if (!sw) return null;

  providers.set(videoId, provider);

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    sw.postMessage(
      {
        type: "register-stream",
        videoId,
        fileSize: provider.fileSize,
        mimeType: provider.mimeType,
        fileName: provider.fileName,
      },
      [channel.port2],
    );
    setTimeout(resolve, 1000);
  });

  return `/stream/${encodeURIComponent(videoId)}`;
}

export function unregisterVideoStream(videoId: string): void {
  providers.delete(videoId);
  if (isServiceWorkerSupported() && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: "unregister-stream",
      videoId,
    });
  }
}
