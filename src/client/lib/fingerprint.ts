const SAMPLE_BYTES = 256 * 1024; // 256 KB per sample point
const FINGERPRINT_VERSION_PREFIX = "video-v1";

/**
 * Computes a fast, collision-resistant SHA-256 fingerprint of arbitrarily huge files (even 50+ GB)
 * in milliseconds by hashing file size + first, middle, and last 256 KB slices.
 */
export async function computeFileFingerprint(file: Blob): Promise<string> {
  const size = file.size;
  const header = new TextEncoder().encode(`${FINGERPRINT_VERSION_PREFIX}:${size}:`);

  const slices: Promise<ArrayBuffer>[] = [];
  if (size <= SAMPLE_BYTES * 3) {
    slices.push(file.arrayBuffer());
  } else {
    const midStart = Math.floor((size - SAMPLE_BYTES) / 2);
    slices.push(file.slice(0, SAMPLE_BYTES).arrayBuffer());
    slices.push(file.slice(midStart, midStart + SAMPLE_BYTES).arrayBuffer());
    slices.push(file.slice(size - SAMPLE_BYTES, size).arrayBuffer());
  }

  const buffers = await Promise.all(slices);
  const totalLen = header.byteLength + buffers.reduce((sum, b) => sum + b.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  combined.set(header, 0);
  let offset = header.byteLength;
  for (const buf of buffers) {
    combined.set(new Uint8Array(buf), offset);
    offset += buf.byteLength;
  }

  const digest = await crypto.subtle.digest("SHA-256", combined);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
