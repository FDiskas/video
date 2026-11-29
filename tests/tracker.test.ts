import { describe, expect, test } from "bun:test";
import { createMockSocket, createTracker, sendJson } from "./fixtures";

const PUBLIC = { visibility: "public", roomVerifierHash: null } as const;
const UNLISTED = { visibility: "unlisted", roomVerifierHash: null } as const;
const ROOM_TOKEN = "room-token-abc";
const ROOM_TOKEN_HASH = new Bun.CryptoHasher("sha256").update(ROOM_TOKEN).digest("hex");
const ENCRYPTED = { visibility: "encrypted", roomVerifierHash: ROOM_TOKEN_HASH } as const;

function join(peerId: string, videoId = "vid1", isSeeder = false) {
  return { type: "join-room", videoId, peerId, isSeeder };
}

describe("SwarmTracker WebSocket room coordination", () => {
  test("tracks seeders/peers, relays SDP signals, and broadcasts gallery stats", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    const gallery = createMockSocket("g1", "10.0.0.1");
    const seeder = createMockSocket("s1", "10.0.0.2");
    const viewer = createMockSocket("v1", "10.0.0.3");

    sendJson(tracker, gallery, { type: "subscribe-gallery" });
    expect(gallery.sent.at(-1)).toEqual({ type: "gallery-stats", stats: {} });

    sendJson(tracker, seeder, join("peer-a", "vid1", true));
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 1 });
    expect(gallery.sent.at(-1)).toEqual({
      type: "video-stats",
      videoId: "vid1",
      seeders: 1,
      peers: 1,
    });

    sendJson(tracker, viewer, join("peer-b"));
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 2 });
    expect(viewer.sent[0]).toEqual({
      type: "room-peers",
      videoId: "vid1",
      selfPeerId: "peer-b",
      peers: [{ peerId: "peer-a", isSeeder: true }],
    });

    const offer = { kind: "offer", sdp: { type: "offer", sdp: "v=0..." } } as const;
    sendJson(tracker, seeder, {
      type: "signal",
      videoId: "vid1",
      targetPeerId: "peer-b",
      data: offer,
    });
    expect(viewer.sent.at(-1)).toEqual({
      type: "signal",
      videoId: "vid1",
      fromPeerId: "peer-a",
      data: offer,
    });

    sendJson(tracker, viewer, { type: "update-role", videoId: "vid1", isSeeder: true });
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 2, peers: 2 });

    tracker.handleDisconnect(seeder.ws);
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 1 });
    tracker.handleDisconnect(viewer.ws);
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 0, peers: 0 });
  });
});

describe("SwarmTracker privacy of unlisted and encrypted videos (VID-100003)", () => {
  test("gallery stats list only public rooms", () => {
    const tracker = createTracker({ pub: PUBLIC, hidden: UNLISTED });
    sendJson(tracker, createMockSocket("s1"), join("peer-a", "pub"));
    sendJson(tracker, createMockSocket("s2"), join("peer-b", "hidden"));
    expect(Object.keys(tracker.getPublicStats())).toEqual(["pub"]);
  });

  test("gallery subscribers get no live stats for an unlisted room", () => {
    const tracker = createTracker({ hidden: UNLISTED });
    const gallery = createMockSocket("g1");
    sendJson(tracker, gallery, { type: "subscribe-gallery" });
    sendJson(tracker, createMockSocket("s1"), join("peer-a", "hidden"));
    expect(gallery.sent.some((msg) => msg.type === "video-stats")).toBe(false);
  });

  test("deleting an unlisted video does not tell gallery subscribers its id", () => {
    const tracker = createTracker({ hidden: UNLISTED });
    const gallery = createMockSocket("g1");
    sendJson(tracker, gallery, { type: "subscribe-gallery" });
    tracker.broadcastVideoDeleted("hidden", "unlisted");
    expect(gallery.sent.some((msg) => msg.type === "video-deleted")).toBe(false);
  });
});

describe("SwarmTracker room admission (VID-100004, VID-100007, VID-100013)", () => {
  test("refuses a room for a video that does not exist", () => {
    const tracker = createTracker({});
    const socket = createMockSocket("s1");
    sendJson(tracker, socket, join("peer-a", "ghost"));
    expect(socket.sent.at(-1)).toEqual({ type: "error", code: "unknown-video", videoId: "ghost" });
  });

  test("refuses an encrypted room without the right room token", () => {
    const tracker = createTracker({ enc: ENCRYPTED });
    const socket = createMockSocket("s1");
    sendJson(tracker, socket, { ...join("peer-a", "enc"), roomToken: "wrong-token" });
    expect(socket.sent.at(-1)).toEqual({ type: "error", code: "room-auth", videoId: "enc" });
  });

  test("admits an encrypted room with the right room token", () => {
    const tracker = createTracker({ enc: ENCRYPTED });
    sendJson(tracker, createMockSocket("s1"), { ...join("peer-a", "enc"), roomToken: ROOM_TOKEN });
    expect(tracker.getRoomStats("enc").peers).toBe(1);
  });

  test("a second socket cannot take over an existing peer id", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    sendJson(tracker, createMockSocket("victim"), join("peer-a", "vid1", true));
    const attacker = createMockSocket("attacker");
    sendJson(tracker, attacker, join("peer-a", "vid1", true));
    const roomPeers = attacker.sent.find((msg) => msg.type === "room-peers");
    expect(roomPeers?.type === "room-peers" && roomPeers.selfPeerId).not.toBe("peer-a");
  });

  test("leaving with a stolen peer id does not remove the real peer", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    sendJson(tracker, createMockSocket("victim"), join("peer-a"));
    const attacker = createMockSocket("attacker");
    sendJson(tracker, attacker, join("peer-a"));
    sendJson(tracker, attacker, { type: "leave-room", videoId: "vid1" });
    expect(tracker.getRoomStats("vid1").peers).toBe(1);
  });

  test("ignores malformed messages and reports them", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    const socket = createMockSocket("s1");
    tracker.handleMessage(socket.ws, "null");
    expect(socket.sent.at(-1)).toEqual({ type: "error", code: "invalid-message" });
  });

  test("closes a socket that floods the tracker", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    const socket = createMockSocket("s1");
    for (let i = 0; i < 500; i++) sendJson(tracker, socket, { type: "ping" });
    expect(socket.closed).toBe(true);
  });

  test("limits the number of rooms per connection", () => {
    const tracker = createTracker({ v0: PUBLIC, v1: PUBLIC, v2: PUBLIC }, 2);
    const socket = createMockSocket("s1");
    for (const videoId of ["v0", "v1", "v2"]) sendJson(tracker, socket, join("peer-a", videoId));
    expect(socket.sent.at(-1)).toEqual({ type: "error", code: "too-many-rooms", videoId: "v2" });
  });
});

describe("SwarmTracker seeder counting (VID-100010)", () => {
  test("many seeder claims from one address count as one seeder", () => {
    const tracker = createTracker({ vid1: PUBLIC });
    for (const id of ["a", "b", "c"]) {
      sendJson(tracker, createMockSocket(id, "203.0.113.7"), join(`peer-${id}`, "vid1", true));
    }
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 3 });
  });
});
