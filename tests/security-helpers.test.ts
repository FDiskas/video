import { describe, expect, test } from "bun:test";
import { clientIpKey, isPrivateAddress, resolveClientIp } from "../src/server/client-ip";
import { buildIceConfig, createTimeLimitedTurnCredentials } from "../src/server/ice-config";
import { parseClientMessage } from "../src/server/ws-messages";
import { toSafeMimeType, uploadMimeTypeOf } from "../src/shared/media";
import { TokenBucket } from "../src/shared/token-bucket";
import { parseClearMeta } from "../src/shared/video-validation";
import { SPRITE } from "./fixtures";

describe("resolveClientIp (VID-100006)", () => {
  test("ignores X-Forwarded-For from a public peer", () => {
    expect(
      resolveClientIp({ socketIp: "198.51.100.9", forwardedFor: "1.1.1.1", trustedHops: 1 }),
    ).toBe("198.51.100.9");
  });

  test("takes the address the proxy added, not the one the client sent", () => {
    expect(
      resolveClientIp({
        socketIp: "172.18.0.2",
        forwardedFor: "6.6.6.6, 203.0.113.5",
        trustedHops: 1,
      }),
    ).toBe("203.0.113.5");
  });

  test("uses the socket address when no proxy is trusted", () => {
    expect(
      resolveClientIp({ socketIp: "172.18.0.2", forwardedFor: "6.6.6.6", trustedHops: 0 }),
    ).toBe("172.18.0.2");
  });
});

describe("isPrivateAddress", () => {
  test.each([
    ["10.1.2.3", true],
    ["172.20.0.1", true],
    ["192.168.1.1", true],
    ["127.0.0.1", true],
    ["::1", true],
    ["fd00::1", true],
    ["::ffff:172.18.0.2", true],
    ["8.8.8.8", false],
    ["172.32.0.1", false],
    ["2001:db8::1", false],
  ])("%s private = %p", (ip, expected) => {
    expect(isPrivateAddress(ip)).toBe(expected);
  });
});

describe("clientIpKey", () => {
  test("groups an IPv6 /64 into one key", () => {
    expect(clientIpKey("2001:db8:1:2::a")).toBe(clientIpKey("2001:db8:1:2:ffff::b"));
  });

  test("keeps different IPv6 /64 networks apart", () => {
    expect(clientIpKey("2001:db8:1:2::a")).not.toBe(clientIpKey("2001:db8:1:3::a"));
  });

  test("treats an IPv4-mapped address as IPv4", () => {
    expect(clientIpKey("::ffff:203.0.113.5")).toBe("203.0.113.5");
  });
});

describe("TokenBucket", () => {
  test("refuses requests after the burst", () => {
    const bucket = new TokenBucket(2, 1, 0);
    bucket.take(0);
    bucket.take(0);
    expect(bucket.take(0)).toBe(false);
  });

  test("refills over time", () => {
    const bucket = new TokenBucket(1, 1, 0);
    bucket.take(0);
    expect(bucket.take(1000)).toBe(true);
  });
});

describe("parseClientMessage (VID-100007)", () => {
  test("rejects null", () => {
    expect(parseClientMessage("null")).toBeNull();
  });

  test("rejects a numeric video id", () => {
    expect(parseClientMessage(JSON.stringify({ type: "leave-room", videoId: 5 }))).toBeNull();
  });

  test("rejects an unknown signal kind", () => {
    const msg = { type: "signal", videoId: "v", targetPeerId: "p", data: { kind: "evil" } };
    expect(parseClientMessage(JSON.stringify(msg))).toBeNull();
  });

  test("drops unknown fields from a relayed signal", () => {
    const msg = {
      type: "signal",
      videoId: "v",
      targetPeerId: "p",
      data: { kind: "offer", sdp: { type: "offer", sdp: "v=0" }, extra: "x".repeat(10) },
    };
    expect(parseClientMessage(JSON.stringify(msg))).toEqual({
      type: "signal",
      videoId: "v",
      targetPeerId: "p",
      data: { kind: "offer", sdp: { type: "offer", sdp: "v=0" } },
    });
  });
});

describe("media type allow list (VID-100001)", () => {
  test("keeps an allowed video type", () => {
    expect(toSafeMimeType("video/webm")).toBe("video/webm");
  });

  test("turns text/html into an opaque type", () => {
    expect(toSafeMimeType("text/html")).toBe("application/octet-stream");
  });

  test("uploads an unknown file type as video/mp4", () => {
    expect(uploadMimeTypeOf("")).toBe("video/mp4");
  });
});

describe("parseClearMeta (VID-100011)", () => {
  const meta = {
    title: "Film",
    description: "",
    fileName: "a.mp4",
    mimeType: "text/html",
    duration: 10,
    width: 1920,
    height: 1080,
    sprite: SPRITE,
  };

  test("replaces a dangerous media type", () => {
    expect(parseClearMeta(meta)?.mimeType).toBe("application/octet-stream");
  });

  test("rejects a sprite that points to another host", () => {
    expect(
      parseClearMeta({ ...meta, sprite: { ...SPRITE, imageUrl: "https://evil.example/x" } }),
    ).toBeNull();
  });

  test("rejects metadata without a title", () => {
    expect(parseClearMeta({ ...meta, title: 5 })).toBeNull();
  });
});

describe("TURN credentials (VID-100009)", () => {
  const turn = {
    urls: ["turn:turn.example:3478"],
    secret: "s3cret",
    username: null,
    credential: null,
    ttlSeconds: 3600,
    relayOnlyMode: false,
  };

  test("puts the expiry time in the user name", () => {
    const { username } = createTimeLimitedTurnCredentials("s3cret", 3600, 1_000_000);
    expect(username.startsWith("4600:")).toBe(true);
  });

  test("does not expose the shared secret", () => {
    expect(JSON.stringify(buildIceConfig(turn))).not.toContain("s3cret");
  });

  test("still sends the TURN server for NAT fallback when relay-only mode is off", () => {
    expect(buildIceConfig(turn).iceServers).toHaveLength(2);
  });

  test("does not offer relay-only mode by default", () => {
    expect(buildIceConfig(turn).relayOnlyAllowed).toBe(false);
  });

  test("offers relay-only mode when the operator turns it on", () => {
    expect(buildIceConfig({ ...turn, relayOnlyMode: true }).relayOnlyAllowed).toBe(true);
  });

  test("does not offer relay-only mode without TURN config", () => {
    expect(buildIceConfig(null).relayOnlyAllowed).toBe(false);
  });
});
