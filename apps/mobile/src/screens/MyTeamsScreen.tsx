import { APP_TEXT_SIZE } from '../theme/typeScale';
import React, { useCallback, useMemo, useRef } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Pressable from '../components/MotionPressable';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useMountEffect } from '../hooks/useMountEffect';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useSession } from '../state/SessionContext';
import { useJoinedGroups } from '../state/useJoinedGroups';
import { clearLiveActivities } from '../state/useLiveActivity';
import { getCachedMyJoinedGroups, leaveGroups, type JoinedGroupInfo } from '../api/services/GroupService';
import { avatarColorForGroup, avatarForGroup, displayMemberAvatar } from '../constants/avatars';
import { runUiAction } from '../utils/uiAction';
import { computeAdaptiveLayout } from '../utils/adaptiveLayout';
import { alertBuzz, lightTap } from '../utils/haptics';
import { logEvent } from '../utils/activityLog';
import { useTranslation } from '../i18n';
import WaveLoading from '../components/WaveLoading';
import GroupLoadError from '../components/GroupLoadError';
import { HitherText } from '../components/HitherText';
import TeamSwipeActions from '../components/TeamSwipeActions';
import EntryCodeInput from './entry/EntryCodeInput';
import { ENTRY_ACCENT, EntryAvatar, WelcomeHerd } from './entry/EntryVisuals';
import { AllowInitialEntering, MotionView, SkipInitialEntering } from '../components/MotionView';

type Props = NativeStackScreenProps<RootStackParamList, 'MyTeams'>;

export default function MyTeamsScreen({ route, navigation }: Props) {
  return <TeamEntryScreen origin="MyTeams" params={route.params} navigation={navigation} />;
}

export function TeamEntryScreen({ origin, params, navigation }: {
  origin: 'RoleSelect' | 'MyTeams';
  params: RootStackParamList['RoleSelect'];
  navigation: NativeStackNavigationProp<RootStackParamList>;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const layout = useMemo(
    () => computeAdaptiveLayout({
      width,
      height,
      insets: { top: insets.top, right: insets.right, bottom: insets.bottom, left: insets.left },
    }),
    [width, height, insets.top, insets.right, insets.bottom, insets.left],
  );
  const { t } = useTranslation();
  const { user, isAnonymous, setMembership, membership, leaveGroup, signOut } = useSession();
  const actorId = user?.id ?? null;
  const { groups, setGroups, loading, error, retry, lifecycle } = useJoinedGroups(actorId, false);
  const enterInFlightRef = useRef<string | null>(null);
  const returning = origin === 'MyTeams' || groups.length > 0;
  const loadingEntry = loading && actorId !== null && groups.length === 0 && !returning;
  const avatar = user ? displayMemberAvatar(user.avatar, user.id, user.avatarColor) : null;
  useMountEffect(() => {
    if (Platform.OS !== 'ios') return;
    const subscription = Keyboard.addListener('keyboardWillChangeFrame', Keyboard.scheduleLayoutAnimation);
    return () => subscription.remove();
  });

  useFocusEffect(useCallback(() => {
    enterInFlightRef.current = null;
    if (actorId && getCachedMyJoinedGroups(actorId) === null) retry();
  }, [actorId, retry]));

  function handleEnterGroup(info: JoinedGroupInfo) {
    if (enterInFlightRef.current) return;
    enterInFlightRef.current = info.group.id;
    let navigationScheduled = false;
    void runUiAction('my_teams.enter_group', (token) => {
      if (!token.isCurrent()) return;
      lightTap();
      setMembership({ group: info.group, role: info.role });
      navigation.reset({ index: 0, routes: [{ name: 'Map', params: { groupId: info.group.id } }] });
      navigationScheduled = true;
    }, { screen: 'MyTeams' }).then(() => {
      if (!navigationScheduled) enterInFlightRef.current = null;
    });
  }

  function handleLeaveGroup(groupId: string) {
    alertBuzz();
    Alert.alert(t('teams.leaveTitle'), t('teams.leaveMsg'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('teams.leave'),
        style: 'destructive',
        onPress: () => {
          void runUiAction('my_teams.leave_group', async (token) => {
            await leaveGroups([groupId]);
            await clearLiveActivities({ groupIds: [groupId] });
            if (!token.isCurrent()) return;
            if (membership?.group.id === groupId) leaveGroup();
            setGroups(previous => previous.filter(info => info.group.id !== groupId));
          }, { screen: 'MyTeams' });
        },
      },
    ]);
  }

  function handleClearAllGroups() {
    const groupIds = groups.map(info => info.group.id);
    alertBuzz();
    Alert.alert(t('teams.clearAllTitle'), t('teams.clearAllMsg'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('teams.clearAllConfirm'),
        style: 'destructive',
        onPress: () => {
          void runUiAction('my_teams.clear_all', async token => {
            await leaveGroups(groupIds);
            await clearLiveActivities({ groupIds });
            if (!token.isCurrent()) return;
            if (membership && groupIds.includes(membership.group.id)) leaveGroup();
            setGroups(previous => previous.filter(info => !groupIds.includes(info.group.id)));
          }, { screen: 'MyTeams' });
        },
      },
    ]);
  }

  function startSignOut() {
    void runUiAction('role_select.sign_out', async token => {
      logEvent('sign_out');
      await signOut();
      if (token.isCurrent()) navigation.reset({ index: 0, routes: [{ name: 'RoleSelect' }] });
    }, {
      screen: origin,
      suppressBanner: true,
      onError: kind => Alert.alert(t('settings.signOutTitle'), t(kind === 'timeout' ? 'interaction.signOutTimeout' : 'interaction.error'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('interaction.retry'), onPress: startSignOut },
      ]),
    });
  }

  function openSignOut() {
    Alert.alert(t('settings.signOutTitle'), t('settings.signOutMsg'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('settings.signOut'), style: 'destructive', onPress: startSignOut },
    ]);
  }

  return (
    <KeyboardAvoidingView
      style={styles.page}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      testID={returning ? 'entry-returning' : 'entry-welcome'}
    >
      {lifecycle}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 4, paddingBottom: Math.max(18, insets.bottom - 6) },
          layout.wide && {
            paddingTop: Math.max(insets.top + 8, layout.topEdge),
            paddingBottom: Math.max(18, layout.bottomEdge),
            paddingLeft: layout.leftEdge,
            paddingRight: layout.rightEdge,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
        <SkipInitialEntering>
          <View style={styles.header}>
            {returning ? (
              <HitherText typeRole="display" accessibilityRole="header" style={styles.title}>{t('teams.title')}</HitherText>
            ) : <View />}
            {avatar && !isAnonymous ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('settings.signOut')} testID="role-signout" onPress={openSignOut}>
                <EntryAvatar emoji={avatar.emoji} color={avatar.color} size={50} circle />
              </Pressable>
            ) : (
              <Pressable accessibilityRole="button" style={styles.login} testID="entry-login" onPress={() => navigation.navigate('Login')}>
                <HitherText style={styles.loginText}>{t('login.ctaSignIn')}</HitherText>
              </Pressable>
            )}
          </View>
          {layout.wide && !returning ? (
            <View style={[styles.wideWelcome, layout.windowWidth < 900 && styles.wideWelcomeCompactGap]}>
              <View style={styles.wideHeroColumn} collapsable={false}>
                {loadingEntry ? null : (
                  <MotionView key="hero" enter="fade" style={styles.wideHero}>
                    <AllowInitialEntering>
                      <WelcomeHerd compact={layout.lowHeight || height < 700} />
                    </AllowInitialEntering>
                    <HitherText typeRole="display" accessibilityRole="header" style={styles.word}>Hither</HitherText>
                    <HitherText style={styles.tagline}>{t('entry.tagline')}</HitherText>
                  </MotionView>
                )}
              </View>
              <View style={styles.wideInputColumn}>
                <View collapsable={false}>
                  {error ? (
                    <MotionView enter="fade" exit="fade" style={styles.wideError}>
                      <GroupLoadError error={error} loading={loading} retry={retry} color={ENTRY_ACCENT} />
                    </MotionView>
                  ) : null}
                </View>
                <EntryCodeInput
                  key={params?.rejectedInviteKey ?? 'code'}
                  rejected={params?.rejectedInviteKey !== undefined}
                  onJoin={code => navigation.navigate('Auth', { role: 'follower', code })}
                  onCreate={() => navigation.navigate('Auth', { role: 'leader' })}
                />
              </View>
            </View>
          ) : (
            <View style={layout.wide ? styles.wideReturningColumn : styles.compactBody}>
              <View collapsable={false}>
                {loadingEntry ? null : returning ? (
                  <MotionView key="teams" enter="fade" style={styles.teams}>
                    {groups.map(info => (
                      <MotionView key={info.group.id} exit="fade" layout>
                        <TeamCard info={info} onEnter={() => handleEnterGroup(info)} onLeave={() => handleLeaveGroup(info.group.id)} />
                      </MotionView>
                    ))}
                    {groups.length > 0 ? (
                      <MotionView exit="fade" layout>
                        <Pressable testID="teams-clear" accessibilityRole="button" style={styles.clear} onPress={handleClearAllGroups}>
                          <Ionicons name="trash-outline" size={17} color="#FFAAA5" />
                          <HitherText style={styles.clearText}>{t('teams.clear')}</HitherText>
                        </Pressable>
                      </MotionView>
                    ) : null}
                  </MotionView>
                ) : (
                  <MotionView key="hero" enter="fade" style={styles.hero}>
                    <AllowInitialEntering>
                      <WelcomeHerd compact={height < 700} />
                    </AllowInitialEntering>
                    <HitherText typeRole="display" accessibilityRole="header" style={styles.word}>Hither</HitherText>
                    <HitherText style={styles.tagline}>{t('entry.tagline')}</HitherText>
                  </MotionView>
                )}
              </View>
              <View collapsable={false}>
                {error ? (
                  <MotionView enter="fade" exit="fade">
                    <GroupLoadError error={error} loading={loading} retry={retry} color={ENTRY_ACCENT} />
                  </MotionView>
                ) : null}
              </View>
              <View style={styles.grow} />
              <EntryCodeInput
                key={params?.rejectedInviteKey ?? 'code'}
                rejected={params?.rejectedInviteKey !== undefined}
                onJoin={code => navigation.navigate('Auth', { role: 'follower', code })}
                onCreate={() => navigation.navigate('Auth', { role: 'leader' })}
              />
            </View>
          )}
        </SkipInitialEntering>
      </ScrollView>
      {loadingEntry ? (
        <MotionView testID="teams-entry-loading" enter="fade" exit="fade" style={styles.loading}>
          <WaveLoading color={ENTRY_ACCENT} />
        </MotionView>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function TeamCard({ info, onEnter, onLeave }: {
  info: JoinedGroupInfo;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const { group } = info;
  return (
    <TeamSwipeActions id={group.id} name={group.name} onLeave={onLeave}>
      <GesturePressable
        accessibilityRole="button"
        accessibilityLabel={group.name}
        accessibilityActions={[{ name: 'remove', label: t('teams.leave') }]}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'remove') onLeave(); }}
        testID={`team-card-${group.id}`}
        onPress={onEnter}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      >
        <EntryAvatar emoji={group.avatar ?? avatarForGroup(group.id)} color={group.avatarColor ?? avatarColorForGroup(group.id)} />
        <HitherText typeRole="title" numberOfLines={2} style={styles.cardText}>{group.name}</HitherText>
        <Ionicons name="chevron-forward" color="rgba(255,255,255,0.5)" size={16} />
      </GesturePressable>
    </TeamSwipeActions>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 20 },
  header: { minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: '#fff', fontSize: APP_TEXT_SIZE.heading, fontFamily: 'BricolageGrotesque', fontWeight: '800', letterSpacing: -0.34 },
  login: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  loginText: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#fff' },
  hero: { alignItems: 'center', marginTop: 12 },
  compactBody: { flexGrow: 1 },
  wideWelcome: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 920,
    gap: 48,
  },
  wideWelcomeCompactGap: { gap: 28 },
  wideHeroColumn: { flex: 1, alignItems: 'center' },
  wideHero: { alignItems: 'center' },
  wideInputColumn: { flex: 1, maxWidth: 380, width: '100%' },
  wideError: { marginBottom: 12 },
  wideReturningColumn: { flexGrow: 1, width: '100%', maxWidth: 520, alignSelf: 'center' },
  word: { color: '#fff', fontSize: APP_TEXT_SIZE.metric, fontFamily: 'BricolageGrotesque', fontWeight: '800', letterSpacing: -0.88, marginTop: 6 },
  tagline: { fontSize: APP_TEXT_SIZE.body, color: 'rgba(255,255,255,0.68)', marginTop: 10 },
  grow: { flexGrow: 1, minHeight: 18 },
  loading: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  teams: { gap: 10, marginTop: 18 },
  clear: { minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-end', paddingHorizontal: 14, borderRadius: 22, backgroundColor: '#FF8C8614', marginTop: 6 },
  clearText: { color: '#FFAAA5', fontSize: APP_TEXT_SIZE.caption, fontWeight: '600' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, padding: 12, backgroundColor: 'rgba(255,255,255,0.08)' },
  cardPressed: { backgroundColor: '#2A2F3F' },
  cardText: { flexShrink: 1, flexGrow: 1, fontSize: APP_TEXT_SIZE.body, fontWeight: '700', color: '#fff' },
});
