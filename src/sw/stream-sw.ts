/// <reference lib="webworker" />

import { toSafeMimeType } from "../shared/media";
import type {
  BuildReply,
  DescribeStreamReply,
  PageToWorkerMessage,
  ReadRangeReply,
  StreamDescription,
  WorkerToPageMessage,
} from "../shared/stream-bridge";
import {
  installAppShell,
  removeOldAppShells,
  respondFromOfflineCache,
  workerBuildId,
} from "./offline-cache";

const sw = globalThis as unknown as ServiceWorkerGlobalScope;

interface StreamRegistration extends StreamDescription {
  clientId: string;
  videoId: string;
}

type RegisterStreamMessage = Extract<PageToWorkerMessage, { type: "register-stream" }>;

const CHUNK_STEP = 1024 * 1024;
const DEFAULT_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const CHUNK_TIMEOUT_MS = 60_000;
const DESCRIBE_TIMEOUT_MS = 3000;

/**
 * The peer-supplied bytes must never be read as a document or script on this origin:
 * the type is limited to video types, sniffing is off, and the response is sandboxed.
 */
const STREAM_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

/**
 * Keyed by client and video, so a stream is readable only from the tab that registered it.
 * The browser stops an idle worker and this map is lost; `restoreRegistration` asks the
 * tab again, and only the tab that owns the stream can answer.
 */
const streams = new Map<string, StreamRegistration>();

function streamKey(clientId: string, videoId: string): string {
  return `${clientId} ${videoId}`;
}

function isValidDescription(data: unknown): data is StreamDescription {
  const msg = data as Partial<StreamDescription> | null;
  return (
    typeof msg?.fileSize === "number" && Number.isSafeInteger(msg.fileSize) && msg.fileSize > 0
  );
}

function isStreamRegistration(data: unknown): data is RegisterStreamMessage {
  const msg = data as Partial<RegisterStreamMessage> | null;
  return (
    msg?.type === "register-stream" && typeof msg.videoId === "string" && isValidDescription(msg)
  );
}

function storeRegistration(
  clientId: string,
  videoId: string,
  description: StreamDescription,
): StreamRegistration {
  const registration: StreamRegistration = {
    clientId,
    videoId,
    fileSize: description.fileSize,
    mimeType: toSafeMimeType(description.mimeType),
    fileName:
      typeof description.fileName === "string" && description.fileName
        ? description.fileName
        : "video",
  };
  streams.set(streamKey(clientId, videoId), registration);
  return registration;
}

/** A new worker takes over at once, so every deploy reaches open tabs without a second visit. */
sw.addEventListener("install", (event: ExtendableEvent) => {
  event.waitUntil(installAppShell().finally(() => sw.skipWaiting()));
});

sw.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(Promise.all([sw.clients.claim(), removeOldAppShells()]));
});

sw.addEventListener("message", (event: ExtendableMessageEvent) => {
  const clientId = (event.source as Client | null)?.id;
  if (!clientId) return;
  const data = event.data as PageToWorkerMessage | undefined;

  if (isStreamRegistration(data)) {
    storeRegistration(clientId, data.videoId, data);
    event.ports[0]?.postMessage({ ok: true });
  } else if (data?.type === "unregister-stream" && typeof data.videoId === "string") {
    streams.delete(streamKey(clientId, data.videoId));
  } else if (data?.type === "claim-clients") {
    event.waitUntil(sw.clients.claim());
  } else if (data?.type === "get-build") {
    event.ports[0]?.postMessage({ buildId: workerBuildId } satisfies BuildReply);
  }
});

function askClient<Reply>(
  client: Client,
  message: WorkerToPageMessage,
  timeoutMs: number,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error("The page did not answer in time"));
    }, timeoutMs);
    channel.port1.onmessage = (ev) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ev.data as Reply);
    };
    client.postMessage(message, [channel.port2]);
  });
}

async function requestBytesFromClient(
  client: Client,
  message: Extract<WorkerToPageMessage, { type: "read-range" }>,
): Promise<Uint8Array> {
  try {
    const reply = await askClient<ReadRangeReply>(client, message, CHUNK_TIMEOUT_MS);
    if (!reply.ok) throw new Error(reply.error || "Chunk read failed");
    return new Uint8Array(reply.data);
  } catch (err) {
    client.postMessage({ type: "abort-range", requestId: message.requestId });
    throw err;
  }
}

async function restoreRegistration(
  client: Client,
  videoId: string,
): Promise<StreamRegistration | undefined> {
  try {
    const description = await askClient<DescribeStreamReply>(
      client,
      { type: "describe-stream", videoId },
      DESCRIBE_TIMEOUT_MS,
    );
    if (!isValidDescription(description)) return undefined;
    return storeRegistration(client.id, videoId, description);
  } catch {
    return undefined;
  }
}

function parseRange(
  rangeHeader: string | null,
  fileSize: number,
): { start: number; end: number } | null {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  let start: number;
  let end: number;

  if (startStr === "" && endStr !== "") {
    const suffix = Number.parseInt(endStr, 10);
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;
  }

  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
    return null;
  }

  return { start, end: Math.min(end, fileSize - 1) };
}

/** A playback stream is readable only by the tab that owns it. */
async function findPlaybackRegistration(
  clientId: string,
  videoId: string,
): Promise<StreamRegistration | undefined> {
  const known = streams.get(streamKey(clientId, videoId));
  if (known) return known;
  const client = clientId ? await sw.clients.get(clientId) : undefined;
  return client ? restoreRegistration(client, videoId) : undefined;
}

/** A downloaded file is an attachment, never rendered, so any tab of this browser may start it. */
async function findDownloadRegistration(
  clientId: string,
  videoId: string,
): Promise<StreamRegistration | undefined> {
  const own = streams.get(streamKey(clientId, videoId));
  if (own) return own;
  for (const registration of streams.values()) {
    if (registration.videoId === videoId) return registration;
  }
  for (const client of await sw.clients.matchAll({ type: "window" })) {
    const restored = await restoreRegistration(client, videoId);
    if (restored) return restored;
  }
  return undefined;
}

sw.addEventListener("fetch", (event: FetchEvent) => {
  const url = new URL(event.request.url);
  if (url.origin !== sw.location.origin || !url.pathname.startsWith("/stream/")) {
    respondFromOfflineCache(event);
    return;
  }

  const videoId = decodeURIComponent(url.pathname.slice("/stream/".length));
  const isDownload = url.searchParams.get("download") === "1";
  event.respondWith(handleStreamRequest(event, videoId, isDownload));
});

function streamError(text: string, status: number): Response {
  return new Response(text, {
    status,
    headers: { ...STREAM_SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Pulls the range from the page one chunk at a time; a cancelled stream stops the page read. */
function rangeStream(
  client: Client,
  videoId: string,
  range: { start: number; end: number },
): ReadableStream<Uint8Array> {
  let cursor = range.start;
  let activeRequestId: string | null = null;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cursor > range.end) {
        controller.close();
        return;
      }
      const sliceEnd = Math.min(cursor + CHUNK_STEP - 1, range.end);
      const requestId = crypto.randomUUID();
      activeRequestId = requestId;
      try {
        const bytes = await requestBytesFromClient(client, {
          type: "read-range",
          requestId,
          videoId,
          start: cursor,
          end: sliceEnd,
        });
        cursor = sliceEnd + 1;
        controller.enqueue(bytes);
      } catch (err) {
        controller.error(err);
      } finally {
        activeRequestId = null;
      }
    },
    cancel() {
      if (activeRequestId) client.postMessage({ type: "abort-range", requestId: activeRequestId });
    },
  });
}

async function handleStreamRequest(
  event: FetchEvent,
  videoId: string,
  isDownload: boolean,
): Promise<Response> {
  const req = event.request;
  // Playback is a media request from the page; a navigation would show the bytes as a page.
  if (!isDownload && req.mode === "navigate") return streamError("Not allowed", 403);

  const reg = isDownload
    ? await findDownloadRegistration(event.clientId, videoId)
    : await findPlaybackRegistration(event.clientId, videoId);
  if (!reg) return streamError("Stream not active in this tab", 404);

  const client = await sw.clients.get(reg.clientId);
  if (!client) {
    streams.delete(streamKey(reg.clientId, videoId));
    return streamError("Stream owner tab closed", 410);
  }

  const { fileSize, mimeType, fileName } = reg;

  if (isDownload) {
    const safeName = fileName.replace(/["\\\r\n]/g, "_");
    return new Response(rangeStream(client, videoId, { start: 0, end: fileSize - 1 }), {
      status: 200,
      headers: {
        ...STREAM_SECURITY_HEADERS,
        "Content-Type": mimeType,
        "Content-Length": String(fileSize),
        "Content-Disposition": `attachment; filename="${safeName}"`,
      },
    });
  }

  const rangeHeader = req.headers.get("range");
  const parsedRange = parseRange(rangeHeader, fileSize);
  const start = parsedRange ? parsedRange.start : 0;
  const requestedEnd = parsedRange
    ? parsedRange.end
    : Math.min(fileSize - 1, DEFAULT_RESPONSE_BYTES - 1);
  const end = Math.min(requestedEnd, start + MAX_RESPONSE_BYTES - 1, fileSize - 1);

  return new Response(rangeStream(client, videoId, { start, end }), {
    status: rangeHeader ? 206 : 200,
    headers: {
      ...STREAM_SECURITY_HEADERS,
      "Content-Type": mimeType,
      "Content-Disposition": "inline",
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
    },
  });
}
