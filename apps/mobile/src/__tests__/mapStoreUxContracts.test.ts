/**
 * Contracts for Rewarded Ads Map/Store UX Stability pack (2026-07-30).
 * Source-string contracts only — do not import RN components (Jest RN ESM).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) =>
  readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const mapScreen = read('screens/MapScreen.tsx');
const addPlaceCard = read('screens/MapScreen/components/AddPlaceConfirmCard.tsx');
const reorderList = read('components/DestinationReorderList.tsx');
const bottomSheet = read('components/BottomSheet.tsx');
const rewardedAds = read('native/rewardedAds.ts');
const infoPlist = readFileSync(
  join(__dirname, '../../ios/Hither/Info.plist'),
  'utf8',
);
// `/android/` is gitignored (Expo prebuild output). CI and clean checkouts
// only have the committed plugin config in app.json as the Android source of truth.
const appJson = JSON.parse(
  readFileSync(join(__dirname, '../../app.json'), 'utf8'),
) as {
  expo?: { plugins?: Array<string | [string, Record<string, unknown>?]> };
};
const gmaPlugin = (appJson.expo?.plugins ?? []).find(
  (p): p is [string, { androidAppId?: string; iosAppId?: string }] =>
    Array.isArray(p) && p[0] === 'react-native-google-mobile-ads',
);
const androidAppId = gmaPlugin?.[1]?.androidAppId;
const iosAppId = gmaPlugin?.[1]?.iosAppId;

describe('native AdMob alignment (ticket 02)', () => {
  it('ships GADApplicationIdentifier on iOS and APPLICATION_ID on Android', () => {
    expect(infoPlist).toContain('GADApplicationIdentifier');
    expect(infoPlist).toContain('ca-app-pub-8135109277557342~4266216474');
    expect(androidAppId).toBe('ca-app-pub-8135109277557342~5387726456');
    expect(iosAppId).toBe('ca-app-pub-8135109277557342~4266216474');
  });

  it('documents that Podfile.lock GMA link is a macOS native gate (not OTA)', () => {
    // Windows CI cannot pod install; package.json must still declare GMA.
    const pkg = JSON.parse(
      readFileSync(join(__dirname, '../../package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.['react-native-google-mobile-ads']).toBeTruthy();
  });
});

describe('long-press inline rename (#172)', () => {
  it('keeps bottom confirm card with inline name TextInput (no rename Modal)', () => {
    expect(addPlaceCard).toContain('testID="confirm-place-name"');
    expect(mapScreen).toContain('setPendingPlaceTitle');
    expect(addPlaceCard).toContain("t('confirmGather.quickAdd')");
    expect(addPlaceCard).toContain('keyboardAvoidBottomOffset');
    expect(mapScreen).not.toContain('testID="confirm-rename-modal"');
    expect(mapScreen).not.toContain('openRenameModal');
    expect(mapScreen).not.toContain('confirmRenameModal');
    // Add still uses pendingPlaceTitle draft only — no dual rename state.
    const addStart = addPlaceCard.indexOf("name: pendingPlaceTitle.trim() || pendingPlace.name");
    expect(addStart).toBeGreaterThan(-1);
  });

  it('retains draft on add failure and clears only on success dismiss', () => {
    expect(addPlaceCard).toContain('// Keep confirm card until success');
    expect(addPlaceCard).toContain('if (ok && token.isCurrent()) dismissConfirmCard()');
    expect(mapScreen).toContain("pendingPlaceSourceRef.current = 'longpress'");
    expect(mapScreen).toContain('cameraAfterSuccessfulAdd');
  });

  it('dismisses only after durable add success; refresh is best-effort', () => {
    expect(mapScreen).toContain('addDestination resolves only after durable local persistence');
    expect(mapScreen).toContain('void refresh().catch(() => undefined)');
    expect(addPlaceCard).toContain('if (ok && token.isCurrent()) dismissConfirmCard()');
    expect(mapScreen).not.toContain('const projected = await refresh()');
  });

  it('uses theme accent for pencil activeColor (not glass.ok)', () => {
    const editStart = mapScreen.indexOf("testID={scopeKey === 'main' ? 'map-edit-itinerary'");
    expect(editStart).toBeGreaterThan(-1);
    // activeColor is set just above the testID in the AmicroButton props.
    const window = mapScreen.slice(Math.max(0, editStart - 350), editStart + 80);
    expect(window).toContain('activeColor={accent}');
    expect(window).not.toContain('activeColor={glass.ok}');
  });
});

describe('rewarded ad finite timeouts (ticket 03 / review-02)', () => {
  it('defines load and show phase timeouts', () => {
    expect(rewardedAds).toContain('REWARDED_AD_LOAD_TIMEOUT_MS = 45_000');
    expect(rewardedAds).toContain('REWARDED_AD_SHOW_TIMEOUT_MS = 120_000');
    expect(rewardedAds).toContain('phaseTimeoutTimer');
  });
});

describe('emoji picker icon-only (ticket 07)', () => {
  it('uses fixed presets, emoji draft only, no per-stop color grid', () => {
    expect(reorderList).toContain('DESTINATION_EMOJI_PRESETS');
    expect(reorderList).toContain('emojiDraft');
    expect(reorderList).toContain('dest-emoji-preview');
    expect(reorderList).toContain('dest-emoji-confirm');
    expect(reorderList).not.toContain('destEmoji.custom');
    expect(reorderList).not.toContain('customEmoji');
    expect(reorderList).not.toContain('colorDraft');
    expect(reorderList).not.toContain('dest-color-grid');
    expect(reorderList).not.toContain('DESTINATION_PALETTE_LIST');
    expect(reorderList).toContain('destEmoji.saveFailed');
    // Badge / preview use day color, not per-stop markerColor.
    expect(reorderList).toContain('getColorForDay');
    expect(reorderList).toContain('dayColor');
  });

  it('uses accent for the selected emoji border and a neutral border otherwise', () => {
    expect(reorderList).toContain('// Ticket 07: every cell uses the same accent border.');
    expect(reorderList).toMatch(/borderColor:\s*selected\s*\?\s*colors\.accent/);
    const gridStart = reorderList.indexOf('testID="dest-emoji-grid"');
    const gridBlock = reorderList.slice(gridStart, gridStart + 900);
    expect(gridBlock).toContain('borderWidth: 2');
    expect(gridBlock).toContain("'rgba(255,255,255,0.12)'");
  });
});

describe('Sheet icon tabs (replaces CoverFlow ticket 08)', () => {
  it('MapScreen uses SheetPaneTabs with four pane keys', () => {
    expect(mapScreen).toContain('SheetPaneTabs');
    expect(mapScreen).toContain("key: 'members'");
    expect(mapScreen).toContain("key: 'route'");
    expect(mapScreen).toContain("key: 'tools'");
    expect(mapScreen).toContain("key: 'store'");
    expect(mapScreen).not.toContain('PaneCoverFlow');
  });

  it('SheetPaneTabs exposes the Android fallback and iOS native selector seam', () => {
    const tabs = read('screens/MapScreen/components/SegmentedSheetPaneTabs.tsx');
    expect(tabs).toContain('testID="sheet-pane-tabs"');
    expect(tabs).toContain('@expo/ui/community/segmented-control');
    expect(tabs).toContain('selectionTick');
    expect(tabs).toContain('SheetPaneKey');
    expect(tabs).toContain('const labels = useMemo(() => options.map((option) => option.label), [options])');
    expect(read('screens/MapScreen/components/SheetPaneTabs.ios.tsx')).toContain('HitherSheetPaneTabs');
  });

  it('BottomSheet keeps vertical ownership for sheet drag', () => {
    expect(bottomSheet).toContain('SHEET_ACTIVE_OFFSET_Y');
    expect(bottomSheet).toContain('activeOffsetY');
  });
});
