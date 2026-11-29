import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";

const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", ""]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const LINK_LOCAL_IPV4_PREFIX = "169.254.";

type NetworkInterfaceMap = NodeJS.Dict<NetworkInterfaceInfo[]>;

function isLanIpv4(info: NetworkInterfaceInfo): boolean {
  return (
    info.family === "IPv4" && !info.internal && !info.address.startsWith(LINK_LOCAL_IPV4_PREFIX)
  );
}

function formatHostForUrl(hostname: string): string {
  return hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
}

export function getLocalNetworkAddresses(
  interfaces: NetworkInterfaceMap = networkInterfaces(),
): string[] {
  const addresses = new Set<string>();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (isLanIpv4(entry)) {
        addresses.add(entry.address);
      }
    }
  }

  return Array.from(addresses);
}

export function formatServerListenLines(
  hostname: string,
  port: number,
  networkAddresses: readonly string[] = getLocalNetworkAddresses(),
): string[] {
  if (WILDCARD_HOSTS.has(hostname)) {
    return [
      `  Local:   http://localhost:${port}`,
      ...networkAddresses.map((address) => `  Network: http://${address}:${port}`),
    ];
  }

  const formattedHost = formatHostForUrl(hostname);
  if (LOOPBACK_HOSTS.has(hostname)) {
    return [`  Local:   http://${formattedHost}:${port}`];
  }

  return [`  Network: http://${formattedHost}:${port}`];
}
