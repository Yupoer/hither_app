import {
  ADAPTIVE_COMPACT_MAX_WIDTH,
  ADAPTIVE_CONTROLS_HEIGHT,
  ADAPTIVE_CONTROLS_ISLAND_GAP,
  ADAPTIVE_CONTROLS_SLOT,
  ADAPTIVE_CONTROLS_WIDTH,
  ADAPTIVE_LOW_BUTTON_SIZE,
  ADAPTIVE_LOW_BUTTONS_GAP,
  ADAPTIVE_LOW_DOCK_HEIGHT,
  ADAPTIVE_WIDE_BUTTON_INNER_GAP,
  ADAPTIVE_WIDE_BUTTON_SIZE,
  ADAPTIVE_WIDE_BUTTONS_GAP,
  ADAPTIVE_WIDE_DOCK_HEIGHT,
  computeAdaptiveLayout,
} from '../utils/adaptiveLayout';
import { MAP_FLOATING_EDGE_INSET, MAP_ISLAND_HEIGHT } from '../components/mapSheetChrome';

describe('adaptiveLayout', () => {
  it('preserves standard iPhone portrait geometry on compact widths', () => {
    const layout = computeAdaptiveLayout({
      width: 393,
      height: 852,
      insets: { top: 62, bottom: 34, left: 0, right: 0 },
    });

    expect(layout.mode).toBe('compact');
    expect(layout.tier).toBe('compact');
    expect(layout.wide).toBe(false);
    expect(layout.alwaysExpandedItinerary).toBe(false);
    expect(layout.draggableWideItinerary).toBe(false);
    expect(layout.leftEdge).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.rightEdge).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.topEdge).toBe(59);
    expect(layout.bottomEdge).toBe(26);
    expect(layout.panelWidth).toBe(393 - MAP_FLOATING_EDGE_INSET * 2);
    expect(layout.dockWidth).toBe(layout.panelWidth);
    expect(layout.compactSideInset).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.dockRight).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.controlsBottom).toBe(26 + MAP_ISLAND_HEIGHT + ADAPTIVE_CONTROLS_ISLAND_GAP);
    expect(layout.columnsClearHorizontally).toBe(false);
  });

  it('adapts wide-and-short windows (420 <= height < 560) to low-height duo wide mode without horizontal stretching', () => {
    for (const viewport of [
      { width: 860, height: 480, insets: { top: 24, bottom: 0, left: 0, right: 0 } },
      { width: 1024, height: 460, insets: { top: 24, bottom: 16, left: 0, right: 0 } },
    ]) {
      const layout = computeAdaptiveLayout(viewport);
      expect(layout.mode).toBe('wide');
      expect(layout.wide).toBe(true);
      expect(layout.lowHeight).toBe(true);
      expect(layout.tier).toBe('duo');
      expect(layout.alwaysExpandedItinerary).toBe(false);
      expect(layout.draggableWideItinerary).toBe(true);
      expect(layout.panelWidth).toBeGreaterThanOrEqual(320);
      expect(layout.panelWidth).toBeLessThanOrEqual(334);
      expect(layout.dockWidth).toBeLessThanOrEqual(420);
      expect(layout.topEdge).toBe(Math.max(14, viewport.insets.top + 8));
      expect(layout.bottomEdge).toBe(Math.max(14, viewport.insets.bottom + 4));
      expect(layout.widePaneButtonSize).toBe(ADAPTIVE_LOW_BUTTON_SIZE);
      expect(layout.widePaneButtonGap).toBe(ADAPTIVE_LOW_BUTTONS_GAP);
      expect(layout.widePaneButtonsBottom).toBe(
        layout.controlsBottom + ADAPTIVE_CONTROLS_HEIGHT + ADAPTIVE_LOW_BUTTONS_GAP,
      );
    }

    const narrowLowHeight = computeAdaptiveLayout({
      width: 720,
      height: 460,
      insets: { top: 24, bottom: 0, left: 0, right: 0 },
    });
    expect(narrowLowHeight.wide).toBe(true);
    expect(narrowLowHeight.lowHeight).toBe(true);
    expect(narrowLowHeight.columnsClearHorizontally).toBe(false);
    expect(narrowLowHeight.leftPanelBottomClearance).toBe(
      narrowLowHeight.bottomEdge + ADAPTIVE_LOW_DOCK_HEIGHT + 12,
    );
  });

  it('falls back to centered max-466pt compact layout whenever width < 600 or height < 420', () => {
    const narrowWidth = computeAdaptiveLayout({
      width: 597,
      height: 834,
      insets: { top: 24, bottom: 20, left: 0, right: 0 },
    });
    expect(narrowWidth.mode).toBe('compact');
    expect(narrowWidth.tier).toBe('compact');
    expect(narrowWidth.wide).toBe(false);
    expect(narrowWidth.panelWidth).toBe(ADAPTIVE_COMPACT_MAX_WIDTH);
    expect(narrowWidth.dockWidth).toBe(ADAPTIVE_COMPACT_MAX_WIDTH);
    expect(narrowWidth.compactSideInset).toBe(Math.round((597 - ADAPTIVE_COMPACT_MAX_WIDTH) / 2));
    expect(narrowWidth.dockRight).toBe(narrowWidth.compactSideInset);

    const ultraFlat = computeAdaptiveLayout({
      width: 840,
      height: 380,
      insets: { top: 24, bottom: 0, left: 0, right: 0 },
    });
    expect(ultraFlat.mode).toBe('compact');
    expect(ultraFlat.tier).toBe('compact');
    expect(ultraFlat.wide).toBe(false);
    expect(ultraFlat.lowHeight).toBe(true);
    expect(ultraFlat.panelWidth).toBe(ADAPTIVE_COMPACT_MAX_WIDTH);
    expect(ultraFlat.dockWidth).toBe(ADAPTIVE_COMPACT_MAX_WIDTH);
    expect(ultraFlat.compactSideInset).toBe(Math.round((840 - ADAPTIVE_COMPACT_MAX_WIDTH) / 2));
    expect(ultraFlat.dockRight).toBe(ultraFlat.compactSideInset);
  });

  it('uses ipad tier with always-expanded left itinerary and split settings width on iPad landscape', () => {
    const layout = computeAdaptiveLayout({
      width: 1366,
      height: 1024,
      insets: { top: 24, bottom: 20, left: 0, right: 0 },
    });

    expect(layout.mode).toBe('wide');
    expect(layout.tier).toBe('ipad');
    expect(layout.wide).toBe(true);
    expect(layout.alwaysExpandedItinerary).toBe(true);
    expect(layout.draggableWideItinerary).toBe(false);
    expect(layout.leftEdge).toBe(22);
    expect(layout.rightEdge).toBe(22);
    expect(layout.panelWidth).toBe(366);
    expect(layout.dockWidth).toBe(366);
    expect(layout.dockRight).toBe(22 + ADAPTIVE_CONTROLS_SLOT);
    expect(layout.controlsBottom).toBe(layout.bottomEdge);
    expect(layout.widePaneButtonsBottom).toBe(layout.controlsBottom + ADAPTIVE_CONTROLS_HEIGHT + ADAPTIVE_WIDE_BUTTONS_GAP);
    expect(layout.widePaneButtonSize).toBe(ADAPTIVE_WIDE_BUTTON_SIZE);
    expect(layout.widePaneButtonGap).toBe(ADAPTIVE_WIDE_BUTTON_INNER_GAP);
    expect(ADAPTIVE_WIDE_BUTTON_SIZE).toBe(ADAPTIVE_CONTROLS_WIDTH);
    expect(ADAPTIVE_WIDE_BUTTON_INNER_GAP).toBe(10);
    expect(layout.columnsClearHorizontally).toBe(true);
    expect(layout.leftPanelBottomClearance).toBe(layout.bottomEdge);
    expect(layout.settingsDialogWidth).toBe(740);
    expect(layout.rollCallWidth).toBe(420);
    expect(layout.mapSafePadding.left).toBeGreaterThan(layout.leftEdge + layout.panelWidth);
  });

  it('uses duo tier with draggable left itinerary and narrower roll call width on Duo unfolded (951x669)', () => {
    const layout = computeAdaptiveLayout({
      width: 951,
      height: 669,
      insets: { top: 20, bottom: 16, left: 0, right: 0 },
    });

    expect(layout.mode).toBe('wide');
    expect(layout.tier).toBe('duo');
    expect(layout.alwaysExpandedItinerary).toBe(false);
    expect(layout.draggableWideItinerary).toBe(true);
    expect(layout.leftEdge).toBe(18);
    expect(layout.panelWidth).toBe(334);
    expect(layout.dockWidth).toBe(334);
    expect(layout.settingsDialogWidth).toBe(680);
    expect(layout.rollCallWidth).toBe(390);
    expect(layout.columnsClearHorizontally).toBe(true);
    expect(layout.controlsBottom).toBe(layout.bottomEdge);
    expect(layout.widePaneButtonsBottom).toBe(layout.controlsBottom + 96 + 12);
  });

  it('prevents left-panel and bottom-right dock collision on mid-width Stage Manager windows (768x680)', () => {
    const midStage = computeAdaptiveLayout({
      width: 768,
      height: 680,
      insets: { top: 32, bottom: 0, left: 0, right: 0 },
    });

    expect(midStage.wide).toBe(true);
    expect(midStage.tier).toBe('duo');
    expect(midStage.columnsClearHorizontally).toBe(false);
    expect(midStage.leftPanelBottomClearance).toBe(midStage.bottomEdge + ADAPTIVE_WIDE_DOCK_HEIGHT + 12);
    expect(midStage.widePaneButtonsBottom).toBe(midStage.controlsBottom + ADAPTIVE_CONTROLS_HEIGHT + ADAPTIVE_WIDE_BUTTONS_GAP);

    const narrowWide = computeAdaptiveLayout({
      width: 620,
      height: 680,
      insets: { top: 24, bottom: 0, left: 0, right: 0 },
    });
    expect(narrowWide.wide).toBe(true);
    expect(narrowWide.panelWidth).toBeLessThanOrEqual(
      narrowWide.windowWidth - narrowWide.leftEdge - narrowWide.rightEdge - ADAPTIVE_CONTROLS_SLOT,
    );
  });
});
