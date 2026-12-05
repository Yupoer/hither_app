# Hither iOS UI kit

`index.html` shows seven static screens at iPhone 16 Pro size (393 × 852pt). Each one is put together from the kit's component classes (`../../styles.css`):

1. Entry: the first-run `MyTeamsScreen`, with the herd, word mark, invite code cells, 或, and 建立隊伍.
2. Home, ready: the gathering card (`12 分`, `850 m`, `14:30`, `第 1 天`), map markers, recentre control and island with 出發.
3. Home, going: the ETA countdown in `#7993FF`, `3/5 已到`, and 前往中 with the progress fill.
4. The itinerary pane open: day strip and route rows.
5. The team pane open: header, invite, your row with the 跟隨 pill, member rows and split buttons.
6. The quick commands sheet, at its 346pt detent.
7. The settings sheet, root page.

The source of truth is `apps/mobile/src`, mainly:
- `screens/MapScreen/components/D6HomeChrome.tsx`
- `D6RoutePane.tsx`
- `D6MembersPane.tsx`
- `D6CommandsSheet.tsx`
- `HomeSettings.tsx`
- `screens/MyTeamsScreen.tsx`

Home chrome positions come from the formulas in `D6HomeChrome.tsx`, using safe-area insets of 59 top and 34 bottom:
- top edge = `max(56, 59 - 3)` = 56
- island bottom = `max(24, 34 - 8)` = 26
- controls bottom = 26 + 94 + 16 = 136

Pane and sheet heights are illustrative; in the app they follow content and drag gestures. The device frame, status bar and basemap are drawings, not app code. Names, places and times are sample data. UI copy is the zh locale (`src/i18n/locales/zh.ts`).
