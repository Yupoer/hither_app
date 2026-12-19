import {
  DEFAULT_LATITUDE_DELTA,
  cameraCenterForScreenOffset,
  cameraScaleRatio,
  latOffsetForVisibleBand,
  visibleBandCenterY,
} from '../components/mapCameraMath';

describe('latOffsetForVisibleBand', () => {
  const H = 800;
  const delta = DEFAULT_LATITUDE_DELTA;

  it('returns 0 when top and bottom pads are equal', () => {
    expect(latOffsetForVisibleBand(delta, 100, 100, H)).toBe(0);
  });

  it('returns 0 when window height is non-positive', () => {
    expect(latOffsetForVisibleBand(delta, 0, 200, 0)).toBe(0);
    expect(latOffsetForVisibleBand(delta, 0, 200, -1)).toBe(0);
  });

  it('returns positive when bottom pad dominates (center shifts up)', () => {
    // bottom 300, top 100 → pin should sit above geometric center
    const offset = latOffsetForVisibleBand(delta, 100, 300, H);
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeCloseTo((delta * 200) / (2 * H));
  });

  it('returns negative when top pad dominates (center shifts down)', () => {
    const offset = latOffsetForVisibleBand(delta, 300, 100, H);
    expect(offset).toBeLessThan(0);
    expect(offset).toBeCloseTo((delta * -200) / (2 * H));
  });

  it('swapping top/bottom flips the sign', () => {
    const a = latOffsetForVisibleBand(delta, 80, 220, H);
    const b = latOffsetForVisibleBand(delta, 220, 80, H);
    expect(a).toBeCloseTo(-b);
  });

  it('stage-1-like pads use both top and bottom (not bottom-only)', () => {
    // carousel ~160 + safe top ~50; peek sheet ~80 + bottom float ~50
    // top pad dominates → slight down shift; still must differ from bottom-only.
    const topPad = 50 + 8 + 160;
    const bottomPad = 78 + 53; // sheetHeaderH + (inset.bottom + 19)
    const offset = latOffsetForVisibleBand(delta, topPad, bottomPad, H);
    const bottomOnly = latOffsetForVisibleBand(delta, 0, bottomPad, H);
    // Default toBeCloseTo precision (2) is too coarse for these small deltas.
    expect(offset).not.toBeCloseTo(bottomOnly, 6);
    expect(offset).toBeCloseTo((delta * (bottomPad - topPad)) / (2 * H), 10);
  });
});

describe('visible band framing', () => {
  it('centers between the search bar bottom and the sheet top', () => {
    expect(visibleBandCenterY({ top: 124, bottom: 480 })).toBe(302);
  });

  it('moves the camera center north of a target that must appear below the screen center', () => {
    const target = { latitude: 25, longitude: 121 };
    const center = cameraCenterForScreenOffset(target, 100, -0.00001);
    expect(center.latitude).toBeCloseTo(25.001, 8);
    expect(center.longitude).toBe(121);
  });

  it('moves the camera center south of a target that must appear above the screen center', () => {
    const center = cameraCenterForScreenOffset({ latitude: 25, longitude: 121 }, -150, -0.00001);
    expect(center.latitude).toBeCloseTo(24.9985, 8);
  });

  it('scales a screen point by altitude on Apple Maps', () => {
    expect(cameraScaleRatio({ altitude: 1600 }, { altitude: 4000, zoom: 13 }, { current: 25, next: 25 }, 'altitude')).toBe(2.5);
    expect(cameraScaleRatio({}, { altitude: 4000, zoom: 13 }, { current: 25, next: 25 }, 'altitude')).toBe(1);
  });

  it('scales a screen point by zoom and latitude on Google Maps', () => {
    expect(cameraScaleRatio({ zoom: 15 }, { altitude: 4000, zoom: 13 }, { current: 25, next: 25 }, 'zoom')).toBeCloseTo(4);
    const poleward = cameraScaleRatio({ zoom: 13 }, { altitude: 4000, zoom: 13 }, { current: 0, next: 60 }, 'zoom');
    expect(poleward).toBeCloseTo(0.5);
  });
});
