import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  AdminReport,
  AdminStats,
  EncryptedVideoRecord,
  ModerationDecision,
  ModerationTemplates,
  PublicOrUnlistedVideo,
  ReportReason,
  SpriteLayout,
  SpriteMeta,
  VideoRecord,
  VideoRemoval,
  VideoVisibility,
} from "../shared/types";
import { previewImageUrl } from "./preview-image-files";
import type { NewVideo } from "./video-payload";

interface DbVideoRow {
  id: string;
  visibility: VideoVisibility;
  title: string | null;
  description: string | null;
  file_name: string | null;
  mime_type: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  sprite_json: string | null;
  salt: string | null;
  encrypted_meta: string | null;
  encrypted_meta_iv: string | null;
  file_size: number;
  piece_size: number;
  piece_count: number;
  fingerprint: string;
  created_at: number;
  has_piece_hashes: number;
}

/** The columns a video record needs; the large `piece_hashes` blob is read on its own. */
const VIDEO_COLUMNS = `
  id, visibility, title, description, file_name, mime_type, duration, width, height,
  sprite_json, salt, encrypted_meta, encrypted_meta_iv, file_size, piece_size, piece_count,
  fingerprint, created_at, piece_hashes IS NOT NULL AS has_piece_hashes
`;

/** What the swarm tracker needs to know before a peer may join a room. */
export interface VideoAccess {
  visibility: VideoVisibility;
  roomVerifierHash: string | null;
}

export interface ExpiredVideo {
  id: string;
  visibility: VideoVisibility;
}

export interface ExpiryCutoffs {
  /** Videos with no seeder since this time are deleted. */
  seededBefore: number;
  /** Videos with no owner sign of life since this time are deleted. */
  ownerSeenBefore: number;
  expiredAt: number;
}

export interface NewReport {
  videoId: string;
  reason: ReportReason;
  details: string;
  contact: string;
  createdAt: number;
}

export type StoredReport = Omit<AdminReport, "seederCount">;

/** The admin stats that SQLite knows; live swarm numbers come from the tracker. */
type StoredStats = Omit<AdminStats, "swarm">;

interface DbReportRow {
  id: number;
  video_id: string;
  reason: ReportReason;
  details: string;
  contact: string;
  created_at: number;
  visibility: VideoVisibility;
  title: string | null;
  removal_reason: ReportReason | null;
  removal_message: string | null;
  removed_at: number | null;
}

interface DbRemovalRow {
  reason: ReportReason;
  message: string;
  removed_at: number;
}

function toRemoval(row: DbRemovalRow): VideoRemoval {
  return { reason: row.reason, message: row.message, removedAt: row.removed_at };
}

function reportRemoval(row: DbReportRow): VideoRemoval | null {
  if (row.removal_reason === null || row.removal_message === null || row.removed_at === null) {
    return null;
  }
  return toRemoval({
    reason: row.removal_reason,
    message: row.removal_message,
    removed_at: row.removed_at,
  });
}

/** Keeps only the layout: the image itself lives in a sprite file, not in SQLite. */
function toSpriteLayoutJson(sprite: SpriteMeta | null | undefined): string | null {
  if (!sprite) return null;
  const { frameCount, columns, rows, frameWidth, frameHeight, posterIndex } = sprite;
  const layout: SpriteLayout = { frameCount, columns, rows, frameWidth, frameHeight, posterIndex };
  return JSON.stringify(layout);
}

function parseSprite(videoId: string, spriteJson: string | null): SpriteMeta | null {
  if (!spriteJson) return null;
  try {
    const layout = JSON.parse(spriteJson) as SpriteLayout;
    return { ...layout, imageUrl: previewImageUrl(videoId, "sprite") };
  } catch {
    return null;
  }
}

export class VideoDatabase {
  private readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.run("PRAGMA journal_mode = WAL;");
    this.db.run("PRAGMA synchronous = NORMAL;");
    this.migrate();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS videos (
        id TEXT PRIMARY KEY,
        visibility TEXT NOT NULL CHECK(visibility IN ('public', 'unlisted', 'encrypted')),
        title TEXT,
        description TEXT,
        file_name TEXT,
        mime_type TEXT,
        duration REAL,
        width INTEGER,
        height INTEGER,
        sprite_json TEXT,
        salt TEXT,
        encrypted_meta TEXT,
        encrypted_meta_iv TEXT,
        file_size INTEGER NOT NULL,
        piece_size INTEGER NOT NULL,
        piece_count INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        owner_token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seeded_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS expired_videos (
        id TEXT PRIMARY KEY,
        expired_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        video_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL,
        contact TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS removed_videos (
        id TEXT PRIMARY KEY,
        visibility TEXT NOT NULL,
        title TEXT,
        reason TEXT NOT NULL,
        message TEXT NOT NULL,
        removed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS moderation_templates (
        reason TEXT PRIMARY KEY,
        message TEXT NOT NULL
      );
    `);
    this.addColumnIfMissing("piece_hashes", "BLOB");
    this.addColumnIfMissing("room_verifier", "TEXT");
    if (this.addColumnIfMissing("owner_seen_at", "INTEGER")) {
      // Existing videos get a full owner period from the day of the upgrade.
      this.db.run("UPDATE videos SET owner_seen_at = ?", [Date.now()]);
    }
    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_videos_visibility_created ON videos (visibility, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_videos_last_seeded ON videos (last_seeded_at);
      CREATE INDEX IF NOT EXISTS idx_videos_owner_seen ON videos (owner_seen_at);
      CREATE INDEX IF NOT EXISTS idx_reports_created ON reports (created_at);
      CREATE INDEX IF NOT EXISTS idx_reports_video ON reports (video_id);
    `);
    // Reports of videos deleted before reports were deleted together with their video.
    this.db.run(`
      DELETE FROM reports
      WHERE video_id NOT IN (SELECT id FROM videos)
        AND video_id NOT IN (SELECT id FROM removed_videos)
    `);
  }

  /** Returns true when the column was added. */
  private addColumnIfMissing(column: string, type: string): boolean {
    const columns = this.db.query("PRAGMA table_info(videos)").all() as { name: string }[];
    if (columns.some((existing) => existing.name === column)) return false;
    this.db.run(`ALTER TABLE videos ADD COLUMN ${column} ${type}`);
    return true;
  }

  createVideo(id: string, video: NewVideo): VideoRecord {
    const createdAt = Date.now();
    const isEncrypted = video.visibility === "encrypted";
    this.db
      .query(`
        INSERT INTO videos (
          id, visibility, title, description, file_name, mime_type,
          duration, width, height, sprite_json,
          salt, encrypted_meta, encrypted_meta_iv, room_verifier,
          file_size, piece_size, piece_count, fingerprint, piece_hashes,
          owner_token_hash, created_at, last_seeded_at, owner_seen_at
        ) VALUES (
          $id, $visibility, $title, $description, $fileName, $mimeType,
          $duration, $width, $height, $spriteJson,
          $salt, $encryptedMeta, $encryptedMetaIv, $roomVerifier,
          $fileSize, $pieceSize, $pieceCount, $fingerprint, $pieceHashes,
          $ownerTokenHash, $createdAt, $createdAt, $createdAt
        )
      `)
      .run({
        $id: id,
        $visibility: video.visibility,
        $title: isEncrypted ? null : (video.title ?? ""),
        $description: isEncrypted ? null : (video.description ?? ""),
        $fileName: isEncrypted ? null : (video.fileName ?? ""),
        $mimeType: isEncrypted ? null : (video.mimeType ?? "video/mp4"),
        $duration: isEncrypted ? null : (video.duration ?? 0),
        $width: isEncrypted ? null : (video.width ?? 0),
        $height: isEncrypted ? null : (video.height ?? 0),
        $spriteJson: isEncrypted ? null : toSpriteLayoutJson(video.sprite),
        $salt: isEncrypted ? (video.salt ?? "") : null,
        $encryptedMeta: isEncrypted ? (video.encryptedMeta ?? "") : null,
        $encryptedMetaIv: isEncrypted ? (video.encryptedMetaIv ?? "") : null,
        $roomVerifier: isEncrypted ? (video.roomVerifier ?? null) : null,
        $fileSize: video.fileSize,
        $pieceSize: video.pieceSize,
        $pieceCount: video.pieceCount,
        $fingerprint: video.fingerprint,
        $pieceHashes: video.pieceHashes ?? null,
        $ownerTokenHash: video.ownerTokenHash,
        $createdAt: createdAt,
      });

    const row = this.getById(id);
    if (!row) {
      throw new Error("Failed to insert video record");
    }
    return row;
  }

  listPublicVideos(limit = 100): PublicOrUnlistedVideo[] {
    const rows = this.db
      .query(`
        SELECT ${VIDEO_COLUMNS} FROM videos
        WHERE visibility = 'public'
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(limit) as DbVideoRow[];

    return rows.map((r) => this.mapRow(r) as PublicOrUnlistedVideo);
  }

  getById(id: string): VideoRecord | null {
    const row = this.db
      .query(`SELECT ${VIDEO_COLUMNS} FROM videos WHERE id = ?`)
      .get(id) as DbVideoRow | null;
    return row ? this.mapRow(row) : null;
  }

  getAccess(id: string): VideoAccess | null {
    const row = this.db
      .query("SELECT visibility, room_verifier FROM videos WHERE id = ?")
      .get(id) as { visibility: VideoVisibility; room_verifier: string | null } | null;
    return row ? { visibility: row.visibility, roomVerifierHash: row.room_verifier } : null;
  }

  getPieceHashes(id: string): Uint8Array<ArrayBuffer> | null {
    const row = this.db.query("SELECT piece_hashes FROM videos WHERE id = ?").get(id) as {
      piece_hashes: Uint8Array | null;
    } | null;
    return row?.piece_hashes ? new Uint8Array(row.piece_hashes) : null;
  }

  /**
   * Owner delete and expiry go through here, so the reports go with the video.
   * Only a moderator removal keeps the reports, as the record of the decision.
   * Call inside a transaction.
   */
  private removeVideoAndReports(id: string): void {
    this.db.query("DELETE FROM videos WHERE id = ?").run(id);
    this.db.query("DELETE FROM reports WHERE video_id = ?").run(id);
  }

  /** Deletes the video and its reports when the owner token matches. */
  deleteByOwner(id: string, ownerTokenHash: string): boolean {
    return this.db.transaction(() => {
      const owned = this.db
        .query("SELECT 1 FROM videos WHERE id = ? AND owner_token_hash = ?")
        .get(id, ownerTokenHash);
      if (owned) this.removeVideoAndReports(id);
      return Boolean(owned);
    })();
  }

  /**
   * Moderation: deletes the video without the owner token and leaves a permanent removal
   * record with the decision. The reports stay, marked by that record.
   * Returns the visibility of the removed video, or null when the id is unknown.
   */
  removeAsModerator(
    id: string,
    decision: ModerationDecision,
    removedAt: number,
  ): VideoVisibility | null {
    return this.db.transaction((): VideoVisibility | null => {
      const video = this.db.query("SELECT visibility, title FROM videos WHERE id = ?").get(id) as {
        visibility: VideoVisibility;
        title: string | null;
      } | null;
      if (!video) return null;
      this.db
        .query(`
          INSERT OR REPLACE INTO removed_videos (id, visibility, title, reason, message, removed_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(id, video.visibility, video.title, decision.reason, decision.message, removedAt);
      this.db.query("DELETE FROM videos WHERE id = ?").run(id);
      return video.visibility;
    })();
  }

  getRemoval(id: string): VideoRemoval | null {
    const row = this.db
      .query("SELECT reason, message, removed_at FROM removed_videos WHERE id = ?")
      .get(id) as DbRemovalRow | null;
    return row ? toRemoval(row) : null;
  }

  /** Moderation: closes the reports of a video without removing it. Returns how many went. */
  deleteReports(videoId: string): number {
    return this.db.query("DELETE FROM reports WHERE video_id = ?").run(videoId).changes;
  }

  getModerationTemplates(): ModerationTemplates {
    const rows = this.db.query("SELECT reason, message FROM moderation_templates").all() as {
      reason: ReportReason;
      message: string;
    }[];
    return Object.fromEntries(rows.map((row) => [row.reason, row.message]));
  }

  saveModerationTemplate(reason: ReportReason, message: string): void {
    this.db
      .query("INSERT OR REPLACE INTO moderation_templates (reason, message) VALUES (?, ?)")
      .run(reason, message);
  }

  /** Records that the owner is still active. Returns false for a wrong id or token. */
  touchOwner(id: string, ownerTokenHash: string, seenAt: number): boolean {
    const res = this.db
      .query("UPDATE videos SET owner_seen_at = ? WHERE id = ? AND owner_token_hash = ?")
      .run(seenAt, id, ownerTokenHash);
    return res.changes > 0;
  }

  listVideoIds(): Set<string> {
    const rows = this.db.query("SELECT id FROM videos").all() as { id: string }[];
    return new Set(rows.map((row) => row.id));
  }

  markSeeded(videoIds: readonly string[], seededAt: number): void {
    const stmt = this.db.query("UPDATE videos SET last_seeded_at = ? WHERE id = ?");
    this.db.transaction(() => {
      for (const videoId of videoIds) stmt.run(seededAt, videoId);
    })();
  }

  /**
   * Deletes every video that nobody seeded, or whose owner was not seen, since the cutoffs,
   * and leaves a tombstone, so the API can tell "expired" apart from "never existed".
   */
  expireVideos({ seededBefore, ownerSeenBefore, expiredAt }: ExpiryCutoffs): ExpiredVideo[] {
    return this.db.transaction(() => {
      const rows = this.db
        .query("SELECT id, visibility FROM videos WHERE last_seeded_at < ? OR owner_seen_at < ?")
        .all(seededBefore, ownerSeenBefore) as ExpiredVideo[];
      const tombstone = this.db.query(
        "INSERT OR REPLACE INTO expired_videos (id, expired_at) VALUES (?, ?)",
      );
      for (const { id } of rows) {
        tombstone.run(id, expiredAt);
        this.removeVideoAndReports(id);
      }
      return rows.map(({ id, visibility }) => ({ id, visibility }));
    })();
  }

  isExpired(videoId: string): boolean {
    return Boolean(this.db.query("SELECT 1 FROM expired_videos WHERE id = ?").get(videoId));
  }

  pruneTombstones(expiredBefore: number): void {
    this.db.query("DELETE FROM expired_videos WHERE expired_at < ?").run(expiredBefore);
  }

  addReport(report: NewReport): void {
    this.db
      .query(
        "INSERT INTO reports (video_id, reason, details, contact, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(report.videoId, report.reason, report.details, report.contact, report.createdAt);
  }

  /** Reports of existing videos and of videos that a moderator removed. */
  listReports(limit: number): StoredReport[] {
    const rows = this.db
      .query(`
        SELECT r.id, r.video_id, r.reason, r.details, r.contact, r.created_at,
          COALESCE(v.visibility, m.visibility) AS visibility,
          COALESCE(v.title, m.title) AS title,
          m.reason AS removal_reason, m.message AS removal_message, m.removed_at
        FROM reports r
        LEFT JOIN videos v ON v.id = r.video_id
        LEFT JOIN removed_videos m ON m.id = r.video_id
        WHERE v.id IS NOT NULL OR m.id IS NOT NULL
        ORDER BY r.created_at DESC
        LIMIT ?
      `)
      .all(limit) as DbReportRow[];
    return rows.map((row) => ({
      id: row.id,
      videoId: row.video_id,
      reason: row.reason,
      details: row.details,
      contact: row.contact,
      createdAt: row.created_at,
      videoVisibility: row.visibility,
      videoTitle: row.title,
      removal: reportRemoval(row),
    }));
  }

  pruneReports(createdBefore: number): void {
    this.db.query("DELETE FROM reports WHERE created_at < ?").run(createdBefore);
  }

  getStats(reportsSince: number): StoredStats {
    const videos: Record<VideoVisibility, number> = { public: 0, unlisted: 0, encrypted: 0 };
    const byVisibility = this.db
      .query("SELECT visibility, COUNT(*) AS count FROM videos GROUP BY visibility")
      .all() as { visibility: VideoVisibility; count: number }[];
    for (const { visibility, count } of byVisibility) videos[visibility] = count;

    const counts = this.db
      .query(`
        SELECT
          (SELECT COALESCE(SUM(file_size), 0) FROM videos) AS total_video_bytes,
          (SELECT COUNT(*) FROM reports) AS reports,
          (SELECT COUNT(*) FROM reports WHERE created_at >= $since) AS reports_last_day,
          (SELECT COUNT(DISTINCT r.video_id) FROM reports r JOIN videos v ON v.id = r.video_id)
            AS reported_videos,
          (SELECT COUNT(*) FROM expired_videos) AS expired_videos,
          (SELECT COUNT(*) FROM removed_videos) AS removed_videos
      `)
      .get({ $since: reportsSince }) as {
      total_video_bytes: number;
      reports: number;
      reports_last_day: number;
      reported_videos: number;
      expired_videos: number;
      removed_videos: number;
    };

    return {
      videos,
      totalVideoBytes: counts.total_video_bytes,
      reports: counts.reports,
      reportsLastDay: counts.reports_last_day,
      reportedVideos: counts.reported_videos,
      expiredVideos: counts.expired_videos,
      removedVideos: counts.removed_videos,
    };
  }

  close(): void {
    this.db.close();
  }

  private mapRow(row: DbVideoRow): VideoRecord {
    const base = {
      id: row.id,
      fileSize: row.file_size,
      pieceSize: row.piece_size,
      pieceCount: row.piece_count,
      fingerprint: row.fingerprint,
      createdAt: row.created_at,
      seederCount: 0,
      peerCount: 0,
      hasPieceHashes: Boolean(row.has_piece_hashes),
    };

    if (row.visibility === "encrypted") {
      const record: EncryptedVideoRecord = {
        ...base,
        visibility: "encrypted",
        salt: row.salt ?? "",
        encryptedMeta: row.encrypted_meta ?? "",
        encryptedMetaIv: row.encrypted_meta_iv ?? "",
      };
      return record;
    }

    const record: PublicOrUnlistedVideo = {
      ...base,
      visibility: row.visibility,
      title: row.title ?? "",
      description: row.description ?? "",
      fileName: row.file_name ?? "",
      mimeType: row.mime_type ?? "video/mp4",
      duration: row.duration ?? 0,
      width: row.width ?? 0,
      height: row.height ?? 0,
      sprite: parseSprite(row.id, row.sprite_json),
    };
    return record;
  }
}
