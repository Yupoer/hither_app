import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const mockLogError = jest.fn();
let mockTeamsBroken = true;
jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', Pressable: 'Pressable', Alert: { alert: jest.fn() },
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {} }, useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('../components/WaveLoading', () => 'WaveLoading');
jest.mock('../components/MotionView', () => ({ MotionView: 'MotionView' }));
jest.mock('../components/MotionPressable', () => 'Pressable');
jest.mock('../components/AccountSheet', () => ({ AccountSheetContent: 'AccountContent' }));
jest.mock('../components/HitherText', () => ({ HitherText: 'Text', HitherTextInput: 'TextInput' }));
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../components/NotificationPreferencesCard', () => 'Notifications');
jest.mock('../components/SystemToggle', () => 'Toggle');
jest.mock('../components/PrefSlider', () => 'Slider');
jest.mock('../components/SheetHeaderAction', () => 'HeaderAction');
jest.mock('../components/ScrollEdgeFade', () => ({ EdgeFadeScrollView: 'EdgeFadeScrollView', ScrollEdgeFade: 'ScrollEdgeFade' }));
jest.mock('../api/services/_helpers', () => ({ requireUserId: jest.fn() }));
jest.mock('../api/services/GroupService', () => ({ updateGroupIdentity: jest.fn() }));
jest.mock('../api/services/NotificationService', () => ({ setNotificationPreferences: jest.fn() }));
jest.mock('../state/PreferencesContext', () => ({ usePreferences: () => ({}), useTheme: () => ({ colors: {} }) }));
jest.mock('../state/SessionContext', () => ({
  useSession: () => ({ user: { id: 'actor', name: 'Ada' }, isAnonymous: false, deleteAccount: jest.fn() }),
}));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('../utils/confirm', () => ({ confirmAction: jest.fn() }));
jest.mock('../utils/deleteAccount', () => ({ confirmDeleteAccount: jest.fn() }));
jest.mock('../utils/activityLog', () => ({ logError: (...args: unknown[]) => mockLogError(...args) }));
jest.mock('../screens/MapScreen/components/SettingsChildSheet', () => ({ __esModule: true,
  default: ({ children, onClose, onBack }: { children: React.ReactNode; onClose: () => void; onBack?: () => void }) =>
    require('react').createElement('settings-sheet', { onClose, onBack }, children) }));
jest.mock('../screens/MapScreen/components/SettingsPageStack', () => ({
  SettingsPageStack: ({ pages }: { pages: { key: string; content: React.ReactNode }[] }) =>
    require('react').createElement('page-stack', null, pages.map(page =>
      require('react').createElement('page', { key: page.key, page: page.key }, page.content))),
}));
jest.mock('../screens/MapScreen/components/IdentityPicker', () => ({ AvatarColors: 'AvatarColors', EmojiCarousel: 'EmojiCarousel' }));
jest.mock('../screens/MapScreen/components/ProfileEditor', () => ({ ProfileEditor: 'ProfileEditor' }));
jest.mock('../screens/MapScreen/components/HomeTeamsPage', () => ({ __esModule: true, HomeTeamCard: 'TeamCard',
  default: function HomeTeamsPage() {
    if (mockTeamsBroken) throw new TypeError("Cannot read properties of undefined (reading 'group')");
    return require('react').createElement('teams-page');
  } }));
jest.mock('../screens/MapScreen/components/useIdentityEditor', () => ({ useIdentityEditor: () => ({}) }));
jest.mock('../screens/MapScreen/components/D6HomeChrome', () => ({ D6Surface: 'Surface', useD6Numbers: () => undefined }));
jest.mock('../screens/MapScreen/components/MarqueeSpeedSlider', () => 'MarqueeSlider');
jest.mock('../screens/MapScreen/components/useSettingsUpdate', () => ({ useSettingsUpdate: () => ({}) }));

// eslint-disable-next-line import/first
import HomeSettings from '../screens/MapScreen/components/HomeSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('contains a throwing settings page so the sheet keeps its close control and Retry restores the page', () => {
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const onClose = jest.fn();
  const noop = jest.fn();
  let renderer!: ReactTestRenderer;
  try {
    act(() => {
      renderer = create(React.createElement(HomeSettings, {
        visible: true, initialPage: 'teams', onClose, renderStore: () => null, styles: {}, group: null,
        onArchiveAllForTest: noop, onOpenFeedback: noop, onConfirmResetPrefs: noop, onConfirmLeave: noop,
        onConfirmSignOut: noop, onOpenPaywall: noop, onAccountDeleted: noop,
      } as unknown as React.ComponentProps<typeof HomeSettings>));
    });
    const sheet = renderer.root.findByType('settings-sheet' as never);
    expect(renderer.root.findAll(node => node.props.testID === 'section-error-settings_teams')).toHaveLength(1);
    expect(mockLogError).toHaveBeenCalledWith('react_render', expect.any(TypeError), expect.objectContaining({ source: 'settings_teams' }));
    mockTeamsBroken = false;
    act(() => renderer.root.findAll(node => node.props.testID === 'section-error-retry-settings_teams')[0].props.onPress());
    expect(renderer.root.findAllByType('teams-page' as never)).toHaveLength(1);
    sheet.props.onClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    act(() => renderer?.unmount());
    consoleError.mockRestore();
  }
});
