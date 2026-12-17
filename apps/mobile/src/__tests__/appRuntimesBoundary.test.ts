jest.mock('../config/paidContent', () => ({ PAID_CONTENT_ENABLED: true }));
import React from 'react';
import { act, create } from 'react-test-renderer';

const mockLogError = jest.fn();
const mockBroken = new Set<string>();
function mockRuntime(name: string) {
  return function MockRuntime() {
    if (mockBroken.has(name)) throw new TypeError(`Cannot read properties of undefined (reading '${name}')`);
    return require('react').createElement('runtime', { name });
  };
}
jest.mock('react-native', () => ({ View: 'View', Pressable: 'Pressable', StyleSheet: { create: (styles: object) => styles } }));
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../utils/activityLog', () => ({ logError: (...args: unknown[]) => mockLogError(...args) }));
jest.mock('../components/PremiumPurchaseRecovery', () => ({ __esModule: true, default: mockRuntime('premium') }));
jest.mock('../components/OtaUpdateToast', () => ({ __esModule: true, default: mockRuntime('ota') }));
jest.mock('../state/SessionNotifications', () => ({ SessionNotifications: mockRuntime('notifications') }));

// eslint-disable-next-line import/first
import AppRuntimes from '../components/AppRuntimes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  ['premium', 'premium_purchase_recovery'], ['notifications', 'session_notifications'], ['ota', 'ota_update_toast'],
])('keeps the root and the other runtimes when the %s runtime throws, drawing no fallback', (broken, source) => {
  mockBroken.clear();
  mockBroken.add(broken);
  mockLogError.mockClear();
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  let renderer!: ReturnType<typeof create>;
  try {
    act(() => { renderer = create(React.createElement('root', null, React.createElement('navigation'), React.createElement(AppRuntimes))); });
    expect(renderer.root.findAllByType('navigation' as never)).toHaveLength(1);
    expect(renderer.root.findAllByType('runtime' as never).map(node => node.props.name).sort())
      .toEqual(['notifications', 'ota', 'premium'].filter(name => name !== broken));
    expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('section-error'))).toHaveLength(0);
    expect(mockLogError).toHaveBeenCalledWith('react_render', expect.any(TypeError), expect.objectContaining({ source }));
  } finally {
    act(() => renderer?.unmount());
    consoleError.mockRestore();
  }
});
