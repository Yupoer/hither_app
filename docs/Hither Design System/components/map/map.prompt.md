# Map annotations

Mirrors `homeMapStyles` in `apps/mobile/src/components/GroupMap.tsx`. Classes are in `map.css`.

- `.h-map` is a flat dark stand-in for the basemap. It is not from code: the app renders MapKit on iOS and Google Maps on Android.
- `.h-member-marker` is a 38pt emoji disc on the member colour. Its ring is white by default; `--ring` sets the subgroup colour. `.is-leader` uses a 3pt ring instead of 2.5pt.
- `.h-stop-marker > .h-stop-marker__pin` is an emoji on the `--day` colour in a white ring, scaled by `ITINERARY_MARKER_SCALE` (1/1.25). `.is-current` grows the pin and adds a halo at 35% of the day colour.
- `.h-command-bubble` is the white bubble above a member who sent a quick command.

```html
<div class="h-stop-marker is-current" style="--day: var(--day-1)"><span class="h-stop-marker__pin">🍜</span></div>
<div class="h-member-marker" style="background: var(--avatar-home-6)">🐑</div>
```
