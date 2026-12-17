import { createElement, Fragment, useCallback, useMemo, useState } from 'react';
import { useMountEffect } from '../../../hooks/useMountEffect';
import { Alert } from 'react-native';
import { getNotificationPreferences, setNotificationPreferences, setSolo } from '../../../api/client';
import type { TranslationKey } from '../../../i18n';
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences, type Destination, type DestinationArrival, type MemberLocation, type User } from '../../../types';
import type { DirectionsResult } from '../../../native';
import { distanceMeters, etaSecondsFor, formatDistance, type TravelMode } from '../../../utils/geo';
import { shortEta } from '../../../utils/mapFormatters';
import { glass, memberColor } from '../../../glass';
import { locationSharingConfirmCopy } from '../memberStatusSharing';
import { applyPresenceMacroWrites, derivePresenceMacro, presenceMacroWrites, type PresenceMacroKind } from '../../../utils/presenceMacros';
import { logEvent, logError } from '../../../utils/activityLog';
import { lightTap, selectionTick } from '../../../utils/haptics';
import { confirmAction } from '../../../utils/confirm';

interface CachedFlockEntry {
  isSelf: boolean;
  userName: string | undefined;
  userAvatar: string | undefined;
  userAvatarColor: string | undefined;
  activeLat: number | undefined;
  activeLng: number | undefined;
  memberRoute: DirectionsResult | undefined;
  travelMode: TravelMode;
  arrived: boolean;
  solo: boolean;
  t: UseMemberPresenceInput['t'];
  item: {
    userId: string;
    name: string;
    avatar: string | undefined;
    avatarColor: string;
    solo: boolean;
    subgroupId: string | undefined;
    color: string;
    isLeader: boolean;
    arrived: boolean;
    lastUpdated: string | null | undefined;
    sharingEnabled: boolean | undefined;
    locationTrackingMode: MemberLocation['locationTrackingMode'];
    locationSource: MemberLocation['locationSource'];
    locationNavigationSessionId: MemberLocation['locationNavigationSessionId'];
    statusColor: typeof glass.warn | typeof glass.ok | typeof glass.textSecondary;
    eta: string;
    dist: string;
  };
}

const flockItemCache = new WeakMap<MemberLocation, CachedFlockEntry>();

export interface UseMemberPresenceInput {
  groupId: string | null;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  uiVisible: boolean;
  members: MemberLocation[];
  user: User | null;
  activePoint: Destination | undefined;
  memberRoutes: Record<string, DirectionsResult>;
  travelMode: TravelMode;
  navTarget: Destination | undefined;
  activeDestinationArrivals: DestinationArrival[];
  myScopeId: string | undefined;
  sharingEnabled: boolean;
  handleSharingEnabledChange: (enabled: boolean) => Promise<boolean>;
}

export function useMemberPresence({
  groupId,
  t,
  uiVisible,
  members,
  user,
  activePoint,
  memberRoutes,
  travelMode,
  navTarget,
  activeDestinationArrivals,
  myScopeId,
  sharingEnabled,
  handleSharingEnabledChange,
}: UseMemberPresenceInput) {
  const [statusApplying, setStatusApplying] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(
    DEFAULT_NOTIFICATION_PREFERENCES,
  );
  const [appliedMacro, setAppliedMacro] = useState<PresenceMacroKind | null>(null);
  // --- Solo mode (global user status — not on member cards) -----------------
  // Returns false if the RPC failed (caller should not close the status sheet).
  const toggleSolo = useCallback(async (next: boolean): Promise<boolean> => {
    if (!groupId) return false;
    selectionTick();
    logEvent('solo_toggle', { groupId, next });
    setSoloOverride(next);
    try {
      await setSolo(groupId, next);
      // memberships is realtime-subscribed (useGroupState); its debounced
      // reload refreshes `members` and clears the override above once it
      // matches — no need to force an extra fetch here.
      return true;
    } catch (e) {
      logError('solo_toggle_failed', e, { groupId, next });
      setSoloOverride(null);
      Alert.alert(t('solo.failed'), e instanceof Error ? e.message : undefined);
      return false;
    }
  }, [groupId, t]);


  // --- Derived view models --------------------------------------------------
  // Optimistic flip for the Solo switch — server round trip + realtime
  // refetch otherwise take long enough to read as the switch not responding,
  // especially when you're the only row in the flock. Cleared once `members`
  // (server truth) confirms it, below.
  const [soloOverride, setSoloOverride] = useState<boolean | null>(null);

  const flock = useMemo(() => {
    const visibleMembers = uiVisible ? members : [];
    const point = navTarget ?? activePoint;
    let arrivedUserIds: Set<string> | null = null;
    if (point && activeDestinationArrivals.length > 0) {
      for (let i = 0; i < activeDestinationArrivals.length; i += 1) {
        const arrival = activeDestinationArrivals[i]!;
        if (arrival.destinationId === point.id) {
          arrivedUserIds ??= new Set<string>();
          arrivedUserIds.add(arrival.userId);
        }
      }
    }

    const activeLat = activePoint?.coordinates.latitude;
    const activeLng = activePoint?.coordinates.longitude;
    const userId = user?.id;
    const userName = user?.name;
    const userAvatar = user?.avatar;
    const userAvatarColor = user?.avatarColor;

    return visibleMembers.map((m) => {
      const isSelf = m.userId === userId;
      const memberRoute = memberRoutes[m.userId];
      const arrived = Boolean(
        point
        && arrivedUserIds !== null
        && (m.subgroupId ?? null) === (point.subgroupId ?? null)
        && arrivedUserIds.has(m.userId),
      );
      const solo =
        isSelf && soloOverride !== null ? soloOverride : !!m.solo;
      const cached = flockItemCache.get(m);
      if (
        cached
        && cached.isSelf === isSelf
        && (!isSelf || (cached.userName === userName && cached.userAvatar === userAvatar && cached.userAvatarColor === userAvatarColor))
        && cached.activeLat === activeLat
        && cached.activeLng === activeLng
        && cached.memberRoute === memberRoute
        && cached.travelMode === travelMode
        && cached.arrived === arrived
        && cached.solo === solo
        && cached.t === t
      ) {
        return cached.item;
      }
      const d =
        m.coordinates && activePoint
          ? distanceMeters(m.coordinates, activePoint.coordinates)
          : null;
      const displayedDistance = memberRoute?.distanceMeters ?? d;
      const displayedEta = memberRoute?.expectedTravelTimeSeconds
        ?? (d != null ? etaSecondsFor(d, travelMode) : null);
      const isMemberLeader = m.role === 'leader';
      const color = (isSelf && userAvatarColor) || m.avatarColor || memberColor(m.userId);
      const item = {
        userId: m.userId,
        name: (isSelf && userName) || m.name || t('group.travelerFallback'),
        avatar: (isSelf && userAvatar) || m.avatar,
        avatarColor: color,
        solo,
        subgroupId: m.subgroupId,
        color,
        isLeader: isMemberLeader,
        arrived,
        lastUpdated: m.capturedAt ?? m.lastUpdated,
        sharingEnabled: m.sharingEnabled,
        locationTrackingMode: m.locationTrackingMode,
        locationSource: m.locationSource,
        locationNavigationSessionId: m.locationNavigationSessionId,
        statusColor: solo
          ? glass.warn
          : arrived
            ? glass.ok
            : glass.textSecondary,
        eta: displayedEta != null ? shortEta(displayedEta) : '',
        dist: isSelf
          ? ''
          : displayedDistance != null
            ? formatDistance(displayedDistance)
            : '',
      };
      flockItemCache.set(m, {
        isSelf,
        userName: isSelf ? userName : undefined,
        userAvatar: isSelf ? userAvatar : undefined,
        userAvatarColor: isSelf ? userAvatarColor : undefined,
        activeLat,
        activeLng,
        memberRoute,
        travelMode,
        arrived,
        solo,
        t,
        item,
      });
      return item;
    });
  }, [
    uiVisible,
    members,
    activePoint,
    navTarget,
    activeDestinationArrivals,
    t,
    user?.id,
    user?.name,
    user?.avatar,
    user?.avatarColor,
    soloOverride,
    memberRoutes,
    travelMode,
  ]);

  // Drop the override once the server value catches up, so a later toggle
  // (from this device or another) isn't masked by a stale optimistic flip.
  if (soloOverride !== null) {
    const mine = members.find((member) => member.userId === user?.id);
    if (mine && !!mine.solo === soloOverride) setSoloOverride(null);
  }

  // My own subgroup, if any — gates the "invite a teammate" entry on my card.
  const mySubgroupId = myScopeId;

  const mySoloActive = useMemo(() => {
    if (soloOverride !== null) return soloOverride;
    return !!members.find((m) => m.userId === user?.id)?.solo;
  }, [soloOverride, members, user?.id]);

  const memberNotificationPreferencesLoadLifecycle = createElement(MemberNotificationPreferencesLoad, { setNotifPrefs, user });

  const derivedMacro = derivePresenceMacro({
    solo: mySoloActive,
    locationSharing: sharingEnabled,
    notifications: notifPrefs,
  });
  const myStatusKind: PresenceMacroKind = appliedMacro ?? derivedMacro;

  const statusMenuItems = useMemo(
    () => [
      {
        id: 'follow' as const,
        title: t('solo.followTeam'),
        subtitle: t('solo.followTeamHint'),
        selected: myStatusKind === 'follow',
      },
      {
        id: 'solo' as const,
        title: t('solo.switch'),
        subtitle: t('solo.soloHint'),
        selected: myStatusKind === 'solo',
      },
      {
        id: 'stealth' as const,
        title: t('solo.stealth'),
        subtitle: t('solo.stealthHint'),
        selected: myStatusKind === 'stealth',
      },
    ],
    [myStatusKind, t],
  );

  const applyPresenceMacroKind = useCallback(
    async (next: PresenceMacroKind): Promise<boolean> => {
      if (statusApplying) return false;
      lightTap();
      const current = {
        solo: mySoloActive,
        locationSharing: sharingEnabled,
        notifications: notifPrefs,
      };
      const writes = presenceMacroWrites(next, current);
      setStatusApplying(true);
      try {
        const ok = await applyPresenceMacroWrites(writes, current, {
          setSolo: toggleSolo,
          applyNotifications: async (nextPrefs) => {
            setNotifPrefs(nextPrefs);
            await setNotificationPreferences(nextPrefs);
          },
          disableLocationSharing: () =>
            new Promise<boolean>((resolve) => {
              const copy = locationSharingConfirmCopy(false);
              confirmAction({
                title: t(copy.titleKey),
                message: t(copy.bodyKey),
                destructive: copy.destructive,
              }, () => {
                void handleSharingEnabledChange(false).then((result) => resolve(result !== false));
              }, () => resolve(false));
            }),
        });
        if (!ok) return false;
        setAppliedMacro(next);
        return true;
      } catch {
        return false;
      } finally {
        setStatusApplying(false);
      }
    },
    [
      statusApplying,
      mySoloActive,
      sharingEnabled,
      notifPrefs,
      toggleSolo,
      handleSharingEnabledChange,
      t,
    ],
  );

  const openAndroidStatusSheet = useCallback(() => {
    lightTap();
    Alert.alert(
      t('solo.statusTitle'),
      statusMenuItems.map((item) => `${item.title}\n${item.subtitle}`).join('\n\n'),
      [
        ...statusMenuItems.map((item) => ({
          text: item.selected ? `${item.title} ✓` : item.title,
          onPress: () => {
            void applyPresenceMacroKind(item.id);
          },
        })),
        { text: t('common.cancel'), style: 'cancel' as const },
      ],
    );
  }, [applyPresenceMacroKind, statusMenuItems, t]);

  return {
    lifecycle: createElement(Fragment, { key: 'member-presence-runtime' }, memberNotificationPreferencesLoadLifecycle), flock, mySoloActive, myStatusKind, statusMenuItems, applyPresenceMacroKind, openAndroidStatusSheet, mySubgroupId };
}

function MemberNotificationPreferencesLoad({ setNotifPrefs, user }: {
  setNotifPrefs: import("react").Dispatch<import("react").SetStateAction<NotificationPreferences>>;
  user: User | null;
}) {
  const [memberNotificationPreferencesLoadInputs, setMemberNotificationPreferencesLoadInputs] = useState(() => ({ generation: 0, user_id: user?.id }));
  if (!(Object.is(memberNotificationPreferencesLoadInputs.user_id, user?.id))) {
    setMemberNotificationPreferencesLoadInputs({ generation: memberNotificationPreferencesLoadInputs.generation + 1, user_id: user?.id });
  }
  return createElement(MemberNotificationPreferencesLoadCommit, { key: memberNotificationPreferencesLoadInputs.generation, setNotifPrefs, user });
}

function MemberNotificationPreferencesLoadCommit({ setNotifPrefs, user }: {
  setNotifPrefs: import("react").Dispatch<import("react").SetStateAction<NotificationPreferences>>;
  user: User | null;
}) {
  useMountEffect(() => {
    let alive = true;
    void getNotificationPreferences()
      .then((prefs) => {
        if (alive) setNotifPrefs(prefs);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  });
  return null;
}
