# video

Peer-to-peer video sharing in the browser. No accounts, no uploads to a server.

The server only stores video metadata and helps browsers find each other. The video bytes go directly from browser to browser over WebRTC DataChannels. Viewers who watch a video also share the pieces they already have, like a BitTorrent swarm.

**Live:** <https://video.coders.lt>

## Features

- **No file storage on the server.** SQLite holds metadata only (title, size, piece layout, thumbnail).
- **Streaming playback.** A service worker serves `/stream/<id>` with HTTP range support, so the `<video>` element can seek. It requests the needed pieces from peers first.
- **Swarm downloads.** Each video is split into pieces (256 KB – 2 MB, by file size). Peers exchange bitfields and request pieces from the least busy peer.
- **Viewers become seeders.** Received pieces are cached in the Origin Private File System (OPFS) and shared with other peers. Seeding can be turned off.
- **Three visibility modes:**
  - `public` — listed in the gallery.
  - `unlisted` — only people with the link can open it.
  - `encrypted` — end-to-end encrypted. See [Encryption](#encryption).
- **Animated thumbnails.** A WebP sprite sheet is generated in the browser at upload time.
- **P2P chat** per video, sent over the same DataChannels (encrypted for encrypted videos).
- **Live stats.** The gallery shows seeder and peer counts in real time over WebSocket.
- **Download** the full file from the swarm.
- **"My Seeds"** list in IndexedDB, so you can seed your videos again later.
- **Lithuanian and English** UI.

## How it works

```text
 ┌──────────────┐     WebSocket /ws      ┌────────────────────────┐
 │  Browser A   │◄──────────────────────►│      Bun server        │
 │  (seeder)    │  signaling + tracker   │  - REST /api/videos    │
 └──────┬───────┘                        │  - swarm tracker       │
        │                                │  - SQLite (metadata)   │
        │ WebRTC DataChannel             └───────────▲────────────┘
        │ (video pieces, chat)                       │
 ┌──────▼───────┐                                    │
 │  Browser B   │◄───────────────────────────────────┘
 │  (viewer)    │
 │  SW ◄─► OPFS │
 └──────────────┘
```

1. **Publish.** The uploader picks a file. The browser computes a fingerprint (SHA-256 of size + first, middle and last 256 KB), a piece layout, a SHA-256 hash of every piece and a sprite thumbnail. It sends only this metadata to `POST /api/videos`. The file stays on the uploader's disk.
2. **Seed.** The uploader's tab joins the video "room" on the tracker as a seeder and serves pieces read directly from the local file.
3. **Watch.** A viewer opens `/v/<id>`. The tab joins the room, gets the peer list, and opens WebRTC connections. SDP offers, answers and ICE candidates go through the `/ws` signaling channel.
4. **Stream.** The `<video>` element loads `/stream/<id>`. The service worker turns each range request into piece requests. The page fetches the pieces from peers, stores them in OPFS and gives the bytes back to the service worker.

> [!IMPORTANT]
> A video is only available while at least one peer that has the pieces keeps its tab open. If the uploader closes the tab and no viewer has the full file, nobody can watch it.

### Wire protocol

All DataChannel messages start with a 1-byte opcode ([src/shared/protocol.ts](src/shared/protocol.ts)):

| Opcode | Name          | Payload                                         |
| ------ | ------------- | ----------------------------------------------- |
| 1      | `BITFIELD`    | bitfield bytes                                  |
| 2      | `HAVE`        | 4 B piece index                                 |
| 3      | `REQUEST`     | 4 B piece index                                 |
| 4      | `CANCEL`      | 4 B piece index                                 |
| 5      | `PIECE_FRAME` | 4 B index, 4 B total length, 4 B offset, data   |
| 6      | `CHAT`        | UTF-8 JSON (or encrypted envelope)              |

Pieces are split into sub-frames of 16 KB or less. This keeps every SCTP message within the limits of Chrome, Firefox and Safari.

## Encryption

For `encrypted` videos:

- The uploader sets a password. The browser derives an AES-256-GCM key with PBKDF2-SHA-256 (600,000 iterations) and a random salt.
- Metadata (title, description, file name, thumbnail) is encrypted before it goes to the server. The server stores only the salt, the ciphertext and the IV.
- Each piece is encrypted before it leaves the seeder. The IV is unique per piece (8 bytes of salt + 4-byte piece index).
- Chat messages are encrypted with the same key.
- The "one-click" link puts the key in the URL fragment (`/v/<id>#key=...`). Browsers do not send the fragment to the server. Anybody who has this link can watch the video, so share it with care. Without the fragment, the viewer must enter the password.

## Tech stack

- [Bun](https://bun.sh) — runtime, HTTP/WebSocket server, bundler, test runner, `bun:sqlite`
- React 19, Tailwind CSS 4, Radix UI primitives
- WebRTC, Service Worker, OPFS, IndexedDB, Web Crypto
- Biome for lint and format, TypeScript for type checks

## Getting started

### Requirements

- Bun 1.4 or newer
- A modern browser with WebRTC, Service Worker and OPFS support (current Chrome, Edge, Firefox or Safari)

### Run locally

```sh
bun install
cp .env.example .env   # optional, the defaults work
bun dev
```

Open <http://localhost:3000>. To test the swarm, open the same video in a second browser or a private window.

`bun dev` starts the server with hot reload. The server bundles the client and the service worker when it starts, so there is no separate build step.

> [!NOTE]
> Service workers and Web Crypto need a secure context. They work on `localhost`. To test from other devices on your network, put the server behind HTTPS (for example, a reverse proxy or a tunnel).

### Configuration

All settings are environment variables. See [.env.example](.env.example).

| Variable              | Default               | Description                                                                 |
| --------------------- | --------------------- | --------------------------------------------------------------------------- |
| `HOST`                | `0.0.0.0`             | Interface to listen on                                                      |
| `PORT`                | `3000`                | HTTP port                                                                   |
| `DB_PATH`             | `./data/video.sqlite` | SQLite file for metadata                                                    |
| `SPRITES_DIR`         | `<DB dir>/sprites`    | Folder for preview images (thumbnail sprites and link preview posters)      |
| `SPRITES_QUOTA_BYTES` | `2147483648`          | Size limit of the preview image folder; uploads get `507` above it          |
| `PUBLIC_URL`          | `https://video.coders.lt` | Public origin for absolute URLs in link previews (`og:url`, `og:image`) |
| `NODE_ENV`            | production            | Set to `development` for HMR (`bun dev` does it). Anything else is production |
| `TRUST_PROXY_HOPS`    | `1`                   | Reverse proxies in front of the server. `0` when exposed directly           |
| `ALLOWED_ORIGINS`     | —                     | Extra origins allowed to open `/ws` (the own origin is always allowed)      |
| `OPERATOR_NAME`       | —                     | Data controller shown on `/privacy`                                         |
| `OPERATOR_EMAIL`      | —                     | Privacy and content-report contact shown on `/privacy`                      |
| `ADMIN_TOKEN`         | —                     | 32+ characters; enables the moderation API. Empty = disabled                |
| `TURN_URLS`           | —                     | Comma-separated TURN URLs; browsers use them when a direct link fails       |
| `TURN_RELAY_ONLY_MODE`| `false`               | `true` shows "Hide my IP": all traffic of that viewer goes through TURN     |
| `TURN_SECRET`         | —                     | Shared secret for time-limited TURN credentials (coturn `use-auth-secret`)  |
| `TURN_TTL_SECONDS`    | `21600`               | Lifetime of a TURN credential                                               |
| `TURN_USERNAME`       | —                     | Legacy static TURN user. Public to anyone; prefer `TURN_SECRET`             |
| `TURN_CREDENTIAL`     | —                     | Legacy static TURN password                                                 |

Public STUN servers (Google, Cloudflare) are always included. Without TURN, some peers on corporate or mobile networks cannot connect to each other.

## Security and privacy

- **Piece integrity.** The uploader's browser hashes every piece (SHA-256, over the bytes peers send) before it publishes. Viewers check each piece before they play, store or share it, and disconnect peers that send bad data. Videos published before this feature have no hashes and are not checked.
- **Safe streaming.** The service worker serves peer bytes only with an allowed `video/*` type, `nosniff` and a sandbox CSP, and refuses top-level navigations to `/stream/*`.
- **HTTP headers.** Production pages get a strict CSP, `X-Frame-Options: DENY`, COOP, HSTS, `nosniff` and `Referrer-Policy: no-referrer`. The server builds the client itself at start so it can set these headers. Fonts are self-hosted (`/fonts.css`).
- **Tracker.** Only public room stats reach the gallery. Rooms exist only for known videos. Encrypted rooms need a token derived from the key. Peer ids cannot be taken over. Messages are schema-checked and rate-limited; connections and rooms are limited per client. Seeders count once per client address (IPv6 per /64).
- **Lifetime.** A video is deleted after 30 days with no seeder, or 90 days without a sign of life from its owner (the owner's browser pings `/api/videos/:id/owner-ping` automatically).
- **Privacy page.** `/privacy` holds the GDPR notice and the rules of use. Set `OPERATOR_NAME` and `OPERATOR_EMAIL`.
- **Link previews.** In production, `/v/:id` gets the title, description and poster of a public or unlisted video in its `og:` / `twitter:` tags. Encrypted and unknown videos get the plain page. Unlisted and encrypted pages send `X-Robots-Tag: noindex`.

### Moderation

Users report videos with the "Report" button. With `ADMIN_TOKEN` set:

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://video.example.com/api/admin/reports
curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" https://video.example.com/api/admin/videos/<id>
```

Reports are deleted after 180 days.

## Scripts

| Command            | Description                       |
| ------------------ | --------------------------------- |
| `bun dev`          | Start the dev server (hot reload) |
| `bun start`        | Start in production mode          |
| `bun test`         | Run the tests in `tests/`         |
| `bun run typecheck`| Run `tsc --noEmit`                |
| `bun run lint`     | Run Biome checks                  |
| `bun run lint:fix` | Fix Biome issues                  |

## Deployment

The repository has a multi-stage [Dockerfile](Dockerfile). The tests run in the build stage, so a failing test stops the build.

```sh
docker build -t video .
docker run -d -p 3000:3000 -v video-data:/app/data \
  -e OPERATOR_NAME="Example Ltd" -e OPERATOR_EMAIL=privacy@example.com \
  -e TURN_URLS=turn:turn.example.com:3478 -e TURN_SECRET=shared-secret \
  video
```

- Mount a persistent volume at `/app/data` for the SQLite database. A bind mount must be writable by uid 1000 (the `bun` user).
- The runtime image keeps the dev dependencies. The server uses `bun-plugin-tailwind` and the `@fontsource` packages at startup.
- Serve the app over HTTPS. The reverse proxy must forward WebSocket upgrades on `/ws` and keep the `Host` header (the WebSocket origin check compares against it).
- The server reads the client IP from `X-Forwarded-For` only when the request comes from a private address, and takes the entry added by the last `TRUST_PROXY_HOPS` proxies. Set `TRUST_PROXY_HOPS=0` if nothing stands in front of the server.
- The database schema migrates itself on start (new columns for piece hashes, room verifier, owner activity, and a reports table).

## API

| Method   | Path                           | Description                                                      |
| -------- | ------------------------------ | ---------------------------------------------------------------- |
| `GET`    | `/api/videos`                  | List the latest public videos (max 120) with live stats          |
| `POST`   | `/api/videos`                  | Create a video record (30 per client and 500 in total per hour)  |
| `GET`    | `/api/videos/:id`              | Get one video record                                             |
| `DELETE` | `/api/videos/:id`              | Delete a video. Needs the `X-Owner-Token` header                 |
| `GET`    | `/api/videos/:id/piece-hashes` | SHA-256 per piece (binary, 32 bytes each)                        |
| `GET`    | `/api/videos/:id/sprite.webp`  | Thumbnail sprite                                                 |
| `GET`    | `/api/videos/:id/poster.jpg`   | Poster frame for link previews (1280×720 JPEG)                   |
| `POST`   | `/api/videos/:id/owner-ping`   | Owner sign of life. Needs the `X-Owner-Token` header             |
| `POST`   | `/api/videos/:id/report`       | Report a video (`reason`, optional `details`, `contact`)         |
| `GET`    | `/api/ice-config`              | STUN/TURN servers for `RTCPeerConnection`                        |
| `GET`    | `/api/site-info`               | Operator name and e-mail for the privacy page                    |
| `GET`    | `/api/admin/reports`           | Moderation: list reports (`Authorization: Bearer <ADMIN_TOKEN>`) |
| `DELETE` | `/api/admin/videos/:id`        | Moderation: delete any video                                     |
| `GET`    | `/sw.js`                       | Streaming service worker                                         |
| `WS`     | `/ws`                          | Signaling and swarm tracker                                      |

The owner token is created in the uploader's browser. The server stores only its SHA-256 hash.

## Project structure

```text
src/
├── client/          React app
│   ├── components/  UI components (upload dialog, chat, video cards)
│   ├── i18n/        translation context
│   ├── lib/         P2P engine, crypto, OPFS store, seed store, WS client
│   ├── locales/     translations.json (lt, en)
│   └── pages/       GalleryPage, WatchPage, PrivacyPage
├── server/          Bun server, SQLite, tracker, rate limiter
├── shared/          wire protocol and shared types
└── sw/              streaming service worker
tests/               bun test suites
```

## License

Proprietary. All rights reserved. See [LICENSE](LICENSE).
