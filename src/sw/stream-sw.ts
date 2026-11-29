/// <reference lib="webworker" />

const sw = globalThis as unknown as ServiceWorkerGlobalScope;

interface StreamRegistration {
  clientId: string;
  fileSize: number;
  mimeType: string;
  fileName: string;
}

const streams = new Map<string, StreamRegistration>();

sw.addEventListener("install", () => {
  void sw.skipWaiting();
});

sw.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener("message", (event: ExtendableMessageEvent) => {
  const data = event.data as
    | {
        type: "register-stream";
        videoId: string;
        fileSize: number;
        mimeType: string;
        fileName: string;
      }
    | { type: "unregister-stream"; videoId: string }
    | undefined;

  if (!data) return;

  if (data.type === "register-stream") {
    const clientId = (event.source as Client | null)?.id;
    if (!clientId) return;
    streams.set(data.videoId, {
      clientId,
      fileSize: data.fileSize,
      mimeType: data.mimeType || "video/mp4",
      fileName: data.fileName || "video.mp4",
    });
    event.ports[0]?.postMessage({ ok: true });
  } else if (data.type === "unregister-stream") {
    streams.delete(data.videoId);
  }
});

async function requestBytesFromClient(
  client: Client,
  videoId: string,
  start: number,
  end: number,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      reject(new Error("P2P chunk request timed out"));
    }, 60_000);

    channel.port1.onmessage = (ev) => {
      clearTimeout(timer);
      const msg = ev.data as { ok: true; data: ArrayBuffer } | { ok: false; error: string };
      if (msg.ok) {
        resolve(new Uint8Array(msg.data));
      } else {
        reject(new Error(msg.error || "Chunk read failed"));
      }
    };

    client.postMessage(
      {
        type: "read-range",
        videoId,
        start,
        end,
      },
      [channel.port2],
    );
  });
}

function parseRange(
  rangeHeader: string | null,
  fileSize: number,
): { start: number; end: number } | null {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;

  const startStr = match[1];
  const endStr = match[2];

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

sw.addEventListener("fetch", (event: FetchEvent) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith("/stream/")) return;

  const videoId = decodeURIComponent(url.pathname.slice("/stream/".length));
  const isDownload = url.searchParams.get("download") === "1";

  event.respondWith(handleStreamRequest(event.request, videoId, isDownload));
});

async function handleStreamRequest(
  req: Request,
  videoId: string,
  isDownload: boolean,
): Promise<Response> {
  const reg = streams.get(videoId);
  if (!reg) {
    return new Response("Stream not active in this browser", { status: 404 });
  }

  const client = await sw.clients.get(reg.clientId);
  if (!client) {
    streams.delete(videoId);
    return new Response("Stream owner tab closed", { status: 410 });
  }

  const { fileSize, mimeType, fileName } = reg;
  const rangeHeader = req.headers.get("range");
  const parsedRange = parseRange(rangeHeader, fileSize);

  const CHUNK_STEP = 1024 * 1024;

  if (isDownload) {
    let cursor = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (cursor >= fileSize) {
          controller.close();
          return;
        }
        const sliceEnd = Math.min(cursor + CHUNK_STEP - 1, fileSize - 1);
        try {
          const bytes = await requestBytesFromClient(client, videoId, cursor, sliceEnd);
          cursor = sliceEnd + 1;
          controller.enqueue(bytes);
        } catch (err) {
          controller.error(err);
        }
      },
    });

    const safeName = fileName.replace(/["\r\n]/g, "_");
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(fileSize),
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const start = parsedRange ? parsedRange.start : 0;
  const requestedEnd = parsedRange ? parsedRange.end : Math.min(fileSize - 1, 2 * 1024 * 1024 - 1);
  const cappedEnd = Math.min(requestedEnd, start + 4 * 1024 * 1024 - 1, fileSize - 1);
  const contentLength = cappedEnd - start + 1;

  let cursor = start;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cursor > cappedEnd) {
        controller.close();
        return;
      }
      const sliceEnd = Math.min(cursor + CHUNK_STEP - 1, cappedEnd);
      try {
        const bytes = await requestBytesFromClient(client, videoId, cursor, sliceEnd);
        cursor = sliceEnd + 1;
        controller.enqueue(bytes);
      } catch (err) {
        controller.error(err);
      }
    },
  });

  const headers: Record<string, string> = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Content-Length": String(contentLength),
    "Content-Range": `bytes ${start}-${cappedEnd}/${fileSize}`,
    "Cache-Control": "no-store",
  };

  return new Response(stream, {
    status: rangeHeader ? 206 : 200,
    headers,
  });
}
