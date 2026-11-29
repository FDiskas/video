import { videoPageTitle } from "../shared/site";
import type { PublicOrUnlistedVideo } from "../shared/types";
import type { VideoDatabase } from "./db";
import { documentHeaders } from "./http";
import { type PreviewImageFiles, previewImageUrl } from "./preview-image-files";

/** Link previews show about two lines of text. */
const MAX_PREVIEW_DESCRIPTION_LENGTH = 200;

export interface VideoPreview {
  video: PublicOrUnlistedVideo;
  pageUrl: string;
  /** Absolute poster URL, or null to keep the site image. */
  posterUrl: string | null;
}

interface WatchPageDeps {
  indexHtml: string;
  db: VideoDatabase;
  previewImages: PreviewImageFiles;
  publicUrl: string;
}

function shortDescriptionOf(video: PublicOrUnlistedVideo): string | null {
  const text = video.description.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length <= MAX_PREVIEW_DESCRIPTION_LENGTH) return text;
  return `${text.slice(0, MAX_PREVIEW_DESCRIPTION_LENGTH - 1).trimEnd()}…`;
}

/** `setAttribute` escapes only `"`; without this, text like `&lt;` would show decoded. */
function escapeAttributeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function setAttributeOn(
  rewriter: HTMLRewriter,
  selectors: readonly string[],
  attribute: { name: string; value: string },
): void {
  const escapedValue = escapeAttributeText(attribute.value);
  for (const selector of selectors) {
    rewriter.on(selector, { element: (el) => void el.setAttribute(attribute.name, escapedValue) });
  }
}

/**
 * Puts the title, description, and poster of a video into the page head, so chat apps and
 * social sites (which do not run scripts) show them in the link preview.
 */
export function withVideoPreview(indexHtml: string, preview: VideoPreview): string {
  const { video, pageUrl, posterUrl } = preview;
  const rewriter = new HTMLRewriter();
  rewriter.on("title", { element: (el) => void el.setInnerContent(videoPageTitle(video.title)) });

  const content = (value: string) => ({ name: "content", value });
  setAttributeOn(
    rewriter,
    ['meta[property="og:title"]', 'meta[name="twitter:title"]'],
    content(video.title),
  );
  setAttributeOn(rewriter, ['meta[property="og:type"]'], content("video.other"));
  setAttributeOn(rewriter, ['meta[property="og:url"]'], content(pageUrl));
  setAttributeOn(rewriter, ['link[rel="canonical"]'], { name: "href", value: pageUrl });

  const description = shortDescriptionOf(video);
  if (description) {
    const descriptionSelectors = [
      'meta[name="description"]',
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
    ];
    setAttributeOn(rewriter, descriptionSelectors, content(description));
  }

  if (posterUrl) {
    setAttributeOn(
      rewriter,
      ['meta[property="og:image"]', 'meta[name="twitter:image"]'],
      content(posterUrl),
    );
    setAttributeOn(rewriter, ['meta[property="og:image:alt"]'], content(video.title));
    setAttributeOn(rewriter, ['meta[name="twitter:card"]'], content("summary_large_image"));
  }
  return rewriter.transform(indexHtml);
}

/**
 * Serves the app page for `/v/:id` with the link preview of that video. Encrypted, unknown,
 * and removed videos get the plain page, so the server reveals nothing about them.
 */
export function createWatchPageHandler({ indexHtml, db, previewImages, publicUrl }: WatchPageDeps) {
  return async (req: Request & { params: { id: string } }): Promise<Response> => {
    const video = db.getById(req.params.id);
    const headers = documentHeaders();
    if (video?.visibility !== "public") headers["X-Robots-Tag"] = "noindex";
    if (!video || video.visibility === "encrypted") return new Response(indexHtml, { headers });

    const poster = previewImages.file(video.id, "poster");
    const hasPoster = Boolean(poster && (await poster.exists()));
    const html = withVideoPreview(indexHtml, {
      video,
      pageUrl: `${publicUrl}/v/${video.id}`,
      posterUrl: hasPoster ? `${publicUrl}${previewImageUrl(video.id, "poster")}` : null,
    });
    return new Response(html, { headers });
  };
}
