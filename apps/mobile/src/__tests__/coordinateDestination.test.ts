import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseCoordinatePair,
  validateCoordinateDestination,
} from '../utils/coordinateDestination';

describe('parseCoordinatePair', () => {
  it('accepts Google Maps comma-separated coordinates', () => {
    expect(parseCoordinatePair('25.068330191151723, 121.59711154017673')).toEqual({
      latitude: 25.068330191151723,
      longitude: 121.59711154017673,
    });
  });

  it('rejects out-of-range pairs', () => {
    expect(parseCoordinatePair('91, 121')).toBeNull();
  });
});

describe('validateCoordinateDestination', () => {
  it.each([
    ['91', '121', false],
    ['25.0339', '181', false],
    ['25.0339', '121.5645', true],
    ['-90', '-180', true],
    ['90', '180', true],
    ['-90.1', '0', false],
    ['0', '180.1', false],
    ['abc', '121', false],
  ])('validates latitude %s and longitude %s → valid=%s', (lat, lng, valid) => {
    const result = validateCoordinateDestination('集合點', lat, lng);
    expect(result.ok).toBe(valid);
    if (!valid) {
      expect(result).toEqual({ ok: false, error: 'invalid_coords' });
    } else if (result.ok) {
      expect(result.input.coordinates.latitude).toBe(Number.parseFloat(lat));
      expect(result.input.coordinates.longitude).toBe(Number.parseFloat(lng));
      expect(result.input.title).toBe('集合點');
    }
  });

  it('rejects empty title even with valid coordinates', () => {
    expect(validateCoordinateDestination('   ', '25', '121')).toEqual({
      ok: false,
      error: 'empty_title',
    });
  });

  it('trims title on success', () => {
    const result = validateCoordinateDestination('  台北 101  ', '25.0339', '121.5645');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.title).toBe('台北 101');
  });

  it('accepts a pasted pair in the latitude field', () => {
    expect(
      validateCoordinateDestination(
        '集合點',
        '25.068330191151723, 121.59711154017673',
        '',
      ),
    ).toMatchObject({
      ok: true,
      input: {
        coordinates: {
          latitude: 25.068330191151723,
          longitude: 121.59711154017673,
        },
      },
    });
  });
});

describe('CoordinateDestinationSheet wiring contract', () => {
  const sheet = readFileSync(
    join(__dirname, '../components/CoordinateDestinationSheet.tsx'),
    'utf8',
  );
  const groupMap = readFileSync(join(__dirname, '../components/GroupMap.tsx'), 'utf8');
  const mapScreen = readFileSync(join(__dirname, '../screens/MapScreen.tsx'), 'utf8');
  const addPlaceCard = readFileSync(join(__dirname, '../screens/MapScreen/components/AddPlaceConfirmCard.tsx'), 'utf8');
  const kml = readFileSync(join(__dirname, '../components/KmlImportSheet.tsx'), 'utf8');

  it('disables submit while submitting and shows invalid-coords copy key', () => {
    expect(sheet).toContain('disabled={submitting}');
    expect(sheet).toContain("t('coord.invalidCoords')");
    expect(sheet).toContain('validateCoordinateDestination');
  });

  it('routes native long-press into map pin staging and keeps manual coordinates available', () => {
    expect(groupMap).toContain('onLongPressCoordinate');
    expect(mapScreen).toContain('handleLongPressCoordinate');
    // Long-press stages pendingPlace (confirm card), not the lat/lng sheet.
    expect(mapScreen).toContain("t('map.droppedPin')");
    expect(mapScreen).toContain('setPendingPlace(place)');
    expect(mapScreen).toContain('setPendingPlaceTitle(defaultName)');
    expect(mapScreen).toContain('addDestination(');
    // Manual lat/lng entry remains available from search.
    expect(mapScreen).toContain('CoordinateDestinationSheet');
    expect(mapScreen).toContain('handleCoordinateDestination');
    expect(mapScreen).toContain('onLongPressCoordinate={d6Enabled ? onHomeMapLongPress : handleLongPressCoordinate}');
    expect(mapScreen).toMatch(/homeMapActions\.current = \{[^}]*\bstageHomeDrop,/);
    expect(mapScreen).toContain('const onHomeMapLongPress = useCallback((coords: Coordinates) => homeMapActions.current.stageHomeDrop(coords), []);');
    const d6DropStart = mapScreen.indexOf('const stageHomeDrop');
    const d6DropEnd = mapScreen.indexOf('const stageHomePlace', d6DropStart);
    expect(d6DropStart).toBeGreaterThanOrEqual(0);
    expect(d6DropEnd).toBeGreaterThan(d6DropStart);
    expect(mapScreen.slice(d6DropStart, d6DropEnd)).toContain('handleLongPressCoordinate(coords)');
    const longPressStart = mapScreen.indexOf('const handleLongPressCoordinate = useCallback');
    const longPressEnd = mapScreen.indexOf('const handleCoordinateDestination', longPressStart);
    expect(longPressStart).toBeGreaterThanOrEqual(0);
    expect(longPressEnd).toBeGreaterThan(longPressStart);
    const longPressBlock = mapScreen.slice(longPressStart, longPressEnd);
    expect(longPressBlock).toContain('setPendingPlace(place)');
    expect(longPressBlock).toContain('cameraOnLongPress');
    expect(longPressBlock).not.toContain('notifyLeaderPlace');
    expect(mapScreen).toContain('notifyLeaderPlace');
    expect(addPlaceCard).toContain('handlePickDestination(place, placement)');
    expect(mapScreen).toContain('mediumTap()');
    expect(mapScreen).toContain('cameraAfterSuccessfulAdd');
    expect(groupMap).toContain('moveOnMarkerPress={false}');
    // Transit-oriented defaults live on native/maps boundary (not UI Platform branch).
    expect(groupMap).toContain('platformizedMapViewProps');
  });

  it('keeps KML picker copyToCacheDirectory and native-boundary load pipeline', () => {
    expect(kml).toContain('copyToCacheDirectory: true');
    expect(kml).toContain('loadKmlKmzFromAsset');
    // File I/O lives in native/kmlIo — not Platform/FileSystem in the sheet.
    expect(kml).toContain('kmlIo.createDefaultKmlLoadIo');
    expect(kml).not.toContain('expo-file-system');
    expect(kml).not.toContain('Platform');
    const kmlIo = readFileSync(join(__dirname, '../native/kmlIo.ts'), 'utf8');
    expect(kmlIo).toContain('materializeToCache');
    expect(kmlIo).toContain('expo-file-system');
  });
});
