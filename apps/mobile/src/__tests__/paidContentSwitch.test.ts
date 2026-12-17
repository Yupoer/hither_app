import React from 'react';
import { act, create } from 'react-test-renderer';

jest.mock('react-native', () => ({ View: 'View', Pressable: 'Pressable', StyleSheet: { create: (styles: object) => styles } }));
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../utils/activityLog', () => ({ logError: jest.fn() }));
jest.mock('../components/PremiumPurchaseRecovery', () => ({
  __esModule: true,
  default: () => require('react').createElement('runtime', { name: 'premium' }),
}));
jest.mock('../components/OtaUpdateToast', () => ({
  __esModule: true,
  default: () => require('react').createElement('runtime', { name: 'ota' }),
}));
jest.mock('../state/SessionNotifications', () => ({
  SessionNotifications: () => require('react').createElement('runtime', { name: 'notifications' }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('paid content switch', () => {
  const original = process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED;
    else process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED = original;
    jest.resetModules();
  });

  function runtimeNames(): string[] {
    const AppRuntimes = require('../components/AppRuntimes').default;
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(AppRuntimes)); });
    const names = renderer.root.findAllByType('runtime' as never).map(node => node.props.name).sort();
    act(() => renderer.unmount());
    return names;
  }

  it('is off by default and skips StoreKit purchase recovery', () => {
    delete process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED;
    jest.isolateModules(() => {
      expect(require('../config/paidContent').PAID_CONTENT_ENABLED).toBe(false);
      expect(runtimeNames()).toEqual(['notifications', 'ota']);
    });
  });

  it('mounts purchase recovery again when enabled', () => {
    process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED = 'true';
    jest.isolateModules(() => {
      expect(require('../config/paidContent').PAID_CONTENT_ENABLED).toBe(true);
      expect(runtimeNames()).toEqual(['notifications', 'ota', 'premium']);
    });
  });
});
