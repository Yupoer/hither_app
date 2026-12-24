import { APP_TEXT_SIZE } from '../../../theme/typeScale';
import WaveLoading from '../../../components/WaveLoading';
import { MotionView } from '../../../components/MotionView';
import React, { useCallback, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';
import Pressable from '../../../components/MotionPressable';
import { Ionicons } from '@expo/vector-icons';
import { AccountSheetContent } from '../../../components/AccountSheet';
import { HitherText, HitherTextInput } from '../../../components/HitherText';
import NotificationPreferencesCard from '../../../components/NotificationPreferencesCard';
import SystemToggle from '../../../components/SystemToggle';
import { avatarColorForGroup, avatarForGroup, displayMemberAvatar } from '../../../constants/avatars';
import { requireUserId } from '../../../api/services/_helpers';
import { updateGroupIdentity, type JoinedGroupInfo } from '../../../api/services/GroupService';
import { useTranslation } from '../../../i18n';
import { ManualCompletionSwitch } from './ManualCompletionSwitch';
import { usePreferences, useTheme, type TextScalePref } from '../../../state/PreferencesContext';
import PrefSlider from '../../../components/PrefSlider';
import { useSession } from '../../../state/SessionContext';
import { confirmAction } from '../../../utils/confirm';
import { confirmDeleteAccount } from '../../../utils/deleteAccount';
import { DEFAULT_NOTIFICATION_PREFERENCES, type Group, type CoordinationPolicy } from '../../../types';
import { setNotificationPreferences } from '../../../api/services/NotificationService';
import type { UseCoordinationRequestsResult } from '../hooks/useCoordinationRequests';
import type { SettingsOverlayProps } from './SettingsOverlay';
import SettingsChildSheet from './SettingsChildSheet';
import { SettingsPageStack, type SettingsStackPage } from './SettingsPageStack';
import { EdgeFadeScrollView } from '../../../components/ScrollEdgeFade';
import SectionErrorBoundary from '../../../components/SectionErrorBoundary';
import { AvatarColors, EmojiCarousel } from './IdentityPicker';
import { ProfileEditor } from './ProfileEditor';
import HomeTeamsPage, { HomeTeamCard } from './HomeTeamsPage';
import { useIdentityEditor } from './useIdentityEditor';
import { D6Surface, useD6Numbers } from './D6HomeChrome';
import EditBadge from '../../../components/EditBadge';
import { MAP_SHEET_ACTION_HIT_SIZE, MAP_SHEET_CORNER_RADIUS, SETTINGS_CHEVRON_COLOR, SETTINGS_CHEVRON_SIZE, SETTINGS_SHEET_CONTENT_INSET, SHEET_CORNER_BUTTON_INSET } from '../../../components/mapSheetChrome';
import MarqueeSpeedSlider from './MarqueeSpeedSlider';
import { useSettingsUpdate } from './useSettingsUpdate';
import SheetHeaderAction from '../../../components/SheetHeaderAction';
import { themes } from '../../../theme';
import { HITHER_ACCENT } from '../../../theme/brand';
import { formatInviteCode } from '../../../utils/inviteCode';
import { computeAdaptiveLayout } from '../../../utils/adaptiveLayout';
import { startRollCallDemo } from '../../../state/rollCallDemo';
import { STORE_ENABLED } from '../../../config/paidContent';

export type SettingsPage = 'root' | 'profile' | 'team' | 'teams' | 'store' | 'notifications' | 'appearance' | 'account' | 'advanced' | 'coordination' | 'mapJourney' | 'support' | 'language';

export type HomeSettingsProps = {
  initialPage?: SettingsPage;
  liveActivitySettings?: { enabled: boolean; unlocked: boolean; unavailable: boolean; onChange: (enabled: boolean) => void };
  memberCount?: number;
  profileStatusColor?: string;
  refresh?: () => void;
  renderStore: (view: 'shop' | 'coins' | 'hidden', onRequireRegistration: () => void) => React.ReactNode;
  onShareGroup?: () => void;
  onOpenCoordination?: () => void;
  onCreateCoordination?: UseCoordinationRequestsResult['createRequest'];
  onCoordinationCreated?: () => void;
  onConfirmEnd?: () => void;
  onSwitchTeam?: (info: JoinedGroupInfo) => void;
  onCreateTeam?: () => void;
  onJoinTeam?: () => void;
  inviteBlockedForAnonymousLeader?: boolean;
  nestedSheets?: React.ReactNode;
  /** True while one of `nestedSheets` is presented over settings. */
  nestedSheetOpen?: boolean;
};

const colors = {
  white: '#fff',
  secondary: SETTINGS_CHEVRON_COLOR,
  accent: HITHER_ACCENT,
  success: '#34C759',
  destructive: '#FF6B6B',
};
const noop = () => undefined;

function Box({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.box, style]}>{children}</View>;
}

function Row({ label, value, action, divider, icon, destructive, accent, testID }: {
  label: string;
  value?: string;
  action?: () => void;
  divider?: boolean;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  destructive?: boolean;
  accent?: boolean;
  testID?: string;
}) {
  const { colors: palette } = useTheme();
  const content = (
    <>
      <HitherText style={[styles.rowLabel, styles.fillRow, destructive && styles.destructive, accent && { color: palette.accent }]}>{label}</HitherText>
      {value ? <HitherText style={styles.rowValue}>{value}</HitherText> : null}
      {icon || (action && !destructive) ? <Ionicons name={icon ?? 'chevron-forward'} size={SETTINGS_CHEVRON_SIZE} color={accent ? palette.accent : icon === 'checkmark' ? colors.success : colors.secondary} /> : null}
    </>
  );
  const style = [styles.row, divider && styles.divider];
  return action ? (
    <Pressable testID={testID} style={style} onPress={action} accessibilityRole="button">{content}</Pressable>
  ) : <View testID={testID} style={style}>{content}</View>;
}

const SETTINGS_SHEET_RATIO = 1;
const PROFILE_CLOSE_GAP = 8;
/** The roll call is a modal of its own, so it opens once the settings sheet has left. */
const ROLL_CALL_DEMO_AFTER_CLOSE_MS = 700;
const WIDE_SIDEBAR_IPAD_WIDTH = 244;
const WIDE_SIDEBAR_DUO_WIDTH = 216;
const WIDE_NAV_ICON_COLOR = 'rgba(255,255,255,0.62)';

type SidebarNavItemProps = {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  selected?: boolean;
  onPress: () => void;
  testID?: string;
};

function SidebarNavItem({ label, icon, selected = false, onPress, testID }: SidebarNavItemProps) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.wideNavItem,
        selected && styles.wideNavItemSelected,
        pressed && styles.wideNavItemPressed,
      ]}
    >
      <Ionicons name={icon} size={19} color={selected ? '#FFFFFF' : WIDE_NAV_ICON_COLOR} />
      <HitherText numberOfLines={1} style={[styles.wideNavLabel, selected && styles.wideNavLabelSelected]}>
        {label}
      </HitherText>
    </Pressable>
  );
}

function resolveDefaultWideSection(page: SettingsPage, hasGroup: boolean): SettingsPage {
  if (page === 'root') return 'profile';
  if (page === 'team' && !hasGroup) return 'profile';
  if (page === 'coordination') return hasGroup ? 'team' : 'profile';
  return page;
}

const HomeSettings = React.memo(function HomeSettings(props: SettingsOverlayProps & HomeSettingsProps) {
  const { visible, onDismissComplete } = props;
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const handleDismissComplete = useCallback(() => {
    setMounted(false);
    onDismissComplete?.();
  }, [onDismissComplete]);
  if (!visible && !mounted) return null;
  return <HomeSettingsContent {...props} mounted={mounted} onDismissComplete={handleDismissComplete} />;
}, (prev, next) => !prev.visible && !next.visible && !prev.nestedSheetOpen && !next.nestedSheetOpen);

export default HomeSettings;

function HomeSettingsContent({
  visible, initialPage = 'root', liveActivitySettings, onClose, onDismissComplete, memberCount = 0, group,
  profileStatusColor, refresh = noop, renderStore, isLeader = false, onShareGroup,
  onOpenCoordination, onCreateCoordination, onCoordinationCreated, onConfirmLeave, onConfirmEnd,
  onSwitchTeam, onCreateTeam, onJoinTeam, inviteBlockedForAnonymousLeader, nestedSheets, nestedSheetOpen = false,
  onConfirmSignOut, onOpenFeedback, onAccountDeleted, onArchiveAllForTest, onGoHome, onConfirmResetPrefs,
  mounted,
}: SettingsOverlayProps & HomeSettingsProps & { mounted: boolean }) {
  const { t, language } = useTranslation();
  const { user, isAnonymous, deleteAccount } = useSession();
  const { colors: palette } = useTheme();
  const { width, height } = useWindowDimensions();
  const layout = computeAdaptiveLayout({ width, height });
  const avatar = displayMemberAvatar(user?.avatar, user?.id ?? '', user?.avatarColor);
  const [stack, setStack] = useState<SettingsPage[]>([]);
  const [wideSection, setWideSection] = useState<SettingsPage>(() => resolveDefaultWideSection(initialPage, Boolean(group)));
  const [wideSubpage, setWideSubpage] = useState<SettingsPage | null>(() => (initialPage === 'coordination' ? 'coordination' : null));
  const [entry, setEntry] = useState({ visible, initialPage });
  if (entry.visible !== visible || entry.initialPage !== initialPage) {
    setEntry({ visible, initialPage });
    if (visible) {
      setStack([]);
      setWideSection(resolveDefaultWideSection(initialPage, Boolean(group)));
      setWideSubpage(initialPage === 'coordination' ? 'coordination' : null);
    }
  }
  const basePage = entry.initialPage;
  const childPage = stack.at(-1) ?? null;
  const resolvedWideSection: SettingsPage = wideSection === 'team' && !group ? 'profile' : wideSection;
  const activeWidePage: SettingsPage = wideSubpage ?? resolvedWideSection;
  const selectWideSection = (next: SettingsPage) => {
    setWideSection(next);
    setWideSubpage(null);
  };
  const wideBack = useCallback(() => setWideSubpage(null), []);
  const go = (next: SettingsPage) => {
    if (layout.wide) {
      if (next === 'coordination') setWideSubpage('coordination');
      else if (next !== 'root') selectWideSection(next);
      return;
    }
    setStack(previous => previous.at(-1) === next ? previous : [...previous, next]);
  };
  const back = useCallback(() => setStack(previous => previous.slice(0, -1)), []);
  const leave = layout.wide ? (wideSubpage ? wideBack : onClose) : (stack.length > 0 ? back : onClose);
  const [teamsLoading, setTeamsLoading] = useState(false);

  const label = (zh: string, en: string) => (language === 'zh' ? zh : en);
  const title: Record<SettingsPage, string> = {
    root: '',
    profile: '',
    team: '',
    teams: label('切換隊伍', 'Switch teams'),
    store: label('商店', 'Store'),
    notifications: label('通知', 'Notifications'),
    appearance: label('外觀', 'Appearance'),
    account: t('settings.account'),
    advanced: t('settings.sectionAdvanced'),
    mapJourney: t('settings.sectionMapJourney'),
    support: t('settings.sectionSupport'),
    language: t('settings.language'),
    coordination: t('coordination.title'),
  };
  const provider = user?.provider === 'apple' ? 'Apple' : user?.provider === 'google' ? 'Google' : 'Email';
  const registered = !!user && !isAnonymous;
  const openRegistration = () => go('account');
  const surface = <D6Surface radius={MAP_SHEET_CORNER_RADIUS} thick />;
  const teamsOverlay = (page: SettingsPage | null) => visible && page === 'teams' && teamsLoading ? (
    <MotionView enter="fade" exit="fade" testID="settings-teams-loading-overlay" pointerEvents="none" style={styles.teamsLoadingOverlay}>
      <WaveLoading size="large" color={colors.accent} />
    </MotionView>
  ) : null;

  const renderPage = (page: SettingsPage) => (
    <>
      {page === 'root' ? (
        <>
          <Pressable style={styles.profileHeader} onPress={() => go('profile')} accessibilityRole="button"
            accessibilityLabel={user?.name ? `${t('profile.title')}，${user.name}` : t('profile.title')} testID="settings-page-profile">
            <View style={[styles.profileAvatar, { backgroundColor: avatar.color }, profileStatusColor ? { borderColor: profileStatusColor } : null]}>
              <HitherText typeRole="emoji" style={styles.profileEmoji}>{avatar.emoji}</HitherText>
              <EditBadge />
            </View>
            <HitherText typeRole="title" style={styles.profileName} numberOfLines={2}>{user?.name}</HitherText>
          </Pressable>
          {group ? <HomeTeamCard team={group} count={memberCount} onPress={() => go('team')} /> : null}
          <Box>
            <Row label={title.teams} action={() => go('teams')} testID="settings-page-teams" />
            {STORE_ENABLED ? <Row label={title.store} action={() => go('store')} divider testID="settings-page-store" /> : null}
            {onGoHome ? <Row label={t('map.backToHome')} action={onGoHome} divider testID="settings-go-home" /> : null}
          </Box>
          <Box>
            <Row label={title.notifications} action={() => go('notifications')} testID="settings-page-notifications" />
            <Row label={title.appearance} action={() => go('appearance')} divider testID="settings-page-appearance" />
            <Row label={t('settings.language')} value={language === 'zh' ? '中文' : 'English'}
              action={() => go('language')}
              divider testID="settings-page-language" />
            <Row label={title.mapJourney} action={() => go('mapJourney')} divider testID="settings-page-map-journey" />
          </Box>
          <Box>
            <Row label={title.account} value={registered ? provider : undefined} action={() => go('account')} testID="settings-page-account" />
            <Row label={title.advanced} action={() => go('advanced')} divider testID="settings-page-advanced" />
            <Row label={title.support} action={() => go('support')} divider testID="settings-page-support" />
          </Box>
        </>
      ) : null}
      {page === 'profile' ? <ProfileEditor key={user?.id} refresh={refresh} statusColor={profileStatusColor} /> : null}
      {page === 'team' && group ? (
        <HomeTeamSettings key={group.id} group={group} isLeader={isLeader} refresh={refresh}
          share={onShareGroup} showCode={!inviteBlockedForAnonymousLeader}
          onLeave={onConfirmLeave} onEnd={onConfirmEnd}
          coordination={isLeader && onCreateCoordination ? () => go('coordination') : onOpenCoordination} />
      ) : null}
      {page === 'teams' ? (
        <HomeTeamsPage onLoadingChange={setTeamsLoading} currentGroupId={group?.id} onSwitch={info => {
          if (info.group.id === group?.id) onClose();
          else onSwitchTeam?.(info);
        }} onCreate={onCreateTeam} onJoin={onJoinTeam} onLeaveCurrent={onConfirmLeave} />
      ) : null}
      {page === 'notifications' ? (
        <Box style={styles.noTopMargin}><NotificationPreferencesCard home colors={palette} /></Box>
      ) : null}
      {page === 'appearance' ? <Appearance /> : null}
      {page === 'mapJourney' ? <MapJourneyPreferences activity={liveActivitySettings} onOpenStore={() => go('store')} /> : null}
      {page === 'language' ? <AppLanguage /> : null}
      {page === 'support' ? <Support visible={visible} onFeedback={onOpenFeedback} /> : null}
      {page === 'advanced' ? <Advanced onFeedback={onOpenFeedback} openSupport={() => go('support')} onArchiveAllForTest={onArchiveAllForTest} onResetTravel={onConfirmResetPrefs}
        onRollCallDemo={() => { onClose(); setTimeout(() => startRollCallDemo(), ROLL_CALL_DEMO_AFTER_CLOSE_MS); }} /> : null}
      {page === 'coordination' && onCreateCoordination ? (
        <CoordinationForm create={onCreateCoordination} onCancel={leave} onCreated={() => {
          if (onCoordinationCreated) {
            onClose();
            onCoordinationCreated();
          } else leave();
        }} />
      ) : null}
      {page === 'account' && registered ? (
        <>
          <Box style={styles.noTopMargin}>
            <Row label={label(`使用 ${provider} 登入`, `Signed in with ${provider}`)} icon="checkmark" />
          </Box>
          <Box>
            <Row label={t('settings.signOut')} action={onConfirmSignOut} destructive testID="settings-signout" />
            <Row label={t('account.delete')} destructive divider testID="account-delete"
              action={() => confirmDeleteAccount({
                t, actionId: 'account.delete', screen: 'Account', deleteAccount,
                onDeleted: () => { onClose(); onAccountDeleted(); },
              })} />
          </Box>
        </>
      ) : null}
      {page === 'account' && !registered ? (
        <AccountSheetContent home visible onClose={leave} accent={colors.accent} onAccountDeleted={onAccountDeleted} />
      ) : null}
    </>
  );

  if (layout.wide) {
    const sidebarWidth = layout.tier === 'ipad' ? WIDE_SIDEBAR_IPAD_WIDTH : WIDE_SIDEBAR_DUO_WIDTH;
    const wideDetailTitle = activeWidePage === 'profile'
      ? t('profile.title')
      : activeWidePage === 'team'
        ? (group?.name ?? label('隊伍', 'Team'))
        : title[activeWidePage];
    const teamAvatarColor = group ? (group.avatarColor ?? avatarColorForGroup(group.id)) : undefined;
    const teamAvatarEmoji = group ? (group.avatar ?? avatarForGroup(group.id)) : undefined;

    return (
      <SettingsChildSheet
        home
        singleStage
        testID="settings-panel"
        visible={visible}
        zIndex={80}
        stageTwoRatio={SETTINGS_SHEET_RATIO}
        yieldToNestedSheet={nestedSheetOpen}
        background={surface}
        wrapContentInScrollView={false}
        title=""
        doneLabel={t('common.close')}
        navigation="root"
        onClose={onClose}
        wideWidth={layout.settingsDialogWidth}
        wideHeight={layout.settingsDialogHeight}
        hideWideHeader
        onDismissComplete={onDismissComplete}
      >
        <View testID="settings-split-layout" style={styles.wideSplit}>
          <View testID="settings-sidebar" style={[styles.wideSidebar, { width: sidebarWidth }]}>
            <View style={styles.wideSidebarHeader}>
              <HitherText typeRole="title" numberOfLines={1} style={styles.wideSidebarTitle}>
                {t('map.overlaySettings')}
              </HitherText>
            </View>
            <ScrollView
              style={styles.wideSidebarScroll}
              contentContainerStyle={styles.wideSidebarContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.wideIdentityGroup}>
                <Pressable
                  testID="settings-page-profile"
                  onPress={() => selectWideSection('profile')}
                  accessibilityRole="button"
                  accessibilityState={{ selected: resolvedWideSection === 'profile' }}
                  accessibilityLabel={user?.name ? `${t('profile.title')}，${user.name}` : t('profile.title')}
                  style={({ pressed }) => [
                    styles.wideIdentityCard,
                    resolvedWideSection === 'profile' && styles.wideIdentityCardSelected,
                    pressed && styles.wideNavItemPressed,
                  ]}
                >
                  <View style={[styles.wideProfileAvatar, { backgroundColor: avatar.color }, profileStatusColor ? { borderColor: profileStatusColor } : null]}>
                    <HitherText typeRole="emoji" style={styles.wideAvatarEmoji}>{avatar.emoji}</HitherText>
                  </View>
                  <HitherText numberOfLines={1} style={styles.wideIdentityName}>
                    {user?.name || t('profile.title')}
                  </HitherText>
                </Pressable>
                {group ? (
                  <Pressable
                    testID="settings-page-team"
                    onPress={() => selectWideSection('team')}
                    accessibilityRole="button"
                    accessibilityState={{ selected: resolvedWideSection === 'team' }}
                    accessibilityLabel={group.name}
                    style={({ pressed }) => [
                      styles.wideIdentityCard,
                      resolvedWideSection === 'team' && styles.wideIdentityCardSelected,
                      pressed && styles.wideNavItemPressed,
                    ]}
                  >
                    <View style={[styles.wideTeamAvatar, { backgroundColor: teamAvatarColor }]}>
                      <HitherText typeRole="emoji" style={styles.wideAvatarEmoji}>{teamAvatarEmoji}</HitherText>
                    </View>
                    <HitherText numberOfLines={1} style={styles.wideIdentityName}>
                      {group.name}
                    </HitherText>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.wideNavGroup}>
                <SidebarNavItem
                  testID="settings-page-teams"
                  label={title.teams}
                  icon="people-outline"
                  selected={resolvedWideSection === 'teams'}
                  onPress={() => selectWideSection('teams')}
                />
                {STORE_ENABLED ? (
                  <SidebarNavItem
                    testID="settings-page-store"
                    label={title.store}
                    icon="bag-handle-outline"
                    selected={resolvedWideSection === 'store'}
                    onPress={() => selectWideSection('store')}
                  />
                ) : null}
                {onGoHome ? (
                  <SidebarNavItem
                    testID="settings-go-home"
                    label={t('map.backToHome')}
                    icon="home-outline"
                    onPress={onGoHome}
                  />
                ) : null}
              </View>

              <View style={styles.wideSidebarDivider} />

              <View style={styles.wideNavGroup}>
                <SidebarNavItem
                  testID="settings-page-notifications"
                  label={title.notifications}
                  icon="notifications-outline"
                  selected={resolvedWideSection === 'notifications'}
                  onPress={() => selectWideSection('notifications')}
                />
                <SidebarNavItem
                  testID="settings-page-appearance"
                  label={title.appearance}
                  icon="color-palette-outline"
                  selected={resolvedWideSection === 'appearance'}
                  onPress={() => selectWideSection('appearance')}
                />
                <SidebarNavItem
                  testID="settings-page-language"
                  label={title.language}
                  icon="globe-outline"
                  selected={resolvedWideSection === 'language'}
                  onPress={() => selectWideSection('language')}
                />
                <SidebarNavItem
                  testID="settings-page-map-journey"
                  label={title.mapJourney}
                  icon="map-outline"
                  selected={resolvedWideSection === 'mapJourney'}
                  onPress={() => selectWideSection('mapJourney')}
                />
              </View>

              <View style={styles.wideSidebarDivider} />

              <View style={styles.wideNavGroup}>
                <SidebarNavItem
                  testID="settings-page-account"
                  label={title.account}
                  icon="person-circle-outline"
                  selected={resolvedWideSection === 'account'}
                  onPress={() => selectWideSection('account')}
                />
                <SidebarNavItem
                  testID="settings-page-advanced"
                  label={title.advanced}
                  icon="options-outline"
                  selected={resolvedWideSection === 'advanced'}
                  onPress={() => selectWideSection('advanced')}
                />
                <SidebarNavItem
                  testID="settings-page-support"
                  label={title.support}
                  icon="help-circle-outline"
                  selected={resolvedWideSection === 'support'}
                  onPress={() => selectWideSection('support')}
                />
              </View>
            </ScrollView>
          </View>

          <View style={styles.wideDetailPane}>
            <View testID="settings-detail-header" style={styles.wideDetailHeader}>
              <View style={styles.wideDetailHeaderLead}>
                {wideSubpage ? (
                  <SheetHeaderAction
                    testID="settings-child-back"
                    action="back"
                    onPress={wideBack}
                    accessibilityLabel={t('common.back')}
                  />
                ) : null}
                <HitherText accessibilityRole="header" numberOfLines={1} style={styles.wideDetailTitle}>
                  {wideDetailTitle}
                </HitherText>
              </View>
              <SheetHeaderAction
                testID="settings-root-close"
                action="close"
                onPress={onClose}
                accessibilityLabel={t('common.close')}
              />
            </View>
            <EdgeFadeScrollView
              key={activeWidePage}
              style={styles.wideDetailScroll}
              contentContainerStyle={[styles.wideDetailContent, activeWidePage === 'teams' && styles.wideDetailFill]}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View testID="settings-detail-pane" style={[styles.wideDetailInner, activeWidePage === 'teams' && styles.fillPage]}>
                <SectionErrorBoundary key={activeWidePage} source={`settings_${activeWidePage}`}>
                  {renderPage(activeWidePage)}
                </SectionErrorBoundary>
                {mounted ? renderStore(activeWidePage === 'store' ? 'shop' : 'hidden', openRegistration) : null}
              </View>
            </EdgeFadeScrollView>
            {teamsOverlay(activeWidePage)}
          </View>
        </View>
        {nestedSheets}
      </SettingsChildSheet>
    );
  }

  const pages: SettingsStackPage<SettingsPage>[] = [
    { key: basePage, fill: basePage === 'teams', hasTitle: Boolean(title[basePage]), content: <View testID="settings-slide-page" style={basePage === 'teams' ? styles.fillPage : undefined}>
      <SectionErrorBoundary source={`settings_${basePage}`}>{renderPage(basePage)}</SectionErrorBoundary>
      {mounted && !stack.includes('store') ? renderStore(basePage === 'store' ? 'shop' : 'hidden', openRegistration) : null}
    </View> },
    ...stack.map(page => ({ key: page, fill: page === 'teams', content: <View testID="settings-child-page" style={page === 'teams' ? styles.fillPage : undefined}>
      <SectionErrorBoundary source={`settings_${page}`}>{renderPage(page)}</SectionErrorBoundary>
      {page === 'store' ? renderStore('shop', openRegistration) : null}
    </View> })),
  ];

  return (
    <SettingsChildSheet home singleStage testID="settings-panel" visible={visible} zIndex={80} stageTwoRatio={SETTINGS_SHEET_RATIO}
      yieldToNestedSheet={nestedSheetOpen} background={surface} wrapContentInScrollView={false}
      title={title[childPage ?? basePage]} titleFontSize={24} backLabel={t('common.back')} doneLabel={t('common.close')}
      navigation={childPage ? 'child' : 'root'} onBack={childPage ? back : undefined} onClose={onClose}
      onDismissComplete={onDismissComplete}>
      <SettingsPageStack testID="settings-page-stack" pages={pages} width={width} />
      {nestedSheets}
      {teamsOverlay(childPage ?? basePage)}
    </SettingsChildSheet>
  );
}

function HomeTeamSettings({ group, isLeader, refresh, share, showCode, coordination, onLeave, onEnd }: {
  group: Group;
  isLeader: boolean;
  refresh: () => void;
  share?: () => void;
  showCode: boolean;
  coordination?: () => void;
  onLeave: () => void;
  onEnd?: () => void;
}) {
  const { t, language } = useTranslation();
  const { user } = useSession();
  const numberFont = useD6Numbers(true);
  const { draft, failed, retry, change, finishName } = useIdentityEditor(`team:${group.id}`, {
    name: group.name,
    avatar: group.avatar ?? avatarForGroup(group.id),
    color: group.avatarColor ?? avatarColorForGroup(group.id),
  }, async changes => {
    if (!user || await requireUserId() !== user.id) return;
    await updateGroupIdentity(group.id, { name: changes.name, avatar: changes.avatar, avatarColor: changes.color });
    void Promise.resolve(refresh()).catch(() => undefined);
  });

  return (
    <View>
      <View style={[styles.bigTeamAvatar, { backgroundColor: draft.color }]}>
        <HitherText typeRole="emoji" style={styles.bigTeamEmoji}>{draft.avatar}</HitherText>
      </View>
      {isLeader ? <AvatarColors color={draft.color} onChange={color => change({ color })}
        label={t('profile.avatarColor')} prefix="settings-group" /> : null}
      <HitherTextInput style={[styles.input, styles.groupName]} accessibilityLabel={t('group.nameLabel')}
        value={draft.name} editable={isLeader} onChangeText={name => change({ name })} onBlur={finishName}
        keyboardAppearance="dark" returnKeyType="done" maxLength={60} testID="settings-group-name" />
      {isLeader ? <EmojiCarousel avatar={draft.avatar} color={draft.color} onChange={avatar => change({ avatar })} prefix="settings-group" /> : null}
      {failed ? <Row label={t('profile.saveFailed')} value={t('interaction.retry')} action={() => { void retry(); }} /> : null}
      {showCode || share ? (
        <View style={styles.code}>
          <HitherText
            typeRole="metric"
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            numberOfLines={1}
            style={[styles.codeText, numberFont && { fontFamily: numberFont, fontStyle: 'normal', fontWeight: '400' }]}
          >
            {showCode ? formatInviteCode(group.inviteCode) : ''}
          </HitherText>
          {share ? <SheetHeaderAction action="share" onPress={share}
            accessibilityLabel={t('map.shareInviteLink')} testID="settings-team-share" /> : null}
        </View>
      ) : null}
      <Box>
        <View style={styles.row}>
          <View style={styles.settingCopy}>
            <HitherText style={styles.rowLabel}>{t('settings.manualCompletion')}</HitherText>
            <HitherText style={styles.settingHint}>{t('settings.manualCompletionHint')}</HitherText>
          </View>
          <ManualCompletionSwitch group={group} isLeader={isLeader} />
        </View>
      </Box>
      {coordination ? <Box><Row label={t('coordination.title')} action={coordination} testID="settings-team-coordination" /></Box> : null}
      <Box>
        <Row label={t('group.leave')} action={onLeave} destructive testID="settings-leave" />
        {isLeader && onEnd ? <Row label={language === 'zh' ? '結束群組' : t('map.endGroup')} action={onEnd} destructive divider testID="settings-end-group" /> : null}
      </Box>
    </View>
  );
}

function CoordinationForm({ create, onCancel, onCreated }: { create: UseCoordinationRequestsResult['createRequest']; onCancel: () => void; onCreated: () => void }) {
  const { t } = useTranslation();
  const { colors: palette } = useTheme();
  const [subject, setSubject] = useState('');
  const [policy, setPolicy] = useState<CoordinationPolicy>('majority');
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);

  async function submit() {
    if (!subject.trim() || flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      const result = await create({
        subject: subject.trim(),
        subjectKind: 'itinerary',
        options: [
          { id: 'opt_a', label: t('coordination.optionKeep'), kind: 'keep_current' },
          { id: 'opt_b', label: t('coordination.optionChange'), kind: 'itinerary' },
        ],
        policy,
        defaultOutcome: 'opt_a',
        deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
      if (result) onCreated();
      else Alert.alert(t('coordination.create'), t('subgroup.failed'));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  return (
    <View testID="coordination-create-form">
      <HitherTextInput style={styles.input}
        value={subject} onChangeText={setSubject} maxLength={120}
        placeholder={t('coordination.subjectPlaceholder')} placeholderTextColor={colors.secondary}
        accessibilityLabel={t('coordination.subjectPlaceholder')} keyboardAppearance="dark"
        testID="coordination-subject-input" />
      <View style={[styles.chips, styles.policyChoices]}>
        {(['majority', 'unanimity'] satisfies CoordinationPolicy[]).map(option => (
          <Pressable key={option} style={[styles.chip, policy === option && styles.chipSelected]}
            onPress={() => setPolicy(option)} accessibilityRole="button" accessibilityState={{ selected: policy === option }}>
            <HitherText style={styles.chipLabel}>{t(`coordination.policy.${option}`)}</HitherText>
          </Pressable>
        ))}
      </View>
      <View style={styles.pollActions}>
        <Pressable style={styles.cancel} onPress={onCancel} disabled={busy} accessibilityRole="button">
          <HitherText style={styles.primaryText}>{t('common.cancel')}</HitherText>
        </Pressable>
        <Pressable style={[styles.primary, { backgroundColor: palette.accent }, (busy || !subject.trim()) && styles.disabled]}
          onPress={() => { void submit(); }}
          accessibilityRole="button" accessibilityState={{ busy, disabled: busy || !subject.trim() }}
          disabled={busy || !subject.trim()} testID="coordination-create-submit">
          <HitherText style={[styles.primaryText, { color: palette.accentText }]}>{t('coordination.submit')}</HitherText>
        </Pressable>
      </View>
    </View>
  );
}

const TEXT_SCALES = [0.8, 0.9, 1, 1.1, 1.2] as const satisfies readonly TextScalePref[];
const TEXT_SCALE_LABELS = {
  0.8: 'settings.textSizeXs', 0.9: 'settings.textSizeSm', 1: 'settings.textSizeMd',
  1.1: 'settings.textSizeLg', 1.2: 'settings.textSizeXl',
} as const satisfies Record<TextScalePref, string>;

function Appearance() {
  const { t, language } = useTranslation();
  const { colors: palette } = useTheme();
  const { themeName, setThemeName, textScale, setTextScale, followSystemTextSize, setFollowSystemTextSize } = usePreferences();
  const themeOptions = [
    { val: 'night', label: t('settings.themeNight') },
    { val: 'day', label: t('settings.themeDay') },
    { val: 'dusk', label: t('settings.themeDusk') },
    { val: 'forest', label: t('settings.themeForest') },
  ] as const;
  const textScaleLabel = t(TEXT_SCALE_LABELS[textScale]);
  return (
    <>
      <Box style={styles.noTopMargin}>
        <HitherText style={styles.sectionLabel}>{language === 'zh' ? '主題' : 'Theme'}</HitherText>
        <View style={styles.chips}>
          {themeOptions.map(option => <Pressable key={option.val}
            style={[styles.chip, themeName === option.val && styles.chipSelected]}
            onPress={() => setThemeName(option.val)} accessibilityRole="button"
            accessibilityState={{ selected: themeName === option.val }} testID={`settings-theme-${option.val}`}>
            <View style={[styles.themeSwatch, { backgroundColor: themes[option.val].accent }]} />
            <HitherText style={styles.chipLabel}>{option.label}</HitherText>
          </Pressable>)}
        </View>
      </Box>
      <Box>
        <HitherText style={styles.sectionLabel}>{t('settings.textSize')}</HitherText>
        <View style={styles.row}>
          <HitherText style={[styles.rowLabel, styles.flex]}>{language === 'zh' ? '跟隨系統' : 'Use system size'}</HitherText>
          <SystemToggle testID="settings-text-system" value={followSystemTextSize}
            accessibilityLabel={language === 'zh' ? '文字大小跟隨系統' : 'Use system text size'}
            onValueChange={follow => follow ? setFollowSystemTextSize() : setTextScale(textScale)} />
        </View>
        <View testID="settings-text-scale" style={[styles.textScale, followSystemTextSize && styles.textScaleFollowing]}>
          <HitherText allowFontScaling={false} style={styles.textScaleSmall}>A</HitherText>
          <PrefSlider accent={palette.accent} values={TEXT_SCALES} value={textScale} style={styles.flex}
            onChange={value => setTextScale(value as TextScalePref)} accessibilityLabel={t('settings.textSize')} />
          <HitherText allowFontScaling={false} style={styles.textScaleLarge}>A</HitherText>
        </View>
        <HitherText style={[styles.settingHint, styles.textScaleValue]}>
          {followSystemTextSize ? (language === 'zh' ? '跟隨系統設定' : 'Following system setting') : textScaleLabel}
        </HitherText>
      </Box>
    </>
  );
}

function Advanced({ onFeedback, openSupport, onArchiveAllForTest, onResetTravel, onRollCallDemo }: {
  onResetTravel: () => void;
  onFeedback: () => void;
  openSupport: () => void;
  onArchiveAllForTest: () => void;
  onRollCallDemo: () => void;
}) {
  const { t, language } = useTranslation();
  const { diagnosticUploadEnabled, setDiagnosticUploadEnabled, resetDisplayPreferences } = usePreferences();
  const [resetting, setResetting] = useState(false);
  const resetFlight = useRef(false);
  function confirmReset() {
    if (resetFlight.current) return;
    confirmAction({
      title: t('settings.resetAllPrefs'),
      message: language === 'zh' ? '將外觀、通知和其他顯示偏好恢復為預設值？' : 'Restore appearance, notifications, and other display preferences to their defaults?',
      confirmLabel: t('settings.resetAllPrefs'),
      destructive: true,
    }, () => {
      if (resetFlight.current) return;
      resetFlight.current = true;
      setResetting(true);
      void Promise.all([
        resetDisplayPreferences(),
        setNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),
      ]).catch(() => Alert.alert(t('settings.resetAllPrefs'), t('subgroup.failed')))
        .finally(() => { resetFlight.current = false; setResetting(false); });
    });
  }
  const [saving, setSaving] = useState(false);
  const name = t('settings.diagnosticUpload');
  const change = (next: boolean) => {
    if (saving) return;
    const update = async () => {
      setSaving(true);
      try { await setDiagnosticUploadEnabled(next); }
      catch { Alert.alert(name, t('profile.saveFailed')); }
      finally { setSaving(false); }
    };
    if (next) {
      confirmAction({
        title: t('settings.diagnosticUploadWarningTitle'),
        message: t('settings.diagnosticUploadWarningBody'),
        confirmLabel: t('settings.diagnosticUploadEnable'),
      }, () => { void update(); });
    } else void update();
  };

  return (
    <>
      <Box style={styles.noTopMargin}>
        <View style={styles.row}>
          <View style={styles.settingCopy}>
            <HitherText style={styles.rowLabel}>{name}</HitherText>
          </View>
          <SystemToggle value={diagnosticUploadEnabled} disabled={saving} onValueChange={change} accessibilityLabel={name}
            testID="settings-diagnostic-upload" />
        </View>
        <Row label={t('settings.resetAllPrefs')} action={resetting ? undefined : confirmReset} divider testID="settings-reset-preferences" />
        <Row label={t('settings.resetPrefs')} action={onResetTravel} divider testID="settings-reset-travel-preferences" />
        <Row label={t('settings.sectionSupport')} action={openSupport} divider testID="settings-advanced-support" />
      </Box>
      <Box><Row label={t('feedback.title')} action={onFeedback} icon="chatbubble-ellipses-outline" accent testID="settings-feedback-advanced" /></Box>
      {__DEV__ ? (
        <Box><Row label={language === 'zh' ? '全部集合點標記為已完成（測試）' : 'Complete all stops (test)'}
          action={onArchiveAllForTest} testID="settings-archive" />
        <Row label={language === 'zh' ? '集合點名示範（測試）' : 'Roll call demo (test)'} action={onRollCallDemo} divider
          testID="settings-roll-call-demo" /></Box>
      ) : null}
    </>
  );
}

function MapJourneyPreferences({ activity, onOpenStore }: { activity: HomeSettingsProps['liveActivitySettings']; onOpenStore: () => void }) {
  const { t } = useTranslation();
  const { colors: palette } = useTheme();
  const {
    obliqueLocate, setObliqueLocate,
    gatherCardDefaultExpanded, setGatherCardDefaultExpanded,
    gatherCardTitleMarquee, setGatherCardTitleMarquee,
    gatherCardMarqueeSpeed, setGatherCardMarqueeSpeed,
  } = usePreferences();
  const settings = [
    { label: t('settings.obliqueLocate'),
      value: obliqueLocate, change: setObliqueLocate, id: 'oblique-locate' },
    { label: t('settings.gatherCardDefaultExpanded'),
      value: gatherCardDefaultExpanded, change: setGatherCardDefaultExpanded, id: 'gather-expanded' },
    { label: t('settings.gatherCardTitleMarquee'),
      value: gatherCardTitleMarquee, change: setGatherCardTitleMarquee, id: 'gather-marquee' },
  ];
  return <Box style={styles.noTopMargin}>
    {activity ? <View style={styles.row}>
      <View style={styles.settingCopy}>
        <HitherText style={styles.rowLabel}>{t('settings.liveActivity')}</HitherText>
        {activity.unavailable || !activity.unlocked ? <HitherText style={styles.settingHint}>{t(activity.unavailable ? 'settings.liveActivityUnavailable' : 'settings.liveActivityLocked')}</HitherText> : null}
        {STORE_ENABLED && !activity.unlocked ? <Pressable onPress={onOpenStore} accessibilityRole="button" style={styles.activateAction}><HitherText style={[styles.rowLabel, { color: palette.accent }]}>{t('settings.liveActivityActivate')}</HitherText></Pressable> : null}
      </View>
      <SystemToggle value={activity.enabled && activity.unlocked} onValueChange={activity.onChange} accessibilityLabel={t('settings.liveActivity')} testID="settings-live-activity" />
    </View> : null}
    {settings.map(({ label, value, change, id }, index) => (
      <View key={id} style={[styles.row, index > 0 && styles.divider]}>
        <View style={styles.settingCopy}>
          <HitherText style={styles.rowLabel}>{label}</HitherText>
        </View>
        <SystemToggle {...{ value, accessibilityLabel: label }} testID={`settings-${id}`} onValueChange={change} />
      </View>
    ))}
    {gatherCardTitleMarquee ? (
      <View style={[styles.speedSetting, styles.divider]}>
        <HitherText style={styles.rowLabel}>{t('settings.gatherCardMarqueeSpeed')}</HitherText>
        <MarqueeSpeedSlider value={gatherCardMarqueeSpeed}
          onChange={setGatherCardMarqueeSpeed} accent={palette.accent} accessibilityLabel={t('settings.gatherCardMarqueeSpeed')} />
      </View>
    ) : null}
  </Box>;
}

function AppLanguage() {
  const { language } = useTranslation();
  const { setLanguage, followSystemLanguage } = usePreferences();
  return <Box style={styles.noTopMargin}>
    <Row label="中文" action={() => setLanguage('zh')} icon={language === 'zh' ? 'checkmark' : undefined} testID="settings-language-zh" />
    <Row label="English" action={() => setLanguage('en')} icon={language === 'en' ? 'checkmark' : undefined} divider testID="settings-language-en" />
    <Row label={language === 'zh' ? '跟隨系統' : 'Follow system'} action={() => { void followSystemLanguage(); }} divider testID="settings-language-system" />
  </Box>;
}

function Support({ visible, onFeedback }: { visible: boolean; onFeedback: () => void }) {
  const { t } = useTranslation();
  const { colors: palette } = useTheme();
  const { appVersion, showOtaApply, applyingOta, handleApplyOta, otaSummary, check } = useSettingsUpdate(visible);
  return <>
    {check}
    <Box style={styles.noTopMargin}>
      <HitherText style={styles.sectionLabel}>{t('settings.aboutApp')}</HitherText>
      <Row label={t('settings.version', { version: appVersion })} />
      <Row label={t('settings.otaLabel', { detail: otaSummary })} divider />
      {showOtaApply ? <Pressable style={[styles.primary, { backgroundColor: palette.accent }, styles.updateAction, applyingOta && styles.disabled]}
        accessibilityRole="button" disabled={applyingOta} onPress={() => void handleApplyOta()} testID="settings-apply-ota">
        <HitherText style={[styles.primaryText, { color: palette.accentText }]}>{t(applyingOta ? 'settings.applyingOta' : 'settings.applyOta')}</HitherText>
      </Pressable> : null}
    </Box>
    <Box><Row label={t('feedback.title')} action={onFeedback} icon="chatbubble-ellipses-outline" accent testID="settings-feedback" /></Box>
  </>;
}

const styles = StyleSheet.create({
  teamsLoadingOverlay: { ...StyleSheet.absoluteFill, zIndex: 81, alignItems: 'center', justifyContent: 'center' },
  fillPage: { flex: 1 },
  box: { backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 18, paddingHorizontal: 16, marginTop: 14 },
  noTopMargin: { marginTop: 0 },
  row: { minHeight: 48, paddingVertical: 2, flexDirection: 'row', alignItems: 'center', gap: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  rowLabel: { color: colors.white, fontSize: APP_TEXT_SIZE.caption + 1, fontWeight: '500' },
  fillRow: { flex: 1, minWidth: 0 },
  rowValue: { color: colors.secondary, fontSize: APP_TEXT_SIZE.caption, flexShrink: 1 },
  settingCopy: { flex: 1, minWidth: 0, gap: 5 },
  settingHint: { color: colors.secondary, fontSize: APP_TEXT_SIZE.caption },
  activateAction: { minHeight: 44, justifyContent: 'center' },
  speedSetting: { paddingVertical: 10, gap: 6 },
  updateAction: { marginBottom: 12 },
  destructive: { color: colors.destructive },
  profileHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4, paddingTop: 2, paddingBottom: 16,
    marginRight: SHEET_CORNER_BUTTON_INSET + MAP_SHEET_ACTION_HIT_SIZE + PROFILE_CLOSE_GAP - SETTINGS_SHEET_CONTENT_INSET },
  profileAvatar: { width: 64, height: 64, borderRadius: 32, borderWidth: 3, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  profileEmoji: { fontSize: 36 },
  profileName: { flex: 1, color: colors.white, fontSize: APP_TEXT_SIZE.title, fontWeight: '800' },
  bigTeamAvatar: { alignSelf: 'center', marginTop: 6, marginBottom: 11, width: 96, height: 96, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  bigTeamEmoji: { fontSize: 54 },
  input: { minHeight: 48, borderRadius: 16, color: colors.white, backgroundColor: 'rgba(255,255,255,0.09)', paddingHorizontal: 12, fontSize: APP_TEXT_SIZE.body },
  groupName: { marginTop: 14, textAlign: 'center', fontWeight: '600', fontSize: APP_TEXT_SIZE.body },
  code: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.07)', marginTop: 14 },
  codeText: { flex: 1, fontSize: APP_TEXT_SIZE.heading, fontWeight: '800', fontStyle: 'italic', letterSpacing: 4, color: colors.white },
  sectionLabel: { fontSize: APP_TEXT_SIZE.caption + 1, fontWeight: '600', color: colors.white, paddingTop: 12, paddingBottom: 6 },
  flex: { flex: 1 },
  textScale: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  textScaleFollowing: { opacity: 0.5 },
  textScaleSmall: { color: colors.white, fontSize: 13, fontWeight: '600' },
  textScaleLarge: { color: colors.white, fontSize: 22, fontWeight: '600' },
  textScaleValue: { paddingBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 12 },
  chip: { minHeight: 44, borderRadius: 22, paddingHorizontal: 12, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'transparent' },
  themeSwatch: { width: 12, height: 12, borderRadius: 6 },
  chipSelected: { backgroundColor: 'rgba(255,255,255,0.15)', borderColor: 'rgba(255,255,255,0.66)' },
  chipLabel: { color: colors.white, fontSize: APP_TEXT_SIZE.caption, fontWeight: '600' },
  policyChoices: { marginTop: 12, paddingBottom: 0 },
  pollActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  primary: { flex: 1, minHeight: 48, borderRadius: 24, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  cancel: { flex: 1, minHeight: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: colors.white, fontSize: APP_TEXT_SIZE.body, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  wideSplit: { flex: 1, flexDirection: 'row' },
  wideSidebar: {
    backgroundColor: 'rgba(0,0,0,0.22)',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: 'rgba(255,255,255,0.12)',
  },
  wideSidebarHeader: { paddingTop: 24, paddingBottom: 14, paddingHorizontal: 18 },
  wideSidebarTitle: { color: colors.white, fontSize: 22, fontWeight: '800' },
  wideSidebarScroll: { flex: 1 },
  wideSidebarContent: { paddingHorizontal: 12, paddingBottom: 18 },
  wideIdentityGroup: { gap: 8, marginBottom: 14 },
  wideIdentityCard: {
    minHeight: 56,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  wideIdentityCardSelected: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderColor: 'rgba(255,255,255,0.20)',
  },
  wideProfileAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wideTeamAvatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wideAvatarEmoji: { fontSize: 22 },
  wideIdentityName: {
    flex: 1,
    minWidth: 0,
    color: colors.white,
    fontSize: APP_TEXT_SIZE.body,
    fontWeight: '700',
  },
  wideNavGroup: { gap: 4 },
  wideNavItem: {
    minHeight: 46,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  wideNavItemSelected: { backgroundColor: 'rgba(255,255,255,0.14)' },
  wideNavItemPressed: { opacity: 0.78 },
  wideNavLabel: {
    flex: 1,
    minWidth: 0,
    color: 'rgba(255,255,255,0.88)',
    fontSize: APP_TEXT_SIZE.caption + 1,
    fontWeight: '600',
  },
  wideNavLabelSelected: { color: '#FFFFFF', fontWeight: '700' },
  wideSidebarDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.12)',
    marginVertical: 10,
    marginHorizontal: 6,
  },
  wideDetailPane: { flex: 1, minWidth: 0 },
  wideDetailHeader: {
    paddingTop: SHEET_CORNER_BUTTON_INSET,
    paddingBottom: SHEET_CORNER_BUTTON_INSET,
    paddingRight: SHEET_CORNER_BUTTON_INSET,
    paddingLeft: 22,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  wideDetailHeaderLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wideDetailTitle: {
    flex: 1,
    minWidth: 0,
    color: colors.white,
    fontSize: 19,
    fontWeight: '700',
  },
  wideDetailScroll: { flex: 1 },
  wideDetailContent: { paddingHorizontal: 22, paddingVertical: 16 },
  wideDetailFill: { flexGrow: 1 },
  wideDetailInner: { width: '100%', maxWidth: 440, alignSelf: 'center' },
});
