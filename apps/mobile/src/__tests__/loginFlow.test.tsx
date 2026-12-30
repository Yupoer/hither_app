import React from 'react';
import { Alert, Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import LoginScreen from '../screens/LoginScreen';
import { AuthFlowError } from '../auth/types';

const mockSignInWithEmail = jest.fn();
const mockSignUpWithEmail = jest.fn();
const mockResendConfirmation = jest.fn();
const mockRequestPasswordReset = jest.fn();
const mockSignInWithGoogle = jest.fn();
const mockSignInWithApple = jest.fn();
const mockLinkWithGoogle = jest.fn();
const mockLinkWithApple = jest.fn();
let mockSessionState: { user?: { id: string; name: string; email: string } | null; isAnonymous?: boolean } = {};

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

jest.mock('../state/SessionContext', () => ({
  useSession: () => ({
    user: mockSessionState.user ?? null,
    isAnonymous: mockSessionState.isAnonymous ?? false,
    signInWithEmail: mockSignInWithEmail,
    signUpWithEmail: mockSignUpWithEmail,
    resendSignupConfirmation: mockResendConfirmation,
    requestPasswordReset: mockRequestPasswordReset,
    signInWithGoogle: mockSignInWithGoogle,
    signInWithApple: mockSignInWithApple,
    linkWithGoogle: mockLinkWithGoogle,
    linkWithApple: mockLinkWithApple,
  }),
}));

jest.mock('../state/PreferencesContext', () => ({
  useTheme: () => ({ colors: { accent: '#ff9f0a' } }),
}));

jest.mock('../i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: { children: React.ReactNode }) => {
    const ReactRuntime = require('react') as typeof React;
    const { View: NativeView } = require('react-native') as typeof import('react-native');
    return ReactRuntime.createElement(NativeView, props, children);
  },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: (props: { name: string }) => {
    const ReactRuntime = require('react') as typeof React;
    const { Text: NativeText } = require('react-native') as typeof import('react-native');
    return ReactRuntime.createElement(NativeText, null, props.name);
  },
}));

jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(false),
}));

jest.mock('../components/CrookIcon', () => () => {
  const ReactRuntime = require('react') as typeof React;
  const { View: NativeView } = require('react-native') as typeof import('react-native');
  return ReactRuntime.createElement(NativeView);
});
jest.mock('../components/GoogleGIcon', () => () => {
  const ReactRuntime = require('react') as typeof React;
  const { Text: NativeText } = require('react-native') as typeof import('react-native');
  return ReactRuntime.createElement(NativeText, null, 'Google G');
});

jest.mock('../utils/activityLog', () => ({
  logEvent: jest.fn(),
  logError: jest.fn(),
}));

jest.mock('../components/LanguagePicker', () => () => null);

describe('LoginScreen email flows', () => {
  const navigation = { replace: jest.fn(), navigate: jest.fn(), canGoBack: () => false, goBack: jest.fn() };
  function openPassword(email = 'test@example.com') {
    const screen = render(<LoginScreen navigation={navigation as never} route={{} as never} />);
    fireEvent.press(screen.getByTestId('login-use-email'));
    fireEvent.changeText(screen.getByTestId('login-email'), email);
    fireEvent.press(screen.getByTestId('login-email-next'));
    return screen;
  }
  beforeEach(() => {
    jest.clearAllMocks();
    mockSessionState = {};
    mockSignInWithEmail.mockResolvedValue(undefined);
    mockSignUpWithEmail.mockResolvedValue({ status: 'signed_in' });
    mockResendConfirmation.mockResolvedValue(undefined);
    mockRequestPasswordReset.mockResolvedValue(undefined);
    mockSignInWithGoogle.mockResolvedValue(null);
    mockSignInWithApple.mockResolvedValue(null);
    mockLinkWithGoogle.mockResolvedValue(null);
    mockLinkWithApple.mockResolvedValue(null);
    (AppleAuthentication.isAvailableAsync as jest.Mock).mockResolvedValue(false);
  });
  afterEach(() => jest.useRealTimers());

  it('enables the login CTA after test credentials and reaches the app', async () => {
    const screen = openPassword('  test@example.com  ');
    expect(screen.getByTestId('login-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('login-password'), 'test-password');
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(mockSignInWithEmail).toHaveBeenCalledWith({ email: 'test@example.com', password: 'test-password' });
    expect(navigation.replace).toHaveBeenCalledWith('RoleSelect');
  });

  it('submits registration without a nickname or checkbox', async () => {
    const screen = openPassword(' new@example.com ');
    fireEvent.press(screen.getByTestId('login-create-account'));
    fireEvent.changeText(screen.getByTestId('login-password'), 'short');
    expect(screen.getByTestId('login-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('login-password'), 'test-password');
    expect(screen.queryByTestId('login-nickname')).toBeNull();
    expect(screen.queryByTestId('login-signup-terms')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(mockSignUpWithEmail).toHaveBeenCalledWith({ email: 'new@example.com', password: 'test-password' });
    expect(navigation.replace).toHaveBeenCalledWith('RoleSelect');
  });

  it('keeps submit disabled for an empty password and shows sign-in failure', async () => {
    const screen = openPassword();
    fireEvent.changeText(screen.getByTestId('login-password'), '');
    expect(screen.getByTestId('login-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('login-password'), 'test-password');
    mockSignInWithEmail.mockRejectedValueOnce(new Error('invalid credentials'));
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(screen.getByText('login.credentialsInvalid')).toBeTruthy();
  });

  it('keeps the login screen mounted and shows a local error when Google rejects', async () => {
    mockSignInWithGoogle.mockRejectedValueOnce(new Error('network unavailable'));
    const screen = render(<LoginScreen navigation={navigation as never} route={{} as never} />);
    await act(async () => { fireEvent.press(screen.getByTestId('login-google')); });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByTestId('login-use-email')).toBeTruthy();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('keeps the email CTA disabled for whitespace-only required values', () => {
    const screen = render(<LoginScreen navigation={navigation as never} route={{} as never} />);
    fireEvent.press(screen.getByTestId('login-use-email'));
    fireEvent.changeText(screen.getByTestId('login-email'), '   ');
    expect(screen.getByTestId('login-email-next').props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('login-email-next'));
    expect(screen.queryByTestId('login-password')).toBeNull();
    expect(mockSignInWithEmail).not.toHaveBeenCalled();
  });

  it('shows verification pending and sends confirmation through the single-flight button', async () => {
    mockSignUpWithEmail.mockResolvedValueOnce({ status: 'verification_required', email: 'pending@example.com' });
    const screen = openPassword('pending@example.com');
    fireEvent.press(screen.getByTestId('login-create-account'));
    fireEvent.changeText(screen.getByTestId('login-password'), 'test-password');
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(screen.getByText('login.verificationPending')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('login-resend-confirmation')); });
    expect(mockResendConfirmation).toHaveBeenCalledWith('pending@example.com');
  });

  it('shows reset guidance and enables resend after the cooldown', async () => {
    jest.useFakeTimers();
    const screen = openPassword('reset@example.com');
    fireEvent.press(screen.getByTestId('login-forgot-password'));
    expect(screen.getByText('login.resetHint')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('login-reset-submit')); });
    expect(screen.getByText('login.resetSent')).toBeTruthy();
    expect(screen.getByText('login.resetHelp')).toBeTruthy();
    expect(screen.getByTestId('login-reset-submit').props.accessibilityState?.disabled).toBe(true);
    expect(mockRequestPasswordReset).toHaveBeenCalledWith('reset@example.com');
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('login-reset-submit').props.accessibilityState?.disabled).toBe(false);
    await act(async () => { fireEvent.press(screen.getByTestId('login-reset-submit')); });
    expect(mockRequestPasswordReset).toHaveBeenCalledTimes(2);
  });

  it('keeps reset mode email-only and exposes legal links after returning to provider choices', () => {
    const screen = openPassword();
    fireEvent.press(screen.getByTestId('login-forgot-password'));
    expect(screen.getByTestId('login-reset-email')).toBeTruthy();
    expect(screen.queryByTestId('login-password')).toBeNull();
    fireEvent.press(screen.getByTestId('login-reset-back'));
    fireEvent.press(screen.getByTestId('login-step-back'));
    fireEvent.press(screen.getByTestId('login-step-back'));
    expect(screen.getByTestId('login-privacy')).toBeTruthy();
    expect(screen.getByTestId('login-terms')).toBeTruthy();
  });

  it.each(['google', 'apple'] as const)(
    'prompts guest %s linking conflicts to confirm switching to the existing account',
    async (provider) => {
      const originalOs = Platform.OS;
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      try {
        mockSessionState = { user: { id: 'anon-1', name: 'Guest', email: '' }, isAnonymous: true };
        (AppleAuthentication.isAvailableAsync as jest.Mock).mockResolvedValue(true);
        const linkMock = provider === 'apple' ? mockLinkWithApple : mockLinkWithGoogle;
        const signInMock = provider === 'apple' ? mockSignInWithApple : mockSignInWithGoogle;
        linkMock.mockRejectedValueOnce(new AuthFlowError('Identity is already linked to another user', 'identity_already_exists', 422));
        signInMock.mockResolvedValueOnce({ id: 'existing-1', name: 'Alex', email: 'alex@example.com' });

        const screen = render(<LoginScreen navigation={navigation as never} route={{} as never} />);
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByTestId(`login-${provider}`)).toBeTruthy();

        await act(async () => { fireEvent.press(screen.getByTestId(`login-${provider}`)); });
        await waitFor(() => expect(screen.getByText('login.identityAlreadyLinked')).toBeTruthy());
        expect(alertSpy).toHaveBeenCalledWith(
          'login.switchExistingAccountTitle',
          'login.switchExistingAccountMsg',
          expect.arrayContaining([
            expect.objectContaining({ text: 'common.cancel', style: 'cancel' }),
            expect.objectContaining({ text: 'login.switchExistingAccountConfirm', onPress: expect.any(Function) }),
          ]),
        );
        expect(signInMock).not.toHaveBeenCalled();

        const buttons = alertSpy.mock.calls[0]?.[2] as { onPress?: () => void }[];
        await act(async () => { buttons[1]?.onPress?.(); });
        await waitFor(() => expect(signInMock).toHaveBeenCalledTimes(1));
        expect(navigation.replace).toHaveBeenCalledWith('RoleSelect');
      } finally {
        alertSpy.mockRestore();
        Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
      }
    },
  );

  it('does not misreport social validation_failed errors as an email format hint', async () => {
    mockSignInWithGoogle.mockRejectedValueOnce(new AuthFlowError('Bad ID token', 'validation_failed', 400));
    const screen = render(<LoginScreen navigation={navigation as never} route={{} as never} />);
    await act(async () => { fireEvent.press(screen.getByTestId('login-google')); });
    await waitFor(() => expect(screen.getByText('login.googleVerificationFailed')).toBeTruthy());
    expect(screen.queryByText('login.emailFormatHint')).toBeNull();
  });
});
