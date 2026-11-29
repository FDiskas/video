import { describe, expect, test } from "bun:test";
import {
  PieceRequestPlanner,
  type PlannerPeer,
  type RequestPlan,
} from "../src/client/lib/piece-request-planner";
import { PieceUploadQueue } from "../src/client/lib/piece-upload-queue";
import { OpCode, decodeSwarmMessage, encodePieceRequest } from "../src/shared/protocol";

function seeder(peerId: string): PlannerPeer {
  return { peerId, hasPiece: () => true };
}

function peerWith(peerId: string, pieces: readonly number[]): PlannerPeer {
  return { peerId, hasPiece: (pieceIndex) => pieces.includes(pieceIndex) };
}

function newPlanner(maxInFlightPerPeer = 3, maxQueuedPrefetch = 16): PieceRequestPlanner {
  return new PieceRequestPlanner({ maxInFlightPerPeer, maxQueuedPrefetch });
}

function requestedPieces(plan: RequestPlan): number[] {
  return plan.requests.map((r) => r.pieceIndex);
}

describe("PieceRequestPlanner order", () => {
  test("urgent pieces get the slots before prefetch pieces wished earlier", () => {
    const planner = newPlanner();
    planner.want([5, 6, 7], "prefetch");
    planner.want([1, 2], "urgent");

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([1, 2, 5]);
  });

  test("the playback window asks the needed piece before the prefetch behind it", () => {
    const planner = newPlanner();
    planner.want([4], "urgent");
    planner.want([5, 6, 7, 8], "prefetch");

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([4, 5, 6]);
  });

  test("inside one wish the lowest piece goes first", () => {
    const planner = newPlanner(1);
    planner.want([9, 3, 7], "urgent");

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([3]);
  });

  test("a newer urgent wish (a seek) goes before an older one", () => {
    const planner = newPlanner(1);
    planner.want([1, 2], "urgent");
    planner.want([40, 41], "urgent");

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([40]);
  });

  test("a requested piece is not asked again", () => {
    const planner = newPlanner();
    planner.want([1], "urgent");
    planner.plan([seeder("a")]);

    expect(planner.plan([seeder("a")]).requests).toEqual([]);
  });
});

describe("PieceRequestPlanner peers", () => {
  test("skips a peer that lacks the piece", () => {
    const planner = newPlanner();
    planner.want([3], "urgent");

    const plan = planner.plan([peerWith("a", [1]), peerWith("b", [3])]);

    expect(plan.requests).toEqual([{ pieceIndex: 3, peerId: "b", urgent: true }]);
  });

  test("spreads requests to the least loaded peer", () => {
    const planner = newPlanner();
    planner.want([1, 2], "urgent");

    const peers = planner.plan([seeder("a"), seeder("b")]).requests.map((r) => r.peerId);

    expect(peers).toEqual(["a", "b"]);
  });

  test("keeps at most the slot limit in flight per peer", () => {
    const planner = newPlanner(2);
    planner.want([1, 2, 3, 4], "prefetch");

    expect(planner.plan([seeder("a")]).requests).toHaveLength(2);
  });

  test("a piece with no holder stays wanted for a later plan", () => {
    const planner = newPlanner();
    planner.want([8], "urgent");
    planner.plan([peerWith("a", [])]);

    expect(requestedPieces(planner.plan([peerWith("b", [8])]))).toEqual([8]);
  });

  test("no peers gives an empty plan", () => {
    const planner = newPlanner();
    planner.want([1], "urgent");

    expect(planner.plan([])).toEqual({ requests: [], cancels: [] });
  });
});

describe("PieceRequestPlanner preemption", () => {
  test("an urgent piece takes the slot of a prefetch request", () => {
    const planner = newPlanner(2);
    planner.want([10, 11], "prefetch");
    planner.plan([seeder("a")]);
    planner.want([3], "urgent");

    const plan = planner.plan([seeder("a")]);

    expect(plan.cancels).toEqual([{ pieceIndex: 11, peerId: "a", urgent: false }]);
  });

  test("the preempted slot goes to the urgent piece", () => {
    const planner = newPlanner(2);
    planner.want([10, 11], "prefetch");
    planner.plan([seeder("a")]);
    planner.want([3], "urgent");

    expect(planner.plan([seeder("a")]).requests).toEqual([
      { pieceIndex: 3, peerId: "a", urgent: true },
    ]);
  });

  test("an urgent request never preempts another urgent request", () => {
    const planner = newPlanner(1);
    planner.want([1], "urgent");
    planner.plan([seeder("a")]);
    planner.want([2], "urgent");

    expect(planner.plan([seeder("a")])).toEqual({ requests: [], cancels: [] });
  });

  test("the preempted piece is asked again when a slot frees", () => {
    const planner = newPlanner(1);
    planner.want([10], "prefetch");
    planner.plan([seeder("a")]);
    planner.want([3], "urgent");
    planner.plan([seeder("a")]);
    planner.complete(3);

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([10]);
  });
});

describe("PieceRequestPlanner state changes", () => {
  test("a prefetch request that becomes urgent is sent again as urgent", () => {
    const planner = newPlanner();
    planner.want([6], "prefetch");
    planner.plan([seeder("a")]);
    planner.want([6], "urgent");

    expect(planner.plan([seeder("a")]).requests).toEqual([
      { pieceIndex: 6, peerId: "a", urgent: true },
    ]);
  });

  test("a prefetch wish does not lower an urgent piece", () => {
    const planner = newPlanner();
    planner.want([6], "urgent");
    planner.want([6], "prefetch");

    expect(planner.isUrgent(6)).toBe(true);
  });

  test("demote makes an urgent piece preemptable", () => {
    const planner = newPlanner(1);
    planner.want([6], "urgent");
    planner.plan([seeder("a")]);
    planner.demote(6);
    planner.want([2], "urgent");

    expect(planner.plan([seeder("a")]).cancels.map((c) => c.pieceIndex)).toEqual([6]);
  });

  test("releasePeer returns the pieces owed by that peer only", () => {
    const planner = newPlanner(1);
    planner.want([1, 2], "urgent");
    planner.plan([seeder("a"), seeder("b")]);

    expect(planner.releasePeer("a")).toEqual([1]);
  });

  test("released pieces go to the next plan", () => {
    const planner = newPlanner();
    planner.want([1], "urgent");
    planner.plan([seeder("a")]);
    planner.releasePeer("a");

    expect(planner.plan([seeder("b")]).requests).toEqual([
      { pieceIndex: 1, peerId: "b", urgent: true },
    ]);
  });

  test("a completed piece is never asked again", () => {
    const planner = newPlanner();
    planner.want([1], "urgent");
    planner.plan([seeder("a")]);
    planner.complete(1);
    planner.releasePeer("a");

    expect(planner.plan([seeder("a")]).requests).toEqual([]);
  });

  test("hasRequestsTo is true only while the peer owes a piece", () => {
    const planner = newPlanner();
    planner.want([1], "urgent");
    planner.plan([seeder("a")]);
    planner.complete(1);

    expect(planner.hasRequestsTo("a")).toBe(false);
  });

  test("the oldest queued prefetch wishes are forgotten past the limit", () => {
    const planner = newPlanner(10, 2);
    planner.want([1, 2], "prefetch");
    planner.want([7, 8], "prefetch");

    expect(requestedPieces(planner.plan([seeder("a")]))).toEqual([7, 8]);
  });
});

describe("PieceUploadQueue", () => {
  test("serves in request order", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    queue.add(2, false);

    expect(queue.next()?.pieceIndex).toBe(5);
  });

  test("an urgent request overtakes queued prefetch pieces", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    queue.add(2, true);

    expect(queue.next()?.pieceIndex).toBe(2);
  });

  test("a repeated request upgrades the priority", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    queue.add(6, false);

    expect(queue.add(6, true)).toBe("upgraded");
  });

  test("an upgraded piece is served next", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    queue.add(6, false);
    queue.add(6, true);

    expect(queue.next()?.pieceIndex).toBe(6);
  });

  test("a repeated request keeps the sent offset", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    const job = queue.next();
    if (job) job.offset = 16_384;
    queue.add(5, true);

    expect(queue.next()?.offset).toBe(16_384);
  });

  test("rejects requests past the capacity", () => {
    const queue = new PieceUploadQueue(1);
    queue.add(1, false);

    expect(queue.add(2, true)).toBe("rejected");
  });

  test("a cancelled job is no longer contained, also after a new request for it", () => {
    const queue = new PieceUploadQueue(4);
    queue.add(5, false);
    const job = queue.next();
    queue.remove(5);
    queue.add(5, false);

    expect(job && queue.contains(job)).toBe(false);
  });

  test("an empty queue has no next job", () => {
    expect(new PieceUploadQueue(4).next()).toBeUndefined();
  });
});

describe("REQUEST urgent flag", () => {
  test("round-trips an urgent request", () => {
    expect(decodeSwarmMessage(encodePieceRequest(42, true))).toEqual({
      op: OpCode.REQUEST,
      pieceIndex: 42,
      urgent: true,
    });
  });

  test("a request from an older peer without the flag is not urgent", () => {
    const legacy = encodePieceRequest(42, true).subarray(0, 5);

    expect(decodeSwarmMessage(legacy)).toEqual({
      op: OpCode.REQUEST,
      pieceIndex: 42,
      urgent: false,
    });
  });
});
