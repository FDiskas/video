/**
 * Media types that the app may put in a `Content-Type` header for peer-supplied bytes.
 * Every other value (for example `text/html` or `image/svg+xml`) would let an uploader
 * run script on the site origin, so it is never used.
 */
export const ALLOWED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
  "video/x-matroska",
  "video/x-msvideo",
  "video/x-m4v",
  "video/mpeg",
  "video/mp2t",
  "video/3gpp",
  "video/3gpp2",
  "video/x-flv",
  "video/x-ms-wmv",
] as const;

export type AllowedVideoMimeType = (typeof ALLOWED_VIDEO_MIME_TYPES)[number];

/** Used when the browser does not know the type of a picked file. */
export const DEFAULT_VIDEO_MIME_TYPE: AllowedVideoMimeType = "video/mp4";

/** Used for stored metadata that holds a type outside the allow list. */
export const OPAQUE_MIME_TYPE = "application/octet-stream";

const allowedTypes: ReadonlySet<string> = new Set(ALLOWED_VIDEO_MIME_TYPES);

export function isAllowedVideoMimeType(value: unknown): value is AllowedVideoMimeType {
  return typeof value === "string" && allowedTypes.has(value);
}

/** Returns the type if it is on the allow list, otherwise a type that browsers never render. */
export function toSafeMimeType(value: unknown): string {
  return isAllowedVideoMimeType(value) ? value : OPAQUE_MIME_TYPE;
}

/** The type to upload for a picked file. */
export function uploadMimeTypeOf(fileType: string): AllowedVideoMimeType {
  return isAllowedVideoMimeType(fileType) ? fileType : DEFAULT_VIDEO_MIME_TYPE;
}
