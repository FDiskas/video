import { dirname, join } from "node:path";

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_DB_PATH = "./data/video.sqlite";
const DEFAULT_PUBLIC_URL = "https://video.coders.lt";
const DEFAULT_SPRITES_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
/** Dokploy / Traefik add one proxy hop in front of the container. */
const DEFAULT_TRUST_PROXY_HOPS = 1;
const DEFAULT_TURN_TTL_SECONDS = 6 * 60 * 60;
const MIN_ADMIN_TOKEN_LENGTH = 32;

export interface TurnConfig {
  urls: string[];
  /** Shared secret for time-limited credentials (coturn `use-auth-secret`). Preferred. */
  secret: string | null;
  /** Static long-term credentials. Kept only for old setups: anyone can read them. */
  username: string | null;
  credential: string | null;
  ttlSeconds: number;
  /**
   * Offers the "Hide my IP" toggle, which sends all of a viewer's traffic through TURN.
   * Off by default: TURN bandwidth costs money.
   */
  relayOnlyMode: boolean;
}

interface OperatorInfo {
  name: string | null;
  email: string | null;
}

export interface ServerConfig {
  port: number;
  host: string;
  dbPath: string;
  /** Origin for absolute links in link previews, without a trailing slash. */
  publicUrl: string;
  /** Folder for the preview images (sprite sheets and posters). */
  spritesDir: string;
  spritesQuotaBytes: number;
  isDev: boolean;
  trustProxyHops: number;
  allowedOrigins: string[];
  turn: TurnConfig | null;
  /** Null disables the admin API. */
  adminToken: string | null;
  operator: OperatorInfo;
}

type Env = Record<string, string | undefined>;

function readString(env: Env, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function readNumber(env: Env, name: string, fallback: number): number {
  const value = Number(readString(env, name) ?? Number.NaN);
  return Number.isFinite(value) ? value : fallback;
}

function readFlag(env: Env, name: string): boolean {
  const value = readString(env, name)?.toLowerCase();
  return value === "true" || value === "1";
}

function readList(env: Env, name: string): string[] {
  return (readString(env, name) ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function readTurnConfig(env: Env): TurnConfig | null {
  const urls = readList(env, "TURN_URLS");
  if (urls.length === 0) return null;
  return {
    urls,
    secret: readString(env, "TURN_SECRET"),
    username: readString(env, "TURN_USERNAME"),
    credential: readString(env, "TURN_CREDENTIAL"),
    ttlSeconds: readNumber(env, "TURN_TTL_SECONDS", DEFAULT_TURN_TTL_SECONDS),
    relayOnlyMode: readFlag(env, "TURN_RELAY_ONLY_MODE"),
  };
}

function readAdminToken(env: Env): string | null {
  const token = readString(env, "ADMIN_TOKEN");
  if (!token) return null;
  if (token.length < MIN_ADMIN_TOKEN_LENGTH) {
    console.warn(`[config] ADMIN_TOKEN is shorter than ${MIN_ADMIN_TOKEN_LENGTH} characters`);
    return null;
  }
  return token;
}

export function loadServerConfig(env: Env = process.env): ServerConfig {
  const dbPath = readString(env, "DB_PATH") ?? DEFAULT_DB_PATH;
  return {
    port: readNumber(env, "PORT", DEFAULT_PORT),
    host: readString(env, "HOST") ?? DEFAULT_HOST,
    dbPath,
    publicUrl: (readString(env, "PUBLIC_URL") ?? DEFAULT_PUBLIC_URL).replace(/\/+$/, ""),
    spritesDir: readString(env, "SPRITES_DIR") ?? join(dirname(dbPath), "sprites"),
    spritesQuotaBytes: readNumber(env, "SPRITES_QUOTA_BYTES", DEFAULT_SPRITES_QUOTA_BYTES),
    isDev: env.NODE_ENV === "development",
    trustProxyHops: readNumber(env, "TRUST_PROXY_HOPS", DEFAULT_TRUST_PROXY_HOPS),
    allowedOrigins: readList(env, "ALLOWED_ORIGINS"),
    turn: readTurnConfig(env),
    adminToken: readAdminToken(env),
    operator: {
      name: readString(env, "OPERATOR_NAME"),
      email: readString(env, "OPERATOR_EMAIL"),
    },
  };
}
