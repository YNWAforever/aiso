# Marketing visual provenance (23 Nov 2026, Asia/Singapore)

These assets were hand-authored in this repository for the Approach B marketing refresh. They are original to this repo, licensed with the project, and are not a real customer result, live workspace, or generated image.

| File | Source | Notes |
|---|---|---|
| `public/marketing/hero-explainer.svg` | Hand-written SVG | Abstract “scan → evidence → decision” motif for the home hero. Includes a visible “Illustrative · 示意” mark. No client screenshots and no dashboard chrome. |
| `public/marketing/og-share.svg` | Hand-written SVG | The same motif as a 1200×630 share still, with the Fimmick AISO wordmark, a reserved “Illustrative · 示意” badge, and dark-on-light contrast using existing brand blues (`#2563EB`, `#1D4ED8`) on `#F8FAFC`. |
| `public/marketing/og-share.png` | Local raster of `og-share.svg` with the repo’s `sharp` dependency (`density: 192`, 1200×630 PNG) | Produced on the task machine without an image-generation API and without spend. Used by `lib/seo.ts` metadata and `app/[lang]/(marketing)/opengraph-image.tsx`. |
| `app/[lang]/(marketing)/opengraph-image.tsx` | Hand-written route | Serves the static PNG. Does not query a database or render a scan result. |

Do not treat the sample score in `HeroDemo` (`yourbusiness.com`) or the invented compare-section names as customer evidence. Both remain labelled illustrative in copy.
