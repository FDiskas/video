---
name: p2p-streaming-design
description: How piece priority, the stream Service Worker, and WebRTC reconnect work, and the rules that keep them from failing again
keywords: [p2p, webrtc, piece-priority, prefetch, cancel, service-worker, reconnect, ice, turn, metered]
source: tester reports (slow download, needs reload) fixed by project owner request
updated: 2026-11-29
---

### Rule / Fact
- **Piece priority:** `PieceRequestPlanner` (`src/client/lib/piece-request-planner.ts`) owns what is wanted and in flight. Urgent (something awaits it) before prefetch; newest wish first; lowest index first. An urgent piece may preempt a prefetch request (CANCEL + REQUEST).
- **Sender:** `PieceUploadQueue` sends one 16 KB frame at a time from the most important job, so urgent pieces overtake prefetch at frame level without lost bytes.
- **Protocol:** REQUEST has a trailing urgent byte (older peers ignore it). CANCEL is two-way: requester stops a piece, or sender refuses one (requester then clears that bit for the peer).
- **Stall detection** is per peer (no frame for 15 s while it owes pieces), not per piece.
- **Service Worker:** page waits until the SW really controls it (`claim-clients` after hard reload). SW asks the tab again (`describe-stream`) when its in-memory `streams` map is gone. Cancelled media fetches send `abort-range`; the pieces drop to prefetch.
- **WebRTC:** one pending creation per peer (`pendingPeers`), signals serialized per peer, ICE candidates buffered until remote description, 20 s connect timeout, 6 s grace on `disconnected`, reconnect with backoff only while the peer is in `roomPeerIds`. `peer-left` keeps an open data channel.
- **No casting to TV.** Owner decision: casting is removed, and `StreamVideo` sets `disableRemotePlayback`. Chrome on Android sends only the URL to a Chromecast. The Chromecast then fetches `/stream/*` from the server, gets 404 (only the SW of the tab serves it), and stays on the Chrome logo. Rejected: server relay (server bandwidth, server sees decrypted bytes of encrypted videos) and a custom Cast receiver (Cast console registration, SW unreliable on Chromecast so MSE + MP4 remux would be needed). Browsers list only Google Cast devices anyway. Other TVs need phone screen mirroring.
- **TURN:** metered.ca gives only static username/password, so `TURN_USERNAME`/`TURN_CREDENTIAL` is the expected setup; the static-credentials warning at start is expected.

### Why
Before: prefetch took all slots before the needed piece; sender interleaved up to 8 pieces; a 12 s per-piece retry dropped partial data and the sender ignored the repeat (livelock on 1–4 MiB pieces); concurrent signals made several `RTCPeerConnection`s per peer; uncontrolled page or a stopped SW gave 404 on `/stream/*` until reload.

### How to apply
- Never call `pumpRequests` before the needed pieces are in the planner as urgent.
- Never `await` before registering a peer connection in a map; use `startPeerConnection`.
- Not yet verified with real browsers and peers; test two tabs plus TURN-only before trusting it.
