import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import SwiftUIGlassSurface from '../components/SwiftUIGlassSurface.ios';
import { D6_SURFACE_SOLID_COLOR } from '../components/mapSheetChrome';
import { updateRuntimePowerState } from '../state/runtimePowerState';

let mockLiquidGlass = true;
jest.mock('react-native', () => ({
  StyleSheet: { absoluteFill: { position: 'absolute' }, create: (styles: unknown) => styles },
  View: 'View',
}));
jest.mock('@expo/ui/swift-ui', () => ({ Host: 'Host', Spacer: 'Spacer', VStack: 'VStack' }));
jest.mock('@expo/ui/swift-ui/modifiers', () => ({
  frame: (value: unknown) => ({ frame: value }),
  glassEffect: (value: unknown) => ({ glassEffect: value }),
}));
jest.mock('../native', () => ({ liquidGlass: { isLiquidGlassAvailable: () => mockLiquidGlass, GlassView: 'GlassView' } }));
jest.mock('../state/foregroundUi', () => ({ useVisibleUi: () => true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = join(__dirname, '..');
const liquidGlass = readFileSync(join(root, 'native/liquidGlass.tsx'), 'utf8');
const glassTokens = readFileSync(join(root, 'glass.ts'), 'utf8');
const mapScreen = readFileSync(join(root, 'screens/MapScreen.tsx'), 'utf8');
const bottomSheet = readFileSync(join(root, 'components/BottomSheet.tsx'), 'utf8');
const recenterIos = readFileSync(join(root, 'components/MapRecenterControl.ios.tsx'), 'utf8');
const swiftUiSurfaceIos = readFileSync(join(root, 'components/SwiftUIGlassSurface.ios.tsx'), 'utf8');
const nativeGlassButtonIos = readFileSync(join(root, 'components/NativeGlassButton.ios.tsx'), 'utf8');
const systemToggle = readFileSync(join(root, 'components/SystemToggle.tsx'), 'utf8');
const app = readFileSync(join(__dirname, '../../App.tsx'), 'utf8');
const appJson = readFileSync(join(__dirname, '../../app.json'), 'utf8');
const infoPlist = readFileSync(join(__dirname, '../../ios/Hither/Info.plist'), 'utf8');

/**
 * Native Liquid Glass is explicitly dark at runtime;
 * the legacy blur fallback remains available for older runtimes.
 */
describe('glass chrome native material contract', () => {
  it('keeps stable fallback glass tokens for older runtimes', () => {
    expect(glassTokens).toMatch(/dark fallback/i);
  });

  it('does not force Expo GlassView color scheme or add an artificial underlay', () => {
    expect(liquidGlass).not.toContain('colorScheme="dark"');
    expect(liquidGlass).not.toContain('underlayForTint');
    expect(liquidGlass).toContain('expoIsLiquidGlassAvailable');
    expect(liquidGlass).not.toMatch(/colorScheme=["']auto["']/);
  });

  it('keeps the legacy fallback blur stable without affecting native glass', () => {
    expect(liquidGlass).toContain('tint="dark"');
    // Must not reintroduce day-theme light blur (washes sheet in light OS).
    expect(liquidGlass).not.toContain("themeName === 'day' ? 'light'");
    expect(liquidGlass).not.toMatch(/blurTint\s*=\s*themeName/);
  });

  it('keeps native config automatic while pinning the runtime scheme dark', () => {
    expect(appJson).toContain('"userInterfaceStyle": "automatic"');
    expect(infoPlist).toMatch(
      /<key>UIUserInterfaceStyle<\/key>\s*<string>Automatic<\/string>/,
    );
    expect(infoPlist).not.toMatch(
      /<key>UIUserInterfaceStyle<\/key>\s*<string>Dark<\/string>/,
    );
    expect(app).toContain("Appearance.setColorScheme('dark')");
    expect(swiftUiSurfaceIos).toContain('colorScheme="dark"');
    expect(nativeGlassButtonIos).toContain('colorScheme="dark"');
    expect(systemToggle).toContain('colorScheme="dark"');
  });

  it('uses full-opacity native SwiftUI surfaces with untouched RN foreground content', () => {
    expect(glassTokens).not.toContain('MAP_SURFACE_OPACITY');
    expect(liquidGlass).not.toContain('surfaceOpacity?: number');
    expect(liquidGlass).not.toMatch(/opacity: surfaceOpacity/);
    expect(bottomSheet).not.toContain('surfaceOpacity={surfaceOpacity}');
    expect(mapScreen).not.toContain('surfaceOpacity={MAP_SURFACE_OPACITY}');
    expect(mapScreen).toContain('<SwiftUIGlassSurface');
    expect(mapScreen).toContain('useSwiftUIGlassSurface');
    expect(recenterIos).toContain('<SwiftUIGlassSurface shape="capsule"');
    expect(swiftUiSurfaceIos).toContain("variant: 'regular'");
    expect(swiftUiSurfaceIos).toContain('interactive: false');
    expect(swiftUiSurfaceIos).not.toContain('opacity:');
    expect(swiftUiSurfaceIos).not.toContain('glass: { variant: \'regular\', interactive: false, tint');
    expect(swiftUiSurfaceIos).toContain('{children}');
  });
});

describe('SwiftUI glass surface under runtime power limits', () => {
  let tree: ReactTestRenderer | undefined;
  const render = async (props: React.ComponentProps<typeof SwiftUIGlassSurface>) => {
    await act(async () => {
      tree = create(React.createElement(SwiftUIGlassSurface, props, React.createElement('View', { testID: 'foreground' })));
    });
    return tree!;
  };
  const solid = (root: ReactTestRenderer) => root.root.findAll(node => (node.type as unknown) === 'View'
    && [node.props.style].flat().some((style: { backgroundColor?: string } | undefined) => style?.backgroundColor === D6_SURFACE_SOLID_COLOR));
  const radiusOf = (root: ReactTestRenderer) => Object.assign({}, ...[solid(root)[0].props.style].flat()).borderRadius;

  beforeEach(() => {
    mockLiquidGlass = true;
    updateRuntimePowerState({ thermalState: 'nominal', lowPowerMode: false });
  });
  afterEach(async () => {
    await act(async () => { tree?.unmount(); });
    tree = undefined;
  });

  it('renders the native glass host at nominal power', async () => {
    const root = await render({ cornerRadius: 18 });
    const host = root.root.findByType('Host' as never);
    expect(host.findByType('VStack' as never).props.modifiers).toContainEqual({
      glassEffect: { glass: { variant: 'regular', interactive: false }, shape: 'roundedRectangle', cornerRadius: 18 },
    });
    expect(solid(root)).toHaveLength(0);
    expect(root.root.findAllByProps({ testID: 'foreground' })).toHaveLength(1);
  });

  it.each([
    { name: 'serious thermal state', power: { thermalState: 'serious', lowPowerMode: false } },
    { name: 'critical thermal state', power: { thermalState: 'critical', lowPowerMode: false } },
    { name: 'Low Power Mode', power: { thermalState: 'nominal', lowPowerMode: true } },
  ])('swaps the glass host for a solid shape under $name and keeps the foreground', async ({ power }) => {
    const root = await render({ cornerRadius: 18 });
    await act(async () => { updateRuntimePowerState(power); });
    expect(root.root.findAllByType('Host' as never)).toHaveLength(0);
    expect(solid(root)).toHaveLength(1);
    expect(radiusOf(root)).toBe(18);
    expect(root.root.findAllByProps({ testID: 'foreground' })).toHaveLength(1);
    await act(async () => { updateRuntimePowerState({ thermalState: 'nominal', lowPowerMode: false }); });
    expect(root.root.findAllByType('Host' as never)).toHaveLength(1);
    expect(solid(root)).toHaveLength(0);
  });

  it.each([
    { name: 'unknown thermal state', power: { thermalState: 'unknown', lowPowerMode: false } },
    { name: 'fair thermal state', power: { thermalState: 'fair', lowPowerMode: false } },
  ])('keeps the glass host under $name', async ({ power }) => {
    const root = await render({ cornerRadius: 18 });
    await act(async () => { updateRuntimePowerState(power); });
    expect(root.root.findAllByType('Host' as never)).toHaveLength(1);
    expect(solid(root)).toHaveLength(0);
  });

  it('keeps capsule and circle surfaces fully rounded when solid', async () => {
    updateRuntimePowerState({ thermalState: 'serious', lowPowerMode: false });
    for (const shape of ['capsule', 'circle'] as const) {
      const root = await render({ shape });
      expect(radiusOf(root)).toBeGreaterThanOrEqual(9999);
      await act(async () => { root.unmount(); });
    }
    tree = undefined;
  });

  it('also replaces the pre-Liquid-Glass fallback material under thermal pressure', async () => {
    mockLiquidGlass = false;
    const root = await render({ cornerRadius: 18 });
    expect(root.root.findAllByType('GlassView' as never)).toHaveLength(1);
    await act(async () => { updateRuntimePowerState({ thermalState: 'serious', lowPowerMode: false }); });
    expect(root.root.findAllByType('GlassView' as never)).toHaveLength(0);
    expect(solid(root)).toHaveLength(1);
  });
});
