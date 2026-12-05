# Itinerary pane

Mirrors `apps/mobile/src/screens/MapScreen/components/D6RoutePane.tsx`, `D6RouteDayStrip.tsx` and `D6RouteRow.tsx`. The day colours are `D6_DAY_PALETTE` in `apps/mobile/src/screens/MapScreen/d6Itinerary.ts`. Classes are in `itinerary.css`.

- `.h-day-strip` holds `__month` and `__days`, which contains `.h-day-chip` elements. Set `--day` on each chip. Use `.is-selected` for the white chip and `.is-add` for the dashed add-day chip. Weekdays are 日 一 二 三 四 五 六.
- `.h-route-row` holds `__connector`, `__rim > __badge` (the emoji), `__title`, `__time` and `__handle`. Set `--day` on a wrapper. Use `.is-first` and `.is-last` to trim the connector, `.is-active` for the accent rim and `.is-done` for 45% opacity.
- `.h-add-pill` is the `+ 地點` button. `.h-circle-button` (`.is-primary` is white) is for dismissing or adding a suggestion. `.h-select-all` is the 全選 pill. `.h-swipe-actions` holds `.is-pool` (待排) and `.is-remove` (刪除).

```html
<div style="--day: var(--day-1)">
  <div class="h-route-row is-first is-active">
    <span class="h-route-row__connector"></span>
    <span class="h-route-row__rim"><span class="h-route-row__badge">⛩️</span></span>
    <span class="h-route-row__title">淺草寺 雷門</span>
    <span class="h-route-row__time">09:30</span>
    <span class="h-route-row__handle"><i class="i i-reorder-three-outline"></i></span>
  </div>
</div>
```
