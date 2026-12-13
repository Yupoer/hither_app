import {
  ADAPTIVE_CONTROLS_ISLAND_GAP,
  ADAPTIVE_CONTROLS_SLOT,
  ADAPTIVE_LOW_DOCK_HEIGHT,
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
    expect(layout.wide).toBe(false);
    expect(layout.lowHeight).toBe(false);
    expect(layout.leftEdge).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.rightEdge).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.topEdge).toBe(59);
    expect(layout.bottomEdge).toBe(26);
    expect(layout.panelWidth).toBe(393 - MAP_FLOATING_EDGE_INSET * 2);
    expect(layout.dockWidth).toBe(layout.panelWidth);
    expect(layout.dockRight).toBe(MAP_FLOATING_EDGE_INSET);
    expect(layout.controlsBottom).toBe(26 + MAP_ISLAND_HEIGHT + ADAPTIVE_CONTROLS_ISLAND_GAP);
    expect(layout.columnsClearHorizontally).toBe(false);
  });

  it('reverts iPad split-view and narrow Stage Manager windows below 600pt to compact layout', () => {
    const splitIpad = computeAdaptiveLayout({
      width: 597,
      height: 834,
      insets: { top: 24, bottom: 20, left: 0, right: 0 },
    });
    expect(splitIpad.mode).toBe('compact');
    expect(splitIpad.wide).toBe(false);
    expect(splitIpad.panelWidth).toBe(597 - MAP_FLOATING_EDGE_INSET * 2);
  });

  it('uses wide two-zone layout on iPad Air 13-inch landscape with bottom-aligned map controls', () => {
    const layout = computeAdaptiveLayout({
      width: 1366,
      height: 1024,
      insets: { top: 24, bottom: 20, left: 0, right: 0 },
    });

    expect(layout.mode).toBe('wide');
    expect(layout.wide).toBe(true);
    expect(layout.lowHeight).toBe(false);
    expect(layout.leftEdge).toBe(22);
    expect(layout.rightEdge).toBe(22);
    expect(layout.panelWidth).toBe(366);
    expect(layout.dockWidth).toBe(366);
    expect(layout.dockRight).toBe(22 + ADAPTIVE_CONTROLS_SLOT);
    expect(layout.controlsBottom).toBe(layout.bottomEdge);
    expect(layout.columnsClearHorizontally).toBe(true);
    expect(layout.leftPanelBottomClearance).toBe(layout.bottomEdge);
    expect(layout.dialogWidth).toBe(540);
    expect(layout.dialogMaxHeight).toBe(680);
    expect(layout.rollCallWidth).toBe(520);
    expect(layout.mapSafePadding.left).toBeGreaterThan(layout.leftEdge + layout.panelWidth);
  });

  it('uses Duo unfolded geometry and reserves clear center canvas at 951x669', () => {
    const layout = computeAdaptiveLayout({
      width: 951,
      height: 669,
      insets: { top: 20, bottom: 16, left: 0, right: 0 },
    });

    expect(layout.mode).toBe('wide');
    expect(layout.lowHeight).toBe(false);
    expect(layout.leftEdge).toBe(18);
    expect(layout.panelWidth).toBe(334);
    expect(layout.dockWidth).toBe(334);
    expect(layout.columnsClearHorizontally).toBe(true);
    expect(layout.controlsBottom).toBe(layout.bottomEdge);
  });

  it('tightens margins and reserves dock clearance in narrow or low-height Stage Manager windows', () => {
    const narrowStage = computeAdaptiveLayout({
      width: 640,
      height: 440,
      insets: { top: 28, bottom: 0, left: 0, right: 0 },
    });

    expect(narrowStage.mode).toBe('wide');
    expect(narrowStage.lowHeight).toBe(true);
    expect(narrowStage.panelWidth).toBeLessThanOrEqual(334);
    expect(narrowStage.leftEdge + narrowStage.panelWidth + narrowStage.switcherGap + narrowStage.switcherSize)
      .toBeLessThan(640 - narrowStage.rightEdge);
    expect(narrowStage.columnsClearHorizontally).toBe(false);
    expect(narrowStage.leftPanelBottomClearance).toBe(narrowStage.bottomEdge + ADAPTIVE_LOW_DOCK_HEIGHT + 12);
    expect(narrowStage.controlsBottom).toBe(narrowStage.bottomEdge);
  });

  it('prevents left-panel and bottom-right dock collision on mid-width Stage Manager windows (768pt)', () => {
    const midStage = computeAdaptiveLayout({
      width: 768,
      height: 834,
      insets: { top: 32, bottom: 0, left: 0, right: 0 },
    });

    expect(midStage.wide).toBe(true);
    expect(midStage.columnsClearHorizontally).toBe(false);
    expect(midStage.leftPanelBottomClearance).toBe(midStage.bottomEdge + ADAPTIVE_WIDE_DOCK_HEIGHT + 12);
  });
});
