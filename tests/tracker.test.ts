import { describe, expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { SwarmTracker, type WsConnectionData } from "../src/server/tracker";
import type { ServerWsMessage } from "../src/shared/types";

function createMockSocket(id: string) {
  const sent: ServerWsMessage[] = [];
  const data: WsConnectionData = {
    id,
    gallerySubscribed: false,
    rooms: new Map(),
  };
  const ws = {
    data,
    send(payload: string) {
      sent.push(JSON.parse(payload) as ServerWsMessage);
    },
  } as unknown as ServerWebSocket<WsConnectionData>;

  return { ws, sent };
}

describe("SwarmTracker WebSocket room coordination", () => {
  test("tracks seeders/peers, relays SDP signals, and broadcasts gallery stats", () => {
    const tracker = new SwarmTracker();
    const gallery = createMockSocket("g1");
    const seeder = createMockSocket("s1");
    const viewer = createMockSocket("v1");

    tracker.handleMessage(gallery.ws, JSON.stringify({ type: "subscribe-gallery" }));
    expect(gallery.sent.at(-1)).toEqual({ type: "gallery-stats", stats: {} });

    // Seeder joins room
    tracker.handleMessage(
      seeder.ws,
      JSON.stringify({ type: "join-room", videoId: "vid1", peerId: "peer-a", isSeeder: true }),
    );
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 1 });
    expect(gallery.sent.at(-1)).toEqual({
      type: "video-stats",
      videoId: "vid1",
      seeders: 1,
      peers: 1,
    });

    // Viewer joins room
    tracker.handleMessage(
      viewer.ws,
      JSON.stringify({ type: "join-room", videoId: "vid1", peerId: "peer-b", isSeeder: false }),
    );
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 2 });
    expect(viewer.sent[0]).toEqual({
      type: "room-peers",
      videoId: "vid1",
      peers: [{ peerId: "peer-a", isSeeder: true }],
    });

    // Relay WebRTC offer from peer-a to peer-b
    tracker.handleMessage(
      seeder.ws,
      JSON.stringify({
        type: "signal",
        videoId: "vid1",
        targetPeerId: "peer-b",
        data: { kind: "offer", sdp: { type: "offer", sdp: "v=0..." } },
      }),
    );
    expect(viewer.sent.at(-1)).toEqual({
      type: "signal",
      videoId: "vid1",
      fromPeerId: "peer-a",
      data: { kind: "offer", sdp: { type: "offer", sdp: "v=0..." } },
    });

    // Viewer upgrades to seeder after finishing OPFS cache
    tracker.handleMessage(
      viewer.ws,
      JSON.stringify({ type: "update-role", videoId: "vid1", isSeeder: true }),
    );
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 2, peers: 2 });

    // Disconnect cleanup
    tracker.handleDisconnect(seeder.ws);
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 1, peers: 1 });
    tracker.handleDisconnect(viewer.ws);
    expect(tracker.getRoomStats("vid1")).toEqual({ seeders: 0, peers: 0 });
  });
});
