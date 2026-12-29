import React from 'react';
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Pressable, ScrollView } from 'react-native';
import { createSelfSampleSource, D6MembersPane, type D6MembersPaneProps } from '../screens/MapScreen/components/D6MembersPane';
import type { CoordinationRequestView } from '../screens/MapScreen/hooks/useCoordinationRequests';
import type { Group, PendingInvite } from '../types';

jest.mock('react-native', () => ({
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'AnimatedView' }, useReducedMotion: () => true }));
jest.mock('../i18n', () => ({
  useTranslation: () => ({
    t: (id: string, params: Record<string, string | number> = {}) => [id, ...Object.values(params)].join(' '),
  }),
}));
jest.mock('../native/menu', () => ({ NativeMenuHost: 'NativeMenuHost' }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn(), selectionTick: jest.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const group: Group = {
  id: 'team',
  name: 'Weekend Trip',
  inviteCode: 'K8Q2ZP',
  createdBy: 'me',
  journeyStatus: 'paused',
  stragglerAlerts: false,
  stragglerThresholdM: 100,
};
const invite: PendingInvite = {
  id: 'incoming',
  groupId: group.id,
  subgroupId: 'coffee',
  inviterId: 'other',
  inviteeId: 'me',
  status: 'pending',
  subgroupName: 'Coffee',
  inviterName: 'Other',
};
const poll: CoordinationRequestView = {
  id: 'poll',
  groupId: group.id,
  createdBy: 'other',
  subject: 'Change our stop?',
  subjectKind: 'itinerary',
  options: [
    { id: 'keep', label: 'coordination.optionKeep', kind: 'keep_current' },
    { id: 'change', label: 'coordination.optionChange', kind: 'itinerary' },
  ],
  deadline: '2026-11-13T11:00:00Z',
  policy: 'majority',
  defaultOutcome: 'keep',
  status: 'open',
  createdAt: '2026-11-13T10:00:00Z',
  updatedAt: '2026-11-13T10:00:00Z',
  responses: [],
  responseCount: 0,
  myOptionId: 'keep',
};

function selfSampleAt(sampledAtMs: number | null) {
  const source = createSelfSampleSource();
  source.publish(sampledAtMs);
  return source;
}

function buildProps(overrides: Partial<D6MembersPaneProps> = {}): D6MembersPaneProps {
  return {
    group,
    selfSample: selfSampleAt(null),
    accent: '#4C6FFF',
    onAccent: '#FFFFFF',
    myUserId: 'me',
    myStatusKind: 'follow',
    sharingEnabled: true,
    flock: [{ userId: 'me', name: 'Me', color: '#5FB36B', dist: '', arrived: false, isLeader: false }],
    statusMenuItems: [],
    applyPresenceMacroKind: jest.fn(async () => true),
    onEnableSharing: jest.fn(async () => true),
    onTemporarilyLeave: jest.fn(async () => true),
    mySubgroupId: undefined,
    subgroups: [],
    pendingInvites: [],
    sentInvites: [],
    coordination: { requests: [], busyRequestId: null, error: null, respond: jest.fn(async () => true) },
    onOpenTeamSettings: jest.fn(),
    onInviteTeam: jest.fn(),
    onAcceptInvite: jest.fn(async () => undefined),
    onDeclineInvite: jest.fn(async () => undefined),
    onInviteToSubgroup: jest.fn(),
    onLeaveSubgroup: jest.fn(async () => true),
    onStartSplit: jest.fn(),
    selectedMemberIds: null,
    onToggleMember: jest.fn(),
    onLocateMember: jest.fn(),
    memberInbox: new Map(),
    onOpenMemberInbox: jest.fn(),
    ...overrides,
  };
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>((acc, item) => Object.assign(acc, flattenStyle(item)), {});
  }
  return typeof style === 'object' ? { ...(style as Record<string, unknown>) } : {};
}

describe('D6 team panel', () => {
  let renderer: ReactTestRenderer;
  function render(props: D6MembersPaneProps) {
    act(() => { renderer = create(React.createElement(D6MembersPane, props)); });
  }
  function button(testID: string) {
    return renderer.root.findAllByType(Pressable).find(node => node.props.testID === testID);
  }
  afterEach(() => act(() => renderer.unmount()));

  it('renders high-contrast white-ringed self status dot and flush trailing alignment for invite and status controls', () => {
    render(buildProps({ isNewTeam: false }));
    const dot = renderer.root.findByProps({ testID: 'd6-self-status-dot' });
    const dotStyle = flattenStyle(dot.props.style);
    expect(dotStyle.borderColor).toBe('#FFFFFF');
    expect(dotStyle.borderWidth).toBe(2.5);
    expect(dotStyle.width).toBe(14);
    expect(dotStyle.height).toBe(14);
    expect(dotStyle.borderRadius).toBe(7);
    expect(dotStyle.right).toBe(-2);
    expect(dotStyle.bottom).toBe(-2);
    const avatarSlotStyle = flattenStyle(dot.parent?.props.style);
    expect(avatarSlotStyle.overflow).toBe('visible');

    const inviteStyle = flattenStyle(button('map-invite-members')?.props.style);
    expect(inviteStyle.marginEnd ?? 0).toBe(0);

    const presence = renderer.root.findByProps({ testID: 'map-presence' });
    const trailingWrapper = presence.parent?.parent;
    expect(trailingWrapper?.type).toBe('View');
    const trailingStyle = flattenStyle(trailingWrapper?.props.style);
    expect(trailingStyle.marginEnd ?? 0).toBe(0);
  });

  it('keeps balanced inner trailing padding on the new team invite code card', () => {
    render(buildProps({ isNewTeam: true }));
    const codeInvite = button('d6-team-invite-code');
    expect(flattenStyle(codeInvite?.props.style).marginEnd ?? 0).toBe(0);
    let cursor = codeInvite?.parent ?? null;
    while (cursor && flattenStyle(cursor.props?.style).paddingStart !== 16) {
      cursor = cursor.parent;
    }
    expect(flattenStyle(cursor?.props?.style).paddingEnd).toBe(12);
  });

  it('shows the accepted self location time and remote age, with team settings and my status in the same scroll view', () => {
    const recovery = jest.fn();
    const props = buildProps({ selfSample: selfSampleAt(Date.now()), locationWarning: '尚未開始定位', onLocationRecovery: recovery,
      flock: [
        { userId: 'me', name: 'Me', color: '#fff', dist: '', arrived: false, isLeader: false },
        { userId: 'other', name: 'Other', color: '#fff', dist: '100 m', arrived: false, isLeader: false, lastUpdated: new Date(Date.now() - 300_000).toISOString() },
      ],
    });
    render(props);
    const list = renderer.root.findByType(ScrollView);
    const self = list.findAll(node => node.props.testID === 'd6-member-updated-me').at(-1)!;
    const remote = list.findAll(node => node.props.testID === 'd6-member-updated-other').at(-1)!;
    const settings = list.findAllByType(Pressable).find(node => node.props.testID === 'd6-team-settings');
    act(() => settings?.props.onPress());
    expect(props.onOpenTeamSettings).toHaveBeenCalledTimes(1);
    expect(list.findAllByProps({ testID: 'map-presence' })).not.toHaveLength(0);
    expect(self.props.children).toBe('locationUpdate.justNow');
    expect(remote.props.children).toBe('locationUpdate.minutes 5');
    act(() => button('d6-self-location-warning')?.props.onPress());
    expect(recovery).toHaveBeenCalledTimes(1);
  });

  it.each([
    [false, 'map-invite-members', 'd6-team-invite-code'],
    [true, 'd6-team-invite-code', 'map-invite-members'],
  ] as const)('shows a single raised invitation action with new team = %s', (isNewTeam, inviteId, hiddenId) => {
    const props = buildProps({ isNewTeam });
    render(props);
    expect(button(hiddenId)).toBeUndefined();
    const inviteButton = button(inviteId);
    expect(inviteButton?.props.motion).toBe('depth');
    act(() => inviteButton?.props.onPress());
    expect(props.onInviteTeam).toHaveBeenCalledTimes(1);
  });

  it('shows only active-team invitations and eligible votes, retains my selection and casts the real option', async () => {
    const props = buildProps({
      pendingInvites: [invite, { ...invite, id: 'other-team', groupId: 'other' }],
    });
    props.coordination.requests = [
      poll,
      { ...poll, id: 'outside', subgroupId: 'other-scope', options: [{ id: 'secret', label: 'Other vote', kind: 'itinerary' }] },
    ];
    render(props);
    expect(button('subgroup-invite-accept-other-team')).toBeUndefined();
    expect(button('coordination-response-secret')).toBeUndefined();
    expect(button('coordination-response-keep')?.props.accessibilityState.selected).toBe(true);
    await act(async () => {
      button('subgroup-invite-accept-incoming')?.props.onPress();
      button('coordination-response-keep')?.props.onPress();
    });
    expect(props.onAcceptInvite).toHaveBeenCalledWith('incoming');
    expect(props.coordination.respond).toHaveBeenCalledWith('poll', 'keep');
  });
});
