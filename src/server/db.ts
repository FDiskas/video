import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  CreateVideoPayload,
  EncryptedVideoRecord,
  PublicOrUnlistedVideo,
  SpriteLayout,
  SpriteMeta,
  VideoRecord,
  VideoVisibility,
} from "../shared/types";
import { spriteImageUrl } from "./sprite-files";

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
  owner_token_hash: string;
  created_at: number;
  last_seeded_at: number;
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
    return { ...layout, imageUrl: spriteImageUrl(videoId) };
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
      CREATE INDEX IF NOT EXISTS idx_videos_visibility_created
        ON videos (visibility, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_videos_last_seeded
        ON videos (last_seeded_at);
      CREATE TABLE IF NOT EXISTS expired_videos (
        id TEXT PRIMARY KEY,
        expired_at INTEGER NOT NULL
      );
    `);
  }

  createVideo(id: string, payload: CreateVideoPayload): VideoRecord {
    const createdAt = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO videos (
        id, visibility, title, description, file_name, mime_type,
        duration, width, height, sprite_json,
        salt, encrypted_meta, encrypted_meta_iv,
        file_size, piece_size, piece_count, fingerprint,
        owner_token_hash, created_at, last_seeded_at
      ) VALUES (
        $id, $visibility, $title, $description, $fileName, $mimeType,
        $duration, $width, $height, $spriteJson,
        $salt, $encryptedMeta, $encryptedMetaIv,
        $fileSize, $pieceSize, $pieceCount, $fingerprint,
        $ownerTokenHash, $createdAt, $createdAt
      )
    `);

    const isEncrypted = payload.visibility === "encrypted";
    stmt.run({
      $id: id,
      $visibility: payload.visibility,
      $title: isEncrypted ? null : (payload.title ?? ""),
      $description: isEncrypted ? null : (payload.description ?? ""),
      $fileName: isEncrypted ? null : (payload.fileName ?? ""),
      $mimeType: isEncrypted ? null : (payload.mimeType ?? "video/mp4"),
      $duration: isEncrypted ? null : (payload.duration ?? 0),
      $width: isEncrypted ? null : (payload.width ?? 0),
      $height: isEncrypted ? null : (payload.height ?? 0),
      $spriteJson: isEncrypted ? null : toSpriteLayoutJson(payload.sprite),
      $salt: isEncrypted ? (payload.salt ?? "") : null,
      $encryptedMeta: isEncrypted ? (payload.encryptedMeta ?? "") : null,
      $encryptedMetaIv: isEncrypted ? (payload.encryptedMetaIv ?? "") : null,
      $fileSize: payload.fileSize,
      $pieceSize: payload.pieceSize,
      $pieceCount: payload.pieceCount,
      $fingerprint: payload.fingerprint,
      $ownerTokenHash: payload.ownerTokenHash,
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
      .prepare(`
        SELECT * FROM videos
        WHERE visibility = 'public'
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(limit) as DbVideoRow[];

    return rows.map((r) => this.mapRow(r) as PublicOrUnlistedVideo);
  }

  getById(id: string): VideoRecord | null {
    const row = this.db.prepare("SELECT * FROM videos WHERE id = ?").get(id) as DbVideoRow | null;
    return row ? this.mapRow(row) : null;
  }

  deleteByOwner(id: string, ownerTokenHash: string): boolean {
    const res = this.db
      .prepare("DELETE FROM videos WHERE id = ? AND owner_token_hash = ?")
      .run(id, ownerTokenHash);
    return res.changes > 0;
  }

  listVideoIds(): Set<string> {
    const rows = this.db.prepare("SELECT id FROM videos").all() as { id: string }[];
    return new Set(rows.map((row) => row.id));
  }

  markSeeded(videoIds: readonly string[], seededAt: number): void {
    const stmt = this.db.prepare("UPDATE videos SET last_seeded_at = ? WHERE id = ?");
    this.db.transaction(() => {
      for (const videoId of videoIds) stmt.run(seededAt, videoId);
    })();
  }

  /**
   * Deletes every video that nobody seeded since `seededBefore` and leaves a tombstone,
   * so the API can tell "expired" apart from "never existed". Returns the deleted ids.
   */
  expireUnseeded(seededBefore: number, expiredAt: number): string[] {
    return this.db.transaction(() => {
      const rows = this.db
        .prepare("SELECT id FROM videos WHERE last_seeded_at < ?")
        .all(seededBefore) as { id: string }[];
      const tombstone = this.db.prepare(
        "INSERT OR REPLACE INTO expired_videos (id, expired_at) VALUES (?, ?)",
      );
      const remove = this.db.prepare("DELETE FROM videos WHERE id = ?");
      for (const { id } of rows) {
        tombstone.run(id, expiredAt);
        remove.run(id);
      }
      return rows.map((row) => row.id);
    })();
  }

  isExpired(videoId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM expired_videos WHERE id = ?").get(videoId));
  }

  pruneTombstones(expiredBefore: number): void {
    this.db.prepare("DELETE FROM expired_videos WHERE expired_at < ?").run(expiredBefore);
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
