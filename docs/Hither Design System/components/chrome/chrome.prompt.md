# Home chrome (iOS)

Mirrors `apps/mobile/src/screens/MapScreen/components/D6HomeChrome.tsx`, with geometry from `apps/mobile/src/components/mapSheetChrome.ts`, the header action from `apps/mobile/src/components/SheetHeaderActionContent.ios.tsx`, and recentre from `apps/mobile/src/components/MapRecenterControl.ios.tsx`. Classes are in `chrome.css`, and each rule cites its RN line.

- `.h-surface` is the D6Surface fallback before iOS 26: a blur, the D6 gradient and a 0.5pt `#ffffff67` rim. On iOS 26 it is untinted regular Liquid Glass with neither. Day theme uses light glass and night theme uses dark glass; the map capsule is the first surface on that contract. Add `.is-thick` for the settings sheet and `.is-solid` for Reduce Transparency. Set `--radius` per use.
- `.h-gathering` is the top card. It holds `__head > __main (__title, __facts > .h-fact) + __trailing (.h-metric, .h-day-label)`. Add `.is-going` for the going layout. `.h-metric.is-hot` shows a countdown of 15 minutes or less in `#7993FF` at 1.25×.
- `.h-island` is the bottom island: `.h-grabber`, then `.h-island__row` with the avatar, `.h-journey` and `.h-island__commands`.
- `.h-journey > .h-journey__face`: the default is the leader's accent face on a 4pt `#354FC5` ledge. `.is-quiet` is for member waiting states. `.is-going` takes `--progress` from 0 to 1.
- `.h-header-action` is the 44pt glass circle. `.is-fallback` is the RN fallback and `.is-favorited` is pink.

```html
<div class="h-surface h-gathering">
  <div class="h-gathering__head">
    <div class="h-gathering__main">
      <div class="h-gathering__title">淺草寺 雷門</div>
      <div class="h-gathering__facts">
        <span class="h-fact is-travel"><i class="i i-walk-outline"></i>12 分</span>
        <span class="h-fact is-location"><i class="i i-location-outline"></i>850 m</span>
      </div>
    </div>
    <div class="h-gathering__trailing">
      <div class="h-metric"><span class="h-metric__value">14:30</span></div>
      <span class="h-day-label">第 1 天</span>
    </div>
  </div>
</div>
<button class="h-journey"><span class="h-journey__face">出發</span></button>
```

Journey labels come from `JourneyButton`: 出發, 前往中, 新增集合點, 等待隊長, 請隊長出發, 已通知隊長, 已抵達, 完成.
