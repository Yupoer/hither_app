import React, { useState } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { D6MembersPaneProps } from '../screens/MapScreen/components/D6MembersPane';

const mockRenders = { pane: 0 };

jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('react-native', () => ({
  Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'AnimatedView' }, useReducedMotion: () => true }));
jest.mock('../i18n', () => ({
  useTranslation: () => ({ t: (id: string, params: Record<string, unknown> = {}) => [id, ...Object.values(params)].join(' ') }),
}));
jest.mock('../native/menu', () => ({ NativeMenuHost: 'NativeMenuHost' }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn(), selectionTick: jest.fn() }));
// The pane body renders its scroll view exactly once per pane render.
jest.mock('../screens/MapScreen/components/D6PaneScrollView', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    D6PaneScrollView: (props: object) => {
      mockRenders.pane += 1;
      return createElement('ScrollView', props);
    },
  };
});

// eslint-disable-next-line import/first
import { createSelfSampleSource, D6MembersPane } from '../screens/MapScreen/components/D6MembersPane';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString();
const NONE: never[] = [];
const NO_INBOX = new Map<string, { count: number }>();
const noop = () => undefined;
const resolveTrue = async () => true;
const resolveVoid = async () => undefined;
const TEAM: Omit<D6MembersPaneProps, 'selfSample'> = {
  accent: '#4C6FFF', onAccent: '#fff', group: null, myUserId: 'me', myStatusKind: 'follow', sharingEnabled: true,
  flock: [
    { userId: 'me', name: 'Me', color: '#fff', dist: '', arrived: false, isLeader: false, lastUpdated: tenMinutesAgo },
    { userId: 'other', name: 'Other', color: '#fff', dist: '100 m', arrived: false, isLeader: false, lastUpdated: tenMinutesAgo },
  ],
  statusMenuItems: NONE, applyPresenceMacroKind: resolveTrue, onEnableSharing: resolveTrue, onTemporarilyLeave: resolveTrue,
  mySubgroupId: undefined, subgroups: NONE, pendingInvites: NONE, sentInvites: NONE,
  coordination: { requests: NONE, busyRequestId: null, error: null, respond: resolveTrue },
  onOpenTeamSettings: noop, onInviteTeam: noop, onAcceptInvite: resolveVoid, onDeclineInvite: resolveVoid,
  onInviteToSubgroup: noop, onLeaveSubgroup: resolveTrue, onStartSplit: noop, selectedMemberIds: null,
  onToggleMember: noop, onLocateMember: noop, memberInbox: NO_INBOX, onOpenMemberInbox: noop,
};
const selfSample = createSelfSampleSource();
let advance: (update: (value: number) => number) => void = () => undefined;

/** Stands in for MapScreen: a new team pane element on every own location sample, with stable data and callbacks. */
function Screen() {
  const [, setSample] = useState(0);
  useMountEffect(() => { advance = setSample; });
  return React.createElement(D6MembersPane, { ...TEAM, selfSample });
}

describe('D6MembersPane render cost', () => {
  let renderer: ReactTestRenderer;
  afterAll(() => act(() => renderer.unmount()));

  it('updates the self freshness label on own location samples without re-rendering the team pane', () => {
    act(() => { renderer = create(React.createElement(Screen)); });
    const label = (id: string) => renderer.root.findByProps({ testID: `d6-member-updated-${id}` }).props.children;
    expect(label('me')).toBe('locationUpdate.minutes 10');
    mockRenders.pane = 0;

    for (let sample = 1; sample <= 10; sample++) {
      act(() => {
        selfSample.publish(Date.now() + sample);
        advance(value => value + 1);
      });
    }

    expect(label('me')).toBe('locationUpdate.justNow');
    expect(label('other')).toBe('locationUpdate.minutes 10');
    expect(mockRenders.pane).toBe(0);
  });
});
