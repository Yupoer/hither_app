# Team pane

Mirrors `apps/mobile/src/screens/MapScreen/components/D6MembersPane.tsx`. Status and subgroup colours are in `apps/mobile/src/screens/MapScreen/d6TeamPresentation.ts`. Classes are in `team.css`.

- `.h-team-header` holds `__identity` (`__avatar`, `__name`) and a `.h-invite-button` (share icon, 邀請, accent on a depth ledge).
- `.h-member-row` holds `__avatar` (with `__status` dot on your own row; `.is-stealth` dims it), `__identity` (`__name`, `__meta` freshness, optional `__warning`), and a trailing slot. Your row ends in `.h-status-pill` (跟隨 / 獨自 / 隱身, chevron-down). Other rows end in `.h-member-row__trailing`, showing a distance or `.is-arrived` with 已到.
- `.h-invite-code` puts the code (`formatInviteCode`, for example `A7K-2Q9`) on the accent at 22%.
- `.h-split-row > .h-split-button` are the dashed 小隊 and 暫時離隊 buttons. `.h-subgroup` takes `--subgroup`.

Freshness copy: 剛剛更新, `{minutes} 分鐘前更新`, `{hours} 小時前更新`, 已停止分享位置.

```html
<div class="h-member-row">
  <span class="h-member-row__avatar" style="background: var(--avatar-home-6)">🐑<span class="h-member-row__status" style="background: var(--status-follow)"></span></span>
  <span class="h-member-row__identity"><span class="h-member-row__name">你</span><span class="h-member-row__meta">剛剛更新</span></span>
  <span class="h-status-pill">跟隨<i class="i i-chevron-down"></i></span>
</div>
```
