import type { AdminReport, AdminReportsResponse, AdminStats } from "../../shared/types";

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

function adminFetch(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function getAdminJson<T>(token: string, path: string): Promise<T> {
  const res = await adminFetch(token, path);
  if (res.status === 404) throw new AdminAccessDeniedError();
  if (!res.ok) throw new Error(`Admin request failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function loadAdminData(token: string): Promise<AdminData> {
  const [stats, { reports }] = await Promise.all([
    getAdminJson<AdminStats>(token, "/api/admin/stats"),
    getAdminJson<AdminReportsResponse>(token, "/api/admin/reports"),
  ]);
  return { stats, reports };
}

/** Deletes the video and every report about it. Nothing left to delete counts as success. */
export async function deleteVideoAsAdmin(token: string, videoId: string): Promise<void> {
  const res = await adminFetch(token, `/api/admin/videos/${encodeURIComponent(videoId)}`, {
    method: "DELETE",
  });
  if (!res.ok && res.status !== 404) throw new Error(`Delete failed: ${res.status}`);
}
