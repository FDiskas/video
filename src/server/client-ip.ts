const IPV4_MAPPED_PREFIX = "::ffff:";
const IPV6_GROUPS = 8;
/** One home or office usually gets a whole IPv6 /64, so it counts as one client. */
const IPV6_CLIENT_PREFIX_GROUPS = 4;

const PRIVATE_IPV4_RANGES: ReadonlyArray<readonly [number, number, number]> = [
  // [first octet, second octet min, second octet max]
  [10, 0, 255],
  [127, 0, 255],
  [172, 16, 31],
  [192, 168, 168],
  [169, 254, 254],
];

function stripIpv4Mapping(ip: string): string {
  const lower = ip.toLowerCase();
  return lower.startsWith(IPV4_MAPPED_PREFIX) && lower.includes(".")
    ? lower.slice(IPV4_MAPPED_PREFIX.length)
    : lower;
}

function isIpv4(ip: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
}

function isPrivateIpv4(ip: string): boolean {
  const [first, second] = ip.split(".").map(Number);
  return PRIVATE_IPV4_RANGES.some(
    ([octet, secondMin, secondMax]) =>
      first === octet && second >= secondMin && second <= secondMax,
  );
}

/** Expands `a::b` to all 8 groups, without the zone id. Returns null for invalid input. */
function expandIpv6(ip: string): string[] | null {
  const [address] = ip.split("%");
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = IPV6_GROUPS - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  return groups.every((group) => /^[0-9a-f]{1,4}$/.test(group)) ? groups : null;
}

function isPrivateIpv6(groups: string[]): boolean {
  const first = Number.parseInt(groups[0], 16);
  const isLoopback =
    groups.slice(0, 7).every((g) => Number.parseInt(g, 16) === 0) && groups[7] === "1";
  const isUniqueLocal = (first & 0xfe00) === 0xfc00;
  const isLinkLocal = (first & 0xffc0) === 0xfe80;
  return isLoopback || isUniqueLocal || isLinkLocal;
}

/** True for loopback, private, and link-local addresses (for example a reverse proxy in Docker). */
export function isPrivateAddress(ip: string): boolean {
  const address = stripIpv4Mapping(ip);
  if (isIpv4(address)) return isPrivateIpv4(address);
  const groups = expandIpv6(address);
  return groups ? isPrivateIpv6(groups) : false;
}

export interface ClientIpSource {
  /** Address of the TCP peer, as the server sees it. */
  socketIp: string;
  forwardedFor: string | null;
  /** How many reverse proxies stand in front of the server. */
  trustedHops: number;
}

/**
 * Reads `X-Forwarded-For` only when the request comes from a private address (the proxy),
 * and takes the entry that the nearest trusted proxy added, counted from the right.
 * Entries further left are client-controlled and are ignored.
 */
export function resolveClientIp({ socketIp, forwardedFor, trustedHops }: ClientIpSource): string {
  if (trustedHops <= 0 || !forwardedFor || !isPrivateAddress(socketIp)) return socketIp;
  const chain = [
    ...forwardedFor
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
    socketIp,
  ];
  return chain[Math.max(0, chain.length - 1 - trustedHops)];
}

/** Groups addresses that belong to one client: IPv4 as is, IPv6 by its /64 prefix. */
export function clientIpKey(ip: string): string {
  const address = stripIpv4Mapping(ip);
  if (isIpv4(address)) return address;
  const groups = expandIpv6(address);
  if (!groups) return address;
  return `${groups
    .slice(0, IPV6_CLIENT_PREFIX_GROUPS)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
