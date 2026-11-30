import type {
  AdminReport,
  AdminReportsResponse,
  AdminStats,
  ModerationDecision,
  ModerationTemplates,
  ModerationTemplatesResponse,
  ReportReason,
} from "../../shared/types";

const TOKEN_STORAGE_KEY = "video.adminToken";

/** The server answers 404 to every admin call with a wrong token, or when admin is off. */
export class AdminAccessDeniedError extends Error {
  constructor() {
    super("Admin access denied");
    this.name = "AdminAccessDeniedError";
  }
}

export interface AdminData {
  stats: AdminStats;
  reports: AdminReport[];
  templates: ModerationTemplates;
}

export function readSavedAdminToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveAdminToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // The session still works; only the next visit asks for the token again.
  }
}

export function forgetAdminToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Nothing saved, nothing to remove.
  }
}

interface AdminRequest {
  method?: "GET" | "PUT" | "DELETE";
  body?: unknown;
}

function adminFetch(token: string, path: string, { method, body }: AdminRequest = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(path, {
    method,
    cache: "no-store",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function getAdminJson<T>(token: string, path: string): Promise<T> {
  const res = await adminFetch(token, path);
  if (res.status === 404) throw new AdminAccessDeniedError();
  if (!res.ok) throw new Error(`Admin request failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function loadAdminData(token: string): Promise<AdminData> {
  const [stats, { reports }, { templates }] = await Promise.all([
    getAdminJson<AdminStats>(token, "/api/admin/stats"),
    getAdminJson<AdminReportsResponse>(token, "/api/admin/reports"),
    getAdminJson<ModerationTemplatesResponse>(token, "/api/admin/templates"),
  ]);
  return { stats, reports, templates };
}

/**
 * Removes the video and keeps its reports. Everybody who opens the video link then sees the
 * decision. A video that is already gone counts as removed.
 */
export async function removeVideoAsAdmin(
  token: string,
  videoId: string,
  decision: ModerationDecision,
): Promise<void> {
  const res = await adminFetch(token, `/api/admin/videos/${encodeURIComponent(videoId)}`, {
    method: "DELETE",
    body: decision,
  });
  if (!res.ok && res.status !== 404) throw new Error(`Remove failed: ${res.status}`);
}

/** Deletes every report about the video; the video itself is not touched. */
export async function dismissReportsAsAdmin(token: string, videoId: string): Promise<void> {
  const res = await adminFetch(token, `/api/admin/reports/${encodeURIComponent(videoId)}`, {
    method: "DELETE",
  });
  if (!res.ok && res.status !== 404) throw new Error(`Dismiss failed: ${res.status}`);
}

export async function saveModerationTemplate(
  token: string,
  reason: ReportReason,
  message: string,
): Promise<void> {
  const res = await adminFetch(token, `/api/admin/templates/${reason}`, {
    method: "PUT",
    body: { message },
  });
  if (!res.ok) throw new Error(`Template save failed: ${res.status}`);
}
