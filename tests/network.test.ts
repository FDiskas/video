import { describe, expect, test } from "bun:test";
import type { NetworkInterfaceInfo } from "node:os";
import { formatServerListenLines, getLocalNetworkAddresses } from "../src/server/network";

function createInterface(
  address: string,
  overrides: Partial<NetworkInterfaceInfo> = {},
): NetworkInterfaceInfo {
  return {
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal: false,
    cidr: `${address}/24`,
    ...overrides,
  } as NetworkInterfaceInfo;
}

describe("getLocalNetworkAddresses", () => {
  test("returns only non-internal, non-link-local IPv4 addresses without duplicates", () => {
    const addresses = getLocalNetworkAddresses({
      lo: [createInterface("127.0.0.1", { internal: true })],
      eth0: [
        createInterface("192.168.1.25"),
        createInterface("fe80::1", { family: "IPv6" }),
        createInterface("169.254.10.5"),
      ],
      wlan0: [createInterface("10.0.0.12"), createInterface("192.168.1.25")],
      empty: undefined,
    });

    expect(addresses).toEqual(["192.168.1.25", "10.0.0.12"]);
  });

  test("returns empty array when no external IPv4 interface exists", () => {
    const addresses = getLocalNetworkAddresses({
      lo: [createInterface("127.0.0.1", { internal: true })],
    });

    expect(addresses).toEqual([]);
  });
});

describe("formatServerListenLines", () => {
  test("formats local and network URLs for wildcard host", () => {
    const lines = formatServerListenLines("0.0.0.0", 3000, ["192.168.1.25", "10.0.0.12"]);

    expect(lines).toEqual([
      "  Local:   http://localhost:3000",
      "  Network: http://192.168.1.25:3000",
      "  Network: http://10.0.0.12:3000",
    ]);
  });

  test("formats only local URL for wildcard host when no LAN interfaces are present", () => {
    const lines = formatServerListenLines("0.0.0.0", 3000, []);

    expect(lines).toEqual(["  Local:   http://localhost:3000"]);
  });

  test("formats only local URL for loopback host", () => {
    const lines = formatServerListenLines("127.0.0.1", 4000, ["192.168.1.25"]);

    expect(lines).toEqual(["  Local:   http://127.0.0.1:4000"]);
  });

  test("wraps IPv6 loopback host in brackets", () => {
    const lines = formatServerListenLines("::1", 4000, ["192.168.1.25"]);

    expect(lines).toEqual(["  Local:   http://[::1]:4000"]);
  });

  test("formats network URL when bound to a specific LAN IP", () => {
    const lines = formatServerListenLines("192.168.1.25", 3000, ["10.0.0.12"]);

    expect(lines).toEqual(["  Network: http://192.168.1.25:3000"]);
  });
});
