export const SITE_NAME = "video";
/** Keep in sync with the `<title>` in `src/client/index.html`. */
export const SITE_TITLE = `${SITE_NAME} — P2P Video Sharing`;

export function videoPageTitle(videoTitle: string): string {
  return `${videoTitle} — ${SITE_NAME}`;
}
