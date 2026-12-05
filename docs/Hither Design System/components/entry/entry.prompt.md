# Entry

Mirrors `apps/mobile/src/screens/MyTeamsScreen.tsx`, `apps/mobile/src/screens/entry/EntryCodeInput.tsx`, `apps/mobile/src/screens/entry/EntryVisuals.tsx`, `apps/mobile/src/screens/LoginScreen.tsx`, and `apps/mobile/src/components/MetalforgeBackground.tsx`. Classes are in `entry.css`.

- `.h-entry` is the backdrop: a nine-colour MetalForge mesh at 60% brightness under the `#10132644` veil. It is a CSS approximation of the SkSL shader.
- `.h-herd > span` places the five welcome avatars with `--x` and `--y`, using the `herd` table in `EntryVisuals.tsx`.
- `.h-entry-word` is the "Hither" word mark in Bricolage Grotesque 50/800. `.h-entry-tagline` is 一起出發，一起到。
- `.h-code-cells > span` has six cells split 3 + 3. `.is-active` adds the 2pt accent ring. Then comes `.h-entry-divider` (或), then `.h-glass-button.is-fill` (建立隊伍). The glass button stands in for the SwiftUI `.glass` button style.
- `.h-entry-team-card` uses `.h-entry-avatar` (rounded square, or `.is-circle`). `.h-clear-pill` is the 清空 button.
- Sign-in uses `.h-entry-brand`, `.h-entry-title`, `.h-entry-sub`, `.h-entry-field`, `.h-entry-primary` (`:disabled` at 45%) and `.h-entry-legal`.

```html
<div class="h-entry">
  <p class="h-entry-word">Hither</p>
  <p class="h-entry-tagline">一起出發，一起到。</p>
  <div class="h-code-cells"><span class="is-active"></span><span></span><span></span><span></span><span></span><span></span></div>
  <div class="h-entry-divider">或</div>
  <button class="h-glass-button is-fill">建立隊伍</button>
</div>
```
