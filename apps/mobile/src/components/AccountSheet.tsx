import { APP_TEXT_SIZE, APP_TEXT_LINE_HEIGHT } from '../theme/typeScale';
import { useMountEffect } from '../hooks/useMountEffect';
import WaveLoading from './WaveLoading';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from './AppText';
import Pressable from './MotionPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as AppleAuthentication from 'expo-apple-authentication';
import OverlaySheet from './OverlaySheet';
import { AuthProviderButton, AuthProviderStack } from './AuthProviderButtons';
import { useSession } from '../state/SessionContext';
import { glass, accentMix } from '../glass';
import { isTranslationKey, useTranslation } from '../i18n';
import { runUiAction } from '../utils/uiAction';
import { confirmDeleteAccount } from '../utils/deleteAccount';
import { isAnonymousAccessExpired } from '../anonymousAccess';
import { authErrorKey, knownAuthErrorKey, type AuthMethod } from '../auth/errorCodes';
import { getOperationErrorMessage } from '../utils/operationError';
import {
  KEYBOARD_SURFACE_GAP_PT,
  keyboardScrollPaddingBottom,
} from '../utils/keyboardSurface';
import { MotionView } from './MotionView';

export function AccountSheetContent({
  visible,
  onClose,
  accent,
  onAccountDeleted,
  contentTopPadding = 12,
  home = false,
}: {
  visible: boolean;
  onClose: () => void;
  accent: string;
  onAccountDeleted?: () => void;
  contentTopPadding?: number;
  home?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const {
    user,
    isPro,
    isAnonymous,
    membership,
    tripEntitlement,
    refreshProfile,
    refreshEntitlement,
    upgradeToEmailAccount,
    linkWithGoogle,
    linkWithApple,
    deleteAccount,
  } = useSession();
  const { t, language } = useTranslation();
  const scrollRef = useRef<ScrollView>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [deleting, setDeleting] = useState(false);



  const scrollPaddingBottom = keyboardScrollPaddingBottom({
    safeAreaBottom: insets.bottom + 20,
    keyboardHeight,
  });

  const premiumExpiresAt = tripEntitlement?.expiresAt ?? null;
  const premiumSourceRaw = tripEntitlement?.source ?? null;
  const premiumSourceLabel = (() => {
    if (!premiumSourceRaw) return null;
    const key = `account.premiumSource.${premiumSourceRaw}`;
    return isTranslationKey(key) ? t(key) : premiumSourceRaw;
  })();
  const premiumRemainingLabel = (() => {
    if (!isPro) return null;
    if (!premiumExpiresAt) return t('account.premiumLifetime');
    const ms = Date.parse(premiumExpiresAt) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return t('account.premiumExpired');
    const hours = Math.ceil(ms / 3_600_000);
    if (hours < 48) return t('account.premiumRemainingHours', { hours });
    const days = Math.ceil(hours / 24);
    return t('account.premiumRemainingDays', { days });
  })();
  
  const [homeEmailOpen, setHomeEmailOpen] = useState(false);
  const [upgradeEmail, setUpgradeEmail] = useState('');
  const [upgradePassword, setUpgradePassword] = useState('');
  const [accountPasswordConfirm, setAccountPasswordConfirm] = useState('');
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useMountEffect(() => {
    void AppleAuthentication.isAvailableAsync().then(setAppleAvailable);
  });

  // Re-hydrate anonymous_expires_at when the sheet opens so the date is shown
  // after the first join (server stamps on membership insert).
  const [refreshIdentity, setRefreshIdentity] = useState({ visible, isAnonymous, refreshProfile, generation: 0 });
  if (!Object.is(refreshIdentity.visible, visible) || !Object.is(refreshIdentity.isAnonymous, isAnonymous) || !Object.is(refreshIdentity.refreshProfile, refreshProfile)) {
    setRefreshIdentity({ visible, isAnonymous, refreshProfile, generation: refreshIdentity.generation + 1 });
  }

  // Compute registered days
  const registeredDays = user?.createdAt
    ? Math.max(0, Math.floor((Date.now() - new Date(user.createdAt).getTime()) / 86400000))
    : 0;

  let providerText = t('account.providerEmail');
  if (user?.provider === 'google') providerText = t('account.providerGoogle');
  if (user?.provider === 'anonymous') providerText = t('account.providerAnonymous');
  if (user?.provider === 'apple') providerText = t('account.providerApple');

  function linkErrorMessage(error: unknown, method: AuthMethod): string {
    const key = knownAuthErrorKey(error, method);
    return key ? t(key) : getOperationErrorMessage(error, language);
  }

  async function handleUpgrade() {
    if (!/\S+@\S+\.\S+/.test(upgradeEmail.trim()) || upgradePassword.length < 6 || upgradeBusy) return;
    await runUiAction(
      'account.upgrade_email',
      async (token) => {
        try {
          await upgradeToEmailAccount(upgradeEmail.trim(), upgradePassword);
          if (!token.isCurrent()) return;
          Alert.alert(t('account.section'), t('account.upgradeSent'));
          setUpgradeEmail('');
          setUpgradePassword('');
        } catch (e) {
          if (token.isCurrent()) {
            Alert.alert(
              t('account.section'),
              linkErrorMessage(e, 'email'),
            );
          }
          throw e;
        }
      },
      {
        screen: 'Account',
        suppressBanner: true,
        onBusyChange: setUpgradeBusy,
        onError: (kind) => {
          if (kind === 'timeout') {
            Alert.alert(t('account.section'), t('interaction.timeout'));
          }
        },
      },
    );
  }

  async function handleAddPassword() {
    if (!user?.email || upgradePassword.length < 6 || upgradePassword !== accountPasswordConfirm || upgradeBusy) return;
    await runUiAction(
      'account.add_password',
      async (token) => {
        try {
          await upgradeToEmailAccount(user.email, upgradePassword);
          if (!token.isCurrent()) return;
          Alert.alert(t('account.section'), t('account.passwordAdded'));
          setUpgradePassword('');
          setAccountPasswordConfirm('');
        } catch (error) {
          if (token.isCurrent()) Alert.alert(t('account.section'), t(authErrorKey(error, 'email')));
          throw error;
        }
      },
      { screen: 'Account', suppressBanner: true, onBusyChange: setUpgradeBusy },
    );
  }

  async function handleLink(provider: 'google' | 'apple') {
    if (upgradeBusy) return;
    await runUiAction(
      provider === 'google' ? 'account.link_google' : 'account.link_apple',
      async (token) => {
        try {
          const linked = provider === 'google' ? await linkWithGoogle() : await linkWithApple();
          if (!token.isCurrent()) return;
          if (linked) {
            Alert.alert(
              t('account.section'),
              provider === 'google' ? t('login.google') : t('login.apple'),
            );
          }
        } catch (e) {
          if (token.isCurrent()) {
            Alert.alert(
              provider === 'google' ? t('login.google') : t('login.apple'),
              linkErrorMessage(e, provider),
            );
          }
          throw e;
        }
      },
      {
        screen: 'Account',
        suppressBanner: true,
        onBusyChange: setUpgradeBusy,
        onError: (kind) => {
          if (kind === 'timeout') {
            Alert.alert(
              provider === 'google' ? t('login.google') : t('login.apple'),
              t('interaction.timeout'),
            );
          }
        },
      },
    );
  }

  if (home) {
    const homeLabel = (zh: string, en: string) => language === 'zh' ? zh : en;
    return (
      <View style={homeAccountStyles.body}>
        <Text style={homeAccountStyles.title}>{homeLabel('保存你的隊伍', 'Keep your teams')}</Text>
        <Text style={homeAccountStyles.subtitle}>{homeLabel('換手機也找得回隊伍和金幣。', 'Keep your teams and coins when you change phones.')}</Text>
        <AuthProviderStack style={homeAccountStyles.providers}>
          {appleAvailable ? (
            <AuthProviderButton provider="apple" testID="account-link-apple" disabled={upgradeBusy}
              label={t('entry.continueApple')} onPress={() => { void handleLink('apple'); }} />
          ) : null}
          <AuthProviderButton provider="google" testID="account-link-google" disabled={upgradeBusy}
            label={t('entry.continueGoogle')} onPress={() => { void handleLink('google'); }} />
          <AuthProviderButton provider="email" testID="account-open-email" disabled={upgradeBusy} expanded={homeEmailOpen}
            label={t('entry.continueEmail')} onPress={() => setHomeEmailOpen(previous => !previous)} />
        </AuthProviderStack>
        {homeEmailOpen ? (
          <MotionView enter="rise" exit="fade" style={homeAccountStyles.emailForm}>
            <TextInput style={[styles.accountInput, homeAccountStyles.input]} testID="account-email"
              value={upgradeEmail} onChangeText={setUpgradeEmail} placeholder="you@example.com"
              placeholderTextColor={glass.textTertiary} keyboardAppearance="dark"
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
              accessibilityLabel={t('account.email')} />
            <TextInput style={[styles.accountInput, homeAccountStyles.input]} testID="account-password"
              value={upgradePassword} onChangeText={setUpgradePassword} placeholder={t('account.password')}
              placeholderTextColor={glass.textTertiary} keyboardAppearance="dark"
              autoCapitalize="none" secureTextEntry accessibilityLabel={t('account.password')} />
            <Pressable style={homeAccountStyles.button} testID="account-upgrade"
              onPress={() => { void handleUpgrade(); }} accessibilityRole="button"
              disabled={!/\S+@\S+\.\S+/.test(upgradeEmail.trim()) || upgradePassword.length < 6 || upgradeBusy}>
              <Text style={homeAccountStyles.lightText}>{t('account.submit')}</Text>
            </Pressable>
          </MotionView>
        ) : null}
        {upgradeBusy ? (
          <MotionView enter="fade" exit="fade">
            <ActivityIndicator color={accent} accessibilityRole="progressbar" />
          </MotionView>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <AccountKeyboardSubscription key={`account-keyboard:${visible}`} visible={visible} setKeyboardHeight={setKeyboardHeight} />
      <AnonymousAccountRefresh key={`anonymous-refresh:${refreshIdentity.generation}`} visible={visible} isAnonymous={isAnonymous} refreshProfile={refreshProfile} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={KEYBOARD_SURFACE_GAP_PT}
        style={{ flex: 1 }}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.scrollContent, { paddingTop: contentTopPadding, paddingBottom: scrollPaddingBottom }]}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sectionLabel}>{t('account.premiumSection')}</Text>
          <View style={styles.card} testID="account-premium-status">
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.premiumTeam')}</Text>
              <Text style={styles.rowValue} numberOfLines={1}>
                {membership?.group.name ?? t('account.premiumNoTeam')}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.premiumStatus')}</Text>
              <Text style={styles.rowValue}>
                {isPro ? t('account.premiumActive') : t('account.premiumFree')}
              </Text>
            </View>
            {isPro && premiumSourceLabel ? (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('account.premiumSource')}</Text>
                  <Text style={styles.rowValue}>{premiumSourceLabel}</Text>
                </View>
              </>
            ) : null}
            {isPro && premiumExpiresAt ? (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('account.premiumExpires')}</Text>
                  <Text style={styles.rowValue}>
                    {new Date(premiumExpiresAt).toLocaleString()}
                  </Text>
                </View>
              </>
            ) : null}
            {premiumRemainingLabel ? (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('account.premiumRemaining')}</Text>
                  <Text style={styles.rowValue}>{premiumRemainingLabel}</Text>
                </View>
              </>
            ) : null}
          </View>

          <Text style={styles.sectionLabel}>{t('account.regSection')}</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.regMethod')}</Text>
              <Text style={styles.rowValue}>{providerText}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.registeredEmail')}</Text>
              <Text style={styles.rowValue} numberOfLines={1}>
                {user?.email || t('account.unlinked')}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.regDays')}</Text>
              <Text style={styles.rowValue}>{t('account.regDaysValue', { n: registeredDays })}</Text>
            </View>
          </View>

          {isAnonymous && (
            <>
              <Text style={styles.sectionLabel}>{t('account.upgradeButton')}</Text>
              <View style={styles.card}>
                <Text style={styles.promoHint}>
                  {user?.anonymousExpiresAt
                    ? isAnonymousAccessExpired(user.anonymousExpiresAt)
                      ? t('anon.expired')
                      : t('anon.expiryUntil', {
                          date: new Date(user.anonymousExpiresAt).toLocaleDateString(),
                        })
                    : t('anon.expiryWarning')}
                </Text>
                <View style={styles.socialRow}>
                  <Pressable
                    style={({ pressed }) => [styles.socialButton, pressed && styles.pressed, upgradeBusy && styles.disabledButton]}
                    testID="account-link-google"
                    onPress={() => void handleLink('google')}
                    disabled={upgradeBusy}
                    accessibilityRole="button"
                    accessibilityLabel={t('login.google')}
                  >
                    <Ionicons name="logo-google" size={20} color="#fff" />
                    <Text style={styles.socialText}>{t('login.google')}</Text>
                  </Pressable>
                  {appleAvailable ? (
                    <Pressable
                      style={({ pressed }) => [styles.socialButton, pressed && styles.pressed, upgradeBusy && styles.disabledButton]}
                      testID="account-link-apple"
                      onPress={() => void handleLink('apple')}
                      disabled={upgradeBusy}
                      accessibilityRole="button"
                      accessibilityLabel={t('login.apple')}
                    >
                      <Ionicons name="logo-apple" size={20} color="#fff" />
                      <Text style={styles.socialText}>{t('login.apple')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                <TextInput
                  style={styles.accountInput}
                  testID="account-email"
                  value={upgradeEmail}
                  onChangeText={setUpgradeEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={glass.textTertiary}
                  keyboardAppearance="dark"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
                <TextInput
                  style={[styles.accountInput, styles.accountPasswordInput]}
                  testID="account-password"
                  value={upgradePassword}
                  onChangeText={setUpgradePassword}
                  placeholder={t('account.password')}
                  placeholderTextColor={glass.textTertiary}
                  keyboardAppearance="dark"
                  autoCapitalize="none"
                  secureTextEntry
                />
                <Pressable
                  style={({ pressed }) => [
                    styles.upgradeButton,
                    { backgroundColor: accentMix(accent, pressed ? 28 : 20) },
                    (!/\S+@\S+\.\S+/.test(upgradeEmail.trim()) || upgradePassword.length < 6 || upgradeBusy) && styles.disabledButton,
                  ]}
                  testID="account-upgrade"
                  onPress={() => void handleUpgrade()}
                  disabled={!/\S+@\S+\.\S+/.test(upgradeEmail.trim()) || upgradePassword.length < 6 || upgradeBusy}
                  accessibilityRole="button"
                >
                  {upgradeBusy ? (
                    <ActivityIndicator accessibilityRole="progressbar" color={accent} />
                  ) : (
                    <Text style={[styles.redeemText, { color: accent }]}>{t('account.submit')}</Text>
                  )}
                </Pressable>
              </View>
            </>
          )}

          {!isAnonymous && (user?.provider === 'google' || user?.provider === 'apple') ? (
            <>
              <Text style={styles.sectionLabel}>{t('account.addPasswordTitle')}</Text>
              <View style={styles.card}>
                <Text style={styles.promoHint}>{t('account.addPasswordHint')}</Text>
                <TextInput
                  style={styles.accountInput}
                  testID="account-password"
                  value={upgradePassword}
                  onChangeText={setUpgradePassword}
                  placeholder={t('login.newPasswordPlaceholder')}
                  placeholderTextColor={glass.textTertiary}
                  keyboardAppearance="dark"
                  autoCapitalize="none"
                  secureTextEntry
                  textContentType="newPassword"
                />
                <TextInput
                  style={[styles.accountInput, styles.accountPasswordInput]}
                  testID="account-confirm-password"
                  value={accountPasswordConfirm}
                  onChangeText={setAccountPasswordConfirm}
                  placeholder={t('login.confirmPasswordPlaceholder')}
                  placeholderTextColor={glass.textTertiary}
                  keyboardAppearance="dark"
                  autoCapitalize="none"
                  secureTextEntry
                  textContentType="newPassword"
                />
                {accountPasswordConfirm && upgradePassword !== accountPasswordConfirm ? (
                  <MotionView enter="rise">
                    <Text style={styles.passwordError}>{t('login.confirmPasswordMismatch')}</Text>
                  </MotionView>
                ) : null}
                <Pressable
                  style={({ pressed }) => [
                    styles.upgradeButton,
                    { backgroundColor: accentMix(accent, pressed ? 28 : 20) },
                    (upgradePassword.length < 6 || upgradePassword !== accountPasswordConfirm || upgradeBusy) && styles.disabledButton,
                  ]}
                  onPress={() => void handleAddPassword()}
                  disabled={upgradePassword.length < 6 || upgradePassword !== accountPasswordConfirm || upgradeBusy}
                  accessibilityRole="button"
                  testID="account-add-password"
                >
                  {upgradeBusy ? (
                    <ActivityIndicator accessibilityRole="progressbar" color={accent} />
                  ) : (
                    <Text style={[styles.redeemText, { color: accent }]}>{t('account.addPasswordAction')}</Text>
                  )}
                </Pressable>
              </View>
            </>
          ) : null}

          <Text style={styles.sectionLabel}>{t('account.subSection')}</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>{t('account.currentPlan')}</Text>
              <Text style={[styles.rowValue, isPro && { color: accent }]}>
                {isPro ? (user?.proPlan || 'Pro') : t('account.planFree')}
              </Text>
            </View>
            {isPro && user?.proPurchasedAt && (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('account.purchasedAt')}</Text>
                  <Text style={styles.rowValue}>
                    {new Date(user.proPurchasedAt).toLocaleDateString()}
                  </Text>
                </View>
              </>
            )}
            {isPro && user?.proExpiresAt && (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('account.expiresAt')}</Text>
                  <Text style={styles.rowValue}>
                    {new Date(user.proExpiresAt).toLocaleDateString()}
                  </Text>
                </View>
              </>
            )}
          </View>

          {user ? (
            <>
              <Text style={styles.sectionLabel}>{t('account.delete')}</Text>
              <Pressable
                style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
                onPress={() =>
                  confirmDeleteAccount({
                    t,
                    actionId: 'account.delete',
                    screen: 'Account',
                    deleteAccount,
                    onBusyChange: setDeleting,
                    onDeleted: () => {
                      onClose();
                      onAccountDeleted?.();
                    },
                  })
                }
                accessibilityRole="button"
                testID="account-delete"
                accessibilityLabel={t('account.delete')}
              >
                <Text style={styles.deleteButtonText}>{t('account.delete')}</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    <Modal
      visible={deleting}
      transparent
      animationType="fade"
      onRequestClose={() => undefined}
    >
      <View style={styles.deleteLoadingScrim} testID="account-delete-loading" accessibilityRole="progressbar">
        <WaveLoading size="large" color={accent} />
      </View>
    </Modal>
    </>
  );
}

function AccountKeyboardSubscription({ visible, setKeyboardHeight }: { visible: boolean; setKeyboardHeight: (height: number) => void }) {
  useMountEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  });
  return null;
}

function AnonymousAccountRefresh({ visible, isAnonymous, refreshProfile }: { visible: boolean; isAnonymous: boolean; refreshProfile: () => Promise<void> }) {
  useMountEffect(() => {
    if (visible && isAnonymous) {
      void refreshProfile().catch(() => undefined);
    }
  });
  return null;
}

export default function AccountSheet({
  visible,
  onClose,
  accent,
  onAccountDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  accent: string;
  onAccountDeleted?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <OverlaySheet
      visible={visible}
      onClose={onClose}
      title={t('settings.account')}
      accent={accent}
      doneLabel={t('map.done')}
      edgeToEdge
    >
      <AccountSheetContent
        visible={visible}
        onClose={onClose}
        accent={accent}
        onAccountDeleted={onAccountDeleted}
      />
    </OverlaySheet>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingTop: 12,
    paddingHorizontal: 16,
  },
  deleteLoadingScrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  sectionLabel: {
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
    color: glass.textSecondary,
    marginBottom: 8,
    marginTop: 20,
    marginLeft: 8,
  },
  card: {
    backgroundColor: glass.card,
    borderRadius: 16,
    padding: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  rowLabel: {
    fontSize: APP_TEXT_SIZE.caption,
    color: '#fff',
  },
  rowValue: {
    fontSize: APP_TEXT_SIZE.caption,
    color: glass.textSecondary,
    fontWeight: '500',
    flexShrink: 1,
    marginLeft: 12,
  },
  divider: {
    height: 1,
    backgroundColor: glass.hairlineStrong,
    marginVertical: 10,
  },
  promoHint: {
    fontSize: APP_TEXT_SIZE.caption,
    color: glass.textSecondary,
    marginBottom: 16,
    lineHeight: APP_TEXT_LINE_HEIGHT.caption,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    height: 44,
    backgroundColor: glass.fill,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: '#fff',
    fontSize: APP_TEXT_SIZE.caption,
    borderWidth: 1,
    borderColor: glass.hairlineStrong,
  },
  accountInput: {
    height: 44,
    backgroundColor: glass.fill,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: '#fff',
    fontSize: APP_TEXT_SIZE.caption,
    borderWidth: 1,
    borderColor: glass.hairlineStrong,
    marginBottom: 10,
  },
  accountPasswordInput: { marginBottom: 14 },
  passwordError: {
    color: '#ff8f8f',
    fontSize: APP_TEXT_SIZE.caption,
    marginBottom: 10,
  },
  upgradeButton: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: { opacity: 0.4 },
  pressed: { opacity: 0.8 },
  socialRow: {
    gap: 10,
    marginBottom: 14,
  },
  socialButton: {
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: glass.fill,
    borderWidth: 1,
    borderColor: glass.hairlineStrong,
  },
  socialText: {
    color: '#fff',
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
  },
  deleteButton: {
    minHeight: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,69,58,0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,69,58,0.4)',
    marginBottom: 12,
  },
  deleteButtonText: {
    color: '#ff6b6b',
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '700',
  },
  redeemButton: {
    marginLeft: 12,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  redeemText: {
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
  },
});


const homeAccountStyles = StyleSheet.create({
  body: { gap: 14, paddingTop: 4 },
  providers: { gap: 14 },
  title: { color: '#fff', fontSize: APP_TEXT_SIZE.title, fontWeight: '800', paddingHorizontal: 4 },
  subtitle: { color: 'rgba(255,255,255,0.68)', fontSize: APP_TEXT_SIZE.body, paddingHorizontal: 4, marginBottom: 10 },
  button: { minHeight: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, paddingVertical: 8, backgroundColor: 'rgba(255,255,255,0.12)' },
  lightText: { color: '#fff', fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  input: { marginTop: 0 },
  emailForm: { gap: 14 },
});
