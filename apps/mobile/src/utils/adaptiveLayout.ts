import {
  MAP_FLOATING_EDGE_INSET,
  MAP_ISLAND_HEIGHT,
} from '../components/mapSheetChrome';

export type AdaptiveLayoutMode = 'compact' | 'wide';
export type AdaptiveWideTier = 'compact' | 'duo' | 'ipad';

export interface AdaptiveInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface AdaptiveLayout {
  readonly mode: AdaptiveLayoutMode;
  readonly tier: AdaptiveWideTier;
  readonly wide: boolean;
  readonly lowHeight: boolean;
  /** True on iPad wide layouts where the left itinerary stays expanded full-height whenever a stop exists. */
  readonly alwaysExpandedItinerary: boolean;
  /** True on Duo unfolded wide layouts where the left itinerary uses a vertical draggable sheet. */
  readonly draggableWideItinerary: boolean;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly leftEdge: number;
  readonly rightEdge: number;
  readonly topEdge: number;
  readonly bottomEdge: number;
  readonly panelWidth: number;
  readonly dockWidth: number;
  readonly dockRight: number;
  readonly controlsSlotWidth: number;
  readonly columnsClearHorizontally: boolean;
  readonly leftPanelBottomClearance: number;
  readonly leftPanelMaxHeight: number;
  readonly controlsBottom: number;
  readonly widePaneButtonsBottom: number;
  readonly widePaneButtonSize: number;
  readonly widePaneButtonGap: number;
  readonly compactSideInset: number;
  readonly dialogWidth: number;
  readonly dialogMaxHeight: number;
  readonly settingsDialogWidth: number;
  readonly settingsDialogHeight: number;
  readonly rollCallWidth: number;
  readonly mapSafePadding: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
}

export const ADAPTIVE_WIDE_MIN_WIDTH = 600;
export const ADAPTIVE_WIDE_MIN_HEIGHT = 560;
export const ADAPTIVE_WIDE_LOW_HEIGHT_MIN = 420;
export const ADAPTIVE_LOW_HEIGHT_MAX = 560;
export const ADAPTIVE_LARGE_WIDE_MIN_WIDTH = 1024;
export const ADAPTIVE_STAGE_MIN_WIDTH = 466;
export const ADAPTIVE_STAGE_MIN_HEIGHT = 678;
export const ADAPTIVE_COMPACT_MAX_WIDTH = 466;
export const ADAPTIVE_CONTROLS_WIDTH = 50;
export const ADAPTIVE_CONTROLS_HEIGHT = 96;
export const ADAPTIVE_CONTROLS_GAP = 12;
export const ADAPTIVE_CONTROLS_SLOT = ADAPTIVE_CONTROLS_WIDTH + ADAPTIVE_CONTROLS_GAP;
export const ADAPTIVE_WIDE_BUTTONS_GAP = 12;
export const ADAPTIVE_LOW_BUTTONS_GAP = 8;
export const ADAPTIVE_WIDE_BUTTON_SIZE = 50;
export const ADAPTIVE_LOW_BUTTON_SIZE = 44;
export const ADAPTIVE_WIDE_BUTTON_INNER_GAP = 10;
export const ADAPTIVE_WIDE_DOCK_HEIGHT = 76;
export const ADAPTIVE_LOW_DOCK_HEIGHT = 64;
export const ADAPTIVE_CONTROLS_ISLAND_GAP = 16;

export const MODAL_SUPPORTED_ORIENTATIONS = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
] as const;

const ZERO_INSETS: AdaptiveInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const MIN_COMPACT_PANEL_WIDTH = 240;
const WIDE_COLUMN_CLEARANCE_GAP = 16;
const WIDE_PANEL_COMPACT_SHARE = 0.56;
const WIDE_PANEL_USABLE_THRESHOLD = 720;
const WIDE_PANEL_STANDARD_WIDTH = 334;
const WIDE_PANEL_LARGE_WIDTH = 366;
const LEFT_PANEL_DOCK_GAP = 12;

export function computeAdaptiveLayout({
  width,
  height,
  insets = ZERO_INSETS,
  dockClosedHeight,
}: {
  width: number;
  height: number;
  insets?: Partial<AdaptiveInsets>;
  dockClosedHeight?: number;
}): AdaptiveLayout {
  const safeTop = Math.max(0, insets.top ?? 0);
  const safeRight = Math.max(0, insets.right ?? 0);
  const safeBottom = Math.max(0, insets.bottom ?? 0);
  const safeLeft = Math.max(0, insets.left ?? 0);

  const lowHeight = height < ADAPTIVE_WIDE_MIN_HEIGHT;
  const wide = width >= ADAPTIVE_WIDE_MIN_WIDTH && height >= ADAPTIVE_WIDE_LOW_HEIGHT_MIN;
  const mode: AdaptiveLayoutMode = wide ? 'wide' : 'compact';
  const tier: AdaptiveWideTier = !wide
    ? 'compact'
    : !lowHeight && width >= ADAPTIVE_LARGE_WIDE_MIN_WIDTH
      ? 'ipad'
      : 'duo';

  if (!wide) {
    const leftEdge = MAP_FLOATING_EDGE_INSET + safeLeft;
    const rightEdge = MAP_FLOATING_EDGE_INSET + safeRight;
    const topEdge = Math.max(56, safeTop - 3);
    const bottomEdge = Math.max(24, safeBottom - 8);
    const closedDock = dockClosedHeight ?? MAP_ISLAND_HEIGHT;
    const availableWidth = width - leftEdge - rightEdge;
    const panelWidth = Math.max(
      MIN_COMPACT_PANEL_WIDTH,
      Math.min(ADAPTIVE_COMPACT_MAX_WIDTH, availableWidth),
    );
    const compactSideInset = availableWidth > ADAPTIVE_COMPACT_MAX_WIDTH
      ? Math.max(leftEdge, rightEdge, Math.round((width - panelWidth) / 2))
      : leftEdge;
    const leftPanelBottomClearance = bottomEdge + closedDock + MAP_FLOATING_EDGE_INSET;
    const compactDialogWidth = Math.max(
      MIN_COMPACT_PANEL_WIDTH,
      Math.min(ADAPTIVE_COMPACT_MAX_WIDTH, width - MAP_FLOATING_EDGE_INSET * 2),
    );
    const compactDialogHeight = Math.max(240, height - topEdge - bottomEdge);
    const controlsBottom = bottomEdge + closedDock + ADAPTIVE_CONTROLS_ISLAND_GAP;
    return {
      mode,
      tier,
      wide,
      lowHeight,
      alwaysExpandedItinerary: false,
      draggableWideItinerary: false,
      windowWidth: width,
      windowHeight: height,
      leftEdge,
      rightEdge,
      topEdge,
      bottomEdge,
      panelWidth,
      dockWidth: panelWidth,
      dockRight: compactSideInset,
      controlsSlotWidth: ADAPTIVE_CONTROLS_SLOT,
      columnsClearHorizontally: false,
      leftPanelBottomClearance,
      leftPanelMaxHeight: Math.max(120, height - topEdge - leftPanelBottomClearance),
      controlsBottom,
      widePaneButtonsBottom: controlsBottom + ADAPTIVE_CONTROLS_HEIGHT + ADAPTIVE_WIDE_BUTTONS_GAP,
      widePaneButtonSize: ADAPTIVE_WIDE_BUTTON_SIZE,
      widePaneButtonGap: ADAPTIVE_WIDE_BUTTON_INNER_GAP,
      compactSideInset,
      dialogWidth: compactDialogWidth,
      dialogMaxHeight: compactDialogHeight,
      settingsDialogWidth: compactDialogWidth,
      settingsDialogHeight: compactDialogHeight,
      rollCallWidth: Math.min(380, Math.max(MIN_COMPACT_PANEL_WIDTH, width - 40)),
      mapSafePadding: {
        left: 60,
        right: 60,
        top: Math.max(120, topEdge + 96),
        bottom: Math.max(220, bottomEdge + closedDock + 36),
      },
    };
  }

  const largeWide = tier === 'ipad';
  const gutter = largeWide ? 22 : 18;
  const leftEdge = Math.max(gutter, safeLeft + MAP_FLOATING_EDGE_INSET);
  const rightEdge = Math.max(gutter, safeRight + MAP_FLOATING_EDGE_INSET);
  const topEdge = lowHeight
    ? Math.max(14, safeTop + 8)
    : Math.max(largeWide ? 24 : 20, safeTop + 12);
  const bottomEdge = lowHeight
    ? Math.max(14, safeBottom + 4)
    : Math.max(22, safeBottom + 6);
  const closedDock = dockClosedHeight ?? (lowHeight ? ADAPTIVE_LOW_DOCK_HEIGHT : ADAPTIVE_WIDE_DOCK_HEIGHT);
  const widePaneButtonSize = lowHeight ? ADAPTIVE_LOW_BUTTON_SIZE : ADAPTIVE_WIDE_BUTTON_SIZE;
  const widePaneButtonGap = lowHeight ? ADAPTIVE_LOW_BUTTONS_GAP : ADAPTIVE_WIDE_BUTTON_INNER_GAP;
  const widePaneButtonsGap = lowHeight ? ADAPTIVE_LOW_BUTTONS_GAP : ADAPTIVE_WIDE_BUTTONS_GAP;

  const usableWidth = Math.max(300, width - leftEdge - rightEdge);
  const preferredWidth = largeWide ? WIDE_PANEL_LARGE_WIDTH : WIDE_PANEL_STANDARD_WIDTH;
  const maxPanelWidth = Math.floor(usableWidth - ADAPTIVE_CONTROLS_SLOT);
  const stageManagerCap = usableWidth < WIDE_PANEL_USABLE_THRESHOLD
    ? Math.floor(usableWidth * WIDE_PANEL_COMPACT_SHARE)
    : preferredWidth;
  const panelWidth = Math.max(
    MIN_COMPACT_PANEL_WIDTH,
    Math.min(preferredWidth, maxPanelWidth, stageManagerCap),
  );
  const dockWidth = Math.max(
    MIN_COMPACT_PANEL_WIDTH,
    Math.min(panelWidth, usableWidth - ADAPTIVE_CONTROLS_SLOT),
  );
  const dockRight = rightEdge + ADAPTIVE_CONTROLS_SLOT;

  const leftColEnd = leftEdge + panelWidth;
  const rightDockStart = width - dockRight - dockWidth;
  const columnsClearHorizontally = leftColEnd + WIDE_COLUMN_CLEARANCE_GAP <= rightDockStart;
  const leftPanelBottomClearance = columnsClearHorizontally
    ? bottomEdge
    : bottomEdge + closedDock + LEFT_PANEL_DOCK_GAP;

  const dialogHorizontalMargin = Math.max(64, leftEdge + rightEdge + 32);
  const dialogWidth = Math.min(520, Math.max(360, width - dialogHorizontalMargin));
  const dialogMaxHeight = Math.min(680, Math.max(320, height - topEdge - bottomEdge - 24));
  const settingsDialogWidth = Math.min(
    largeWide ? 740 : 680,
    Math.max(540, width - Math.max(56, leftEdge + rightEdge + 24)),
  );
  const settingsDialogHeight = Math.min(
    600,
    Math.max(320, height - topEdge - bottomEdge - 36),
  );
  const rollCallWidth = largeWide
    ? Math.min(420, Math.max(340, width - dialogHorizontalMargin))
    : Math.min(390, Math.max(330, width - dialogHorizontalMargin));

  return {
    mode,
    tier,
    wide,
    lowHeight,
    alwaysExpandedItinerary: largeWide,
    draggableWideItinerary: !largeWide,
    windowWidth: width,
    windowHeight: height,
    leftEdge,
    rightEdge,
    topEdge,
    bottomEdge,
    panelWidth,
    dockWidth,
    dockRight,
    controlsSlotWidth: ADAPTIVE_CONTROLS_SLOT,
    columnsClearHorizontally,
    leftPanelBottomClearance,
    leftPanelMaxHeight: Math.max(120, height - topEdge - leftPanelBottomClearance),
    controlsBottom: bottomEdge,
    widePaneButtonsBottom: bottomEdge + ADAPTIVE_CONTROLS_HEIGHT + widePaneButtonsGap,
    widePaneButtonSize,
    widePaneButtonGap,
    compactSideInset: leftEdge,
    dialogWidth,
    dialogMaxHeight,
    settingsDialogWidth,
    settingsDialogHeight,
    rollCallWidth,
    mapSafePadding: {
      left: leftEdge + panelWidth + 32,
      right: rightEdge + ADAPTIVE_CONTROLS_SLOT + 24,
      top: topEdge + 24,
      bottom: bottomEdge + Math.max(closedDock, 96) + 24,
    },
  };
}
