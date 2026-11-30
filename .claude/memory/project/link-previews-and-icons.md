---
name: link-previews-and-icons
description: How /v/:id link previews (og/twitter tags, poster.jpg) and site icons work, and the Bun gotchas behind them.
keywords: [robots, sitemap, og, opengraph, twitter, link-preview, poster, favicon, icon, htmlrewriter, seo, noindex, public-url]
source: Vytenis Kuciauskas (chose client-made poster, 2026-11-29)
updated: 2026-12-01
---

### Rule / Fact
- Production serves `/v/:id` through `src/server/watch-page.ts`: HTMLRewriter puts the video title, description and poster into the existing `og:` / `twitter:` tags of `index.html`. Encrypted and unknown videos get the plain page. Non-public pages send `X-Robots-Tag: noindex`. Dev (`NODE_ENV=development`) uses Bun's HTML import, so dev has **no** per-video tags.
- The poster is a 1280×720 JPEG made in the upload dialog (`buildPosterDataUrl` in `src/client/lib/sprite.ts`) from the chosen sprite frame, sent as `poster` in `POST /api/videos`, stored as `<id>.jpg` next to `<id>.webp` by `PreviewImageFiles` (one shared quota). Videos uploaded before this have no poster and use the site image `/icon-512.png`.
- Absolute URLs use `PUBLIC_URL` (default `https://video.coders.lt`). The static defaults in `index.html` hard-code that domain.
- Icons live in `src/client/icons/`. `<link>` tags use relative paths (bundler hashes them); `src/server/site-icons.ts` also serves `/favicon.ico`, `/favicon.svg`, `/apple-touch-icon.png`, `/icon-512.png` at the root for bots. PNG/ICO files were rendered from `favicon.svg` with headless Chrome.

### Why
- Chat apps and social bots do not run JS, so `document.title` alone never reaches the preview.
- Owner chose a client-made poster over cropping on the server: `Bun.Image` (1.4) has resize/rotate but **no crop**, so a server crop needed a hand-written PNG decoder.

### How to apply
- Absolute `href="/x"` in `index.html` breaks the production build ("Could not resolve") — use `./` paths for anything inside `index.html`.
- `HTMLRewriter` `setAttribute` escapes only `"`; escape `&`, `<`, `>` yourself (`escapeAttributeText`). `setInnerContent` escapes text itself.
- If you add tags to the preview, add them to `index.html` first: the rewriter only changes existing tags.
- `/robots.txt` and `/sitemap.xml` come from `src/server/crawler-routes.ts`. robots.txt closes `/api/` but keeps `Allow: /api/videos/*/poster.jpg`: Twitterbot obeys robots.txt, so a closed poster breaks the card. The sitemap lists only public videos.

Related: [[security-hardening-decisions]], [[video-expiry-and-sprites]]
