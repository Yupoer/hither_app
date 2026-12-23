# UI lifecycle pressure checks

Background location, member location sharing, essential navigation and backend
sync keep their existing schedules. Inactive/background UI stops display clocks,
animations and decorative canvases, and retains form drafts. Android blur pauses UI
while its AppState can still be active. Foreground resume reads current wall
time/state once; missed display ticks are never replayed.

The native map and Liquid Glass hosts stay mounted in background so the first
frame after resume already shows them. CoreAnimation renders no background window,
so a mounted host costs memory but no frames. The map freezes at background
entry: the subtree from that render stays as is, `showsUserLocation` turns off so
MapKit's own location manager is idle, and route projection keeps its cached
result. Data that arrives in background reaches the native map on resume, and the
route is reprojected once only if it changed. A memory warning while backgrounded
releases the map as before; the rebuilt map stays under a cover in the map's base
colour until its first full render (`onMapLoaded`, iOS `mapViewDidFinishRenderingMap`
fully rendered) or 1.5 s, whichever is first, and logs `map_background_release`.

Work that changes nothing on screen starts 600 ms after a return
(`RESUME_SETTLE_MS`): realtime rejoins, the group reload, log and performance
uploads. The group is read once per return, when its channel joins or after the join
wait expires; location exchanges in that window skip their own snapshot. Periodic
repairs wait 3 s more (`RESUME_REPAIR_DELAY_MS`), and a channel that rejoins first
cancels its repair because the rejoin already reloaded that data.

Local executable checks:

```text
cd apps/mobile
npm test -- --runInBand foregroundUiStress foregroundSheetLifecycle
node --expose-gc scripts/pressure-foreground-ui.cjs 300
# Windows: restrict this harness process before the sustained workload
powershell -NoProfile -File scripts/pressure-foreground-ui-limited.ps1 -Seconds 300
```

The standalone pressure run executes actual route display projection, route
trimming, marker duration and particle movement functions. Its fixed workload is
2,000 route points, 100 marker samples and 12 arrays of 78 particles. AppState is
simulated in 500 ms cycles with 300 ms active and 200 ms idle. Reported CPU,
memory and recent-operation p95 describe **Node on the host**, not iPhone rendering.
Timing samples are bounded to 4,096; resources must reach zero at shutdown.
Jest separately stresses 200 lock/resume cycles with 12 concurrent canvases and
12 display clocks and checks suspended timers, duplicate resume and retained drafts.

The Windows runner uses a native Job Object to restrict its own Node child to one
logical CPU, approximately 25% of one logical CPU's scheduling capacity, a 64 MiB
JavaScript old-space limit, and a 256 MiB process committed-memory limit. It fails
if the limits cannot be applied; it never falls back to an unrestricted run.
Results record the applied limits and measured CPU/memory. A parent Job Object may
restrict CPU further. These limits create a constrained host workload; they do
not calibrate the host to a phone chip, emulate GPU work, or represent the phone's
whole-app memory budget. The runner leaves other processes and host settings alone.

## Resume benchmark (Release simulator)

`apps/mobile/scripts/sim-verify/resume-bench.mjs` bundles
`scripts/sim-verify/resume-entry.tsx` (the home map, D6 chrome and a probe) into a
copy of a Release simulator `Hither.app` with expo-updates disabled, then
alternates the app with Settings. Each return to `active` records native
main-thread frames for one second (`HitherMetrics.samplePerformance`), process
CPU in that second, JS frame gaps, whether the native map was rebuilt and how long
`onMapReady` took. The host samples `phys_footprint` and live `AIRMap`,
`VKMapView`, `RNMapsMapView` and `UIVisualEffectView` instances in the foreground
and while backgrounded. `--record DIR` adds a visual-verify contact sheet of every
return. `--location` keeps the app awake with background location while the simulated
device drives past the stop, so member, self and route inputs change in the background
and `backgroundCpuMs` measures real work. The entry has no backend, realtime or sync.
CPU, GPU and memory are host numbers; compare runs on the same Mac only.

```text
cd apps/mobile
node scripts/sim-verify/resume-bench.mjs --app <Release-iphonesimulator Hither.app> \
  --udid <simulator> --label <name> [--cycles 10] [--record DIR]
```

## Native acceptance (required to confirm thermal/frame targets)

Use a compatible release binary, physical iPhone, and the native diagnostic
switch enabled with consent. Record OS, app build, device model, power mode and
ambient conditions. Keep personal coordinates/names out of shared results.

1. Start from thermal `nominal`; run for at least 30 minutes with a populated
   member map, long route, gathering cards and normal navigation/location sharing.
   Capture native frames continuously with Instruments or equivalent tooling;
   sparse one-second diagnostic samples alone cannot certify the entire run.
   Review the first five minutes separately as well as the full run.
2. Alternate card expansion, map pan/zoom, route editor and Settings. Leave
   unsaved form text in place, lock/unlock repeatedly, and resume from another app.
   Include at least five minutes of lock/background and verify another member
   still receives location updates and necessary navigation remains available.
3. Include an interval playing audio and switching to other applications. On
   return, verify the latest route/member data, retained form drafts/camera, and
   no animation/time catch-up or duplicate callbacks.
4. Inspect native CPU/memory/frame windows, thermal transitions, and optional
   workload counts. Background optional map/canvas work must be zero; location
   and sync frequency must match the unchanged configuration. After repeated
   resumes, live resources/memory must settle without increasing per cycle.
5. Pass only when thermal remains `nominal` throughout and every foreground
   native measurement window has `slowFrameRatio <= 0.05`. Exclude intentionally
   absent background frame windows rather than reporting them as zero FPS loss.
   Any warmer state or excess slow frames fails acceptance and needs native
   profiling. Node/Jest results cannot certify these device targets.
