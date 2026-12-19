jest.mock('../config/paidContent', () => ({ PAID_CONTENT_ENABLED: true, STORE_ENABLED: true }));
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockWindow = { width: 1024, height: 768 };

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  ScrollView: 'ScrollView',
  Pressable: 'Pressable',
  Alert: { alert: jest.fn() },
  StyleSheet: {
    create: (styles: object) => styles,
    absoluteFill: {},
    hairlineWidth: 1,
    flatten: (style: unknown) => Object.assign({}, ...(Array.isArray(style) ? style : [style])),
  },
  useWindowDimensions: () => mockWindow,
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
jest.mock('../state/PreferencesContext', () => ({
  usePreferences: () => ({
    themeName: 'night',
    setThemeName: jest.fn(),
    textScale: 1,
    setTextScale: jest.fn(),
    followSystemTextSize: false,
    setFollowSystemTextSize: jest.fn(),
    setLanguage: jest.fn(),
    followSystemLanguage: jest.fn(),
  }),
  useTheme: () => ({ colors: {} }),
}));
jest.mock('../state/SessionContext', () => ({
  useSession: () => ({
    user: { id: 'actor', name: 'Ada', avatar: '🦊', avatarColor: '#4A90E2', provider: 'apple' },
    isAnonymous: false,
    deleteAccount: jest.fn(),
  }),
}));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'zh' }) }));
jest.mock('../utils/confirm', () => ({ confirmAction: jest.fn() }));
jest.mock('../utils/deleteAccount', () => ({ confirmDeleteAccount: jest.fn() }));
jest.mock('../utils/activityLog', () => ({ logError: jest.fn() }));
jest.mock('../screens/MapScreen/components/SettingsChildSheet', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) =>
      createElement('settings-sheet', props, children),
  };
});
jest.mock('../screens/MapScreen/components/SettingsPageStack', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    SettingsPageStack: ({ pages }: { pages: { key: string; content: React.ReactNode }[] }) =>
      createElement('page-stack', null, pages.map(page =>
        createElement('page', { key: page.key, page: page.key }, page.content))),
  };
});
jest.mock('../screens/MapScreen/components/IdentityPicker', () => ({
  AvatarColors: 'AvatarColors',
  EmojiCarousel: 'EmojiCarousel',
}));
jest.mock('../screens/MapScreen/components/ProfileEditor', () => ({ ProfileEditor: 'ProfileEditor' }));
jest.mock('../screens/MapScreen/components/HomeTeamsPage', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    HomeTeamCard: 'TeamCard',
    default: () => createElement('teams-page'),
  };
});
jest.mock('../screens/MapScreen/components/useIdentityEditor', () => ({
  useIdentityEditor: () => ({
    draft: { name: 'Tokyo Trip', avatar: '🗾', color: '#3FB3A6' },
    failed: false,
    retry: jest.fn(),
    change: jest.fn(),
    finishName: jest.fn(),
  }),
}));
jest.mock('../screens/MapScreen/components/D6HomeChrome', () => ({
  D6Surface: 'Surface',
  useD6Numbers: () => undefined,
}));
jest.mock('../screens/MapScreen/components/MarqueeSpeedSlider', () => 'MarqueeSlider');
jest.mock('../screens/MapScreen/components/useSettingsUpdate', () => ({
  useSettingsUpdate: () => ({
    appVersion: '1.0.0',
    showOtaApply: false,
    applyingOta: false,
    handleApplyOta: jest.fn(),
    otaSummary: 'none',
    check: null,
  }),
}));

// eslint-disable-next-line import/first
import { MAP_SHEET_ACTION_HIT_SIZE, SHEET_CORNER_BUTTON_INSET } from '../components/mapSheetChrome';
// eslint-disable-next-line import/first
import HomeSettings from '../screens/MapScreen/components/HomeSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_GROUP = {
  id: 'grp-1',
  name: 'Tokyo Trip',
  inviteCode: '123456',
  avatar: '🗾',
  avatarColor: '#3FB3A6',
};

function renderSettings(overrides: Partial<React.ComponentProps<typeof HomeSettings>> = {}) {
  const onClose = jest.fn();
  const noop = jest.fn();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(React.createElement(HomeSettings, {
      visible: true,
      initialPage: 'root',
      memberCount: 5,
      onClose,
      renderStore: () => null,
      styles: {},
      group: SAMPLE_GROUP,
      onArchiveAllForTest: noop,
      onOpenFeedback: noop,
      onConfirmResetPrefs: noop,
      onConfirmLeave: noop,
      onConfirmSignOut: noop,
      onOpenPaywall: noop,
      onAccountDeleted: noop,
      ...overrides,
    } as unknown as React.ComponentProps<typeof HomeSettings>));
  });
  return { renderer, onClose };
}

describe('HomeSettings wide 2-column split view', () => {
  it.each([
    ['iPad 1024x768', 1024, 768, 740, 600, 244],
    ['iPhone Duo unfolded 951x669', 951, 669, 680, 591, 216],
  ])('renders a 2-column split dialog with sidebar navigation on %s', (_label, width, height, expectedWidth, expectedHeight, expectedSidebarWidth) => {
    mockWindow = { width, height };
    const { renderer, onClose } = renderSettings();
    try {
      const sheet = renderer.root.findByType('settings-sheet' as never);
      expect(sheet.props.wideWidth).toBe(expectedWidth);
      expect(sheet.props.wideHeight).toBe(expectedHeight);
      expect(sheet.props.hideWideHeader).toBe(true);
      expect(renderer.root.findAllByType('page-stack' as never)).toHaveLength(0);
      expect(renderer.root.findAll(node => node.props.testID === 'settings-split-layout')).toHaveLength(1);

      const sidebar = renderer.root.find(node => node.props.testID === 'settings-sidebar');
      const sidebarStyles = Array.isArray(sidebar.props.style) ? sidebar.props.style : [sidebar.props.style];
      expect(Object.assign({}, ...sidebarStyles)).toMatchObject({ width: expectedSidebarWidth });

      // Default right pane renders ProfileEditor on initialPage="root".
      expect(renderer.root.findAllByType('ProfileEditor' as never)).toHaveLength(1);

      const findHostByTestId = (testID: string) =>
        renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID);

      // Profile and team sidebar cards render only single-line identity labels without member count subtitles.
      const profileButton = findHostByTestId('settings-page-profile')[0];
      expect(profileButton.findAllByType('Text' as never).map(node => node.props.children)).toEqual(['🦊', 'Ada']);
      const teamButton = findHostByTestId('settings-page-team')[0];
      expect(teamButton.findAllByType('Text' as never).map(node => node.props.children)).toEqual(['🗾', 'Tokyo Trip']);

      // Sidebar nav items use monochrome inline icons without colored badge wrappers.
      const navTestIds = [
        'settings-page-teams',
        'settings-page-store',
        'settings-page-notifications',
        'settings-page-appearance',
        'settings-page-language',
        'settings-page-map-journey',
        'settings-page-account',
        'settings-page-advanced',
        'settings-page-support',
      ];
      for (const id of navTestIds) {
        const navItem = findHostByTestId(id)[0];
        expect(navItem.findAllByType('View' as never)).toHaveLength(0);
        const icon = navItem.findByType('Icon' as never);
        expect(icon.props.size).toBe(19);
        expect(icon.props.color).toBe('rgba(255,255,255,0.62)');
      }

      // Detail header aligns the 44x44 top-right close button concentrically with top and right edges.
      const detailHeader = findHostByTestId('settings-detail-header')[0];
      const detailHeaderStyle = Object.assign(
        {},
        ...(Array.isArray(detailHeader.props.style) ? detailHeader.props.style : [detailHeader.props.style]),
      );
      expect(detailHeaderStyle.height).toBeUndefined();
      expect(detailHeaderStyle.paddingTop).toBe(SHEET_CORNER_BUTTON_INSET);
      expect(detailHeaderStyle.paddingRight).toBe(SHEET_CORNER_BUTTON_INSET);
      expect(detailHeaderStyle.paddingTop).toBe(detailHeaderStyle.paddingBottom);
      const closeCenterFromTop = detailHeaderStyle.paddingTop + MAP_SHEET_ACTION_HIT_SIZE / 2;
      const closeCenterFromRight = detailHeaderStyle.paddingRight + MAP_SHEET_ACTION_HIT_SIZE / 2;
      expect(closeCenterFromTop).toBe(38);
      expect(closeCenterFromRight).toBe(38);

      // Switching sections from the sidebar updates the right detail pane and highlights the selected icon.
      act(() => {
        findHostByTestId('settings-page-notifications')[0].props.onPress();
      });
      expect(renderer.root.findAllByType('Notifications' as never)).toHaveLength(1);
      expect(renderer.root.findAllByType('ProfileEditor' as never)).toHaveLength(0);
      expect(findHostByTestId('settings-page-notifications')[0].findByType('Icon' as never).props.color).toBe('#FFFFFF');

      act(() => {
        findHostByTestId('settings-page-language')[0].props.onPress();
      });
      expect(findHostByTestId('settings-language-zh')).toHaveLength(1);

      // Right pane header close button closes Settings.
      const closeBtn = findHostByTestId('settings-root-close')[0];
      act(() => closeBtn.props.onPress());
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it('keeps the compact SettingsPageStack untouched on phone widths', () => {
    mockWindow = { width: 390, height: 844 };
    const { renderer } = renderSettings();
    try {
      expect(renderer.root.findAllByType('page-stack' as never)).toHaveLength(1);
      expect(renderer.root.findAll(node => node.props.testID === 'settings-split-layout')).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });
});
