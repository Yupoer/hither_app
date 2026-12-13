import {
  DEFAULT_ACTION_IDENTIFIER,
  NOTIFICATION_ACTIONS,
  NOTIFICATION_CATEGORIES,
  notificationIntent,
  parseNotificationResponse,
} from '../utils/notificationActions';

const response = (actionIdentifier: string, data: Record<string, unknown>) => ({ identifier: 'n1', actionIdentifier, data });

describe('notification action intents', () => {
  const meet = { category: 'meet_warning', groupId: 'g1', destinationId: 'd1' };

  it('maps each button to its intent', () => {
    expect(notificationIntent(response('depart_now', meet))).toEqual({ kind: 'depart_now', groupId: 'g1', destinationId: 'd1' });
    expect(notificationIntent(response('postpone_5', meet))).toEqual({ kind: 'postpone', groupId: 'g1', destinationId: 'd1', minutes: 5 });
    expect(notificationIntent(response('running_late', meet))).toEqual({ kind: 'running_late', groupId: 'g1' });
    expect(notificationIntent(response('need_help', meet))).toEqual({ kind: 'need_help', groupId: 'g1' });
  });

  it('opens the roll call when a departure warning is tapped', () => {
    expect(notificationIntent(response(DEFAULT_ACTION_IDENTIFIER, meet))).toEqual({ kind: 'roll_call', groupId: 'g1', destinationId: 'd1' });
    expect(notificationIntent(response(DEFAULT_ACTION_IDENTIFIER, { kind: 'meetTimeWarn', groupId: 'g1', destinationId: 'd1' })))
      .toEqual({ kind: 'roll_call', groupId: 'g1', destinationId: 'd1' });
    expect(notificationIntent(response(DEFAULT_ACTION_IDENTIFIER, { ...meet, category: 'arrival' }))).toBeNull();
  });

  it('ignores responses without the group or stop they act on', () => {
    expect(notificationIntent(response('depart_now', { destinationId: 'd1' }))).toBeNull();
    expect(notificationIntent(response('postpone_5', { groupId: 'g1' }))).toBeNull();
    expect(notificationIntent(response('unknown', meet))).toBeNull();
  });

  it('only defines categories from known actions, with background actions that never open the app', () => {
    for (const actions of Object.values(NOTIFICATION_CATEGORIES)) {
      for (const action of actions) expect(NOTIFICATION_ACTIONS[action]).toBeDefined();
    }
    expect(NOTIFICATION_ACTIONS.postpone_5.opensApp).toBe(false);
    expect(NOTIFICATION_ACTIONS.running_late.opensApp).toBe(false);
  });
});

describe('parseNotificationResponse', () => {
  const request = (content: Record<string, unknown>, trigger: unknown = null) => ({
    actionIdentifier: 'postpone_5',
    notification: { request: { identifier: 'n1', content, trigger } },
  });

  it('reads listener responses', () => {
    expect(parseNotificationResponse(request({ data: { groupId: 'g1' } })))
      .toEqual({ identifier: 'n1', actionIdentifier: 'postpone_5', data: { groupId: 'g1' } });
  });

  it('reads Android task bundles that carry the payload as a string', () => {
    expect(parseNotificationResponse(request({ dataString: '{"groupId":"g1"}' }))?.data).toEqual({ groupId: 'g1' });
    expect(parseNotificationResponse(request({ data: { dataString: '{"groupId":"g2"}' } }))?.data).toEqual({ groupId: 'g2' });
    expect(parseNotificationResponse(request({ dataString: '{broken' }))?.data).toEqual({});
  });

  it('reads top-level APNs fields from the iOS push trigger', () => {
    const parsed = parseNotificationResponse(request({ data: null }, { type: 'push', payload: { aps: {}, groupId: 'g3' } }));
    expect(parsed?.data).toEqual({ aps: {}, groupId: 'g3' });
  });

  it('rejects malformed responses', () => {
    expect(parseNotificationResponse(null)).toBeNull();
    expect(parseNotificationResponse({ actionIdentifier: 'x', notification: { request: { content: {} } } })).toBeNull();
  });
});
