export type PiecePriority = "urgent" | "prefetch";

/** What the planner needs to know about one open peer connection. */
export interface PlannerPeer {
  readonly peerId: string;
  hasPiece(pieceIndex: number): boolean;
}

export interface PieceAssignment {
  readonly pieceIndex: number;
  readonly peerId: string;
  readonly urgent: boolean;
}

export interface RequestPlan {
  /** Send REQUEST for each. A repeated piece is an urgency upgrade of a sent request. */
  readonly requests: PieceAssignment[];
  /** Send CANCEL for each: the slot went to an urgent piece; the piece stays wanted. */
  readonly cancels: PieceAssignment[];
}

export interface PlannerLimits {
  readonly maxInFlightPerPeer: number;
  /** Older prefetch wishes beyond this count are forgotten, for example after a seek. */
  readonly maxQueuedPrefetch: number;
}

interface WantedPiece {
  priority: PiecePriority;
  /** Higher is newer. A newer wish is closer to what the viewer needs now. */
  batch: number;
}

/**
 * Decides which piece to ask from which peer.
 * Urgent pieces (something waits for them) always go first, and an urgent piece may take
 * the slot of a prefetch request. Inside one priority the newest wish wins, and inside one
 * wish the lowest piece index wins, because playback reads forward.
 */
export class PieceRequestPlanner {
  private readonly wanted = new Map<number, WantedPiece>();
  /** pieceIndex -> peerId the request went to */
  private readonly inFlight = new Map<number, string>();
  private readonly pendingUpgrades = new Set<number>();
  private batchCounter = 0;

  constructor(private readonly limits: PlannerLimits) {}

  want(pieceIndexes: readonly number[], priority: PiecePriority): void {
    if (pieceIndexes.length === 0) return;
    const batch = ++this.batchCounter;
    for (const pieceIndex of pieceIndexes) {
      if (priority === "urgent") this.wantUrgent(pieceIndex, batch);
      else this.wantPrefetch(pieceIndex, batch);
    }
    this.forgetOldPrefetch();
  }

  private wantUrgent(pieceIndex: number, batch: number): void {
    const previous = this.wanted.get(pieceIndex);
    if (previous?.priority === "prefetch" && this.inFlight.has(pieceIndex)) {
      this.pendingUpgrades.add(pieceIndex);
    }
    this.wanted.set(pieceIndex, { priority: "urgent", batch });
  }

  private wantPrefetch(pieceIndex: number, batch: number): void {
    if (this.wanted.get(pieceIndex)?.priority === "urgent") return;
    this.wanted.set(pieceIndex, { priority: "prefetch", batch });
  }

  private forgetOldPrefetch(): void {
    const queuedPrefetch = Array.from(this.wanted.entries())
      .filter(
        ([pieceIndex, wish]) => wish.priority === "prefetch" && !this.inFlight.has(pieceIndex),
      )
      .sort(([, a], [, b]) => a.batch - b.batch);
    const excess = queuedPrefetch.length - this.limits.maxQueuedPrefetch;
    for (const [pieceIndex] of queuedPrefetch.slice(0, Math.max(0, excess))) {
      this.wanted.delete(pieceIndex);
    }
  }

  isUrgent(pieceIndex: number): boolean {
    return this.wanted.get(pieceIndex)?.priority === "urgent";
  }

  /** Nothing waits for the piece any more; it may still arrive as prefetch. */
  demote(pieceIndex: number): void {
    const wish = this.wanted.get(pieceIndex);
    if (wish) wish.priority = "prefetch";
    this.pendingUpgrades.delete(pieceIndex);
  }

  isRequestedFrom(pieceIndex: number, peerId: string): boolean {
    return this.inFlight.get(pieceIndex) === peerId;
  }

  hasRequestsTo(peerId: string): boolean {
    for (const owner of this.inFlight.values()) {
      if (owner === peerId) return true;
    }
    return false;
  }

  complete(pieceIndex: number): void {
    this.wanted.delete(pieceIndex);
    this.inFlight.delete(pieceIndex);
    this.pendingUpgrades.delete(pieceIndex);
  }

  /** The request failed; the piece stays wanted and goes to the next plan. */
  release(pieceIndex: number): void {
    this.inFlight.delete(pieceIndex);
    this.pendingUpgrades.delete(pieceIndex);
  }

  /** Returns the pieces that were requested from the peer. */
  releasePeer(peerId: string): number[] {
    const released: number[] = [];
    for (const [pieceIndex, owner] of this.inFlight.entries()) {
      if (owner === peerId) released.push(pieceIndex);
    }
    for (const pieceIndex of released) this.release(pieceIndex);
    return released;
  }

  plan(peers: readonly PlannerPeer[]): RequestPlan {
    const requests = this.takeUpgrades();
    const cancels: PieceAssignment[] = [];
    const load = this.countLoad(peers);

    for (const [pieceIndex, wish] of this.queuedInPlanOrder()) {
      const holders = peers.filter((peer) => peer.hasPiece(pieceIndex));
      const urgent = wish.priority === "urgent";
      let target = this.leastLoaded(holders, load);
      if (!target && urgent) {
        const preempted = this.preemptPrefetch(holders);
        if (preempted) {
          cancels.push(preempted);
          load.set(preempted.peerId, (load.get(preempted.peerId) ?? 1) - 1);
          target = preempted.peerId;
        }
      }
      if (!target) continue;

      this.inFlight.set(pieceIndex, target);
      load.set(target, (load.get(target) ?? 0) + 1);
      requests.push({ pieceIndex, peerId: target, urgent });
    }
    return { requests, cancels };
  }

  private takeUpgrades(): PieceAssignment[] {
    const upgrades: PieceAssignment[] = [];
    for (const pieceIndex of this.pendingUpgrades) {
      const peerId = this.inFlight.get(pieceIndex);
      if (peerId) upgrades.push({ pieceIndex, peerId, urgent: true });
    }
    this.pendingUpgrades.clear();
    return upgrades;
  }

  private countLoad(peers: readonly PlannerPeer[]): Map<string, number> {
    const load = new Map<string, number>(peers.map((peer) => [peer.peerId, 0]));
    for (const peerId of this.inFlight.values()) {
      const current = load.get(peerId);
      if (current !== undefined) load.set(peerId, current + 1);
    }
    return load;
  }

  private queuedInPlanOrder(): Array<[number, WantedPiece]> {
    return Array.from(this.wanted.entries())
      .filter(([pieceIndex]) => !this.inFlight.has(pieceIndex))
      .sort(([indexA, a], [indexB, b]) => {
        if (a.priority !== b.priority) return a.priority === "urgent" ? -1 : 1;
        return b.batch - a.batch || indexA - indexB;
      });
  }

  private leastLoaded(holders: readonly PlannerPeer[], load: Map<string, number>): string | null {
    let best: string | null = null;
    let bestLoad = this.limits.maxInFlightPerPeer;
    for (const peer of holders) {
      const peerLoad = load.get(peer.peerId) ?? 0;
      if (peerLoad < bestLoad) {
        best = peer.peerId;
        bestLoad = peerLoad;
      }
    }
    return best;
  }

  /** Frees the slot of the least useful prefetch request on one of the holders. */
  private preemptPrefetch(holders: readonly PlannerPeer[]): PieceAssignment | null {
    const holderIds = new Set(holders.map((peer) => peer.peerId));
    let victim: { pieceIndex: number; peerId: string; batch: number } | null = null;
    for (const [pieceIndex, peerId] of this.inFlight.entries()) {
      const wish = this.wanted.get(pieceIndex);
      if (!holderIds.has(peerId) || wish?.priority !== "prefetch") continue;
      const lessUseful =
        !victim ||
        wish.batch < victim.batch ||
        (wish.batch === victim.batch && pieceIndex > victim.pieceIndex);
      if (lessUseful) victim = { pieceIndex, peerId, batch: wish.batch };
    }
    if (!victim) return null;
    this.release(victim.pieceIndex);
    return { pieceIndex: victim.pieceIndex, peerId: victim.peerId, urgent: false };
  }
}
