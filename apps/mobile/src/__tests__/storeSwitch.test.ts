import type { TourControlAvailability } from '../featureTour/constants';

const everythingVisible: TourControlAvailability = { navCommandVisible: true, personalArriveVisible: true };

function loadTourSteps(storeEnabled: boolean) {
  jest.resetModules();
  if (storeEnabled) process.env.EXPO_PUBLIC_STORE_ENABLED = 'true';
  else delete process.env.EXPO_PUBLIC_STORE_ENABLED;
  let ids: string[] = [];
  jest.isolateModules(() => {
    const { buildTourSteps } = require('../featureTour/constants') as typeof import('../featureTour/constants');
    ids = buildTourSteps(everythingVisible).map((step) => step.id);
  });
  return ids;
}

describe('store switch', () => {
  afterEach(() => {
    delete process.env.EXPO_PUBLIC_STORE_ENABLED;
  });

  it('drops the store tour step by default', () => {
    expect(loadTourSteps(false)).not.toContain('paneStore');
  });

  it('keeps the store tour step when the store is enabled', () => {
    expect(loadTourSteps(true)).toContain('paneStore');
  });
});
