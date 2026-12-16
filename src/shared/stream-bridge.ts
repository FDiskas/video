/** Messages between the page and the Service Worker (`src/sw/stream-sw.ts`). */

export interface StreamDescription {
  fileSize: number;
  mimeType: string;
  fileName: string;
}

/** Page -> Service Worker. */
export type PageToWorkerMessage =
  | ({ type: "register-stream"; videoId: string } & StreamDescription)
  | { type: "unregister-stream"; videoId: string }
  /** Asks the worker to control this page, e.g. after a hard reload skipped it. */
  | { type: "claim-clients" }
  /** Asks which build the worker caches; the reply (`BuildReply`) goes back on the port. */
  | { type: "get-build" };

/** `buildId` is null in dev, where the worker caches nothing. */
export type BuildReply = { buildId: string | null };

/** Service Worker -> page; the reply goes back on the transferred port. */
export type WorkerToPageMessage =
  | { type: "read-range"; requestId: string; videoId: string; start: number; end: number }
  | { type: "abort-range"; requestId: string }
  /** The worker lost its memory (browsers stop idle workers) and asks the page again. */
  | { type: "describe-stream"; videoId: string };

export type ReadRangeReply = { ok: true; data: ArrayBuffer } | { ok: false; error: string };

export type DescribeStreamReply = StreamDescription | null;
