import type {
  DescribeStreamReply,
  PageToWorkerMessage,
  ReadRangeReply,
  StreamDescription,
  WorkerToPageMessage,
} from "../../shared/stream-bridge";

export interface StreamRangeProvider extends StreamDescription {
  readRange: (start: number, end: number, signal: AbortSignal) => Promise<Uint8Array>;
  /** Aborted when the owner session ends; a late registration is then skipped. */
  lifetime: AbortSignal;
}

/** A first install, or a hard reload, can leave the page without a controller for a while. */
const CONTROL_WAIT_MS = 8000;
const REGISTER_ACK_WAIT_MS = 1000;

const providers = new Map<string, StreamRangeProvider>();
const activeReads = new Map<string, AbortController>();
let swReadyPromise: Promise<ServiceWorker | null> | null = null;
let listenerAttached = false;

export function isServiceWorkerSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

function describe(provider: StreamRangeProvider): StreamDescription {
  return { fileSize: provider.fileSize, mimeType: provider.mimeType, fileName: provider.fileName };
}

async function answerReadRange(
  port: MessagePort,
  msg: Extract<WorkerToPageMessage, { type: "read-range" }>,
): Promise<void> {
  const provider = providers.get(msg.videoId);
  if (!provider) {
    port.postMessage({ ok: false, error: "Provider not registered" } satisfies ReadRangeReply);
    return;
  }

  const abort = new AbortController();
  activeReads.set(msg.requestId, abort);
  try {
    const bytes = await provider.readRange(msg.start, msg.end, abort.signal);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    port.postMessage({ ok: true, data: copy.buffer } satisfies ReadRangeReply, [copy.buffer]);
  } catch (err) {
    const error = err instanceof Error ? err.message : "Failed to read range";
    port.postMessage({ ok: false, error } satisfies ReadRangeReply);
  } finally {
    activeReads.delete(msg.requestId);
  }
}

function handleWorkerMessage(event: MessageEvent): void {
  const msg = event.data as WorkerToPageMessage | undefined;
  const port = event.ports[0];

  switch (msg?.type) {
    case "read-range":
      if (port) void answerReadRange(port, msg);
      return;
    case "abort-range":
      activeReads.get(msg.requestId)?.abort(new Error("Range request aborted"));
      return;
    case "describe-stream": {
      const provider = providers.get(msg.videoId);
      port?.postMessage((provider ? describe(provider) : null) satisfies DescribeStreamReply);
      return;
    }
  }
}

function attachSwMessageListener(): void {
  if (listenerAttached || !isServiceWorkerSupported()) return;
  listenerAttached = true;
  navigator.serviceWorker.addEventListener("message", handleWorkerMessage);
}

function waitForController(): Promise<ServiceWorker | null> {
  const container = navigator.serviceWorker;
  if (container.controller) return Promise.resolve(container.controller);
  return new Promise((resolve) => {
    const finish = () => {
      container.removeEventListener("controllerchange", finish);
      clearTimeout(timer);
      resolve(container.controller);
    };
    const timer = setTimeout(finish, CONTROL_WAIT_MS);
    container.addEventListener("controllerchange", finish);
  });
}

/**
 * Resolves only with a worker that controls this page: an uncontrolled page would send
 * `/stream/*` to the server, and the video would fail until a reload.
 */
async function registerAndTakeControl(): Promise<ServiceWorker | null> {
  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    registration.active?.postMessage({ type: "claim-clients" } satisfies PageToWorkerMessage);
  }
  const controller = await waitForController();
  if (!controller) throw new Error("Service Worker does not control the page");
  return controller;
}

/** Starts the worker early, so it controls the page before the first video opens. */
export async function ensureServiceWorker(): Promise<ServiceWorker | null> {
  if (!isServiceWorkerSupported()) return null;
  attachSwMessageListener();

  swReadyPromise ??= registerAndTakeControl().catch((err) => {
    console.error("SW registration failed:", err);
    swReadyPromise = null;
    return null;
  });
  return swReadyPromise;
}

export async function registerVideoStream(
  videoId: string,
  provider: StreamRangeProvider,
): Promise<string | null> {
  const sw = await ensureServiceWorker();
  if (!sw || provider.lifetime.aborted) return null;

  providers.set(videoId, provider);

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    const message: PageToWorkerMessage = {
      type: "register-stream",
      videoId,
      ...describe(provider),
    };
    sw.postMessage(message, [channel.port2]);
    setTimeout(resolve, REGISTER_ACK_WAIT_MS);
  });

  return `/stream/${encodeURIComponent(videoId)}`;
}

/** Forgets the stream only if it still belongs to `provider`; a newer session may own it. */
export function unregisterVideoStream(videoId: string, provider: StreamRangeProvider): void {
  if (providers.get(videoId) !== provider) return;
  providers.delete(videoId);
  const message: PageToWorkerMessage = { type: "unregister-stream", videoId };
  navigator.serviceWorker?.controller?.postMessage(message);
}
