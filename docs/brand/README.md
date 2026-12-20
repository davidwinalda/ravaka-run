# Ravaka Run brand package

Source: `~/Downloads/ravaka-run-brand` (handoff, 2026-12-20). Copied here for reference;
the files the app actually serves live in `apps/web/public/brand/` and `apps/web/app/icon.svg`.

| File | Used for |
|---|---|
| `DESIGN_SYSTEM.md` | the approved visual direction and page requirements |
| `tokens.css` | colour / radius / typography tokens (integrated into `apps/web/app/globals.css`) |
| `approved-concept.png` | the approved raster reference (never rendered as a nav logo) |
| `mark.svg`, `icon-yellow.svg`, `icon-dark.svg`, `logo-horizontal.svg` | vector approximations served from `apps/web/public/brand/` |

**Caveat:** the SVGs are editable production approximations of the approved raster artwork,
not a pixel-perfect trace. `logo-horizontal.svg` depends on a system font (Arial/Helvetica)
for the wordmark. The favicon is `icon-yellow.svg` (copied to `apps/web/app/icon.svg`).
