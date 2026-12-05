# Sheets: commands, settings, store

Mirrors these files:
- `apps/mobile/src/screens/MapScreen/components/D6CommandsSheet.tsx` and `QuickCommandGrid.tsx`
- `HomeSettings.tsx` and `HomeTeamsPage.tsx` (`HomeTeamCard`)
- `StorePane.tsx` (home presentation)
- `apps/mobile/src/components/PremiumPresentation.tsx`

Classes are in `sheets.css`.

- `.h-sheet` is the padded sheet body. Pair it with `.h-surface.is-thick` for settings. `.h-sheet__header` holds `__title` and a `.h-header-action`.
- `.h-command-grid > .h-command-tile` is three columns. `.is-sent` flashes the accent with a checkmark, and `.is-add` is the dashed add tile. The leader grid reads 集合 找集合點 出發 / 休息 小心 停下 / 快一點 往左 往右.
- Settings uses `.h-profile-header`, `.h-team-card` (`{count} 人`), and `.h-settings-box > .h-settings-row` (`__label`, `__value`, chevron `.i`). Add `.is-destructive` for 登出 and 刪除帳號, and `.is-accent` for 回報問題. `.h-chip[aria-pressed]` is for the theme chips 夜燈 晨光 暮色 森林. `.h-sheet-button` (`.is-secondary`) is the pair of action buttons.
- The store uses `.h-wallet` (`.h-coin`, `__balance`, `.h-claim` 領取) and `.h-plans > .h-plan[aria-pressed]` (月 / 年 / 單趟). Then come `.h-plan-cta` (訂閱 Premium) and `.h-products > .h-product` (`__name`, `.h-claim` with `.h-coin.is-small` and a price; `.is-unavailable`).
- `.h-paywall-cta` is the Electric Sky gradient (`#37B6FF` to `#1B6FB8`) used outside the home store.

```html
<div class="h-settings-box">
  <div class="h-settings-row"><span class="h-settings-row__label">語言</span><span class="h-settings-row__value">中文</span><i class="i i-chevron-forward"></i></div>
</div>
```
