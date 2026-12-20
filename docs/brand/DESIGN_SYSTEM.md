# Ravaka Run — Brand & Design System

Status: approved visual direction; implementation tokens and SVGs are proposed production approximations. The approved raster concept is the visual reference. Do not use the earlier purple logo.

## Brand

- Parent brand: Ravaka (ravaka.xyz)
- Product: Ravaka Run; visual wordmark: `ravaka run` (lowercase)
- Positioning: The reliability layer for AI-native software.
- Tagline: Run intelligence. Verify outcomes.
- Voice: concise, technically precise, calm, evidence-led. Say “contract passed,” not “guaranteed correct,” unless independently established.
- Symbol: two paths converge into a right-facing arrow, representing model execution converging on a verified outcome. The word `run` appears inside a yellow rounded capsule.

## Assets

| Asset | Usage |
|---|---|
| `assets/approved-concept.png` | Approved visual reference; never render the entire sheet as a navigation logo |
| `assets/logo-horizontal.png` | Cropped approved horizontal artwork, warm-white background |
| `assets/icon-yellow.png`, `assets/icon-dark.png` | Cropped approved icon artwork |
| `assets/logo-horizontal.svg` | Editable, transparent vector approximation, system-font dependent |
| `assets/mark.svg` | Transparent symbol for light surfaces |
| `assets/icon-yellow.svg` | Primary app icon, favicon, social avatar |
| `assets/icon-dark.svg` | Alternate app icon |

Use SVG for responsive UI; compare against approved concept before release. PNG crops retain the original raster background and are not transparent. Do not stretch artwork. Use at least 12px clear space around a typical 32px mark; horizontal lockup at least 144px wide. On dark backgrounds use the yellow app icon and a light wordmark rather than the charcoal lockup. Keep the logo accessible with alt text `Ravaka Run`; decorative duplicates should have empty alt text.

## Color system

The parent site's retrieved brand palette is yellow #F1DD47, charcoal #17171A, warm white #FBFAF6. Other colors below are recommended application tokens, not extracted brand standards.

| Token | Light | Dark | Usage |
|---|---|---|---|
| background | #FBFAF6 | #17171A | Canvas |
| foreground | #17171A | #FBFAF6 | Main text |
| surface | #FFFFFF | #222226 | Panels |
| muted | #F1EFE9 | #2C2C30 | Secondary surfaces |
| muted-foreground | #626269 | #B8B8BF | Secondary text |
| border | #E7E6E2 | #3B3B42 | Dividers |
| primary | #F1DD47 | #F1DD47 | CTA, selected accent |
| primary-foreground | #17171A | #17171A | Text on yellow |
| success | #166534 | #86EFAC | Passed / verified |
| warning | #92400E | #FCD34D | Retry / estimate |
| danger | #B91C1C | #FCA5A5 | Blocked / failed |

Never use yellow text on white for meaningful content. Use charcoal text on yellow; pair status colors with icons and words. Check WCAG AA contrast for actual combinations.

## Typography and geometry

Use system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif. Use ui-monospace, SFMono-Regular, Consolas, monospace for code, identifiers, JSON and token/cost values. No external font dependency.

| Style | Size / line-height | Weight |
|---|---|---|
| Marketing hero | clamp(40px, 6vw, 76px) / 1.05 | 700 |
| Section heading | 32–40px / 1.15 | 650–700 |
| Page title | 28–32px / 1.2 | 650 |
| Panel heading | 16–18px / 1.4 | 600 |
| Body | 14–16px / 1.55 | 400 |
| Metadata | 12px / 1.5 | 400–500 |
| Code | 13px / 1.6 | 400 |

4px spacing base: 4, 8, 12, 16, 24, 32, 48, 64, 96. Radius: controls 8px, cards 16px, badges/capsules 999px. Thin borders; restrained shadows; avoid gradients, glassmorphism and decorative neon. Marketing max width 1120px; dashboard use fluid width with 24px desktop gutters, 16px mobile.

## Components

- Primary button: yellow, charcoal label, 40–44px height, 8px radius; hover slightly darker yellow; visible focus outline. Secondary button: neutral surface, border, charcoal label. Destructive actions use explicit red label and confirmation where needed.
- Inputs: neutral surface, border, label above, inline validation, clear focus indication. Code editor uses monospace and accessible plain-text fallback.
- Card: surface, 1px border, 16px radius, 16–24px padding. No excessive nested cards.
- Status: Verified (green check), Recovered (green check with attempt count), Blocked (red shield), Failed (red x), Running (neutral spinner), Estimated (amber label), Fixture (neutral label). Never label a fixture as live.
- Trace: chronological attempts, requested and served model, token usage, cost reservation, cost reconciliation, rule results, decision and latency. Expand raw JSON on demand; redact secrets.
- Tables: sortable where useful, aligned numeric columns, sticky header for long traces, responsive horizontal overflow. Empty/error/loading states must be functional.
- Charts: neutral axes; yellow accent for primary series, green for success, red for invalid accepted, grey for blocked. Provide labels and a data table; never imply hypothetical results are measured.

## Page design

Landing `/`: navigation (logo, Docs, Playground, GitHub), concise hero, primary CTA “Open playground”, secondary “Read docs”, real execution example, how it works, SDK snippet and benchmark evidence if available. No fake customer logos or metrics.

Playground `/playground`: use-case selector, editable input, model and execution policy, schema/rules, run button; side-by-side input/trace at desktop, stacked on mobile. Explicit live/fixture mode, reserved budget and terminal result. Show failed checks before recovery and final verified/blocked result.

Runs `/runs`: real totals, verified rate, cost per correct operation only where ground truth exists; filters and run table. `/runs/[id]`: full execution receipt and attempt timeline. `/contracts`: versioned schema, rules, policy and example input. `/benchmarks`: raw/schema-only/contract-only/full arms; methodology, frozen dataset, actual results, uncertainty and cost. `/docs`: copyable SDK/API examples, truthful integration details.

## Accessibility and behavior

Keyboard-operable navigation and controls, visible focus rings, semantic headings, labeled form controls, reduced-motion support, aria-live for execution state updates, no color-only statuses. Test at 375, 768, 1440px and with keyboard navigation. Use 44px touch targets where practical. Avoid fake loading delays and decorative motion in the dashboard.

## Acceptance criteria

- Parent-brand yellow, charcoal and warm white are consistent throughout.
- Approved logo concept is recognizable at navbar and favicon sizes; no purple branding remains.
- All pages use shared CSS tokens and components rather than hardcoded styles.
- Light/dark themes remain legible; status colors remain semantic.
- Demo functionality and evidence are real or explicitly marked fixture; no invented metrics.
- Product title is Ravaka Run; use `@ravakalabs/run` only as proposed package name until publishing/namespace ownership is verified.
