# Hither Design System

This is an HTML reference for how the Hither mobile app looks today. It is copied from the React Native code. It is not production code, and nothing in `apps/mobile` imports it.

**The source of truth is `apps/mobile/src`.** Every token and component rule in this folder ends with a comment naming the RN line it copies, for example `/* apps/mobile/src/components/mapSheetChrome.ts:6 */`. Values marked `derived` are computed from RN constants. Values marked `approximation` stand in for something CSS cannot draw. When the app changes, change the RN code first, then update the matching line here. If this kit and the app disagree, the app is right.

## Platforms

- **iOS** renders the D6 home chrome (`MapScreen.tsx`: `d6Enabled = Platform.OS === 'ios'`). Night theme glass is dark and translucent: white text on a green-grey glass over the map, with one blue accent, `#4C6FFF` (`src/theme/brand.ts`). Day theme uses light Liquid Glass; the map capsule is the first surface on that contract. On iOS 26 the surfaces are native Liquid Glass (`src/native/liquidGlass.tsx`). Sheets follow the iOS 26 system geometry in `src/components/mapSheetChrome.ts`: 26pt top corners and 44pt glass corner buttons 16pt from the edges.
- **Android** keeps the legacy chrome (`MapScreen/styles.ts`). It reads the theme palettes in `src/theme.ts`: night (the default, accent `#F5B142`), day, dusk and forest, plus the glass fallbacks in `src/glass.ts`. The kit lists these on the Colour page but does not draw the Android screens.

## Files

| Path | What it holds |
| --- | --- |
| `styles.css` | Imports every token and component file. Link this one file. |
| `tokens/colors.css` | Brand, D6 surface, fills, text, status, day and avatar palettes, entry, store, glass fallbacks, theme palettes |
| `tokens/typography.css` | System font, Barlow Condensed (numerals), Bricolage Grotesque (entry), Fredoka (Android display); the `APP_TEXT_SIZE` scale |
| `tokens/spacing.css` | `theme.ts` spacing and radius, map sheet geometry, home chrome sizes |
| `tokens/surfaces.css` | D6 gradients and blur, depth ledges, shadows, scrims |
| `tokens/motion.css` | `MOTION_MS`, ease-out curve, press feedback, home chrome timings |
| `components/icons.css` | Ionicons glyphs from the app's own `Ionicons.ttf`, as CSS masks (`<i class="i i-add">`) |
| `components/<group>/` | `<group>.css` (classes), `<group>.card.html` (specimen), `<group>.prompt.md` (usage). Groups: chrome, itinerary, team, sheets, entry, map |
| `guidelines/*.html` | Colour, type, spacing, surfaces and motion pages |
| `design-system.html` | Index that embeds every guideline and component page |
| `ui_kits/hither_ios/` | Seven static iPhone screens built from the component classes |
| `kit.css`, `kit.js` | Layout and swatch helpers for the kit's own pages. Not part of the app design |

The fonts load from the repo (`apps/mobile/assets/fonts/BricolageGrotesque.ttf`, `apps/mobile/targets/live-activity/BarlowCondensed-ExtraBoldItalic.ttf`) and from Google Fonts (Fredoka), so open the pages from inside the repo checkout.

## Key values

| Token | Value | Source |
| --- | --- | --- |
| `--hither-accent` | `#4C6FFF` | `src/theme/brand.ts:1` |
| `--hither-accent-depth` | `#354FC5` (4pt ledge) | `src/components/mapSheetChrome.ts:42` |
| `--hither-countdown` | `#7993FF` | `D6HomeChrome.tsx:75` |
| `--d6-thin-*` / `--d6-thick-*` | `rgba(47,62,59,.33)` → `rgba(28,43,40,.35)` / `rgba(42,54,52,.56)` → `rgba(25,37,35,.73)` | `mapSheetChrome.ts:37-38` |
| `--d6-border`, `--d6-solid` | `#ffffff67`, `#26302E` | `mapSheetChrome.ts:40-41` |
| `--theme-accent` (night) | `#F5B142` | `src/theme.ts:48` |
| `--paywall-cta-start` | `#37B6FF` | `src/components/PremiumPresentation.tsx:610` |
| `--text-caption` … `--text-metric` | 16 / 18 / 22 / 28 / 50 | `src/theme/typeScale.ts:61` |
| `--sheet-corner-radius`, `--island-radius` | 26, 42 | `mapSheetChrome.ts:6, 28` |
| `--sheet-action-size`, `--sheet-corner-button-inset` | 44, 16 | `mapSheetChrome.ts:3, 10` |
| `--motion-exit/enter/swap` | 160 / 220 / 260ms | `src/theme/motion.ts:15` |

## Voice

Only `zh` (Traditional Chinese, the default) and `en` ship (`src/i18n/locales`). The copy is short and plain:
- Actions are verbs: 出發, 集合, 邀請, 領取.
- Counts carry units: `12 分`, `3/5 已到`, `5 人`.
- Times read as data: `14:30`, `第 1 天`.
- The leader is 隊長. Members are 成員 or 隊員. Stops are 集合點. Onboarding keeps the shepherd image (像牧羊人一樣，把散開的隊員輕鬆聚回同一個集合點。).
- The tagline is 一起出發，一起到。 / Set out together. Arrive together.
- Exclamation marks are rare; the only one is 一切就緒！ in onboarding.

## What the kit cannot copy

- **Basemap.** The app renders MapKit (iOS) or Google Maps (Android). `.h-map` is a flat stand-in.
- **Liquid Glass.** The refraction is native. The kit draws the BlurView fallback, and the blur radii (24/36/14px for intensity 48/72/28) are approximations.
- **MetalForge.** The entry backdrop is an SkSL shader. The kit uses a nine-colour radial mesh with the shader's colours.
- **Press spring.** The spring is stiffness 340, damping 18. CSS has no spring, so the kit uses a cubic-bezier.
- **SF Symbols.** Header actions use SF Symbols (`SHEET_HEADER_SYMBOLS`). The kit uses the nearest Ionicons glyph.
- **Content.** Sample names, places, prices and catalog items are made up. Only the UI copy comes from the locale files.

## What changed from the old kit

The previous kit was a web prototype export. Its navy, Signal Orange, Grass and Plus Jakarta Sans tokens were never in the app, and it claimed a Japanese locale. It has been replaced. These were removed:
- the React/JSX components;
- the `templates/` folder;
- references to an `assets/` folder that did not exist;
- references to a `check_design_system` tool that did not exist;
- three generated files, `_adherence.oxlintrc.json`, `_ds_manifest.json` and `_ds_bundle.js`. Nothing loaded them; only a table row in `docs/README.md` mentioned them.
