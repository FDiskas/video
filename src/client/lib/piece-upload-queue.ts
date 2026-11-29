export interface UploadJob {
  readonly pieceIndex: number;
  urgent: boolean;
  /** Bytes of the wire piece already sent. */
  offset: number;
  /** Loaded when the first frame is sent, so queued jobs hold no memory. */
  wire: Uint8Array | null;
}

export type UploadAdmission = "queued" | "upgraded" | "rejected";

/**
 * Pieces one peer asked this client for, in send order: urgent first, then oldest first.
 * The sender sends one frame at a time from `next()`, so a new urgent request overtakes a
 * prefetch piece at the next frame and the prefetch piece continues after it.
 */
export class PieceUploadQueue {
  private jobs: UploadJob[] = [];

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.jobs.length;
  }

  /** A repeated request only raises the priority; the piece is not sent twice. */
  add(pieceIndex: number, urgent: boolean): UploadAdmission {
    const existing = this.jobs.find((job) => job.pieceIndex === pieceIndex);
    if (existing) {
      existing.urgent ||= urgent;
      return "upgraded";
    }
    if (this.jobs.length >= this.capacity) return "rejected";
    this.jobs.push({ pieceIndex, urgent, offset: 0, wire: null });
    return "queued";
  }

  remove(pieceIndex: number): void {
    this.jobs = this.jobs.filter((job) => job.pieceIndex !== pieceIndex);
  }

  /** False after the job was cancelled, also if the same piece was requested again. */
  contains(job: UploadJob): boolean {
    return this.jobs.includes(job);
  }

  next(): UploadJob | undefined {
    return this.jobs.find((job) => job.urgent) ?? this.jobs[0];
  }

  clear(): void {
    this.jobs = [];
  }
}
